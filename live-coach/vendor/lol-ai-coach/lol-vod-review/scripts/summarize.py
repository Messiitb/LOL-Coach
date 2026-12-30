"""Summarize one player's reviewed match.json files without reading videos or publishing data."""

import argparse
import json
import math
import re
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile


LANES = ("top", "mid", "bot")
OPPONENT = {"jungle": "opponent_jungler", "support": "opponent_support",
            "adc": "opponent_adc", "mid": "opponent_mid", "top": "opponent_top"}
FULL = {"full", "annotated_00_00_to_14_59"}
SHORT = {"short", "annotated_00_00_to_early_game_end"}
PARTIAL = {"partial", "partial_recording", "partial_recording_annotated"}
VOID = {"remake", "no_contest"}


def ratio(top, bottom):
    return top / bottom if bottom else None


def nonnegative(value):
    return type(value) is int and value >= 0


def clock_seconds(value):
    if isinstance(value, str) and re.fullmatch(r"\d+:[0-5]\d", value):
        minutes, seconds = value.split(":")
        return 60 * int(minutes) + int(seconds)
    return None


def timestamp(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError("Use an ISO timestamp with UTC offset when match_number is missing.")
    return dt.astimezone(timezone.utc)


def ordered(rows):
    """Keep stable global game numbers, including when filtering by server afterwards."""
    for row in rows:
        n = row.get("match_number")
        if n is not None and not (type(n) is int and n > 0):
            raise ValueError("match_number must be a positive integer.")
    if all(row.get("match_number") is not None for row in rows):
        rows.sort(key=lambda row: row["match_number"])
    else:
        dated = []
        for row in rows:
            value = row.get("recording_started_at") or row.get("game_started_at_estimated")
            if not isinstance(value, str):
                raise ValueError("To infer missing match numbers, every record needs its start timestamp.")
            segment = row.get("source_segment") or {}
            dated.append(((timestamp(value), segment.get("start_seconds", 0)), row))
        dated.sort(key=lambda entry: entry[0])
        if len({key for key, _ in dated}) != len(rows):
            raise ValueError("Ambiguous game order. Set explicit match_number values.")
        rows = [row for _, row in dated]
    numbers = [row.get("match_number") or i for i, row in enumerate(rows, 1)]
    if any(first >= second for first, second in zip(numbers, numbers[1:])):
        raise ValueError("Inconsistent game numbers. Assign unique chronological match_number values.")
    for number, row in zip(numbers, rows):
        row["number"] = number
    return rows


def load_records(root):
    if not root.is_dir():
        raise ValueError("The records path must be a directory.")
    paths = sorted(root.rglob("match.json"))
    if not paths:
        raise ValueError("No match.json found under the specified records directory.")
    rows = []
    seen = set()
    sources = defaultdict(list)
    for path in paths:
        try:
            row = json.loads(path.read_text(encoding="utf-8-sig"))
            if not isinstance(row, dict):
                raise ValueError("Expected one JSON object.")
            identity = row.get("match_id")
            if not isinstance(identity, str) or not identity.strip() or identity in seen:
                raise ValueError("match_id is missing or duplicated.")
            seen.add(identity)
            segment = row.get("source_segment")
            if segment is not None:
                if not isinstance(segment, dict):
                    raise ValueError("source_segment must contain start_seconds and end_seconds.")
                start, end = segment.get("start_seconds"), segment.get("end_seconds")
                if not all(type(s) in (int, float) and math.isfinite(s) for s in (start, end)) or not 0 <= start < end:
                    raise ValueError("The source segment is empty or invalid.")
                segment = (start, end)
            source = row.get("source_sha256") or row.get("source_key")
            if source:
                for prior in sources[source]:
                    if segment is None or prior is None or max(prior[0], segment[0]) < min(prior[1], segment[1]):
                        raise ValueError("Duplicate or overlapping segment in the same recording.")
                sources[source].append(segment)
            rows.append(row)
        except (ValueError, TypeError) as error:
            raise ValueError(f"{path.relative_to(root)}: {error}") from error
    return ordered(rows)


def result(row):
    value = row.get("outcome")
    return value if value in ("win", "loss") else None


def tally(rows):
    wins = sum(result(r) == "win" for r in rows)
    losses = sum(result(r) == "loss" for r in rows)
    n = wins + losses
    return {"records": len(rows), "n": n, "wins": wins, "losses": losses,
            "unknown": len(rows) - n, "win_rate": ratio(wins, n)}


def groups(rows, key):
    buckets = defaultdict(list)
    for row in rows:
        buckets[row.get(key)].append(row)
    return sorted(buckets.items(), key=lambda pair: (-len(pair[1]), str(pair[0])))


def grouped_result(rows, key):
    return [{key: label, **tally(group)} for label, group in groups(rows, key)]


def cs(row, minute):
    value = row.get(f"cs{minute}")
    duration = row.get("game_duration_seconds_estimated")
    if isinstance(duration, (int, float)) and duration < minute * 60:
        return None
    return value if nonnegative(value) else None


def mean_cs(rows, minute):
    values = [v for row in rows if (v := cs(row, minute)) is not None]
    return {"n": len(values), "mean": ratio(sum(values), len(values))}


def deaths15(row):
    duration = row.get("game_duration_seconds_estimated")
    if duration is not None and duration < 900:
        return None
    if nonnegative(row.get("deaths15")):
        return row["deaths15"]
    coverage = row.get("recording_coverage") or {}
    end = clock_seconds(coverage.get("end_game_time"))
    if end is not None and end < 900:
        return None
    if max(duration or 0, end or 0) < 900 and cs(row, 15) is None:
        return None
    events = row.get("death_events")
    if not isinstance(events, list) or row.get("deaths") != len(events) or coverage.get("unobserved_deaths"):
        return None
    times = [e.get("game_s") if e.get("game_s") is not None else clock_seconds(e.get("game_time"))
             for e in events]
    return sum(t < 900 for t in times) if all(nonnegative(t) for t in times) else None


def sequence_summary(rows):
    sequence = []
    longest = {"win": 0, "loss": 0}
    previous, streak = None, 0
    wins, known = 0, 0
    for i, row in enumerate(rows):
        outcome = result(row)
        if outcome:
            wins += outcome == "win"
            known += 1
            streak = streak + 1 if previous == outcome else 1
            longest[outcome] = max(longest[outcome], streak)
        else:
            streak = 0
        previous = outcome
        window = tally(rows[max(0, i - 4):i + 1])
        sequence.append({"number": row["number"], "outcome": outcome, "role": row.get("role"),
                         "champion": row.get("champion"), "cs15": cs(row, 15), "cs20": cs(row, 20),
                         "deaths15": deaths15(row), "cumulative_n": known,
                         "cumulative_win_rate": ratio(wins, known) if outcome else None,
                         "rolling5_win_rate": window["win_rate"] if window["n"] == 5 else None})
    return {"overall": tally(rows), "sequence": sequence,
            "current_recorded_streak": {"outcome": previous, "count": streak},
            "longest_recorded_streaks": longest}


def champion_performance(rows):
    reports = []
    for role, role_rows in groups(rows, "role"):
        for champion, games in groups(role_rows, "champion"):
            key = OPPONENT.get(role)
            matchups = [{"opponent": name, **tally(opponents)} for name, opponents in groups(games, key)] if key else []
            reports.append({"role": role, "champion": champion, **tally(games),
                            "cs15": mean_cs(games, 15), "cs20": mean_cs(games, 20), "matchups": matchups})
    return reports


def coverage_class(row):
    block = row.get("early_ganks") or {}
    code = block.get("coverage") or ""
    if code in FULL:
        duration = row.get("game_duration_seconds_estimated")
        if duration is not None and duration < 900:
            raise ValueError(f"Match {row['number']}: full window claimed in a game shorter than 15 minutes.")
        return "full"
    if code in SHORT:
        duration = row.get("game_duration_seconds_estimated")
        if duration is not None and duration >= 900:
            raise ValueError(f"Match {row['number']}: short window claimed in a game lasting at least 15 minutes.")
        return "short"
    if code in PARTIAL or code.startswith("annotated_") or block.get("events"):
        return "partial"
    return "unknown"


def checked_events(row, coverage):
    block = row.get("early_ganks") or {}
    events = block.get("events")
    if events is None and coverage in ("partial", "unknown"):
        return []
    if not isinstance(events, list):
        raise ValueError(f"Match {row['number']}: declare the reviewed event list, including [] for zero.")
    for e in events:
        if not isinstance(e, dict) or e.get("lane") not in LANES or e.get("kind") not in ("proactive", "reactive"):
            raise ValueError(f"Match {row['number']}: invalid intervention lane or kind.")
        start = clock_seconds(e.get("game_time"))
        end = clock_seconds(e.get("end_game_time"))
        if start is None or start >= 900 or ("end_game_time" in e and (end is None or end < start)):
            raise ValueError(f"Match {row['number']}: event needs a valid start before 15:00 and coherent end.")
        kill, deaths = e.get("kill_success"), e.get("self_deaths")
        if (kill is not None and type(kill) is not bool) or (deaths is not None and not nonnegative(deaths)):
            raise ValueError(f"Match {row['number']}: invalid kill flag or self-death count.")
        if coverage == "full" and (kill is None or deaths is None):
            raise ValueError(f"Match {row['number']}: incompletely observed intervention. Mark the window partial.")
        if e.get("enemy_deaths") is not None and (not nonnegative(e["enemy_deaths"])
                or (kill is not None and (e["enemy_deaths"] > 0) != kill)):
            raise ValueError(f"Match {row['number']}: kill flag disagrees with enemy_deaths.")
    return events


def event_stats(events):
    attempts = len(events)
    known_kills = [e for e in events if e.get("kill_success") is not None]
    known_deaths = [e for e in events if e.get("self_deaths") is not None]
    successes = sum(e["kill_success"] for e in known_kills)
    deaths = sum(e["self_deaths"] > 0 for e in known_deaths)
    return {"attempts": attempts, "successes": successes, "success_known": len(known_kills),
            "success_rate": ratio(successes, len(known_kills)), "self_death_known": len(known_deaths),
            "self_death_attempts": deaths, "success_with_self_death": sum(
                e.get("kill_success") is True and e["self_deaths"] > 0 for e in known_deaths)}


def early_summary(jungle):
    by_coverage = {key: [] for key in ("full", "partial", "short", "unknown")}
    events_by_number = {}
    for row in jungle:
        kind = coverage_class(row)
        by_coverage[kind].append(row)
        events_by_number[row["number"]] = checked_events(row, kind)

    def events_for(games):
        return [e for row in games for e in events_by_number[row["number"]]]

    full = by_coverage["full"]
    events = events_for(full)
    lanes = []
    for lane in LANES:
        subset = [e for e in events if e["lane"] == lane]
        with_visit, without_visit = [], []
        for r in full:
            visits = any(e["lane"] == lane for e in events_by_number[r["number"]])
            (with_visit if visits else without_visit).append(r)
        lanes.append({"lane": lane, **event_stats(subset), "attempt_share": ratio(len(subset), len(events)),
                      "with_visit": tally(with_visit), "without_visit": tally(without_visit)})
    rolling = []
    for i in range(4, len(full)):
        games = full[i - 4:i + 1]
        sample = events_for(games)
        rolling.append({"number": full[i]["number"], "matches": [r["number"] for r in games],
                        **event_stats(sample), **{lane: sum(e["lane"] == lane for e in sample) for lane in LANES}})
    return {"eligible": len(jungle), "coverage": {key: [r["number"] for r in group]
            for key, group in by_coverage.items()}, "overall": event_stats(events),
            "lanes": lanes, "by_kind": {kind: event_stats([e for e in events if e["kind"] == kind])
                                       for kind in ("proactive", "reactive")},
            "by_champion": [{"champion": name, **tally(games), **event_stats(events_for(games))}
                            for name, games in groups(full, "champion")],
            "fragment_observations": [{"number": r["number"], "coverage": k,
                                       **event_stats(events_by_number[r["number"]])}
                                      for k in ("partial", "short") for r in by_coverage[k]
                                      if (r.get("early_ganks") or {}).get("events") is not None],
            "rolling5": rolling}


def mode_summary(rows):
    jungle = [r for r in rows if r.get("role") == "jungle"]
    return {**sequence_summary(rows), "jungle": {**sequence_summary(jungle),
            "start_times": grouped_result(jungle, "start_time_bucket"),
            "durations": grouped_result(jungle, "duration_bucket")},
            "early_ganks": early_summary(jungle), "roles": grouped_result(rows, "role"),
            "champions": champion_performance(rows), "servers": grouped_result(rows, "server"),
            "start_times": grouped_result(rows, "start_time_bucket"),
            "durations": grouped_result(rows, "duration_bucket")}


def summarize(rows, server=None):
    selected = [r for r in rows if server is None or r.get("server") == server]
    buckets = {key: [] for key in ("ranked", "scrim", "unclassified", "remake")}
    for row in selected:
        row = dict(row)
        start = row.get("game_started_at_estimated")
        if start and not row.get("start_time_bucket"):
            local_start = datetime.fromisoformat(start.replace("Z", "+00:00"))
            if local_start.tzinfo is not None:
                boundaries = (0, 6, 12, 16, 20, 24)
                for begin, end in zip(boundaries, boundaries[1:]):
                    if begin <= local_start.hour < end:
                        row["start_time_bucket"] = f"{begin:02d}–{end:02d}"
                        break
        duration = row.get("game_duration_seconds_estimated")
        if duration is not None and duration > 0 and not row.get("duration_bucket"):
            row["duration_bucket"] = "<25分钟" if duration < 1500 else "25–35分钟" if duration < 2100 else "≥35分钟"
        mode = row.get("match_type")
        if mode in VOID or row.get("outcome") in VOID or row.get("is_remake") is True:
            key = "remake"
        else:
            key = mode if mode in ("ranked", "scrim") else "unclassified"
        buckets[key].append(row)
    return {"schema_version": 1, "server_filter": server, "records": len(selected),
            "counts": {key: len(games) for key, games in buckets.items()},
            "remake_numbers": [r["number"] for r in buckets["remake"]],
            **{key: mode_summary(buckets[key]) for key in ("ranked", "scrim", "unclassified")}}


def write_output(path, payload):
    if path.suffix.lower() != ".json" or path.name.lower() == "match.json":
        raise ValueError("Choose a summary .json output other than match.json.")
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as tmp:
        tmp_path = Path(tmp.name)
        try:
            tmp.write(payload)
            tmp.close()
            tmp_path.replace(path)
        finally:
            tmp_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("records", type=Path, help="One player's directory containing match.json files")
    parser.add_argument("--server", help="Only count games with this exact server label")
    parser.add_argument("--output", type=Path, help="Summary JSON path (default: stdout)")
    args = parser.parse_args()
    try:
        summary = summarize(load_records(args.records), args.server)
        payload = json.dumps(summary, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        if args.output is None:
            sys.stdout.buffer.write(payload.encode("utf-8"))
        else:
            write_output(args.output, payload)
    except (ValueError, OSError, TypeError) as error:
        parser.exit(2, f"Error: {error}\n")


if __name__ == "__main__":
    main()
