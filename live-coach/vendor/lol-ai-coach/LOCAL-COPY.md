# LoL-AI-Coach local vendor copy

- Source: `https://github.com/zhanglbthu/LoL-AI-Coach` (local source supplied by user: `D:\BaiduNetdiskDownload\AIcoach\LoL-AI-Coach-main`).
- Original tree is copied unmodified under `lol-vod-review/` and `README.md` so the full method, references, prompts and scripts stay available locally.
- Only local adapter change: `lol-vod-review/scripts/frames.py` resolves `ffmpeg` from `imageio-ffmpeg` if ffmpeg/ffprobe are not on PATH, and reads duration by parsing ffmpeg's probe output when ffprobe is unavailable. This is needed because the software ships the bundled `vendor/ffmpeg/venv` with imageio-ffmpeg.
- Example record: `examples/records/demo-001/match.json` is the fictional example from `references/records.md`.
- The upstream repository had no LICENSE file in this downloaded snapshot; treat it as a local reference and do not claim sole authorship.
