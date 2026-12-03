# 筑由（youabode）适配指南

> **目标读者**：为宿主机器人项目接入 `youabode` 的 Coding Agent（按 **DeepSeek V4.1 Flash** 级模型设计）与维护者。
> **核心架构**：以本地单进程 **Node Sidecar** 运行（自带 WebUI 与 `/v1/*` 接口），宿主的 QQ 凭证、白名单、会话路由与发送器**永远留在宿主**。
> **执行原则**：先只读体检再动手；先交付无状态快照（L0），再逐项开 L1；**无证据的能力一律标 `C` 并降级，严禁瞎猜 API 或自造跨轮状态机。**

---

## 一、能力分级与暴露切面

| 档位 | 包含端点 | 交付效果 | 适用范围 |
|---|---|---|---|
| **L0（零侵入闭环）** | `GET /v1/meta`<br>`POST /v1/context`（`snapshot`） | 完整 WebUI 编辑器/实况；AI 实时知道户型、当前房间/落脚点、活动、作息备注与睡眠状态 | **所有宿主 0 改源码直通**（仅需 1 个发模前注入钩子） |
| **L1-Cmd**（独立） | `POST /v1/ingress` | `/状态` **0 模型调用**直出确定性文案（不做 `/房屋` 看图，不做 `house_status` 工具兜底） | AstrBot/MaiBot 纯外挂；DSH 桥**征得同意后**最小改桥 |
| **L1-Move**（独立） | `POST /v1/move` | AI 聊天中自主换房/换落脚点/换活动（服务端跨重启幂等） | 主流平台纯外挂均可开 |
| **L1-Delta**（独立） | `POST /v1/complete` + `delta` | 增量 `[事件]` 流、装修 diff、对话顺延作息（无人打扰计时） | 仅宿主能证明“回复已持久化”时开启 |
| **L1-Assets**（独立） | `GET /v1/assets/{id}` | 按需拉取平面图 PNG 字节（聊天发图 / 视觉输入分别开关） | 仅宿主支持原生图片字节发送或视觉输入时开 |
| **L2（深度融合）** | 同仓 ESM 内核库（非首接） | 真·睡眠免打扰代收补发、`/强制唤醒`、`/new` 历史截断重锚 | 默认**不交 Flash 实施**；仅重度 TS/DSH 自研宿主选用 |

### 硬红线（停手线）
1. **非 DSH 平台（AstrBot / MaiBot / 通用框架）**：严格 **0 改动宿主核心源码**。每项能力 ≤ 60 行胶水；全插件手写 ≤ 2 文件、≤ 150 行（不含 manifest）；禁自建跨轮异步状态机或消息重放队列。超线即标 `C` 降级。
2. **DSH 系桥插件（`@xmanrui/dsh-im` / `luyanci/dsh-im` 等）**：
   - 默认 **0 改源码**完成 **L0 + L1-Move**（纯 DSH 插件）。
   - 若需 **L1-Cmd（`/状态` 0 模型拦截）**，**必须先征求用户同意是否改桥源码**；同意后仅在指定桥接文件打约 15 行最小补丁调 `POST /v1/ingress`，不得把 `HouseCore` 硬嵌进 `.mjs`。
3. **用户数据隔离**：Sidecar 数据目录（`--data-dir` / `HOUSE_DATA_DIR`）必须在**代码仓库之外**（默认 `~/.youabode/data` 或容器挂卷 `/data`），严禁将图纸、作息、账本、Token 或 `.env` 提交进 git。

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
7. 原生发图/模型视觉(Assets) _/_    _______________________     分别判定

最终目标：L0(必填) + 启用L1 = []   放弃项 = []   手写文件(≤2) = []
```

> **判级铁律**：第 1~3 项为 A/B 即可完成 **L0**；第 4~7 项各自独立，缺哪项关哪项，**绝不为凑功能改坏宿主**。

---

## 三、Sidecar `/v1/*` 接口契约速查

- **鉴权**：全部 `/v1/*` 带 `Authorization: Bearer $HOUSE_TOKEN`（与 WebUI Cookie 隔离；禁拼 URL query，禁打日志）。
- **超时与降级**：本地调用设 **500 ms 超时**。不可达/超时时，**普通聊天原样放行**；命中 `/状态` 仅回复 `房屋服务暂不可用` 并终止事件。
- **会话键 `scope`**：宿主派生不透明字符串，区分机器人/人格/群或私聊/会话世代（如 `botA:pX:group:42:c3`）。**群私不得共享 `scope`**。

### 3.1 L0 必接端点
1. **`GET /v1/meta`**（初始化调一次）：返回 `{ apiMajor:1, ready:true, published:true, features:{cmd,move,delta,assets}, commands:[{name:"/状态",kind:"status"}], toolSchema?:{...} }`。`published:false` 表示 WebUI 尚未发布图纸（正常状态）。
2. **`POST /v1/context`**（确定调用 LLM 前调一次）：
   - 请求：`{"scope":"...","turnId":"r18","mode":"snapshot","layout":"split"}`；单文本槽宿主（如 MaiBot Replyer）传 `"layout":"singleTurn"`，服务端预合并进 `turnBlock`（`systemBlock` 为 `""`），**插件禁改写文案**。
   - 响应：`{"systemBlock":"【你住在这样一间房子里】...","systemRev":"s7","turnBlock":"[当前状态] ...","images":[]}`。
   - 语义：`snapshot` 非消费无需 `ack`，含作息备注与睡眠状态；未开 `L1-Move` 自动剔除移动提示；未发布图纸返回空串，跳过注入。

### 3.2 L1 独立增强端点（按需选接）
3. **`POST /v1/ingress`**（**L1-Cmd**）：宿主先完成自发过滤、ACL 与群 `@` 检查，请求 `{"scope":"...","eventId":"m17","text":"/状态","shape":"addressedPlain","addressed":true}`（`shape`: `plain` 私聊纯文本 / `addressedPlain` 群恰 `@本Bot` 纯文本 / `other` 含引用图音混排）。响应 `decision` 为 `reply` 时原路发 `replyText` 并**立即阻断 LLM**；`suppress` 静默阻断；`pass` 原样放行。
4. **`POST /v1/move`**（**L1-Move**）：只把 `meta.toolSchema` 暴露给模型；`scope/turnId/callId` 由宿主可信上下文注入。请求 `{"scope":"...","turnId":"r18","callId":"c1","args":{"room":"客厅","anchor":"沙发","activity":"看电视"}}` → 返回 `{"ok":true,"moveType":"room_change","feedbackText":"..."}` 直接回传模型（跨重启幂等，同 `callId` 改参返 `409`）。
5. **`POST /v1/complete`**（**L1-Delta**）：仅 `mode:"delta"` 返回了 `receipt` 且宿主确认回复**已持久化**时调用：`{"scope":"...","turnId":"r18","receipt":"...","completedAt":"2026-12-03T12:00:00.000Z"}` → `{"applied":true}`。中断/超时/仅发送成功均**不可**调用。
6. **`GET /v1/assets/{id}`**（**L1-Assets**）：携 Bearer 拉取 PNG 字节交给宿主原生图片接口；**禁发带鉴权 URL 到聊天或远程模型**。

---

## 四、原子化接线步骤与自检（Smoke Test）

严格按顺序执行，**每步验过再进下一步**：

| 步骤 | 只做这一件事 | 必过断言 / 失败回退 |
|---|---|---|
| **Step 0** | 只读定位发模前注入点与 `scope`；记录普通聊天基线。 | 说清发模代码位置与群私唯一键；说不清立即停手问人。 |
| **Step 1** | 启动**唯一** Sidecar（独立 `--data-dir` + `--token`），在 WebUI 发布默认户型。 | 无 token `/v1/meta` 返 `401`；带 token 返 `ready:true,published:true`；重启后图纸仍在。 |
| **Step 2 (L0)** | 接 `POST /v1/context(snapshot)`：分槽把 `systemBlock` 追加进 system（不清原人设）、`turnBlock` 放本轮临时槽；单槽用 `singleTurn`。 | 最终发模每轮仅 1 份状态、不写进永久历史、换房下轮生效、群私不互泄、停 Sidecar 聊天不报错。**至此完成 L0。** |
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
| 装修 diff 丢失 / 不顺延 | 查是否误把“发送成功”当“已持久化”提前 ack | 立即关 Delta，退回 `snapshot` |

---

## 六、四大主流项目专项适配卡

### 卡 A：AstrBot（`v4.30.2` + OneBot v11）
- **推荐**：**L0 + L1-Cmd + L1-Move**（纯 Star 插件 `main.py` + `metadata.yaml`，**0 改宿主**；可选 Assets）。
- **接法**：L0 用 `@filter.on_llm_request()` 追 `systemBlock` 到 `req.system_prompt`，`turnBlock` 包装 `TextPart(text=turnBlock).mark_as_temp()` 放 `req.extra_user_content_parts`；L1-Cmd 用 `@filter.command("状态")`（**无斜杠**），按原始消息段判 `shape`/`@本Bot`，收到 `reply` 先 `await event.send(...)` 再 `event.stop_event(); return`；L1-Move 用 `@filter.llm_tool`（核对 persona 工具白名单）。
- **避坑**：`after_message_sent` 非持久化证明，**不开 Delta**；`unified_msg_origin` 隔离模式下群尾段可能含用户 ID，构造 `scope` 明确分群私；清理写 `terminate()`，**禁**同时定义 `__del__`。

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
| **仅启用 L0（`snapshot`）** | 网页装修、改 24 小时作息、聊天时 bot 知道自己在哪间房/有哪些家具/在做什么/作息备注和是否在睡觉，这些都正常可用。 |
| **启用 `layout:"singleTurn"`（单槽合并）** | 因当前平台没有独立的系统提示词槽位，bot 每轮只看到**精简版房屋概览 + 当前状态**，看不到完整的逐房详细说明（但不影响日常感知当前房间与家具）。 |
| **未启用 L1-Cmd（`/v1/ingress` 标 C）** | 聊天里的 **`/状态` 命令不能用**；发了要么没反应，要么会被当成普通聊天交给大模型回复，既花 Token 也可能把正在睡觉的 bot 吵醒。 |
| **未启用 L1-Move（`/v1/move` 标 C）** | **bot 聊天时没法自己主动换房间或换位置干活**，只能跟着 24 小时作息表按点自动切换；bot 看到的文案里也不会出现移动工具提示，不会瞎说自己要搬过去。 |
| **未启用 L1-Delta（`/v1/complete` 标 C，走 `snapshot`）** | ① **装修后 bot 看不到“改了哪些地方”的变动文案**，且因为全屋介绍直接切成了新版、装修前的旧文案不会进入上下文，**装修后 bot 可能会忘了以前房子的样子**（以为房子一直就长这样）；<br>② bot 看不到过去几小时自己干过什么的事件流水，只知道当下此刻的状态；<br>③ 作息的高级设置>无人打扰进入＋强制进入不可用，bot聊得正热时到点会直接切作息，不会因为正在聊天而延缓进入下一作息。 |
| **未启用 L1-Assets（`/v1/assets/{id}` 标 C）** | 聊天里**不能自动拉取发送最新平面图**，也没法把平面图直接传给视觉模型看，bot 只能看纯文字空间描述（你仍可在网页里手动导出平面图发给它）。 |
| **未接入 L2（未深度嵌入 `HouseCore`）** | ① **在作息里开了「免打扰」也不会有实际拦截反应**（睡觉期间发消息 bot 仍会立刻回，不会暂存等醒后再看，但文案里 bot 仍知道自己在睡觉）；<br>② **`/强制唤醒` 命令不能用**；<br>③ 开新对话（`/new`）或聊天太长，上下文被截断/压缩时，不会触发专门空间和事件记忆补全，bot可能会忘了曾经的一些活动事件和房屋感知。 |
