# 筑由（youabode）适配指南

> **目标读者**：为宿主机器人项目接入 `youabode` 的 Coding Agent（按 **DeepSeek V4.1 Flash** 级模型设计）与维护者。
> **核心架构**：以本地单进程 **Node Sidecar** 运行（自带 WebUI 与 `/v1/*` 接口），宿主的 QQ 凭证、白名单、会话路由与发送器**永远留在宿主**。
> **执行原则**：先只读体检再动手；先交付无状态快照（L0），再逐项开 L1；**无证据的能力一律标 `C` 并降级，严禁瞎猜 API 或自造跨轮状态机。**

---

## 一、能力分级与暴露切面

| 档位 | 包含端点 | 交付效果 | 适用范围 |
|---|---|---|---|
| **L0（零侵入闭环）** | `GET /v1/meta`<br>`POST /v1/context`（默认 `snapshot`；持久化宿主可选 `delta` + `POST /v1/complete`） | 完整 WebUI 编辑器/实况；AI 实时感知户型、位置/活动/睡眠/作息备注、近期动态时间窗（12h/8 条）、装修变化黏性提醒（3 轮/30 分钟）与热聊作息顺延（`delta` 提供精确游标与单次 diff） | **所有宿主 0 改源码直通**（仅需 1 个发模前注入钩子；开 `delta` 须能证明回复已持久化） |
| **L1-Cmd**（独立） | `POST /v1/ingress` | `/状态` **0 模型调用**直出确定性文案（不做 `/房屋` 看图，不做 `house_status` 工具兜底） | AstrBot/MaiBot 纯外挂；DSH 桥**征得同意后**最小改桥 |
| **L1-Move**（独立） | `POST /v1/move` | AI 聊天中自主换房/换落脚点/换活动（服务端跨重启幂等） | 主流平台纯外挂均可开 |
| **L2（深度融合）** | [可选 L2 HTTP](./docs/house-v1-l2.md) 或同仓 ESM 内核 | 睡眠免打扰代收补发、`/强制唤醒`、`/new` 重锚；通过 L0+L1+L2 即完成“核心全能力适配” | 优先用已验证适配器；新平台须单独验证宿主能力 |
| **可选扩展**（扁平标签） | `mountHouseConsole`（`面板嵌入`）等通用可选切面 | 宿主后台内嵌筑由控制台等依赖特定宿主形态的加分体验；缺失不扣核心分、不做二级分级 | 按需选接；无对应正式功能的预留接口（如 `GET /v1/assets/{id}`）不计入核心评级 |

### 硬红线（停手线）
1. **非 DSH 平台**：严格 **0 改动宿主核心源码**。按本文从零快速接线时，每项 ≤ 60 行、全插件 ≤ 2 文件 / 150 行（不含 manifest），超出标 `C`。新接 L2 时复用 Sidecar 代收，禁自建状态机或重放队列。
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
3. 发模前单次上下文注入(L0: snapshot/delta) _ ___________________ 默认snapshot；能证持久化才开delta
4. 命令拦截并阻断LLM(Cmd)    _      _______________________     群@判定/前缀冲突
5. 工具注册与真实turnId(Move)_      _______________________     无turnId标C
6. 可选扩展(如面板嵌入)       _      _______________________     独立非必选；无则留空

最终目标：L0(必填，mode=snapshot|delta) + 启用L1 = []   可选扩展 = []   放弃项 = []   手写文件(≤2) = []
```

> **判级铁律**：第 1~3 项为 A/B 即完成 **L0**（默认 `snapshot`，仅能证明回复已持久化时可选 `delta`）；第 4~5 项各自独立、第 6 项（可选扩展）扁平非必选，缺哪项关哪项，**绝不为凑功能改坏宿主**。

---

## 三、Sidecar `/v1/*` 接口契约速查

- **鉴权**：全部 `/v1/*` 带 `Authorization: Bearer $HOUSE_TOKEN`（与 WebUI Cookie 隔离；禁拼 URL query，禁打日志）。
- **超时与降级**：本地调用设 **500 ms 超时**。不可达/超时时，**普通聊天原样放行**；命中 `/状态` 仅回复 `房屋服务暂不可用` 并终止事件。
- **会话键 `scope`**：宿主派生不透明字符串，区分机器人/人格/群或私聊/会话世代（如 `botA:pX:group:42:c3`）。**群私不得共享 `scope`**。

### 3.1 L0 必接端点
1. **`GET /v1/meta`**（初始化调一次）：返回 `apiMajor`、`ready`、`published`、`features`、`commands` 和可选的 `toolSchema`、`snapshotDefaults`（开 `l2` 时同步返回 `l2Options: { claimLimit: true }`）。`commands` 动态反映用户在控制台「设置 → 通用」配置的命令别名（开 `cmd` 含 `kind:"status"`，开 `l2` 含 `kind:"force_wake"`），宿主应优先按 `kind` 读取生效命令名而非写死字符串。`published:false` 表示 WebUI 尚未发布图纸。仅当 `snapshotDefaults` 为对象时，才向 `/v1/context` 下发可选 `snapshot` 参数，兼容旧版 Sidecar。
2. **`POST /v1/context`**（确定调用 LLM 前调一次）：
   - 请求：`{"scope":"...","turnId":"r18","mode":"snapshot","layout":"split"}`；可按需附带 `snapshot:{"recentWindowHours":12,"maxRecentEvents":8,"remodelStickyTurns":3,"remodelStickyMinutes":30,"touchActivity":true}`（`recentWindowHours` 0–24、`maxRecentEvents` 0–20、`remodelStickyTurns` 0–10、`remodelStickyMinutes` 0–1440；设 `0` 禁用对应项；`delta` 模式下传 `snapshot` 返 `400`）。单文本槽宿主（如 MaiBot Replyer）传 `"layout":"singleTurn"`，服务端预合并进 `turnBlock`（`systemBlock` 为 `""`），**插件禁改写文案**。
   - 响应：`{"systemBlock":"【你住在这样一间房子里】...","systemRev":"s7","turnBlock":"[当前状态] ...","images":[]}`。
   - 语义：`snapshot` 无需 `ack`，也不建 `delta` 账本；默认（`touchActivity !== false`）刷新热聊顺延计时，并输出滑动窗口 `[事件]` 与按 `scope` 黏性保持（3 轮或 30 分钟先到者止、同 `turnId` 重试不扣轮次）的装修 Diff；设 `touchActivity: false` 时纯内存只读投影且不落盘。未开 `L1-Move` 自动剔除移动提示；未发布图纸返回空串，跳过注入。
3. **`POST /v1/complete`**（**L0-Delta 可选回执**）：仅 `mode:"delta"` 返回了 `receipt` 且宿主确认回复**已持久化**时调用：`{"scope":"...","turnId":"r18","receipt":"...","completedAt":"2026-12-03T12:00:00.000Z"}` → `{"applied":true}`。中断/超时/仅发送成功均**不可**调用。

### 3.2 L1 独立增强端点（按需选接）
4. **`POST /v1/ingress`**（**L1-Cmd**）：宿主先完成自发过滤、ACL 与群 `@` 检查，请求 `{"scope":"...","eventId":"m17","text":"/状态","shape":"addressedPlain","addressed":true}`（`shape`: `plain` 私聊纯文本 / `addressedPlain` 群恰 `@本Bot` 纯文本 / `other` 含引用图音混排）。响应 `decision` 为 `reply` 时原路发 `replyText` 并**立即阻断 LLM**；`suppress` 静默阻断；`pass` 原样放行。
5. **`POST /v1/move`**（**L1-Move**）：只把 `meta.toolSchema` 暴露给模型；`scope/turnId/callId` 由宿主可信上下文注入。请求 `{"scope":"...","turnId":"r18","callId":"c1","args":{"room":"客厅","anchor":"沙发","activity":"看电视"}}` → 返回 `{"ok":true,"moveType":"room_change","feedbackText":"..."}` 直接回传模型（跨重启幂等，同 `callId` 改参返 `409`）。

### 3.3 可选扩展与预留切面
6. **面板嵌入**（可选扩展）：`house-web/app.js` 导出 `mountHouseConsole(container, transport)`，支持带管理后台的宿主按需挂载筑由控制台（传入代理 `fetch` 与 `eventSource`）。作为推荐可观测性实践，宿主还可传入可选的 `transport.adapterLogs` 将脱敏后的 `[adapter/*]` 内存日志与主仓 `[core/*]` 日志混编进「设置 → 日志」视窗及一键导出 `.log` 文件（不单列矩阵扩展标签；主仓离线时仍可降级导出适配层日志）：`fetchRecent()` 返回 `{ adapterName, adapterVersion, hostMode: 'managed' | 'external', entries }`，可选 `subscribe(onEntry)` 返回取消订阅函数，每条记录结构为 `{ ts, level, source: 'adapter', module, msg, req?, scope?, meta? }`（`meta` 仅允许 `string | number | boolean` 脱敏标量）。托管 Sidecar CLI 会将 `info`/`debug` 单行 JSONL 写到 `stdout`、`warn`/`error` 写到 `stderr`，宿主可直接采集 `stderr` 并入适配层日志环，便于主仓启动失败时定位原因；同时建议胶水层统一写宿主原生日志器并打印响应头 `X-Request-Id` 与错误码，方便一秒区分主仓与适配层故障。
7. **`GET /v1/assets/{id}`**（协议预留切面）：暂未对应正式产品功能，不计入核心评级；若启用 `assets`，须携 Bearer 获取图片字节交给宿主原生图片接口，**禁发带鉴权 URL 到聊天或外部服务**。

### 3.4 L2 独立接线

仅在 `features.l2: true` 时接入[代收与重锚协议](./docs/house-v1-l2.md)。宿主须验证发模前能阻断、能触发原生模型回复、能确认平台受理，以及能观察原生会话切换。唤醒与补发轮建议先以 `snapshot.touchActivity: false` 读取只读屋况，待确认投递后交由 `settle(delivered)` 刷新热聊时间；`reanchor` 会同步清理旧代次待补发与快照装修提醒状态。主动推送失败时，等下一条来信再补。宿主注入模型的文案须对齐原生接入，接口返回的文案原样透传。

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
| 偶发异常 / 难区分主仓还是胶水问题 | 在控制台「设置 → 日志」开启 30 分钟详细追踪并一键导出 `.log`（≤ 1.8 MiB），对照同一 `req=` 号 | `[core/*]` 5xx/存储报错归主仓；`[adapter/*]` 超时/4xx/平台发送报错归适配层或宿主；启动崩溃看宿主日志 `[youabode.*]` |

---

## 六、四大主流项目专项适配卡

### 卡 A：AstrBot（`v4.29.1` + `qq_official` 实测）
- **推荐**：使用独立 Star 插件接入 **L0 + L1-Cmd + L1-Move + L2 + `面板嵌入`**，宿主源码零改动；既支持插件内置托管（下载并校验主仓发行包一键拉起），也支持连接外部既有 Sidecar。侧栏与 QQ 的实测边界见[适配情况](./docs/adaption-status.md)。
- **基础接法**：在 `on_llm_request` 追加 `systemBlock`，用 `TextPart.mark_as_temp()` 放入临时 `turnBlock`。从 `event.get_messages()` 结合 `/v1/meta` 的动态命令别名判断 `/状态`、`/强制唤醒`、群 `@` 与消息形态。通过 `FunctionTool` 注册移动工具并核对工具白名单。管理后台通过 `mountHouseConsole` 将总览、装修、作息与设置（命令别名/实时日志）挂入 AstrBot 扩展侧栏，并经 `adapterLogs` 桥接混编适配层日志与托管 Sidecar `stderr`（主仓离线时支持侧栏兜底下载诊断日志）。
- **L2 接法**：宿主先完成权限与命令判断，再调用 Sidecar 代收。唤醒与首条来信补发走原生模型与分段发送，QQ 回执确认后才清该批。自然醒优先主动补发，失败后等待来信。原生 `/new` 切换成功后重锚。
- **避坑**：检查 `plugin_set`、`wake_prefix` 剥离 `/` 和 C2C 合成的 `@qq_official` 段。`after_message_sent` 不提供历史持久化证明，保持 `snapshot`。其他适配器的 L2 需另行验证。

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

体检确认或接线交付时，**禁止只甩 `L0/snapshot/delta/singleTurn` 等技术黑话**，必须按下面映射把结果翻译成用户一眼懂的**「能怎么交互 + bot 看到的文案效果差异」**：

| 技术状态 / 降级项 | 转换为用户听得懂的话（限定：可交互项 + bot 看到的文案效果） |
|---|---|
| **仅启用 L0（`snapshot`）** | 网页装修、改 24 小时作息、聊天时 bot 知道自己在哪间房/有哪些家具/在做什么/作息备注和是否在睡觉；同时会自动看到**近期动态**（默认 12 小时内最多 8 条）、装修后的**改动提醒**（默认保留 3 轮或 30 分钟），而且聊得正热时到点切换作息也会自动往后顺延。 |
| **启用 `layout:"singleTurn"`（单槽合并）** | 因当前平台没有独立的系统提示词槽位，bot 每轮只看到**精简版房屋概览 + 当前状态**，看不到完整的逐房详细说明（但不影响日常感知当前房间与家具）。 |
| **未启用 L1-Cmd（`/v1/ingress` 标 C）** | 聊天里的 **`/状态` 命令不能用**；发了要么没反应，要么会被当成普通聊天交给大模型回复，既花 Token 也可能把正在睡觉的 bot 吵醒。 |
| **未启用 L1-Move（`/v1/move` 标 C）** | **bot 聊天时没法自己主动换房间或换位置干活**，只能跟着 24 小时作息表按点自动切换；bot 看到的文案里也不会出现移动工具提示，不会瞎说自己要搬过去。 |
| **L0 采用 `snapshot`（未开 `delta`）** | 近期动态、装修改动提醒和热聊顺延都**已由 `snapshot` 闭环自动提供**，日常聊天的体感差别很小；唯一区别在于它按**时间窗 + 黏性轮次/时长**回看，不像 `delta` 那样能精准记录“某条消息有没有永久存进聊天记录”，所以：① 如果超过 12 小时（或设定的时间窗）没说话，更早之前的活动流水不会一直攒着补发；② 装修改动提醒超出 3 轮或 30 分钟后会自动停播，不会永久写进历史对话里。 |
| **未启用可选扩展（如面板嵌入）** | 无法在宿主管理后台内嵌房屋控制台，直接打开独立网页控制台（默认 `http://127.0.0.1:18790/`）即可，完整核心体验不受影响。 |
| **未接入 L2** | 作息里的睡眠状态仍会提供给机器人。普通消息照常进入聊天，睡眠代收、`/强制唤醒` 与 `/new` 的代收重锚不生效。 |
