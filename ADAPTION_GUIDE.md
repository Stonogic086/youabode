# 筑由（youabode）适配指南

> **目标读者**：为宿主机器人项目接入 House 的 Coding Agent（默认按 **DeepSeek V4.1 Flash** 级模型设计）与维护者。
> **核心架构**：House 以本地单进程 **Node Sidecar** 运行（自带 WebUI 控制台与 `/v1/*` 机器接口），宿主的 QQ 凭证、白名单、会话路由与发送器**永远留在宿主**。
> **执行原则**：先只读体检再动手；先交付无状态快照（L0），再按需逐项打开增强位（L1）；**没有证据的能力一律标 `C` 并优雅降级，严禁瞎猜 API 或自造跨轮状态机。**

---

## 一、能力分级与暴露切面（先对齐目标）

| 档位 | 包含端点 | 交付效果 | 适用范围 |
|---|---|---|---|
| **L0（零侵入核心闭环）** | `GET /v1/meta`<br>`POST /v1/context`（`mode:"snapshot"`） | 完整 WebUI 编辑器/实况；AI 聊天实时知道户型、当前房间/落脚点、正在做什么、当前作息备注与睡眠状态 | **所有宿主 0 改源码直通**（仅需 1 个“发模前注入”钩子） |
| **L1-Cmd**（独立开关） | `POST /v1/ingress` | QQ `/状态` **0 模型调用**直出确定性状态文案（不提供 `/房屋` 看图命令，不做 `house_status` 工具兜底） | AstrBot / MaiBot 纯外挂开；DSH 桥插件**征得用户同意后**最小改桥开 |
| **L1-Move**（独立开关） | `POST /v1/move` | AI 在聊天中自主换房/换落脚点/换活动（服务端跨重启幂等） | 主流平台纯外挂均可开 |
| **L1-Delta**（独立开关） | `POST /v1/complete` + `mode:"delta"` | 增量 `[事件]` 流、装修文字 diff、对话顺延作息（无人打扰计时） | 仅宿主能证明“本轮回复已持久化”时开启 |
| **L1-Assets**（独立开关） | `GET /v1/assets/{id}` | 按需拉取当前平面图 PNG 字节（聊天发图 / 视觉输入分别开关） | 仅宿主支持原生图片字节发送或视觉输入时开启 |
| **L2（深度融合）** | 同仓 ESM 内核库（非首接） | 真·睡眠免打扰代收补发、`/强制唤醒`、`/new` 历史截断重锚 | 默认**不交给 Flash 实施**；仅重度 TS/DSH 自研宿主选用 |

### 硬红线（停手线）
1. **非 DSH 平台（AstrBot / MaiBot / 通用框架）**：严格 **0 改动宿主核心源码**。每项能力 ≤ 60 行胶水；全插件手写代码 ≤ 2 个文件、≤ 150 行（不含 manifest）；禁止自建跨轮异步状态机或消息重放队列。任一超线立即标 `C` 并降级。
2. **DSH 系桥接插件（`@xmanrui/dsh-im` / `luyanci/dsh-im` 等）**：
   - 默认先用 **0 改源码**方式完成 **L0 + L1-Move**（纯 DSH 插件）。
   - 若用户需要 **L1-Cmd（`/状态` 0 模型拦截）**，**必须先明确征求用户同意是否修改宿主桥插件源码**；获得同意后仅在指定桥接文件打最小补丁调用 `POST /v1/ingress`，不得重造整套桥或把 `HouseCore` 硬嵌进 `.mjs`。
3. **用户数据隔离**：Sidecar 运行数据目录（`--data-dir` / `HOUSE_DATA_DIR`）必须指向**代码仓库之外**（默认 `~/.youabode/data` 或容器挂卷 `/data`），严禁将线上图纸、作息、账本、Token 或 `.env` 提交到 git。

---

## 二、前置体检表（动手前先只读填完）

请先只读扫描用户项目，按证据逐项打分：
- **A**：当前已安装版本有公开扩展点，能明确指出触发时机与会话键；
- **B**：仅需 ≤ 60 行薄适配（如单槽文本合并、命令前缀映射），无跨轮状态；
- **C**：无公开时机、依赖私有属性、版本证据缺失、或触发红线 → **直接降级/放弃**。

```text
宿主名称与实际版本/SHA = ____           实际 QQ/IM 适配器 = ____
是否为 DSH 系桥插件 = 是/否             是否已获用户同意最小改桥(仅DSH) = 是/否/不适用
Sidecar 地址与 API Major = ____         插件禁用/卸载路径 = ____

能力项                        A/B/C   已核实源码路径或官方符号        备注/反例
1. Sidecar 连通与独立 dataDir  ___     __________________________     端口/容器网络
2. 稳定 scope / ACL / 群私隔离 ___     __________________________     区分群号与私聊号
3. 发模前单次上下文注入（L0）  ___     __________________________     不污染旁路任务
4. 命令拦截并阻断 LLM（L1-Cmd）___     __________________________     群@判定/前缀冲突
5. 工具注册与真实 turnId（Move）___    __________________________     无 turnId 标 C
6. 可靠持久化终态回执（Delta） ___     __________________________     仅发送成功不算 A
7. 原生发图 / 模型视觉（Assets）__/__  __________________________     分别判定

最终实施目标：L0（必填） + 勾选启用的 L1 = [ ]   明确放弃项 = [ ]   手写文件清单(≤2) = [ ]
```

> **判级铁律**：第 1、2、3 项均为 A/B 即可完成 **L0**；第 4~7 项各自独立判定，缺哪项就关哪项，**绝不为了凑齐功能而改坏宿主**。

---

## 三、Sidecar `/v1/*` 接口契约速查

- **鉴权**：全部 `/v1/*` 请求必须携带 `Authorization: Bearer $HOUSE_TOKEN`（与 WebUI 浏览器 Cookie 完全隔离；严禁把 token 拼进 URL query，严禁打印日志）。
- **超时与降级**：插件调用本地 Sidecar 建议设 **500 ms 超时**。Sidecar 不可达或超时时，**普通聊天原样放行**（绝不阻塞或抛错中断聊天）；明确命中的 `/状态` 命令仅回复一次 `房屋服务暂不可用` 并终止该事件。
- **会话键 `scope`**：由宿主派生不透明字符串，须稳定区分机器人/人格/群或私聊/会话世代（示例：`botA:personaX:group:42:c3`、`botA:personaX:private:10086:c1`）。**私聊与群聊不得共享 `scope`**。

### 3.1 L0 必接端点（2 个）

1. **`GET /v1/meta`**（插件初始化调一次）
   - 响应：`{ apiMajor: 1, ready: true, published: true, features: { cmd, move, delta, assets }, commands: [{ name: "/状态", kind: "status" }], toolSchema?: {...} }`
   - 注意：`published: false` 表示尚未在 WebUI 发布图纸，属正常业务状态（非报错）。

2. **`POST /v1/context`**（宿主确定要调用大模型前调一次）
   - 请求：
     ```json
     {"scope":"botA:personaX:group:42:c3","turnId":"r18","mode":"snapshot","layout":"split"}
     ```
     - 单文本槽宿主（如 MaiBot Replyer）传 `"layout":"singleTurn"`，由服务端预合并到 `turnBlock`（`systemBlock` 返回 `""`），**插件禁止自行改写文案**。
   - 响应：
     ```json
     {
       "systemBlock": "【你住在这样一间房子里】...",
       "systemRev": "s7",
       "turnBlock": "[当前状态] 你现在在书房的书桌，正在读书。注：今晚想看完第三章",
       "images": []
     }
     ```
   - 语义：`snapshot` 非消费、无需 `ack`，自动包含当前作息备注与睡眠状态；若未开启 `L1-Move`，服务端自动剔除“调用移动工具”的提示；未发布图纸时返回空字符串，插件直接跳过注入。

### 3.2 L1 独立增强端点（按需选接）

3. **`POST /v1/ingress`**（**L1-Cmd**）
   - 请求（宿主已完成自发过滤、ACL 鉴权与群 `@` 检查）：
     ```json
     {"scope":"botA:personaX:group:42:c3","eventId":"m17","text":"/状态","shape":"addressedPlain","addressed":true}
     ```
     - `shape` 严格取 `plain`（私聊纯文本）、`addressedPlain`（群内恰 `@本Bot` 纯文本）、`other`（含引用/图片/语音/多段混排，一律 `other`）。
   - 响应：`{ "decision": "pass" | "reply" | "suppress", "replyText"?: "正在读书\n位置：书房的书桌" }`
     - `reply`：直接原路发送 `replyText` 并**立即阻断后续 LLM 流程**；
     - `suppress`：静默阻断；`pass`：按宿主原流程继续。

4. **`POST /v1/move`**（**L1-Move**）
   - 仅把 `/v1/meta` 返回的 `toolSchema` 暴露给模型；`scope / turnId / callId` 必须由插件从宿主可信上下文注入，**禁止信任模型参数**。
   - 请求：`{"scope":"...","turnId":"r18","callId":"c1","args":{"room":"客厅","anchor":"沙发","activity":"看电视"}}`
   - 响应：`{"ok":true,"moveType":"room_change","feedbackText":"..."}`（直接作为 tool result 返回模型；同 `callId` 重试跨重启返回原结果，参数不符返回 `409`）。

5. **`POST /v1/complete`**（**L1-Delta**）
   - 仅当 `context` 使用 `mode:"delta"` 返回了不透明 `receipt`，且宿主能证明本轮对话**已持久化完成**时调用：
     `{"scope":"...","turnId":"r18","receipt":"...","completedAt":"2026-12-03T12:00:00.000Z"}` → `{"applied":true}`。
   - 中断、超时、仅发送尝试成功均**不可**调用 `complete`；不具备终态证明一律退回 `snapshot`。

6. **`GET /v1/assets/{id}`**（**L1-Assets**）
   - 携带 Bearer 拉取 PNG 字节后转交给宿主原生图片接口；**禁止把带鉴权的 URL 直接发给 QQ 或远程模型**。

---

## 四、原子化接线步骤与逐步自检（Smoke Test）

严格按顺序执行，**每步验证通过再进下一步**。

| 步骤 | 只做这一件事 | 必过断言 / 失败回退 |
|---|---|---|
| **Step 0** | 只读定位宿主“发模前注入点”和会话键 `scope`；记录接线前普通聊天的基线表现。 | 说清是哪一行发给大模型、哪个字段唯一标识群/私聊；说不清立刻停手问人。 |
| **Step 1** | 启动**唯一** Sidecar 实例（独立 `--data-dir` + `--token`），在 WebUI 从默认模板发布一张图纸。 | 无 token 调 `/v1/meta` 返 `401`；带 token 返 `ready:true, published:true`；重启后图纸仍在。 |
| **Step 2（L0）** | 接入 `POST /v1/context`（`mode:"snapshot"`）：分槽宿主把 `systemBlock` 追加入 system（不清原人设）、`turnBlock` 放本轮临时 user 槽；单槽宿主用 `layout:"singleTurn"`。 | 检查最终发模请求：每轮仅一份状态、不滚雪球叠进历史、换房后下轮生效、群 A 与私聊 B 无互泄、停掉 Sidecar 普通聊天不报错。**至此即完成 L0。** |
| **Step 3（按需 L1）** | 每次**只开一个** L1 能力（先 L1-Cmd 或 L1-Move）：<br>• L1-Cmd：接 `/v1/ingress`，确认 `reply` 后阻断 LLM；<br>• L1-Move：注册单个移动工具并注入真实 `scope/turnId/callId`。 | • L1-Cmd：私聊 `/状态` 与群 `@Bot /状态` 各回复 1 条且 LLM 调用数 `+0`；`@他人`/含引用/重复事件不误触发；<br>• L1-Move：模型可移动并返回 `feedbackText`，同 `callId` 重放不二次移动，关掉工具后提示词中无工具名。不达标即撤回该项，保住 L0。 |
| **Step 4（交付）** | 汇报：宿主版本、已启用档位、改动/新增文件清单（≤2）、每步实测证据、明确放弃项与关闭插件回退方法。 | 禁用插件后原命令/原人设完全恢复；不得为回退清空用户聊天记录或删除 House `dataDir`。 |

### 快速连通自检命令（禁止硬编码真实密钥）
```sh
curl --fail-with-body --max-time 2 -H "Authorization: Bearer $HOUSE_TOKEN" "$HOUSE_URL/v1/meta"
curl --fail-with-body --max-time 2 -H "Authorization: Bearer $HOUSE_TOKEN" -H 'Content-Type: application/json' \
  -d '{"scope":"smoke:g:A:c1","turnId":"smoke-1","mode":"snapshot"}' "$HOUSE_URL/v1/context"
```

### 给接线 Agent 的 DO / DON'T
- **DO**：复用宿主原生 ACL/去重/发图 API；每项能力测 1 个正例 + 1 个反例；在插件显式卸载钩子清理 HTTP client。
- **DON'T**：覆盖宿主原有 system 人设；把 `/v1/ingress` 返回的文本再丢给大模型润色；伪造 `complete` 回执；把未实测的代码写成“已验证”；提交 `dataDir` 或真实 Token 到仓库。

---

## 五、故障排查与取舍速查

| 故障现象 | 最快排查证据 | 修复或降级 |
|---|---|---|
| `/api/house/state` 正常，`/v1/meta` 404 | `curl -i "$HOUSE_URL/v1/meta"` 核对启动版本 | 跑的是旧控制台进程而非含 `/v1` 的 Sidecar 发行版，更新启动命令 |
| 连接拒绝 / `401` / `403` | 核对容器网络（跨容器时 `127.0.0.1` 指各自容器）与 Bearer Token | 修正内网地址与 Token；**严禁**为省事关闭鉴权或暴露公网 |
| AI 不知道自己在哪 / 每轮重复拼接长文本 | 打印脱敏后的最终发模 messages，核对 `turnBlock` 位置与条数 | 改用本轮临时槽位（不写进永久历史）；单槽改用 `layout:"singleTurn"` |
| `/状态` 触发了大模型或回复两次 | 对照同一 `eventId` 的插件日志与 LLM 请求计数 | 确认已调用平台阻断方法（如 `stop_event`）且无命令前缀冲突；无阻断权则关闭 L1-Cmd 退回 L0 |
| 移动工具不生效或报错 | 比对 `meta.features.move`、人设工具白名单、`turnId/callId` 是否真实 | 补全可信 `turnId` 或关闭 L1-Move（服务端会自动隐藏工具提示，作息仍自动走动） |
| 装修 diff 丢失 / 无人打扰不顺延 | 核对是否误把“发送消息成功”当成“对话已持久化”提前 ack | 立即关闭 L1-Delta，退回 `mode:"snapshot"` |

---

## 六、四大主流项目专项适配卡

### 卡 A：AstrBot（核实版本 `v4.30.2` + OneBot v11）
- **推荐档位**：**L0 + L1-Cmd + L1-Move**（纯外挂 Star 插件，**0 改宿主源码**；可选 L1-Assets）。
- **文件落点**：独立插件目录 `main.py` + `metadata.yaml`（基于官方 Star 模板）。
- **精确接法**：
  1. **L0**：用 `@filter.on_llm_request()` 拿到 `ProviderRequest`；将 `systemBlock` 追加到 `req.system_prompt`（保留原人设），将 `turnBlock` 包装为 `TextPart(text=turnBlock).mark_as_temp()` 追加到 `req.extra_user_content_parts`（天然不污染永久历史）。
  2. **L1-Cmd**：注册 `@filter.command("状态")`（**不带斜杠**，AstrBot 会先剥离 `wake_prefix`）。检查原始消息段判断 `shape` 与 `@本Bot`（不要从 `event.message_str` 猜），送 `/v1/ingress`；收到 `reply` 时直接 `await event.send(...)` 后 `event.stop_event(); return`（若用生成器则先 `yield` 再 `stop_event()`）。
  3. **L1-Move**：用 `@filter.llm_tool` 注册单个移动工具，注意核对当前 persona 的工具白名单。
- **核心避坑**：
  - `after_message_sent` **不是**持久化证明，**不要硬开 L1-Delta**；
  - `unified_msg_origin` 用于定向发送，注意隔离模式下群尾段可能含用户 ID，构造 `scope` 时明确区分群与私聊；
  - 卸载清理写在 `terminate()`，**禁止**同时定义 `__del__` 抢卸载入口。

### 卡 B：MaiBot（核实版本 `v1.4.9` + `maibot-plugin-sdk v2.23.0`）
- **推荐档位**：**L0 + L1-Cmd**（纯插件，**0 改宿主源码**；按需加 L1-Move）。
- **文件落点**：独立插件目录 `_manifest.json`（声明 capability）+ `plugin.py`（继承 `MaiBotPlugin`）。
- **高危警示**：**绝对不要照搬旧版 `0.12.3` 的 `BasePlugin / BaseAction / BaseCommand / PFC` 写法！** `v1.4.9` 已全面转向 **MaiSaka + Runner 子进程 RPC**，请使用 `@Command`、`@Tool`、`@HookHandler`。
- **精确接法**：
  1. **L0**：注册 `@HookHandler` 监听 `maisaka.replyer.before_request`，用 `mode:"snapshot", layout:"singleTurn"` 拉取上下文，**保留原 `extra_prompt` 并追加** `turnBlock`（不要在多个 Replyer hook 重复注入）。
  2. **L1-Cmd**：用 `@Command` 写首尾锚定正则（如 `/状态` 或在服务端配置无冲突别名），命中送 `/v1/ingress`，原路发回后返回非零 `intercept_message_level` 阻断进入 HeartFlow/MaiSaka。
  3. **L1-Move**：仅在需要 AI 自主移动时用 `@Tool` 注册，并在 `maisaka.planner.before_request` 按合法 items 结构补充位置状态。
- **核心避坑**：
  - **尊重麦麦“群聊可以只看不回复”的机制**：普通群消息不触发回复属正常行为，严禁强行 `proactive.trigger`；
  - `maisaka.planner.before_request` 的 `allow_abort=False`，不可用于 DND 拦消息；
  - `send_service.after_send` 不等价于上下文持久化，默认保持 `snapshot` 不开 L1-Delta。

### 卡 C：DSH + `@xmanrui/dsh-im`（核实版本 `5.10.0`，QQ 官方 Bot）
- **推荐档位**：默认 **L0 + L1-Move（0 改源码）**；若需 **L1-Cmd**，须**先征得用户同意**再最小改桥。
- **路线 1（默认，0 改源码：L0 + L1-Move）**：
  - 在真实 Agent 所在的 DSH profile 写独立 scoped 插件：用 `systemPrompt.section` 挂 `systemBlock`，用 `context` 挂每轮动态 `turnBlock`，用 `ctx.tools.register` 挂移动工具（调用 `/v1/move`）。
  - 仅在 IM 绑定事件确认当前会话属于目标 QQ 机器人时注入，避免污染非 QQ agent；**不要**注册 `house_status` 工具兜底 `/状态`。
- **路线 2（征得用户同意后，最小改桥解锁 L1-Cmd）**：
  - 背景：`@xmanrui/dsh-im 5.10.0` 的 `QqController` 未实现 `consumeInbound/replyChecked`，外部插件无法零模型拦截 `/状态`；且桥内建 `/status` 会先早退。
  - 最小补丁点：征得用户明确同意后，在 `src/channels/qq/qq-bridge.mjs` 的内置命令早退分支旁（`askInWorkspaceSession` 之前）加入约 15 行原生 `fetch("$HOUSE_URL/v1/ingress")` 判定，收到 `reply` 时直接走桥原生回复并返回，**仍通过 Sidecar HTTP 通信，不把 `HouseCore` 嵌进 `.mjs`**。
  - 注意：QQ 官方 Bot 受 AppID/OpenID 与主动推送额度限制，主动通知目标不可从模型文本猜取。

### 卡 D：DSH + `luyanci/dsh-im`（OneBot v11 分支）
- **推荐档位**：默认 **L0 + L1-Move（0 改源码）**；若需 **L1-Cmd**，须**先征得用户同意**再最小改桥（改法比官方 Bot 更干净）。
- **路线 1（默认，0 改源码：L0 + L1-Move）**：
  - 与卡 C 完全相同，通过 DSH scoped 插件挂载 `systemPrompt.section`、`context` 与 `ctx.tools.register`。
- **路线 2（征得用户同意后，最小改桥解锁 L1-Cmd）**：
  - 背景：`luyanci/dsh-im` 已补全 OneBot v11 协议（反向 WS、`@`、引用、图片解析），但 `OneBotController` 同样未开放外部命令钩子，`OneBotHarnessBridge` 复用的 `src/channels/shared/text-harness-bridge.mjs` 将内置命令硬编码写死。
  - 最小补丁点：征得用户明确同意后，在 `src/channels/shared/text-harness-bridge.mjs` 内置命令分发处（该处已备齐纯文本、群 `@`、引用/附件判定、权限门禁与 `this.#bot.sendText`）增加约 15 行 `fetch("$HOUSE_URL/v1/ingress")` 钩子：
    - 准确映射 `shape`（含引用/图片一律传 `other`）与 `addressed`；
    - 收到 `reply` 调用 `this.#bot.sendText(...)` 后直接 `return`（0 模型调用）；收到 `suppress` 直接 `return`；其余 `pass` 原样落入 Harness。
  - *进阶提示（非 Flash）*：若用户后续要深度自研 L2（如单进程内嵌 + 持久收件箱重放 + `/强制唤醒`），可改用发行包 `youabode` 导出的 ESM `HouseCore` 库入口，无需维护两套逻辑。
