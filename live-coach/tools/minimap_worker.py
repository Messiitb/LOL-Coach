#!/usr/bin/env python3
"""LOL Coach · 小地图敌方打野图标匹配（本机 OpenCV 工作进程）。

通过 stdin/stdout 一行一个 JSON 通信。只接收用户主动共享画面裁出的
小地图 PNG（base64）与一个英雄图标路径，返回最佳匹配位置/分数；不写文件、
不联网、不读游戏内存，也不读取任何隐藏信息。

模板匹配思路参考 Remus3/Amberstone 的 minimap_identity.py（MIT）：
1) 模板缩放到 27px（对局小地图上的英雄头像基本固定大小），加圆形 mask；
2) cv2.matchTemplate(TM_CCORR_NORMED, mask=...) 快速找最佳偏移；
3) 在该位置用圆形 mask 内的零均值 Pearson 相关系数作为置信度 [0,1]。
阈值只是识别分界，不是“确认对方真实位置”的保证；没匹配到不等于不在附近。
"""
from __future__ import annotations

import base64
import json
import os
import math
import sys
import time

try:
    import cv2
    import numpy as np
except Exception as exc:  # fail-soft: 由 Node 读取错误，不影响主应用
    print(json.dumps({"ready": False, "error": f"OpenCV/NumPy 不可用: {exc}"}, ensure_ascii=False), flush=True)
    sys.exit(1)

VERSION = "2.0.0"
DEFAULT_ICON_PX = 27
DEFAULT_THRESHOLD = 0.55
DEFAULT_DETECT_THRESHOLD = 0.35
DEFAULT_DETECT_IOU = 0.5
MAX_IMAGE_BYTES = 4 * 1024 * 1024
_CACHE: dict[tuple[str, int], tuple[np.ndarray, np.ndarray]] = {}

_ORT_SESSION = None
_ORT_INPUT_NAME = None
_ORT_INPUT_SIZE = (512, 512)
_ORT_NAMES: list[str] = []
_ONNX_ERROR = None


def _arg_value(name: str):
    for i, arg in enumerate(sys.argv):
        if arg == name and i + 1 < len(sys.argv):
            return sys.argv[i + 1]
        if arg.startswith(name + "="):
            return arg.split("=", 1)[1]
    return None


MODEL_PATH = _arg_value("--model") or os.environ.get("LIVE_COACH_MINIMAP_MODEL") or ""


def _init_onnx():
    """Load the local detector once. A missing ORT/model must not kill template fallback."""
    global _ORT_SESSION, _ORT_INPUT_NAME, _ORT_INPUT_SIZE, _ORT_NAMES, _ONNX_ERROR
    if not MODEL_PATH:
        _ONNX_ERROR = "未指定小地图英雄检测模型"
        return False
    if not os.path.isfile(MODEL_PATH):
        _ONNX_ERROR = "未找到小地图英雄检测模型"
        return False
    try:
        import onnxruntime as ort
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = max(1, min(4, int(os.cpu_count() or 4)))
        opts.inter_op_num_threads = 1
        opts.log_severity_level = 3
        sess = ort.InferenceSession(MODEL_PATH, sess_options=opts, providers=["CPUExecutionProvider"])
        meta = sess.get_modelmeta().custom_metadata_map or {}
        raw_names_text = meta.get("names", "{}")
        try:
            raw_names = json.loads(raw_names_text)
        except ValueError:
            # Ultralytics 导出的 ONNX metadata 里 names 是 Python 字典字面量（单引号）。
            import ast
            raw_names = ast.literal_eval(raw_names_text)
        if isinstance(raw_names, dict):
            names = [str(raw_names.get(i, raw_names.get(str(i), f"class_{i}"))).strip().lower() for i in range(len(raw_names))]
        elif isinstance(raw_names, list):
            names = [str(x).strip().lower() for x in raw_names]
        else:
            names = []
        if not names:
            raise ValueError("模型 metadata.names 为空")
        inp = sess.get_inputs()[0]
        shape = list(inp.shape) if inp.shape else []
        size = (512, 512)
        if len(shape) == 4 and isinstance(shape[2], int) and isinstance(shape[3], int):
            size = (int(shape[2]), int(shape[3]))
        _ORT_SESSION = sess
        _ORT_INPUT_NAME = inp.name
        _ORT_INPUT_SIZE = size
        _ORT_NAMES = names
        _ONNX_ERROR = None
        return True
    except Exception as exc:  # noqa: BLE001 - optional engine; remember reason for UI/fallback
        _ORT_SESSION = None
        _ONNX_ERROR = f"ONNX 英雄检测不可用: {exc}"
        return False


def _nms_indices(boxes: np.ndarray, scores: np.ndarray, iou_thr: float) -> list[int]:
    """Standard greedy NMS. boxes are [cx,cy,w,h] in model input pixels."""
    if scores.size == 0:
        return []
    xc, yc, bw, bh = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
    x1, y1 = xc - bw / 2.0, yc - bh / 2.0
    x2, y2 = xc + bw / 2.0, yc + bh / 2.0
    areas = np.maximum(0.0, x2 - x1) * np.maximum(0.0, y2 - y1)
    order = scores.argsort()[::-1].tolist()
    keep: list[int] = []
    while order:
        i = order.pop(0)
        keep.append(int(i))
        if not order:
            break
        rest = np.asarray(order, dtype=np.int64)
        ix1 = np.maximum(x1[i], x1[rest])
        iy1 = np.maximum(y1[i], y1[rest])
        ix2 = np.minimum(x2[i], x2[rest])
        iy2 = np.minimum(y2[i], y2[rest])
        inter = np.maximum(0.0, ix2 - ix1) * np.maximum(0.0, iy2 - iy1)
        iou = inter / np.maximum(1e-9, areas[i] + areas[rest] - inter)
        order = rest[iou <= iou_thr].tolist()
    return keep


def detect_request(req: dict) -> dict:
    """Run the ONNX multi-champion detector on a minimap crop and return normalized boxes."""
    started = time.perf_counter()
    if _ORT_SESSION is None or _ORT_INPUT_NAME is None:
        raise ValueError(_ONNX_ERROR or "ONNX 英雄检测模型未就绪")
    img = _decode_image(req.get("image"))
    src_h, src_w = int(img.shape[0]), int(img.shape[1])
    if src_w < 8 or src_h < 8:
        raise ValueError("小地图裁剪过小")
    threshold = float(req.get("threshold") if req.get("threshold") is not None else DEFAULT_DETECT_THRESHOLD)
    threshold = max(0.05, min(0.95, threshold))
    iou_thr = float(req.get("iou") if req.get("iou") is not None else DEFAULT_DETECT_IOU)
    iou_thr = max(0.05, min(0.9, iou_thr))
    iw, ih = _ORT_INPUT_SIZE
    rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    resized = cv2.resize(rgb, (iw, ih), interpolation=cv2.INTER_LINEAR)
    x = np.ascontiguousarray(resized.transpose(2, 0, 1)).astype(np.float32) / 255.0
    x = x[None, ...]
    out = _ORT_SESSION.run(None, {_ORT_INPUT_NAME: x})[0]
    arr = np.asarray(out)
    if arr.ndim == 3:
        arr = arr[0]
    if arr.ndim != 2:
        raise ValueError(f"ONNX 输出形状不支持: {arr.shape}")
    if arr.shape[0] < arr.shape[1]:
        arr = arr.T  # [anchors, 4+classes]
    if arr.shape[1] < 5:
        raise ValueError("ONNX 输出缺少检测框")
    boxes = arr[:, :4].astype(np.float32)
    all_scores = arr[:, 4:].astype(np.float32)
    valid_n = min(len(_ORT_NAMES), all_scores.shape[1])
    if valid_n <= 0:
        raise ValueError("ONNX 模型没有有效类别")
    # 忽略 173 个英雄以外的额外类（不同训练轮的残留类），它们不是可报的敌方英雄。
    class_scores = all_scores[:, :valid_n]
    scores = class_scores.max(axis=1)
    classes = class_scores.argmax(axis=1)
    cand = np.where(scores >= threshold)[0]
    detections = []
    if cand.size:
        # group by class for class-aware NMS
        keep_global: list[int] = []
        for cls in np.unique(classes[cand]):
            idx = cand[classes[cand] == cls]
            local_keep = _nms_indices(boxes[idx], scores[idx], iou_thr)
            keep_global.extend(int(idx[j]) for j in local_keep)
        # cap result count; sorted by confidence (top 32 is plenty on a minimap)
        keep_global = sorted(keep_global, key=lambda i: float(scores[i]), reverse=True)[:32]
        for i in keep_global:
            cx, cy, bw, bh = [float(v) for v in boxes[i]]
            fx = max(0.0, min(1.0, cx / max(1, iw)))
            fy = max(0.0, min(1.0, cy / max(1, ih)))
            detections.append({
                "classIndex": int(classes[i]),
                "apiName": _ORT_NAMES[int(classes[i])],
                "score": round(float(scores[i]), 4),
                "fx": round(fx, 5),
                "fy": round(fy, 5),
                "fw": round(max(0.0, min(1.0, bw / max(1, iw))), 5),
                "fh": round(max(0.0, min(1.0, bh / max(1, ih))), 5),
                "x": round(fx * src_w, 1),
                "y": round(fy * src_h, 1),
                "w": round(bw / max(1, iw) * src_w, 1),
                "h": round(bh / max(1, ih) * src_h, 1),
            })
    return {
        "ok": True,
        "engine": "onnx",
        "detections": detections,
        "count": len(detections),
        "threshold": threshold,
        "iou": iou_thr,
        "w": src_w,
        "h": src_h,
        "ms": round((time.perf_counter() - started) * 1000.0, 1),
    }


def _decode_image(value: str):
    """Decode a data URL or bare base64 PNG/JPEG into a BGR uint8 image."""
    if not isinstance(value, str) or not value:
        raise ValueError("缺少小地图图片")
    raw = value.split(",", 1)[1] if value.startswith("data:") else value
    blob = base64.b64decode(raw, validate=False)
    if len(blob) > MAX_IMAGE_BYTES:
        raise ValueError("小地图图片过大")
    if not blob:
        raise ValueError("小地图图片为空")
    arr = np.frombuffer(blob, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ValueError("无法解码小地图图片")
    if img.ndim == 2:
        return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    if img.shape[2] == 4:
        return cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
    if img.shape[2] == 3:
        return img
    raise ValueError("不支持的小地图图片通道数")


def _masked_template(icon_path: str, size: int):
    """Read one icon and return (BGR template, circular mask), cached per (path,size)."""
    key = (icon_path, int(size))
    cached = _CACHE.get(key)
    if cached is not None:
        return cached
    img = cv2.imread(icon_path, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("读不到英雄图标")
    # 与识别窗口同样用 BGR；不依赖 alpha 通道。
    tpl = cv2.resize(img, (size, size), interpolation=cv2.INTER_AREA)
    yy, xx = np.ogrid[:size, :size]
    c = (size - 1) / 2.0
    mask = ((((xx - c) ** 2 + (yy - c) ** 2) <= (size / 2.0) ** 2).astype(np.uint8) * 255)
    out = (np.ascontiguousarray(tpl), np.ascontiguousarray(mask))
    _CACHE[key] = out
    return out


def _match_score(cv2_mod, np_mod, win, tpl, mask) -> float:
    """Two-stage circle-masked match score in [0,1]; 0 on flat/invalid windows."""
    try:
        res = cv2_mod.matchTemplate(win, tpl, cv2_mod.TM_CCORR_NORMED, mask=mask)
        finite = np_mod.isfinite(res)
        if not bool(finite.any()):
            return 0.0
        res = np_mod.where(finite, res, -1.0)
        idx = int(np_mod.argmax(res))
        py, px = divmod(idx, res.shape[1])
        s = tpl.shape[0]
        patch = win[py:py + s, px:px + s]
        if patch.shape[0] != s or patch.shape[1] != s:
            return 0.0
        m = mask.astype(bool)
        a = patch[m].astype(np_mod.float64).ravel()
        b = tpl[m].astype(np_mod.float64).ravel()
        a = a - a.mean()
        b = b - b.mean()
        denom = float(np_mod.sqrt((a * a).sum() * (b * b).sum()))
        if denom <= 1e-9:
            return 0.0
        r = float((a * b).sum() / denom)
        if math.isnan(r):
            return 0.0
        return max(0.0, min(1.0, r))
    except Exception:
        return 0.0


def match_request(req: dict) -> dict:
    started = time.perf_counter()
    img = _decode_image(req.get("image"))
    h, w = int(img.shape[0]), int(img.shape[1])
    if w < 8 or h < 8:
        raise ValueError("小地图裁剪过小")
    try:
        size = int(req.get("iconPx") or DEFAULT_ICON_PX)
    except (TypeError, ValueError):
        size = DEFAULT_ICON_PX
    size = max(12, min(40, size))
    icon_path = str(req.get("iconPath") or "")
    if not icon_path:
        raise ValueError("缺少英雄图标路径")
    threshold = float(req.get("threshold") if req.get("threshold") is not None else DEFAULT_THRESHOLD)
    threshold = max(0.0, min(0.95, threshold))
    tpl, mask = _masked_template(icon_path, size)
    # 与 Amberstone 一样在 RGB 上计算也行，但两边都用 BGR 时相关分数等价。
    score = _match_score(cv2, np, img, tpl, mask)
    # 复算最佳位置（score>0 才读取；0 时不要返回虚假坐标）。
    bx = by = None
    if score > 0:
        res = cv2.matchTemplate(img, tpl, cv2.TM_CCORR_NORMED, mask=mask)
        res = np.where(np.isfinite(res), res, -1.0)
        idx = int(np.argmax(res))
        iy, ix = divmod(idx, res.shape[1])
        bx = float(ix + size / 2.0)
        by = float(iy + size / 2.0)
    found = bool(score >= threshold and bx is not None)
    return {
        "ok": True,
        "found": found,
        "score": round(score, 4),
        "threshold": threshold,
        "x": None if bx is None else round(bx, 1),
        "y": None if by is None else round(by, 1),
        "fx": None if bx is None else round(bx / max(1, w), 5),
        "fy": None if by is None else round(by / max(1, h), 5),
        "w": w,
        "h": h,
        "iconPx": size,
        "ms": round((time.perf_counter() - started) * 1000.0, 1),
    }


def main() -> None:
    has_onnx = _init_onnx()
    ready = {
        "ready": True, "version": VERSION, "opencv": cv2.__version__, "numpy": np.__version__,
        "onnx": bool(has_onnx), "engine": "onnx" if has_onnx else "template",
        "model": os.path.basename(MODEL_PATH) if MODEL_PATH else None,
        "classes": len(_ORT_NAMES), "input": list(_ORT_INPUT_SIZE),
        "onnxError": _ONNX_ERROR,
    }
    print(json.dumps(ready, ensure_ascii=False), flush=True)
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        rid = None
        try:
            req = json.loads(raw)
            rid = req.get("id")
            cmd = req.get("cmd")
            if cmd == "ping":
                out = {"id": rid, "ok": True, "pong": True, "version": VERSION}
            elif cmd == "detect":
                out = detect_request(req)
                out["id"] = rid
            else:
                out = match_request(req)
                out["id"] = rid
        except Exception as exc:  # one bad line must not kill the worker
            out = {"id": rid, "ok": False, "error": str(exc)}
        print(json.dumps(out, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
