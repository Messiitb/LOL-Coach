"""Find game segments in a VOD and extract HUD-readable frames at verified game times.

Local adapter: when ffmpeg/ffprobe are not on PATH, resolve ffmpeg from the bundled
imageio-ffmpeg package and read duration by parsing ffmpeg's friendly probe output.
"""

import argparse
import json
import re
import shutil
import subprocess
import tempfile
from decimal import Decimal, InvalidOperation
from pathlib import Path


def timestamp(value):
    """Parse seconds, MM:SS or HH:MM:SS as integer milliseconds."""
    if not re.fullmatch(r"\d+(?::\d+){0,2}(?:\.\d{1,3})?", value):
        raise argparse.ArgumentTypeError(f"Invalid timestamp: {value}")
    parts = value.split(":")
    if any(Decimal(component) >= 60 for component in parts[1:]):
        raise argparse.ArgumentTypeError(f"Out-of-range clock component in {value}")
    total = Decimal(0)
    for component in parts:
        total = total * 60 + Decimal(component)
    return int(total * 1000)


def label(milliseconds, separator=":"):
    minutes, remaining = divmod(milliseconds, 60000)
    seconds, fraction = divmod(remaining, 1000)
    result = f"{minutes:02d}{separator}{seconds:02d}"
    return result + (f".{fraction:03d}" if fraction else "")


def bundled_ffmpeg():
    """Return the imageio-ffmpeg binary string when it is installed, otherwise None."""
    try:
        import imageio_ffmpeg
        candidate = imageio_ffmpeg.get_ffmpeg_exe()
        if candidate and Path(candidate).is_file():
            return candidate
    except Exception:
        pass
    return None


def ffmpeg_tool():
    return shutil.which("ffmpeg") or bundled_ffmpeg()


def video_duration_ms(video):
    ffprobe = shutil.which("ffprobe")
    if ffprobe:
        result = subprocess.run(
            [ffprobe, "-v", "error", "-select_streams", "V:0", "-show_entries",
             "stream=duration:format=duration", "-of", "json", str(video)],
            capture_output=True, text=True, check=True,
        )
        metadata = json.loads(result.stdout)
        if not metadata.get("streams"):
            raise ValueError("No video stream in this file.")
        for source in (metadata["streams"][0], metadata.get("format", {})):
            try:
                duration = Decimal(source["duration"])
                if duration.is_finite() and duration > 0:
                    return int(duration * 1000)
            except (KeyError, InvalidOperation):
                continue
    ffmpeg = ffmpeg_tool()
    if ffmpeg:
        result = subprocess.run(
            [ffmpeg, "-hide_banner", "-i", str(video)],
            capture_output=True, text=True, check=False,
        )
        match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", result.stderr or "")
        if match:
            seconds = int(match.group(1)) * 3600 + int(match.group(2)) * 60 + float(match.group(3))
            if seconds > 0:
                return int(seconds * 1000)
    raise ValueError("The duration could not be read. Check whether the recording is finalized.")


def extract_frame(video, at_ms, output):
    api_ffmpeg = ffmpeg_tool()
    if not api_ffmpeg:
        raise ValueError("ffmpeg must be available on PATH or via the bundled imageio-ffmpeg package.")
    command = [api_ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
               "-ss", f"{at_ms / 1000:.3f}", "-threads", "2", "-i", str(video),
               "-map", "0:V:0", "-frames:v", "1"]
    if output.suffix == ".jpg":
        command.extend(["-q:v", "3"])
    subprocess.run(command + [str(output)], check=True, capture_output=True, text=True)
    if not output.is_file() or not output.stat().st_size:
        raise ValueError(f"No decodable video frame at source time {label(at_ms)}.")


def write_overview(video, folder, start, end, step):
    from PIL import Image, ImageDraw, ImageOps

    if step <= 0:
        raise ValueError("The sampling interval must be positive.")
    times = range(start, end, step)
    width, height, header = 640, 360, 24
    records = []
    with tempfile.TemporaryDirectory(dir=folder) as scratch:
        raw = Path(scratch) / "thumbnail.jpg"
        for offset in range(0, len(times), 8):
            batch = times[offset:offset + 8]
            rows = (len(batch) + 1) // 2
            sheet = Image.new("RGB", (2 * width, rows * (height + header)), "#161616")
            draw = ImageDraw.Draw(sheet)
            sheet_name = f"overview-{offset // 8 + 1:03d}.jpg"
            for index, source_ms in enumerate(batch):
                extract_frame(video, source_ms, raw)
                with Image.open(raw) as frame:
                    tile = ImageOps.contain(frame.convert("RGB"), (width, height))
                raw.unlink()
                x, y = (index % 2) * width, (index // 2) * (height + header)
                draw.text((x + 8, y + 4), "SOURCE " + label(source_ms), fill="white")
                sheet.paste(tile, (x + (width - tile.width) // 2, y + header))
                records.append({"source_ms": source_ms, "sheet": sheet_name, "tile": index + 1})
            sheet.save(folder / sheet_name, quality=90)
    return records


def write_moments(video, folder, start, end, anchor, game_times):
    source_anchor, game_anchor = anchor
    if not start <= source_anchor < end:
        raise ValueError("The source anchor must be inside the selected source span.")
    records = []
    for game_ms in sorted(set(game_times)):
        source_ms = source_anchor + game_ms - game_anchor
        if not start <= source_ms < end:
            raise ValueError(f"Game {label(game_ms)} maps outside the selected source span.")
        name = "game-" + label(game_ms, "-") + ".png"
        extract_frame(video, source_ms, folder / name)
        records.append({"requested_game_ms": game_ms, "source_ms": source_ms, "file": name})
    return records


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="mode", required=True)
    overview = commands.add_parser("overview", help="Sample source times to identify games and gaps.")
    overview.add_argument("--every", type=timestamp, default=60000, metavar="INTERVAL",
                          help="Source-time sampling interval. Default: 60 seconds.")
    moments = commands.add_parser("moments", help="Save original-size PNGs using one verified clock anchor.")
    moments.add_argument("--anchor", type=timestamp, nargs=2, required=True, metavar=("SOURCE", "GAME"),
                         help="Simultaneous source position and on-screen game clock.")
    moments.add_argument("--times", type=timestamp, nargs="+", required=True, metavar="GAME",
                         help="Game-clock times to extract from this continuous 1x segment.")
    for command in (overview, moments):
        command.add_argument("video", type=Path)
        command.add_argument("--out", type=Path, required=True, help="New output directory.")
        command.add_argument("--span", type=timestamp, nargs=2, metavar=("START", "END"),
                             help="Source-time interval [START, END). Default: entire video.")
    return parser.parse_args()


def main():
    args = parse_args()
    video, output = args.video.resolve(), args.out.resolve()
    if not video.is_file():
        raise ValueError("Input video not found.")
    if output.exists():
        raise ValueError("Choose a new output directory; the selected path already exists.")
    if not ffmpeg_tool():
        raise ValueError("ffmpeg must be available on PATH or via the bundled imageio-ffmpeg package.")
    duration = video_duration_ms(video)
    start, end = args.span or (0, duration)
    if not 0 <= start < end <= duration:
        raise ValueError(f"Source span must lie between 00:00 and {label(duration)}.")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp_dir:
        staging = Path(temp_dir) / "frames"
        staging.mkdir()
        manifest = {"mode": args.mode, "source_span_ms": [start, end]}
        if args.mode == "overview":
            manifest["frames"] = write_overview(video, staging, start, end, args.every)
        else:
            manifest["anchor_ms"] = {"source": args.anchor[0], "game": args.anchor[1]}
            manifest["frames"] = write_moments(video, staging, start, end, args.anchor, args.times)
        (staging / "index.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        staging.rename(output)
    print(f"{len(manifest['frames'])} frame(s) indexed in {output}")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit((error.stderr or str(error)).strip())
    except (ValueError, OSError, ImportError) as error:
        raise SystemExit(str(error))
