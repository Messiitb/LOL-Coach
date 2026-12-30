# 方案：BP 选人阶段 · 己方队友近期战绩（只读）

状态：**待用户确认**（本文只是方案，尚未改任何生产代码）

## 0. 目标与边界

进入英雄联盟选人（champ-select）后，在 BP 实时教练窗口里展示**己方 5 人**（含自己，标记“我”）的近期战绩摘要：
近 N 局胜负/胜率、段位、可用 KDA、常用英雄；每项都带统计口径；同一玩家本地缓存，支持手动刷新与过期刷新。

硬边界（全程遵守，方案里没有任何一项会越界）：

- 不实现自动 BP、自动选人、自动 ban/pick。
- 不做键鼠注入、进程注入、客户端修改、抓包注入或绕过反作弊。
- 只读：仅向本机 LCU 发 **GET**，只读取客户端当前允许公开的己方玩家信息。
- 不展示也不探测敌方；队友身份被隐藏/匿名时只显示“身份隐藏/不可用”，不猜、不查、不缓存。
- 不复制 HexCoach 的代码、资源或品牌；文案与视觉全部沿用本项目自己的设计语言。
- 所有 token 仅在本机内存（或后续可选的安全存储），不落日志、不上报、不硬编码、不发给外部服务器（官方 Riot API 适配器只有用户自己填入的 key，直连 Riot，不经过任何第三方）。
- 测试只用 fixture / mock，不连接真实账号、不连接真实 LCU。

不在本次范围：敌方战绩、跨账号/跨区查询、云端账号体系、自动拉队友进房间等。

## 1. 技术可行性 & 需要的本机客户端能力

项目现状（已读代码确认）：

- 桌面壳是 C# WebView2，前端是本机 `127.0.0.1:8768` 的 Node 服务（`server.mjs` 54 KB）加 `public/` 静态页；核心只读逻辑在 `src/lol-client-service.mjs`。
- 该服务已经会通过 LCU 连接信息读取本机客户端，并轮询 `lol-gameflow` 与 `/lol-champ-select/v1/session`；现已能拿到 `myTeam`、`localPlayerCellId`、锁人阶段与队友英雄/分路。
- `src/lol-client-service.mjs:3` 明确写过原则：仅向本机 LCU 发 GET；PUUID / summonerId 只留在服务端内存，不落盘；不把认证信息交给前端。本方案延续这条原则。
- 前端目前通过 `/api/state`（`server.mjs:229` 起的汇总）展示，BP 窗口渲染在 `public/app.mjs`（`renderBp*`）。

需要新增/确认的本机能力：

| 能力 | 来源 | 说明 |
| --- | --- | --- |
| BP 会话与己方名单 | 现有 `/lol-champ-select/v1/session` | 已具备；需要把“当前在 BP、己方 PUUID/名字可见性、时段”以只读快照形式交给新服务 |
| 队友身份/显示名 | 会话 `myTeam` 的客户端可见显示名（`gameName` 等） | 只对 `isSelf`/可见的己方玩家取；`nameVisibilityType=HIDDEN` 或匿名时不取不显 |
| 队友近期战绩 | 数据源适配器（见 §2） | 官方 Riot API 优先；LCU/SGP 仅作可替换的本地适配器 |
| 段位 | 同适配器 | 现服务只查自己的段位；队友段位需要额外数据源能力，拿不到时明确显示“段位不可用” |
| 缓存 | 本机进程内存 + 本地小文件 | 只存展示用聚合值，键用带盐哈希，不存原始 PUUID 与任何 token |
| 手动刷新 | 前端按钮 → 服务端 `POST` | 无副作用、无自动化，只是重新拉取只读数据 |

**可行性判断**：入口与只读身份信息已具备；真正的不确定项只有“队友战绩/段位从哪来”。因此数据源做成适配层，第一阶段先做能力验证与 mock，不把方案绑死在 LCU 或 SGP 上。

## 2. 架构与数据流

```
LCU (本机 127.0.0.1) ──只读GET──> LcuClient（现有）
                                   │ champ-select 快照 / 当前玩家
                                   v
       ┌──────────── BpAlliesService（新，服务端）────────────┐
       │ - 进入 BP 才启动；离开 BP 停止、清理会话态            │
       │ - 只对可见的己方玩家建任务（按 PUUID，仅内存）        │
       │ - 并发/限速/退避/熔断；汇总每人的状态与口径          │
       │ - 访问 Cache（见 §5）                                 │
       └───────┬───────────────────────────┬─────────────────┘
               v                           v
     RecentStatsProvider (接口)      CacheStore（内存+小文件）
       ├─ RiotApiProvider（官方，需用户 key，直连 Riot）
       ├─ LcuHistoryProvider（本机只读适配器）
       └─ MockProvider（测试/fixture）
                                   │
                                   v
      sanitize（去掉 PUUID/summonerId/token/原始错误）──> /api/state 的 bp.alliesRecent
                                                          + /api/bp/allies/refresh
```

数据流：

1. `lol-client-service` 轮询 LCU，产出只读快照：是否在 BP、`localPlayerCellId`、己方 5 个 `cellId`、分路、已选英雄、身份可见性、可展示显示名；服务端内存保留 `cellId → PUUID` 映射。
2. `BpAlliesService` 监听快照：
   - 非 BP：不启动、不轮询、不发任何上游请求；清空本会话内存态（映射、任务、进行中请求、隐藏标记）；返回 `inBp:false`。
   - 进入 BP：为可见的己方玩家生成/复用缓存键（带本地随机盐的 SHA-256，进程启动时生成，不落盘），按并发上限排队；隐藏/匿名玩家直接落 `visibility` 状态，不发请求。
   - 会话切换（新一局 BP）：以 LCU 会话 id/开始时间区分，清空上一局的“临时”状态，但保留玩家级缓存（TTL 内）。
3. 每个玩家独立完成/失败，互不阻塞；结果写回缓存，再以**脱敏后的聚合模型**进入 `/api/state`。
4. 前端 `/api/state` 拿到 `bp.alliesRecent` 渲染；点“刷新”发 `POST /api/bp/allies/refresh`（只带 `slot`，永不传 PUUID），服务端 202 受理后由下一次 `/api/state` 看到状态变化。
5. 离开 BP：下一次 `/api/state` 即没有该区块；前端隐藏页面并丢弃本地渲染态。

适配器接口（服务端内部，可替换）：

```js
// src/bp-allies/provider.mjs（示意）
export const PROVIDER_CAPABILITY = { recent: true, rank: true, champions: true, kda: true };
export function createProvider(name, { lcu, config }) // 'riot-api' | 'lcu' | 'mock'
// provider.getPlayerStats({ puuid, region, queuePriority, window, signal })
//   -> { recent, rank, champions, coverage, source, fetchedAt, errors: [{field, code}] }
// 统一抛错：UpstreamError(code, { retryAfterMs, httpStatus })；任何抛错都不含 token/puuid
```

两个候选适配器与取舍：

| 适配器 | 优点 | 风险 / 前提 |
| --- | --- | --- |
| `RiotApiProvider`（官方，**优先**） | 官方支持、数据有文档、稳定性最好 | 需要用户申请并配置 Riot API Key（本机安全存储/环境变量）；外部 HTTPS 请求；区域路由；开发者 Key 限流很紧（约 20 req/s、100 req/2min/应用）；match-v5 需按 PUUID → matchIds → 每场详情，**N+1** 请求，只能小批量；需要 Riot 开发者政策合规 |
| `LcuHistoryProvider`（本地只读，**可选兜底**） | 不出本机、无需 key、延迟低 | LCU 的 `lol-match-history` 是**非公开接口**，随补丁变化；按他人 PUUID 查询在很多客户端版本会 403/404 或只给部分数据；段位查询未必支持他人；稳定性不做承诺。必须先做能力验证（阶段 0） |
| `SGP` | 数据全 | **不做**：非公开、需要抽出客户端会话 token，违背“token 不外流/不绕可见性”的底线，风险收益不划算 |

结论：**默认不引入 SGP**。官方 Riot API 是正式路径；LCU 适配器保留为可开关的本机兜底，失败就明确降级为“不可用”，不伪造、不补猜。若两者都拿不到，UI 明确显示“数据源不可用”，功能仍然可用（只剩英雄/分路/位置这些 BP 自身信息）。

## 3. 接口设计（本机 HTTP，`127.0.0.1:8768` 同源）

约定：沿用现有 `{ ok: true, ... }` / `{ ok: false, error: { code, message } }` 风格；所有响应**不含** PUUID、summonerId、LCU token、Riot API key、原始上游 JSON、堆栈。

### 3.1 读取：随 `/api/state` 下发（主路径）

`GET /api/state` 新增 `bp.alliesRecent`（不在 BP 时该字段不出现或为 `null`）：

```json
{
  "ok": true,
  "bp": {
    "inBp": true,
    "sessionId": "opaque-session-id",
    "phase": "BAN_PICK",
    "updatedAt": 1798000000000,
    "alliesRecent": {
      "selfSlot": "slot-2",
      "provider": { "active": "riot-api", "degraded": false, "riskNotice": "非官方本机接口，可能随客户端版本变化" },
      "allies": [
        {
          "slot": "slot-1",
          "cellId": 1,
          "role": "TOP",
          "roleLabel": "上单",
          "championId": 516,
          "championName": "奥恩",
          "championIcon": "/assets/icons/516.png",
          "displayName": "玩家显示名",
          "isSelf": false,
          "visibility": "visible",
          "status": "ready",
          "recent": {
            "games": 10, "wins": 6, "losses": 4, "winRate": 0.6,
            "avgKills": 5.1, "avgDeaths": 4.2, "avgAssists": 7.8, "kda": 3.07
          },
          "rank": { "queue": "RANKED_SOLO_5x5", "tier": "GOLD", "division": "II", "leaguePoints": 40, "label": "黄金 II 40 LP" },
          "champions": [
            { "championId": 222, "name": "金克丝", "games": 4, "winRate": 0.75, "kda": 3.4 }
          ],
          "scope": {
            "window": 10, "windowLabel": "近 10 局",
            "queue": "ranked_solo_duo", "queueLabel": "单双排优先",
            "season": "current", "seasonLabel": "当前赛季",
            "coverage": { "gamesAvailable": 10, "gamesRequested": 10 }
          },
          "source": "riot-api",
          "fetchedAt": 1798000000000,
          "cache": { "hit": true, "stale": false, "expiresAt": 1798000600000 }
        },
        {
          "slot": "slot-3", "cellId": 3, "role": "JUNGLE", "roleLabel": "打野",
          "championId": 64, "championName": "李青", "championIcon": "/assets/icons/64.png",
          "displayName": null, "isSelf": false, "visibility": "hidden",
          "status": "hidden", "recent": null, "rank": null, "champions": [],
          "scope": null, "source": null, "fetchedAt": null, "cache": null
        }
      ]
    }
  }
}
```

字段说明：

- `slot`：会话内稳定的槽位 id（= `ally-<cellId>`），前端唯一可用的玩家句柄；**不出现** PUUID。
- `visibility`：`visible` / `hidden`（名字被隐藏）/ `anonymous`（匿名）/ `unavailable`（客户端未提供身份）。
- `status`：`loading`（排队/请求中）/ `ready` / `partial`（部分字段缺失）/ `empty`（查询成功但无对局）/ `hidden` / `unavailable`（源不覆盖或连续失败）/ `error`（可重试）。
- `scope`：**每项数据都带口径**：`windowLabel`（近 10 局…）、`queueLabel`（单双排优先，其次灵活/全部）、`seasonLabel`、`coverage`（实际可用局数/请求局数）。
- `recent`：无数据为 `null`；KDA 用 `(K+A)/max(D,1)` 并注明是“均值口径”。
- `rank`：与 `recent` 分开，缺了就是 `partial`，不拿别的数据顶替。
- `champions`：最多 3 个常用英雄，按局数/胜率排序，每项同样带 `games/winRate/kda`。
- `cache`：命中/过期状态与到期时间，便于 UI 标“缓存/已过期”。
- `source`：`riot-api` / `lcu` / `cache`（仅缓存时）——界面标注数据来源。

### 3.2 手动刷新：`POST /api/bp/allies/refresh`

请求：`{ "scope": "visible" }` 或 `{ "slot": "slot-3" }`。永不接受 PUUID/名字。

- 200：`{ "ok": true, "accepted": ["slot-1","slot-3"], "skipped": [{ "slot": "slot-4", "code": "HIDDEN_IDENTITY" }] }`（只受理未在途、未隐藏且不在冷却内的目标；随后通过 `/api/state` 看结果）。
- 400 `BAD_REQUEST`；409 `NOT_IN_BP`；409 `STALE_SESSION`（会话已切换）；429 `REFRESH_COOLDOWN`（带 `retryAfterMs`）；503 `PROVIDER_UNAVAILABLE`。

### 3.3 错误码

HTTP 层：`BAD_REQUEST`、`NOT_IN_BP`、`STALE_SESSION`、`REFRESH_COOLDOWN`、`PROVIDER_NOT_CONFIGURED`、`PROVIDER_UNAVAILABLE`、`INTERNAL`。

单玩家数据状态（每个玩家独立，`status` + `missing[]`）：

| 状态/码 | 含义 | 是否重试 |
| --- | --- | --- |
| `HIDDEN_IDENTITY` | 客户端隐藏了身份 | 否（不请求上游） |
| `ANONYMOUS_IDENTITY` | 匿名玩家 | 否 |
| `UPSTREAM_FORBIDDEN` | 上游按权限拒绝（如 LCU 403） | 否（本次 BP 内不重试，标 unavailable） |
| `UPSTREAM_NOT_FOUND` | 该玩家没有可查询数据 | 否（负缓存 5 分钟） |
| `UPSTREAM_RATE_LIMITED` | 429/限速 | 是（退避 ≥ `retryAfter`） |
| `UPSTREAM_TIMEOUT` / `UPSTREAM_ERROR` | 超时 / 5xx | 是（退避 + 熔断） |
| `PARSE_FAILED` | 返回结构不符 | 是（限 1 次），之后 `error` |
| `SOURCE_UNAVAILABLE` | 当前适配器不提供该字段（如 LCU 无段位） | 否 |
| `NO_DATA` | 查询成功但窗口内无对局 | 否（空缓存 10 分钟） |
| `CACHE_STALE` | 展示的是过期缓存，后台刷新中/失败 | 是（手动刷新） |

## 4. UI 状态设计（沿用当前 BP 窗口的浮窗设计语言）

位置：BP 窗口（280×720）内新增第 4 个页签 **“04 队友战绩”**；`对位分路` 里点己方头像/名字也可跳到该页（可选）。页面只读，风格沿用刚确认的浮窗语言（大圆角卡、内嵌小卡、胶囊标签、圆形头像、无衬线标题 + Palatino 数字）。

每行（5 名己方，自己带“我”标记）结构：

```
[分工]  [圆头像]  英雄名 / 显示名（隐藏则“身份隐藏”）
        近 10 局 6胜4负 · 胜率 60%        单双排优先
        KDA 3.07（均值）  黄金 II 40 LP
        常用：金克丝 4局 75% · 艾希 2局 50%
        来源：官方API · 5 分钟前更新        [刷新]
```

页面状态机（互斥）：

| 状态 | 触发 | 界面 |
| --- | --- | --- |
| 不在 BP | 离开 BP / 未选人 | 不渲染该页；若停留在该页则回到推荐 BP |
| 加载中 | 进入 BP，首个结果未回 | 5 行骨架屏 + “正在读取己方战绩…”（带口径提示） |
| 就绪 | 全部可见玩家 `ready` | 每行数据 + 口径小字 + 更新时间 + 全局“刷新” |
| 部分成功 | 某人 `partial`/`empty`/`unavailable`，其余就绪 | 缺的字段显示“段位不可用 / 暂无对局”；行内灰字说明，不清空整页 |
| 身份隐藏 | 某队友 `hidden`/`anonymous` | 该行只显示“身份隐藏 · 不可用”，无重试按钮、无缓存标记 |
| 失败 | 全部/单人 `error` | 行内“获取失败 · 重试”、全局“数据源暂不可用”提示条 |
| 刷新中 | 手动刷新受理 | 对应行按钮转圈/禁用；已显示旧值（stale 文案“正在更新…”） |
| 冷却中 | 刚刷新完 | 按钮 60 秒倒计时（或下一次可刷新时间） |
| 非官方接口提示 | 使用 LCU 适配器 | 页脚固定小字“本机只读接口，可能随客户端版本变化；仅展示客户端当前可见的己方玩家信息” |
| 无数据源配置 | 未配置官方 key 且 LCU 不可用 | 整页说明“未配置数据源”，给出只读解释；不出现报错堆栈 |

无障碍：每状态有文本（不只靠颜色）；`aria-live="polite"` 提示刷新结果；键盘可切换页签（沿用 01/02/03 现有键盘行为）。

## 5. 缓存、刷新、限流

- **键**：`HMAC-SHA256(localSalt, "allies-recent:" + puuid)`，`localSalt` 每次服务启动随机生成（不落盘）；缓存文件与内存键都只用摘要。
- **值**：仅展示字段（`recent/rank/champions/scope/source/fetchedAt/visibility`），不含 PUUID、名字（显示名从当前 BP 快照取，不缓存）、不含 token、不含原始上游 JSON。
- **位置**：内存 LRU（最多 64 人）+ 可选 `data/bp-allies-cache.json`（0600 权限、只含摘要与聚合值）；退出客户端/切换账号即清空文件（按账号指纹做盐时不算指纹落盘）。用户可在设置里关闭持久缓存（默认开启，阶段 3 再评估）。
- **TTL**：新鲜 10 分钟；过期后**先展示旧值并后台刷新**（stale-while-revalidate）；24 小时硬过期；空结果/负结果 5–10 分钟。
- **刷新时机**：仅在 BP 内且页面被查看时自动刷新过期项；手动刷新绕过 TTL 但受 60 秒/人冷却与全局限速；离开 BP 停止一切刷新，清会话态。
- **限流**：全局并发 ≤ 2，上游 ≤ 1 req/s；官方 API 额外遵守 `Retry-After` 并预留配额（个人 Key 按 100 req/2min 计，一局 BP 5 人 × 约 12 请求 ≈ 60 请求，需在阶段 3 做逐场详情批量与 6 人/局上限保护）；429/5xx 指数退避（2s/4s/8s，封顶 30s）；连续 3 次失败熔断 60s 并降级显示缓存；对同一玩家同时只允许一个在途请求。
- **清理**：离开 BP 清会话映射/隐藏标记/在途 AbortController；退出登录清空全部（含内存与文件）。

## 6. 隐私、合规与稳定性风险

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 非公开接口 | LCU/SGP 属 Riot 内部接口，未承诺兼容，补丁可能改字段/权限/失效 | 适配层可替换；LCU 适配器默认关闭或显式开关；任何 403/404 立即降级为“不可用”，不绕过、不重试探测；README 明示非官方与本机只读性质 |
| 官方 API 合规 | Riot API 需要开发者 Key 与政策合规；不能把 Key 打进客户端或仓库；有速率上限 | Key 由用户自备，仅存本机安全存储/环境变量，不写日志；直连 Riot，不经第三方；适配器默认不启用直至用户配置；遵守返回的限流 |
| 隐藏身份 | 要求不得绕过可见性 | 只有 `visibility=visible` 的己方才发查询；隐藏/匿名在 UI 与日志里都没有身份信息；请求体只接受 slot |
| 隐私/本地数据 | PUUID 是个人数据；缓存可能留存 | 键用启动随机盐摘要、值只存聚合；TTL 上限 24h；可一键清空；日志只记 `code/耗时/是否命中缓存`，不记 PUUID、显示名、token |
| 凭据 | LCU token / Riot Key / 认证头 | 只在本机内存（LCU token 沿用现有服务内存）；不发往外部（Riot Key 只发往 Riot 官方域）；不写日志、不进响应、不硬编码、不提交 |
| 反作弊 | 任何注入/抓包都会被判定违规 | 不注入、不改客户端、不抓包、不模拟输入；仅现有 HTTPS 风格的 LCU GET 与可选官方 HTTPS |
| 稳定性 | LCU 断连/重启；上游超时；BP 加载慢 | 玩家级独立状态与部分成功；超时 8s；熔断；离开 BP 即停；上游慢不阻塞 BP 推荐页 |
| 数据准确性 | 口径混用会误导 | 每个聚合随带 `scope`；`partial/empty` 分开展示；缺字段不猜测；KDA、胜率公式写在 UI 小字与 README |
| 账号切换 | 缓存串人 | 缓存键含账号上下文（LCU 当前账号变化即清空内存与文件缓存） |

## 7. 分阶段实施计划与验收标准

**阶段 0 · 数据源能力验证（只做调查与 fixture，不默认上线）**
- 先写 mock 与 fixture；在“需用户明确同意”的一次性本机探测里，只对**当前 BP 会话的己方玩家**测试官方 API（需 key）与 LCU 适配器是否可返回数据（只读、只打码统计，不落盘）。
- 产出：`docs/task-011-data-source-decision.md`（选哪种、覆盖哪些字段、限流）。
- 验收：未配置/未同意时零真实请求；结论文档化；mock 用例覆盖 hidden/anon/403/404/429/5xx/timeout/坏 JSON。

**阶段 1 · 服务端骨架（provider + LCU 适配器 + mock + 缓存 + 状态机）**
- 新增 `src/bp-allies/`（service、provider、cache、sanitize）与 fixture 测试；`/api/state` 输出 `bp.alliesRecent`（非 BP 不出现）；`POST /api/bp/allies/refresh`。
- 验收：`node --test` 全部通过；新增用例覆盖：进入/离开 BP 清理、hidden 不发请求、403→unavailable、429 退避、超时、缓存命中/过期/手动刷新、冷却、payload 无 puuid/token 的静态扫描；不改动现有 36 套测试行为（全量回归 36/36+新套件）。

**阶段 2 · 刷新、限流、降级与熔断**
- 验收：手动刷新 60s 冷却返回 429+retryAfterMs；上游限速/熔断按 §5 生效；离开 BP 后 5 秒内无任何上游请求（测试代理计数）；部分成功状态正确汇总。

**阶段 3 · 官方 Riot API 适配器（可选启用）**
- 用户在设置中填 Key（仅内存/本机安全存储）；区域路由；match-v5 小批量（每局最多拉 N 场，详情合并且缓存）；配额保护；无 Key 时自动回退/停用并显示“未配置数据源”。
- 验收：mock Riot HTTP 服务器测试全部字段与口径；Key 不出现在日志、响应、缓存文件（测试断言）；真实账号测试不在自动测试里。

**阶段 4 · BP 窗口 UI（第 4 页签“队友战绩”）**
- 按 §4 状态与 §3 字段实现；沿用当前预览稿视觉与深浅主题；空/隐藏/部分/失败/刷新中/冷却/无数据源状态都有对应渲染；280×720 不横向溢出。
- 验收：新增 UI 快照（每状态 × 深浅色）；无头浏览器截图校验；键盘/ARIA 检查；BP 离开即隐藏。

**阶段 5 · 硬化与文档**
- README 增补功能说明、数据来源与风险声明、口径与缓存说明；日志脱敏审计；回归全量跑（含新套件）；版本号按现有约定处理。
- 验收：全量测试通过；日志样例不含任何身份/凭据；本方案文档更新为已实现状态。

## 8. 需要您确认的决策点

1. **数据源**：是否接受“默认只启用官方 Riot API（需要您自己准备 API Key 并同意对外只读请求）”，LCU 本地接口仅作可开关的兜底？还是先只做 LCU 本地只读版（不保证能拿到队友数据，拿不到就显示不可用）？
2. **UI 位置**：新增第 4 页签“队友战绩”（280×720 不变）是否可接受？还是希望塞进“对位分路”里？
3. **统计口径**：近 10 局、单双排优先（无该模式时回退灵活/全部）、当前赛季、KDA 用均值 `(K+A)/max(D,1)`、最多 3 个常用英雄——是否 OK？N 要不要做成设置项？
4. **缓存**：TTL 10 分钟 + 过期后台刷新 + 手动刷新冷却 60 秒；仅本机小文件持久化（摘要键、可关闭）——是否 OK？
5. **启用时机**：进入 BP 自动加载（只读），离开停止清理；上线需要重启 8768 服务以加载新代码（不会动桌面 exe 与 2.18.0 版本号）。可在确认方案后安排。
