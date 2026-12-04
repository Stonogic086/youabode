# 筑由（youabode）适配指南

> **目标读者**：为宿主机器人项目接入 `youabode` 的 Coding Agent（按 **DeepSeek V4.1 Flash** 级模型设计）与维护者。
> **核心架构**：以本地单进程 **Node Sidecar** 运行（自带 WebUI 与 `/v1/*` 接口），宿主的 QQ 凭证、白名单、会话路由与发送器**永远留在宿主**。
> **执行原则**：先只读体检再动手；先交付无状态快照（L0），再逐项开 L1；**无证据的能力一律标 `C` 并降级，严禁瞎猜 API 或自造跨轮状态机。**

---

## 一、能力分级与暴露切面

| 档位 | 包含端点 | 交付效果 | 适用范围 |
|---|---|---|---|
| **L0（零侵入闭环）** | `GET /v1/meta`<br>`POST /v1/context`（`snapshot`） | 完整 WebUI 编辑器/实况；AI 实时感知户型、位置/活动/睡眠/作息备注、近期动态时间窗（12h/8 条）、装修变化黏性提醒（3 轮/30 分钟）与热聊作息顺延 | **所有宿主 0 改源码直通**（仅需 1 个发模前注入钩子） |
| **L1-Cmd**（独立） | `POST /v1/ingress` | `/状态` **0 模型调用**直出确定性文案（不做 `/房屋` 看图，不做 `house_status` 工具兜底） | AstrBot/MaiBot 纯外挂；DSH 桥**征得同意后**最小改桥 |
| **L1-Move**（独立） | `POST /v1/move` | AI 聊天中自主换房/换落脚点/换活动（服务端跨重启幂等） | 主流平台纯外挂均可开 |
| **L1-Delta**（独立） | `POST /v1/complete` + `delta` | 精准不重不漏的增量 `[事件]` 游标与单次装修 diff（依赖已持久化回执） | 仅宿主能证明“回复已持久化”且需精准游标时开启；否则直接走 L0 `snapshot` 闭环 |
| **L2（深度融合）** | 同仓 ESM 内核库（非首接） | 真·睡眠免打扰代收补发、`/强制唤醒`、`/new` 历史截断重锚 | 默认**不交 Flash 实施**；仅重度 TS/DSH 自研宿主选用 |
| **op-Assets**（独立非必选） | `GET /v1/assets/{id}` | 按需**调用插件内图片**（独立并列于 L 系列） | 仅宿主支持原生图片字节发送且确实需要调用插件内图片时选开 |

### 硬红线（停手线）
1. **非 DSH 平台（AstrBot / MaiBot / 通用框架）**：严格 **0 改动宿主核心源码**。每项能力 ≤ 60 行胶水；全插件手写 ≤ 2 文件、≤ 150 行（不含 manifest）；禁自建跨轮异步状态机或消息重放队列。超线即标 `C` 降级。
2. **DSH 系桥插件（`@xmanrui/dsh-im` / `luyanci/dsh-im` 等）**：
   - 默认 **0 改源码**完成 **L0 + L1-Move**（纯 DSH 插件）。
   - 若需 **L1-Cmd（`/状态` 0 模型拦截）**，**必须先征求用户同意是否改桥源码**；同意后仅在指定桥接文件打约 15 行最小补丁调 `POST /v1/ingress`，不得把 `HouseCore` 硬嵌进 `.mjs`。
3. **用户数据隔离**：Sidecar 数据目录（`--data-dir` / `HOUSE_DATA_DIR`）必须在**代码仓库之外**（默认 `~/.youabode/data` 或容器挂卷 `/data`），严禁将图纸、作息、账本、Token 或 `.env` 提交进 git。
4. **协议锁死与薄适配原则**：`youabode` 已发布的 `/v1/*` 通用协议接口在 `apiMajor: 1` 内**锁死不可删改**（仅允许向后兼容地新增端点、可选字段或能力位，并通过 `/v1/meta` 协商）；各平台适配以独立**平台特有胶水**为主，严禁为单一平台分叉或魔改 `youabode` 本体。

---

## 二、前置体检表（动手前先只读填完）

只读扫描用户项目并按证据打分：**A**=已装版本有公开扩展点且时机/会话键明确；**B**=≤60 行薄适配无跨轮状态；**C**=无公开时机/靠私有属性/缺版本证据/触红线 → **直接降级**。

```text
宿主与版本/SHA = __   QQ/IM适配器 = __   DSH系桥 = 是/否   获准改桥(仅DSH) = 是/否/不适用
Sidecar地址与API Major = __   禁用/卸载路径 = __

能力项                       A/B/C  已核实源码路径/官方符号     备注/反例
1. Sidecar连通与独立dataDir  _      _______________________     端口/容器网络
2. 稳定scope/ACL/群私隔离    _      _______________________     区分群与私聊
3. 发模前单次上下文注入(L0)  _      _______________________     不污染旁路任务
4. 命令拦截并阻断LLM(Cmd)    _      _______________________     群@判定/前缀冲突
5. 工具注册与真实turnId(Move)_      _______________________     无turnId标C
6. 持久化终态回执(Delta)     _      _______________________     仅发送成功不算A
7. 调用插件内图片(op-Assets)   _      _______________________     独立非必选；无则关

最终目标：L0(必填) + 启用L1 = []   op-系列 = []   放弃项 = []   手写文件(≤2) = []
```

> **判级铁律**：第 1~3 项为 A/B 即可完成 **L0**；第 4~6 项各自独立、第 7 项（`op-` 档）独立并列且非必选，缺哪项关哪项，**绝不为凑功能改坏宿主**。

---

## 三、Sidecar `/v1/*` 接口契约速查

- **鉴权**：全部 `/v1/*` 带 `Authorization: Bearer $HOUSE_TOKEN`（与 WebUI Cookie 隔离；禁拼 URL query，禁打日志）。
- **超时与降级**：本地调用设 **500 ms 超时**。不可达/超时时，**普通聊天原样放行**；命中 `/状态` 仅回复 `房屋服务暂不可用` 并终止事件。
- **会话键 `scope`**：宿主派生不透明字符串，区分机器人/人格/群或私聊/会话世代（如 `botA:pX:group:42:c3`）。**群私不得共享 `scope`**。

### 3.1 L0 必接端点
1. **`GET /v1/meta`**（初始化调一次）：返回 `{ apiMajor:1, ready:true, published:true, features:{cmd,move,delta,assets}, commands:[{name:"/状态",kind:"status"}], toolSchema?:{...}, snapshotDefaults?:{recentWindowHours:12,maxRecentEvents:8,remodelStickyTurns:3,remodelStickyMinutes:30} }`。`published:false` 表示 WebUI 尚未发布图纸（正常状态）。**向后兼容约定**：适配器仅在 `meta.snapshotDefaults` 为对象时，才向 `/v1/context` 下发可选 `snapshot` 参数，避免连旧版 Sidecar 时被 `z.strictObject` 拒收。
2. **`POST /v1/context`**（确定调用 LLM 前调一次）：
   - 请求：`{"scope":"...","turnId":"r18","mode":"snapshot","layout":"split"}`；可按需附带 `snapshot:{"recentWindowHours":12,"maxRecentEvents":8,"remodelStickyTurns":3,"remodelStickyMinutes":30,"touchActivity":true}`（`recentWindowHours` 0–24、`maxRecentEvents` 0–20、`remodelStickyTurns` 0–10、`remodelStickyMinutes` 0–1440；设 `0` 禁用对应项；`delta` 模式下传 `snapshot` 返 `400`）。单文本槽宿主（如 MaiBot Replyer）传 `"layout":"singleTurn"`，服务端预合并进 `turnBlock`（`systemBlock` 为 `""`），**插件禁改写文案**。
   - 响应：`{"systemBlock":"【你住在这样一间房子里】...","systemRev":"s7","turnBlock":"[当前状态] ...","images":[]}`。
   - 语义：`snapshot` 无需 `ack`，也不建 `delta` 账本；默认（`touchActivity !== false`）刷新热聊顺延计时，并输出滑动窗口 `[事件]` 与按 `scope` 黏性保持（3 轮或 30 分钟先到者止、同 `turnId` 重试不扣轮次）的装修 Diff；设 `touchActivity: false` 时纯内存只读投影且不落盘。未开 `L1-Move` 自动剔除移动提示；未发布图纸返回空串，跳过注入。

### 3.2 L1 独立增强端点（按需选接）
3. **`POST /v1/ingress`**（**L1-Cmd**）：宿主先完成自发过滤、ACL 与群 `@` 检查，请求 `{"scope":"...","eventId":"m17","text":"/状态","shape":"addressedPlain","addressed":true}`（`shape`: `plain` 私聊纯文本 / `addressedPlain` 群恰 `@本Bot` 纯文本 / `other` 含引用图音混排）。响应 `decision` 为 `reply` 时原路发 `replyText` 并**立即阻断 LLM**；`suppress` 静默阻断；`pass` 原样放行。
4. **`POST /v1/move`**（**L1-Move**）：只把 `meta.toolSchema` 暴露给模型；`scope/turnId/callId` 由宿主可信上下文注入。请求 `{"scope":"...","turnId":"r18","callId":"c1","args":{"room":"客厅","anchor":"沙发","activity":"看电视"}}` → 返回 `{"ok":true,"moveType":"room_change","feedbackText":"..."}` 直接回传模型（跨重启幂等，同 `callId` 改参返 `409`）。
5. **`POST /v1/complete`**（**L1-Delta**）：仅 `mode:"delta"` 返回了 `receipt` 且宿主确认回复**已持久化**时调用：`{"scope":"...","turnId":"r18","receipt":"...","completedAt":"2026-12-03T12:00:00.000Z"}` → `{"applied":true}`。中断/超时/仅发送成功均**不可**调用。

### 3.3 `op-` 独立非必选端点（并列于 L 系列）
6. **`GET /v1/assets/{id}`**（**`op-Assets`**）：携 Bearer 调用插件内图片字节交给宿主原生图片接口；**禁发带鉴权 URL 到聊天或外部服务**。

---

## 四、原子化接线步骤与自检（Smoke Test）

严格按顺序执行，**每步验过再进下一步**：

| 步骤 | 只做这一件事 | 必过断言 / 失败回退 |
|---|---|---|
| **Step 0** | 只读定位发模前注入点与 `scope`；记录普通聊天基线。 | 说清发模代码位置与群私唯一键；说不清立即停手问人。 |
| **Step 1** | 启动**唯一** Sidecar（独立 `--data-dir` + `--token`），在 WebUI 发布默认户型。 | 无 token `/v1/meta` 返 `401`；带 token 返 `ready:true,published:true`；重启后图纸仍在。 |
| **Step 2 (L0)** | 接 `POST /v1/context(snapshot)`：分槽把 `systemBlock` 追加进 system（不清原人设）、`turnBlock` 放本轮临时槽；单槽用 `singleTurn`（若支持选项可按 `meta.snapshotDefaults` 传入时间窗）。 | 最终发模每轮仅 1 份状态、不写进永久历史、含近期动态/装修变化、热聊可顺延作息、群私不互泄、停 Sidecar 聊天不报错。**至此完成 L0。** |
| **Step 3 (L1)** | 每次**只开一项** L1：L1-Cmd 接 `/v1/ingress` 并阻断 LLM；L1-Move 注册单移动工具并注入真实 `scope/turnId/callId`。 | Cmd：私聊 `/状态` 与群 `@Bot /状态` 各回 1 条且 LLM `+0`，`@他人`/含引用/重放不误触；Move：可移动并返回 `feedbackText`，同 `callId` 重放不二次移动。不达标撤回该项保 L0。 |
| **Step 4 (交付)** | 向用户汇报：宿主版本、新增/改动文件（≤2）、实测证据、回退方法，并**按第七节把已启用/放弃项翻译成人话**。 | 禁用插件后原人设与命令完全恢复；不得清空用户聊天记录或删 `dataDir`。 |

```sh
curl --fail-with-body --max-time 2 -H "Authorization: Bearer $HOUSE_TOKEN" "$HOUSE_URL/v1/meta"
curl --fail-with-body --max-time 2 -H "Authorization: Bearer $HOUSE_TOKEN" -H 'Content-Type: application/json' \
  -d '{"scope":"smoke:g:A:c1","turnId":"smoke-1","mode":"snapshot"}' "$HOUSE_URL/v1/context"
```

- **DO**：复用宿主原生 ACL/去重/发图；每项测 1 正例 + 1 反例；卸载钩子清理 HTTP client。
- **DON'T**：覆盖原人设；把 `/v1/ingress` 文案丢给 LLM 润色；伪造 `complete`；未实测写“已验证”；提交 `dataDir` 或密钥。

---

## 五、故障排查速查

| 故障现象 | 最快排查证据 | 修复或降级 |
|---|---|---|
| `/api/house/state` 正常，`/v1/meta` 404 | `curl -i "$HOUSE_URL/v1/meta"` | 跑的是旧控制台进程，换含 `/v1` 的 `youabode` 发行版 |
| 连接拒绝 / `401` / `403` | 查容器网络（跨容器 `127.0.0.1` 指自身）与 Bearer | 修内网地址与 Token；**禁**关鉴权或暴露公网 |
| 不知道在哪 / 每轮叠长文本 | 打印脱敏发模 messages 查 `turnBlock` 位置条数 | 改本轮临时槽；单槽改 `layout:"singleTurn"` |
| `/状态` 触发 LLM 或回两次 | 对照同 `eventId` 日志与 LLM 计数 | 确认调平台阻断方法且无前缀冲突；无阻断权关 Cmd |
| 移动工具无效或报错 | 查 `meta.features.move`、工具白名单与 `turnId/callId` | 补可信 `turnId` 或关 Move（作息仍自动走动） |
| 装修 diff 丢失 / 不顺延 | 查是否误把“发送成功”当“已持久化”提前 ack，或检查 `remodelStickyTurns` / 窗口参数 | 非持久化宿主立即关 Delta 走 `snapshot` 闭环（默认带 3 轮/30 分钟黏性提醒与热聊顺延） |

---

## 六、四大主流项目专项适配卡

### 卡 A：AstrBot（已实测 `v4.29.1` + `qq_official`；基线 `v4.30.2` + OneBot v11）
- **推荐**：**L0 + L1-Cmd + L1-Move**（纯 Star 插件，**0 改宿主**；`op-Assets` 独立非必选）。
- **接法**：L0 用 `@filter.on_llm_request()` 追 `systemBlock` 到 `req.system_prompt`，`turnBlock` 包装 `TextPart(text=turnBlock).mark_as_temp()` 放 `req.extra_user_content_parts`，并按 `meta.snapshotDefaults` 兼容透传可配 `snapshot_recent_window_hours`（默认 12）/ `snapshot_max_recent_events`（默认 8）即享完整 `snapshot` 闭环（近期动态、3 轮/30 分钟装修黏性提醒、热聊顺延）；L1-Cmd 基于 `event.get_messages()` 原始消息段判 `shape`/`@本Bot` 与精确 `/状态`（不受 `wake_prefix: ["/"]` 剥离影响），收到 `reply` 先 `yield event.plain_result(...)` 再 `event.stop_event()`；L1-Move 用 `FunctionTool`（核对 persona 工具白名单）。
- **避坑**：① 若 `cmd_config.json` 启用 `plugin_set` 白名单，须把插件名加入其中（或设为 `["*"]`），否则框架跳过所有事件与发模钩子；② `qq_official` C2C 私聊会前置合成 `@qq_official` 段，判 `shape` 须忽略该段而对 `Reply`/`Image` 等仍判 `other`；③ `after_message_sent`/`on_llm_response` 非持久化证明，**不开 Delta**；④ `unified_msg_origin` 隔离模式群尾段可能含用户 ID，构造 `scope` 明确分群私；清理写 `terminate()`，禁同时定义 `__del__`。

### 卡 B：MaiBot（`v1.4.9` + `maibot-plugin-sdk v2.23.0`）
- **推荐**：**L0 + L1-Cmd**（纯插件 `_manifest.json` + `plugin.py` 继承 `MaiBotPlugin`，**0 改宿主**；按需加 Move）。
- **警示**：**勿照搬旧 `0.12.3` 的 `BasePlugin/BaseAction/BaseCommand/PFC`！** `v1.4.9` 已全面迁至 **MaiSaka + Runner RPC**，用 `@Command`、`@Tool`、`@HookHandler`。
- **接法**：L0 在 `maisaka.replyer.before_request` 用 `snapshot + singleTurn`，**保留原 `extra_prompt` 追加** `turnBlock`；L1-Cmd 用 `@Command` 首尾锚定正则，命中发回后返回非零 `intercept_message_level` 阻断；L1-Move 用 `@Tool` 并在 `maisaka.planner.before_request` 补位置。
- **避坑**：尊重群聊静默机制，禁强行 `proactive.trigger`；`planner.before_request` 的 `allow_abort=False` 不可做 DND 拦截；`send_service.after_send` 非持久化证明，不开 Delta。

### 卡 C：DSH + `@xmanrui/dsh-im`（`5.10.0`，QQ 官方 Bot）
- **推荐**：默认 **L0 + L1-Move（0 改源码）**；需 **L1-Cmd** 须**先征得用户同意**再最小改桥。
- **路线 1（默认）**：DSH scoped 插件用 `systemPrompt.section` + `context` + `ctx.tools.register`（仅绑定目标 QQ 会话，**不做** `house_status` 工具兜底）。
- **路线 2（同意后最小改桥）**：`QqController` 无 `consumeInbound/replyChecked` 且 `/status` 早退；在 `src/channels/qq/qq-bridge.mjs` 内置命令早退处（`askInWorkspaceSession` 前）加约 15 行 `fetch("$HOUSE_URL/v1/ingress")`，收 `reply` 原生回复返回（仍走 HTTP，不嵌 `HouseCore`）。注意官方 Bot OpenID 与主动推送限制。

### 卡 D：DSH + `luyanci/dsh-im`（OneBot v11 分支）
- **推荐**：默认 **L0 + L1-Move（0 改源码）**；需 **L1-Cmd** 先征得同意再最小改桥。
- **路线 1（默认）**：同卡 C，DSH scoped 插件挂载三项。
- **路线 2（同意后最小改桥）**：`OneBotController` 同样无外部命令钩子；在 `src/channels/shared/text-harness-bridge.mjs` 内置命令分发处（已备齐纯文本、`@`、引用/图判定、ACL 与 `this.#bot.sendText`）加约 15 行 `fetch("$HOUSE_URL/v1/ingress")`，收 `reply` 调 `this.#bot.sendText(...)` 后直接 `return`（0 模型调用）。*重度 L2 可改用 `youabode` ESM `HouseCore` 入口。*

---

## 七、接口术语转换（向用户汇报结果必读）

体检确认或接线交付时，**禁止只甩 `L0/L1-Delta/snapshot/singleTurn` 等技术黑话**，必须按下面映射把结果翻译成用户一眼懂的**「能怎么交互 + bot 看到的文案效果差异」**：

| 技术状态 / 降级项 | 转换为用户听得懂的话（限定：可交互项 + bot 看到的文案效果） |
|---|---|
| **仅启用 L0（`snapshot`）** | 网页装修、改 24 小时作息、聊天时 bot 知道自己在哪间房/有哪些家具/在做什么/作息备注和是否在睡觉；同时会自动看到**近期动态**（默认 12 小时内最多 8 条）、装修后的**改动提醒**（默认保留 3 轮或 30 分钟），而且聊得正热时到点切换作息也会自动往后顺延。 |
| **启用 `layout:"singleTurn"`（单槽合并）** | 因当前平台没有独立的系统提示词槽位，bot 每轮只看到**精简版房屋概览 + 当前状态**，看不到完整的逐房详细说明（但不影响日常感知当前房间与家具）。 |
| **未启用 L1-Cmd（`/v1/ingress` 标 C）** | 聊天里的 **`/状态` 命令不能用**；发了要么没反应，要么会被当成普通聊天交给大模型回复，既花 Token 也可能把正在睡觉的 bot 吵醒。 |
| **未启用 L1-Move（`/v1/move` 标 C）** | **bot 聊天时没法自己主动换房间或换位置干活**，只能跟着 24 小时作息表按点自动切换；bot 看到的文案里也不会出现移动工具提示，不会瞎说自己要搬过去。 |
| **未启用 L1-Delta（`/v1/complete` 未开，走 `snapshot`）** | 近期动态、装修改动提醒和热聊顺延都**已由 `snapshot` 闭环自动提供**，日常聊天的体感差别很小；唯一区别在于它按**时间窗 + 黏性轮次/时长**回看，不像 `delta` 那样能精准记录“某条消息有没有永久存进聊天记录”，所以：① 如果超过 12 小时（或设定的时间窗）没说话，更早之前的活动流水不会一直攒着补发；② 装修改动提醒超出 3 轮或 30 分钟后会自动停播，不会永久写进历史对话里。 |
| **未启用 op-Assets（`/v1/assets/{id}` 未接或标 C）** | 无法在宿主侧自动**调用插件内图片**，仅走纯文字交互（属于独立非必选能力，不影响正常空间感知与网页端导出平面图）。 |
| **未接入 L2（未深度嵌入 `HouseCore`）** | ① **在作息里开了「免打扰」也不会有实际拦截反应**（睡觉期间发消息 bot 仍会立刻回，不会暂存等醒后再看，但文案里 bot 仍知道自己在睡觉）；<br>② **`/强制唤醒` 命令不能用**；<br>③ 开新对话（`/new`）或聊天太长，上下文被截断/压缩时，不会触发专门空间和事件记忆补全，bot可能会忘了曾经的一些活动事件和房屋感知。 |
