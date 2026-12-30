"""Render offline SVG trend charts from summarize.py's JSON output."""

import argparse
import json
from pathlib import Path
from xml.sax.saxutils import escape


def percentage_chart(path, title, subtitle, numbers, series):
    """Each series is (label, color, percentage per match or None)."""
    if not numbers:
        message = "暂无符合筛选条件的完整样本"
        path.write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 850 170" role="img">'
            f'<title>{escape(title)}</title><rect width="850" height="170" fill="white"/>'
            f'<g font-family="system-ui, sans-serif" fill="#314155">'
            f'<text x="26" y="40" font-size="23">{escape(title)}</text>'
            f'<text x="26" y="74">{escape(subtitle)}</text>'
            f'<text x="26" y="128">{message}</text></g></svg>', encoding="utf-8")
        return
    left, top, width, height = 62, 106, 754, 220
    first, last = min(numbers), max(numbers)

    def x(number):
        if first == last:
            return left + width / 2
        return left + (number - first) * width / (last - first)

    def y(percent):
        return top + height * (1 - percent / 100)

    def label(px, py, value, size=13, anchor="start", color="#314155"):
        return (f'<text x="{px:.1f}" y="{py:.1f}" font-size="{size}" '
                f'text-anchor="{anchor}" fill="{color}">{escape(str(value))}</text>')

    svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 850 388" '
           'role="img" font-family="system-ui, sans-serif">',
           f'<title>{escape(title)}</title><desc>{escape(subtitle)}</desc>',
           '<rect width="850" height="388" fill="white"/>',
           label(26, 34, title, 23), label(26, 58, subtitle)]
    for percent in (0, 25, 50, 75, 100):
        py = y(percent)
        svg.extend([f'<line x1="{left}" y1="{py}" x2="{left + width}" y2="{py}" stroke="#d9e1e8"/>',
                    label(left - 8, py + 4, f"{percent}%", anchor="end")])
    count = min(7, len(numbers))
    ticks = {numbers[round(i * (len(numbers) - 1) / max(count - 1, 1))] for i in range(count)}
    for number in sorted(ticks):
        svg.append(label(x(number), top + height + 21, number, anchor="middle"))
    svg.append(label(left + width / 2, 372, "已复盘对局编号", anchor="middle"))

    for order, (name, color, values) in enumerate(series):
        legend_x = left + order * 230
        svg.append(f'<circle cx="{legend_x}" cy="80" r="4" fill="{color}"/>')
        svg.append(label(legend_x + 10, 84, name))
        previous = None
        for number, value in zip(numbers, values):
            if value is None:
                previous = None
                continue
            if not 0 <= value <= 100:
                raise ValueError(f"Invalid percentage at match {number}: {value}")
            px, py = x(number), y(value)
            if previous is not None:
                svg.append(f'<line x1="{previous[0]:.2f}" y1="{previous[1]:.2f}" '
                           f'x2="{px:.2f}" y2="{py:.2f}" stroke="{color}" stroke-width="2"/>')
            tip = escape(f"{name} · 第 {number} 局 · {value:.1f}%")
            svg.append(f'<circle cx="{px:.2f}" cy="{py:.2f}" r="3" fill="{color}"><title>{tip}</title></circle>')
            previous = (px, py)
    svg.append("</svg>")
    path.write_text("\n".join(svg), encoding="utf-8")


def percent(ratio):
    return None if ratio is None else ratio * 100


def show(value):
    return "—" if value is None else f"{value:.1f}%"


def render(summary, output, mode, role):
    scope = summary[mode]
    sequence = (scope["jungle"] if role == "jungle" else scope)["sequence"]
    windows = scope["early_ganks"]["rolling5"]
    mode_name = {"ranked": "排位", "scrim": "训练赛"}[mode]
    role_name = {"all": "所有位置", "jungle": "打野"}[role]
    output.mkdir(parents=True, exist_ok=True)
    wins = output / f"{mode}-{role}-win-rate.svg"
    ganks = output / f"{mode}-jungle-gank-success.svg"
    data = output / f"{mode}-{role}-trend-data.md"

    cumulative = [percent(row["cumulative_win_rate"]) for row in sequence]
    recent = [percent(row["rolling5_win_rate"]) for row in sequence]
    percentage_chart(wins, f"{mode_name} · {role_name}胜率", "累计胜率与最近 5 局胜率；缺失值留空。",
                     [row["number"] for row in sequence],
                     [("累计胜率", "#1e6b65", cumulative), ("最近 5 局胜率", "#8255a3", recent)])
    success = [100 * row["successes"] / row["attempts"] if row["attempts"] else None
               for row in windows]
    percentage_chart(ganks, f"{mode_name} · 打野前 15 分钟介入成功率",
                     "每点取最近 5 场完整前期。有击杀的线上介入回合 ÷ 线上介入回合。",
                     [row["number"] for row in windows], [("有击杀的介入比例", "#285b98", success)])
    lines = [f"# {mode_name} · {role_name}趋势数据", "", f"![胜率]({wins.name})", "",
             "| 对局编号 | 结果 | 累计胜率 | 最近 5 局胜率 |", "| --- | --- | --- | --- |"]
    for row, total_rate, recent_rate in zip(sequence, cumulative, recent):
        outcome = {"win": "胜", "loss": "负"}.get(row["outcome"], "未知")
        lines.append(f"| {row['number']} | {outcome} | {show(total_rate)} | {show(recent_rate)} |")
    lines.extend(["", "## 打野线上介入", "", f"![介入成功率]({ganks.name})", "",
                  "| 完整窗口对局编号 | 有击杀回合 / 介入回合 | 比例 |", "| --- | --- | --- |"])
    if not windows:
        lines.append("| 完整场次不足 5 | — | — |")
    for row, value in zip(windows, success):
        match_numbers = "、".join(str(number) for number in row["matches"])
        lines.append(f"| {match_numbers} | {row['successes']} / {row['attempts']} | {show(value)} |")
    data.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("summary", type=Path, help="JSON produced by summarize.py")
    parser.add_argument("--output", required=True, type=Path, help="Directory for the charts and data table")
    parser.add_argument("--mode", choices=["ranked", "scrim"], default="ranked")
    parser.add_argument("--role", choices=["all", "jungle"], default="all", help="Scope of the win-rate chart")
    args = parser.parse_args()
    render(json.loads(args.summary.read_text(encoding="utf-8-sig")), args.output, args.mode, args.role)


if __name__ == "__main__":
    main()
