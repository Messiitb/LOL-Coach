# 逐局记录与统计

一个玩家使用一个记录目录，每一局保存一个 `match.json`。同一 MP4 中打了两场就建两个局目录，第二份录像补全同一局时更新原记录。个人录像、截图、内部链接和逐局文件留在玩家自己的目录。共享包内的例子是虚构对局。

## 可以马上运行的例子

把以下内容保存到 `my-reviews/game-001/match.json`。这是约定字段齐全、含一次线上的实际出手的示例。首份复盘还缺哪些信息，就删去可选字段或者填 `null`。

```json
{
  "match_id": "demo-001",
  "match_number": 1,
  "match_type": "ranked",
  "role": "jungle",
  "champion": "阿木木",
  "opponent_jungler": "蔚",
  "game_started_at_estimated": "2025-02-03T18:20:00+08:00",
  "game_duration_seconds_estimated": 1502,
  "outcome": "win",
  "outcome_evidence": "结算页显示胜利",
  "cs15": 96,
  "cs20": 135,
  "deaths15": 0,
  "early_ganks": {
    "coverage": "full",
    "events": [
      {
        "game_time": "04:17",
        "end_game_time": "04:25",
        "lane": "bot",
        "kind": "proactive",
        "kill_success": true,
        "self_deaths": 0
      }
    ]
  }
}
```

在 Skill 目录执行以下命令。脚本使用 Python 3.9+ 标准库。替换玩家记录及报告路径即可。

```sh
python scripts/summarize.py my-reviews --output my-reports/summary.json
python scripts/charts.py my-reports/summary.json --output my-reports/charts
```

示例结果为 1 局排位打野、1 胜，下路介入 1 次、1 次有击杀、0 次自身阵亡。上、中两路「有介入」组均为 0 局；下路「无介入」组也为 0 局。累计胜率可显示第一个点，近五局曲线从样本满五局开始。

## 记录字段

| 项目 | 保存方式 |
| --- | --- |
| 身份与顺序 | `match_id` 为玩家目录内稳定唯一的局 ID。`match_number` 为正整数，按真实先后编号并保留空号。老记录缺局号时，从全目录的带时区 `recording_started_at` 或 `game_started_at_estimated` 依次回填序号，兼容同一视频按 `source_segment.start_seconds` 排序；时间或序号冲突时要求明确编号。 |
| 录像去重 | 建议保存私有的 `source_sha256` 或稳定 `source_key`。合录时每一局再保存 `source_segment`，含视频秒数 `start_seconds` 和 `end_seconds`。左闭右开，前后两场可以共用边界。脚本会拒绝重复局 ID、重复局号或同一来源的重叠片段。 |
| 类型与分路 | `match_type` 取 `ranked`、`scrim` 或 `unknown`。重开或无效局使用 `outcome: "remake"` / `"no_contest"`，也支持 `is_remake: true`。`role` 使用当局实际位置 `top/mid/jungle/adc/support`。英雄名在同一个玩家目录中统一，例如始终用「格雷福斯」。 |
| 日期、阵容和对位 | 复盘保存 `game_date`、`allied_composition`、`enemy_composition`，阵容按上野中下辅排列；未识别的位置填 `null`。打野对手用 `opponent_jungler`，其余位置用 `opponent_top/opponent_mid/opponent_adc/opponent_support`。对位不明可留空。 |
| 胜负 | 看到结算、胜败字样、确认最后基地归属或玩家确认时，填 `outcome: "win"` / `"loss"`，并把来源写在 `outcome_evidence`。提前结束的录像暂填 `null`。 |
| 时间与区服 | 已确认时填写 `server`，可用 `--server "区服名称"` 精确筛选。沿用 `start_time_bucket`、`duration_bucket`。若标签缺失，脚本从含时区的游戏开局时间推算当地时段 00–06、06–12、12–16、16–20、20–24，从已核对的游戏时长分为 <25、25–<35、≥35 分钟。开录时间只用来辅助排序。缺失标签单列。 |
| 时点补刀与阵亡 | `cs15`、`cs20` 分别是游戏时间 15:00、20:00 计分板上玩家补刀数（含野怪折算）。`deaths15` 是 00:00–14:59 玩家阵亡次数。无法核对就填 `null`。若用靠近时点的画面估读，另存实际时间和估读说明。短局未到达的时点留空。 |
| 逐次阵亡 | `death_events` 的每项可保存 `game_s` 或精确 `game_time`、触发信号、可替代动作、带游戏时间的截图引用。脚本仅在确认已到达 15 分钟、可见逐次阵亡数量与 `deaths` 一致，且未记录遗漏阵亡时回算 `deaths15`。有歧义可直接填已核实的 `deaths15`。 |
| 录像缺口 | `recording_coverage` 可保存 `start_game_time`、`end_game_time`、`missing_segments`、`unobserved_deaths`、`includes_settlement`。最终 KDA 不可见时标出最后可见的游戏时间，保留 `stats_scope`，教练总结中区分末段面板与结算数据。 |

## 前 15 分钟的线上介入

- 从玩家实际对敌方线上英雄出手、提供能改变交战的控制或保护开始计一次。主动抓人、主动消耗记 `proactive`，反蹲、支援、解围和残局接应记 `reactive`。同一行动的追击及多个击杀合并在一回合；脱战后重新发起才另计。只看线、路过、提前取消、纯推线及发生在野区或河道且与线上交战无直接联系的事件排除。
- `game_time` 为这次行动开始的 HUD 游戏时间。起点在 00:00–14:59 即计入，已开始的同一回合可以在 15:00 后结束。保存可辨认的 `end_game_time`。多人来回跨线时按介入开始时影响的线上交战归属一条路。`lane` 取 `top/mid/bot`。
- `kill_success` 表示这一回合己方击杀至少一名敌人。每回合至多记一次成功。`self_deaths` 为本回合玩家自身阵亡次数，汇总时按「有自身阵亡的回合」计。一次击杀后阵亡可以同时进入两项。逼闪、逼回城或替队友解围写入逐局文字。若录像在回合中途结束，事件的未知结果留空，并标记为部分覆盖。

| `early_ganks.coverage` | 如何使用 |
| --- | --- |
| `full` | 已检查整个 00:00–14:59 及边界回合结果。零次介入时显式保存 `events: []`。只有这组进入完整分路、成功率、胜负关联与滚动趋势。兼容旧值 `annotated_00_00_to_14_59`。 |
| `partial` | 开头缺失、中途切屏或边界回合结局未录到。仅列已确认发生的事件。已观察的事件若结局未知，`kill_success`、`self_deaths` 可分别为空；`success_known` 和 `self_death_known` 给出各自可判定次数。未开始统计的部分录像可以省略事件列表。兼容旧的 `partial_recording*` 和带起止时间的部分标注。 |
| `short` | 确认游戏实际在 15 分钟前结束，已从开局检查至终局。单列短局中可见事件，兼容 `annotated_00_00_to_early_game_end`。 |
| `unknown` 或省略 | 没有前期录像或尚未标注该时间窗。补位只进入相应位置的战绩与英雄表现。 |

## 如何读结果

`ranked`、`scrim`、`unclassified` 是独立范围。重开或已判无效的局号列入 `remake_numbers`。每个范围的 `overall` 有 `records`、已确认胜负 `n`、`wins`、`losses`、`unknown` 和比例 `win_rate`。显示胜率时写成「胜场 / 已确认局数」；分母为零时显示「—」。`jungle.overall` 专看打野，`roles` 含所有实际位置。`champions` 先按位置和己方英雄分组，再在每组内展开 `matchups`；均值旁的 `n` 是实际有该时点观测的局数。

`early_ganks.coverage` 保留各组局号。完整窗口的 `lanes` 含各路尝试占比、事件成功率、`with_visit` 和 `without_visit` 两组战绩。一场游戏可以同时出现在上、中、下不同分路的「有介入」组；同一路在每场只计一次。统计只表述胜负关联。英雄选择、线权和早期优势都会影响路线及结果。

`sequence` 和 `jungle.sequence` 分别使用范围内所有已录局与打野局。未知胜负在折线图上留空、打断当前连胜连败。累计胜率在下一个已知结果处继续；`rolling5_win_rate` 只在该范围最近五局结果全已知时显示。`early_ganks.rolling5` 每个点取最近五场**完整窗口**打野的合计回合数，并列出所含局号。完整窗口内零介入是有效样本，五场合计零介入时比率留空。所有比率按 0–1 保存。

`summarize.py` 递归读取指定目录内名为 `match.json` 的文件；默认把 UTF-8 JSON 发往标准输出，传 `--output` 才写入指定汇总文件。需要给不同玩家独立建目录，避免顺序和统计混合。汇总只输出指标需要的字段；录像路径、逐局评语、玩家 ID、截图和链接可继续保留在私有记录。
