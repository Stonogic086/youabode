# 筑由（youabode）架构与接口切面文档

本文面向准备深度接入机器人框架、编写官方/社区适配插件或二次改造内核的开发者。常规接线流程与 AI 助手操作步骤见 [ADAPTION_GUIDE.md](../ADAPTION_GUIDE.md)。

---

## 速览

### 架构切面

「筑由（youabode）」采用**单一内核、双出口**设计。宿主的 IM 凭证、白名单、群私路由、消息发送器与模型调用栈**全部留在宿主侧**；`youabode` 只维护空间世界、24 小时作息状态机、纯程序烘焙与可视化 WebUI：

- **方式 1：独立 Sidecar（推荐，跨语言通用）**
  本地单进程运行，要求 Node `^22.19.0 || >=24.0.0`，发行包自带前端静态资源与运行时依赖（零额外安装）。对外暴露两套严格隔离的界面：浏览器控制台（WebUI + `/api/house/*`，Cookie 鉴权）与机器接口（`/v1/*`，Bearer Token 鉴权）。
  ```sh
  # 预先通过本地密钥管理器设置 HOUSE_API_TOKEN；数据目录默认 ~/.youabode/data，强制仓外隔离
  node package/cli.mjs --data-dir "$HOME/.youabode/data" --features cmd,move
  ```
- **方式 2：ESM 直接嵌入（TypeScript 宿主深度定制）**
  从同一内核导入 `import { HouseCore, HouseStorage, createHouseSidecar } from 'youabode'`，可直接访问内部事件总线和原生 L2 能力。

#### `/v1/*` 核心接口切面一览

| 端点 | 方法 | 特性开关 | 说明 |
|---|---|---|---|
| `/v1/meta` | `GET` | 始终开启 | 查询协议版本、特性开关、命令、`toolSchema` 与 `snapshot` 默认值 |
| `/v1/context` | `POST` | 始终开启（`delta` 需开 `delta`） | 发模前拉取烘焙后的全屋骨架与当前状态，支持 `split` / `singleTurn` 布局 |
| `/v1/ingress` | `POST` | `cmd` | 命中 `/状态` 时直接返回确定性文案并阻断后续 LLM 调用（0 Token） |
| `/v1/move` | `POST` | `move` | 代理模型调用 `position_move`，服务端内置跨重启幂等与单轮限次 |
| `/v1/complete` | `POST` | `delta` | 宿主确认回复持久化后提交回执，推进增量事件游标与顺延计时 |
| `/v1/assets/{id}` | `GET` | `assets` | 携带同一 Bearer 按需调用插件内图片（PNG 字节，对应独立非必选 `op-Assets` 档） |

### 项目文件架构

```text
youabode/
├── ADAPTION_GUIDE.md             # 面向 AI 助手与开发者的分步接线指南与平台专项卡
├── docs/
│   ├── architecture-and-api.md   # 本文：架构速览、接口验收标准与内部运行逻辑
│   ├── adaption-status.md        # 各平台/插件适配进度与社区登记规矩
│   └── house-sidecar.md          # 随发行 .tgz 打包的精简版独立运行说明
├── src/
│   ├── house/                    # 无 UI 独立运行时内核（Node 22+ ESM）
│   │   ├── core.ts / core-blueprints.ts / core-contract.ts
│   │   │                         # HouseCore 串行队列、生命周期、事件发布、定时器与发布业务
│   │   ├── storage.ts            # HouseStorage：JSON 持久化与 .house-transaction.json WAL
│   │   ├── fsm.ts                # 24h 作息状态机、顺延切换、免打扰与强制唤醒
│   │   ├── ledger.ts             # 多会话增量账本（peek 不消费、commit 才推进、代次隔离）
│   │   ├── position-move.ts / reanchor.ts
│   │   │                         # 自主移动校验、寻路、同房落脚点切换与重锚回退
│   │   ├── baker.ts / baker-*.ts # 发布期一次性空间烘焙（网格、视线、L1/L2、家具视角、Diff）
│   │   ├── flood-fill.ts / geometry.ts / validator.ts / validation-*.ts
│   │   │                         # 坐标归一化、封闭房间识别与阻断/警告级户型校验
│   │   ├── catalog*.ts / modular-*.ts / templates.ts
│   │   │                         # 家具目录、组合命名与默认预设户型
│   │   ├── v1-protocol.ts / v1-context.ts / v1-snapshot.ts / v1-operations.ts / v1-idempotency.ts / v1-routes.ts / v1-assets.ts
│   │   │                         # /v1 Zod 校验、快照/增量渲染、持久化幂等与 PNG 资产分发
│   │   ├── sidecar*.ts           # CLI/ESM 启动器、SQLite 目录互斥锁、路由隔离与日志脱敏
│   │   └── http-*.ts             # WebUI 静态托管、/api/house/* 控制台、SSE 与 PNG 图片渲染
│   └── house-web/                # 浏览器可视化控制台（React 18 + Canvas）
│       ├── app/                  # 启动外壳、鉴权门禁、冷启动模板引导与视口适配
│       ├── core/                 # 纯逻辑编辑器状态机、墙/门窗/家具操作与 HTTP 协议类型
│       ├── canvas/               # 2D 平面图渲染器与分类家具矢量绘制（furniture/）
│       ├── views/                # 三大视图：房屋总览(Live)、装修编辑(Edit)、作息(Schedule)
│       └── design/               # 温暖米白配色 Token、控件与时间选择器
├── scripts/
│   ├── package-house-sidecar.mjs # 组装独立分发的 youabode .tgz 包与第三方许可声明
│   ├── check-oss-hygiene.mjs     # 开源防泄露门禁（私密路径、凭据、Cookie、本机路径检查）
│   └── house-web-dev.mjs         # 本地前端预览脚本（pnpm run house:preview）
└── tests/                        # Vitest 单元测试、UI 测试、Sidecar 打包与边界契约测试
```

---

## 一、独立启动、安全边界与 ESM 嵌入

### 1. 构建打包与启动参数

源码仓执行 `pnpm run pack:youabode` 产出零运行时依赖的 `youabode-<version>.tgz`。解包后用 `node package/cli.mjs` 启动，CLI 覆盖同名环境变量：

| CLI 参数 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `--data-dir DIR` | `HOUSE_DATA_DIR` | `~/.youabode/data` | 运行态数据目录；**必须位于代码仓库之外** |
| `--host HOST` | `HOUSE_HOST` | `127.0.0.1` | 监听地址；跨容器使用建议绑定私网并配 WebUI 口令 |
| `--port PORT` | `HOUSE_PORT` | `18790` | 监听端口；传 `0` 自动选空闲端口 |
| `--token TOKEN` | `HOUSE_API_TOKEN` | 无（必填） | `/v1/*` Bearer 令牌；可见 ASCII，无空格与逗号 |
| `--webui-password PW` | `HOUSE_WEBUI_PASSWORD` | 空 | WebUI 口令（≤512 字符），**禁止与 `HOUSE_API_TOKEN` 相同** |
| `--features LIST` | `HOUSE_FEATURES` | `cmd,move` | 特性开关：`cmd,move,delta,assets,l2`（`assets` 对应独立非必选 `op-Assets` 调用插件内图片）；空串 `''` 为纯 L0 |

新目录无预置已发布图纸或会话：打开 `http://127.0.0.1:18790/` 挑模板点击「发布并应用」即激活世界。退出发送 `SIGINT`/`SIGTERM`，进程按“停监听 → 等待在途请求 → 刷盘停内核 → 释放目录锁”顺序优雅关闭。

### 2. 安全隔离与实例边界

- **双鉴权严格隔离**：`/v1/*` 仅校验 `Authorization: Bearer <token>`（SHA-256 + `timingSafeEqual`），WebUI Cookie 永不放行 `/v1/*`；`/api/house/*` 一旦检测到 `Authorization` 头直接 `403`，阻断机器令牌越权访问控制台。
- **远端控制台保护**：监听非回环地址且未设 `HOUSE_WEBUI_PASSWORD` 时，`/api/house/*` 自动禁用（`403`）。
- **单写入互斥与世界隔离**：`sidecar-directory.ts` 通过 `.youabode.lock.sqlite` 独占目录锁，防止双进程写坏状态。**一个实例对应一个独立人格世界**：不同人格分开 `--data-dir`；同一人格的多个聊天会话共享世界状态，账本按 `scope` 隔离。
- **低基数错误与日志脱敏**：机器接口请求体上限 64 KiB，错误只返回低基数 `code`，不回显请求体或密钥；请求日志仅记录路由模板与进程随机密钥 HMAC-SHA256 后的 `scopeHash`。

### 3. ESM 直接嵌入（TypeScript 宿主）

```ts
import {
  HouseCore, HouseStorage, createHouseSidecar,
  type HouseV1ContextRequest, type HouseV1MetaResponse,
} from 'youabode'
```

- 仅 `import` 不监听端口、不写磁盘。需要 HTTP + WebUI 时调用 `await createHouseSidecar({ dataDir, token })`，停机调用 `await sidecar.close()`。
- L2 深度宿主可通过 `sidecar.core` 或独占目录的 `new HouseCore({ dataDir })`（自行 `start()`/`stop()`）接入原生能力：
  - `core.subscribe(listener)`：订阅 `dnd.ended`（触发代收补发）、`schedule.switched`、`state.mutated`、`blueprint.saved`；
  - `core.triggerForceWake(sessionId, callerName)`：执行 `/强制唤醒` 并开启临时唤醒窗口；
  - `core.prepareReanchorSnapshot(sessionId)` / `core.dropSessionLedger(sessionId)`：配合 `/new` 或上下文截断重建空间锚点。

---

## 二、`/v1/*` 接口契约与接线验收标准

### 1. 能力分层与启用前提

| 层级 | 特性开关 | 涉及端点 | 宿主前提 |
|---|---|---|---|
| **L0 基础闭环** | `--features ''` | `/v1/meta`、`/v1/context`（`snapshot`） | 1 个发模前临时注入钩子即可；含近期动态、装修黏性与热聊顺延 |
| **L1-Cmd** | `cmd` | `/v1/ingress` | 可在调 LLM 前拦截命令并直接回复 |
| **L1-Move** | `move` | `/v1/move` | 支持注册 Function Tool 并由宿主注入 `turnId`/`callId` |
| **L1-Delta** | `delta` | `/v1/context`（`delta`）、`/v1/complete` | **仅宿主可确认回复持久化且需精确游标时启用**；否则用 `snapshot` |
| **op-Assets** | `assets` | `/v1/assets/{id}` | 并列于 L 系列的独立非必选档：宿主支持原生图片字节处理并需调用插件内图片时按需选开（切勿向聊天输出私有接口 URL） |

> `l2` 为可选 HTTP 能力。睡眠代收、唤醒补发与新会话重锚见[协议](./house-v1-l2.md)。
>
> `features.events` 恒为 `false`（`GET /v1/events` 返回 `403`）；控制台 SSE 不是机器订阅协议。

**协议演进与多平台适配原则（`apiMajor: 1`）**：
- **通用协议锁死、只增不删改**：已发布的 `/v1/*` 端点及其既有请求/响应字段与语义在 `apiMajor: 1` 内锁死，禁止删除或破坏性修改；后续演进仅允许向后兼容地新增端点、可选字段或能力位/模式（经 `/v1/meta` 协商暴露）。
- **以平台特有胶水为主**：多平台适配统一通过独立薄适配器完成，严禁为单一平台分叉或魔改 `youabode` 本体；若适配暴露通用缺口，须抽象为平台无关的可选扩展合回唯一本体。

### 2. 核心语义、重试幂等与错误码

- **`POST /v1/context`**：
  - `mode: "snapshot"`：与 `delta` 平等的无回执闭环（不建 `session_ledger_*`）。默认（`snapshot.touchActivity !== false`）在串行事务内结算作息并刷新 `lastReplyAt`（保留热聊顺延），输出时间窗近期 `[事件]`（`recent_activity_log.json`，默认 12h / 8 条，含 3 分钟同房折叠）与按 `scope` 保持的黏性装修 Diff（`changesSince`，默认 3 轮或 30 分钟先到者止，最多各可配至 10 轮 / 1440 分钟；`0` 关闭）；仅设 `touchActivity: false` 时纯内存只读投影且不落盘。`snapshot` 可选项仅允许在 `snapshot` 模式下传入（传给 `delta` 返 `400`）。
  - `mode: "delta"`：读取该 `scope` 账本未读 `[事件]` 与单次装修 Diff 并签发一次性 `receipt`；**调用本身不推进游标**，推理失败无需回滚。
  - `layout: "singleTurn"`：适用于无独立系统提示词入口的宿主——`systemBlock` 置空，首段精简 L1 概览（若用户覆盖了 L1 则保留自定义全文）自动拼入 `turnBlock` 头部。
- **`POST /v1/ingress`**：宿主上报 `shape`（`plain` / `addressedPlain` / `other`）与 `addressed`。仅 `plain` 或 `addressedPlain && addressed` 且文本精确为 `/状态` 时返回 `decision: "reply"` 阻断 LLM；`/强制唤醒` 返回未启用提示；其余一律 `pass`。
- **`POST /v1/move`**：模型 Tool Schema 仅含 `{ room?, anchor?, activity? }`，**严禁暴露 `scope`/`turnId`/`callId` 给模型**。空参数返回 `moveType: "help"`；同一 `(scope, turnId)` 每轮最多成功移动 3 次（空参数查询与校验失败不计次），超限返回 `rejected`。
- **持久化幂等与回执窗口（`v1-idempotency.ts`）**：
  - `move` / `ingress` 原响应落盘至 `idempotency.v1.json`，保留 **7 天**，共用 **2,048 条**窗口，按 `(tokenId, scope, op, callId/eventId)` 去重；同 ID 改参数返回 `409 idempotency_conflict`。
  - `snapshot` 每 `scope` 的装修黏性状态（`snapshotScopes`）同存 `idempotency.v1.json`，闲置 **7 天**过期、上限 **2,048 条**。
  - `delta` 的 `receipt` 独立占 **2,048 条**窗口，有效 **15 分钟**，容忍客户端 `completedAt` ±5 分钟时钟偏移，且绑定 `(session, turnId, seenRevision, ledgerGeneration)`；过期、图纸重发布或代次变化均返回 `409 invalid_receipt`（直接下轮重拉上下文，切勿伪造回执）。
  - `images` 引用 `{ id, mimeType: 'image/png' }` 有效 **5 分钟**，单张上限 **4 MiB**。

| HTTP | `code` | 含义与宿主处理建议 |
|---|---|---|
| `400` | `invalid_request` | 非 `application/json` 或 Zod 严格字段校验失败 |
| `401` | `unauthorized` | 缺少或错误 Bearer Token |
| `403` | `feature_disabled` / `forbidden` | 特性未启用，或携 Bearer 访问 `/api/house/*` |
| `404` | `not_found` | 未知路由或图片资产已超 5 分钟过期 |
| `409` | `idempotency_conflict` / `invalid_receipt` | 同 ID 换参数重放，或 `delta` 回执失效（重新取上下文） |
| `413` | `body_too_large` | 请求体超过 64 KiB |

### 3. 接线正常工作的端到端验收标准

1. **握手与冷启动**：带 Bearer 调 `GET /v1/meta` 返回 `200`（`apiMajor: 1, ready: true`）；未发布图纸时 `published: false` 且 `/v1/context` 返回空块不阻断聊天；在 WebUI 发布默认户型后立刻返回非空中文屋况。
2. **鉴权隔离**：无 Token 调 `/v1/meta` 返回 `401`；带 Bearer 调 `/api/house/state` 返回 `403`。
3. **L0 无污染闭环**：问“你在哪个房间、屋里有什么”回答准确；临时 `turnBlock` 不写入永久历史；`snapshot` 可见近期 `[事件]`、重发布后 3 轮/30 分钟黏性装修摘要与热聊作息顺延（`touchActivity: false` 保持零落盘）。
4. **L1-Cmd 0 消耗阻断**（若启用 `cmd`）：发送 `/状态` 秒回当前位置与活动且 LLM 调用数增加 **0**；带图/引用消息上报 `shape: "other"` 不被误截；同 `eventId` 重试返回一致。
5. **L1-Move 幂等联动**（若启用 `move`）：触发移动后 WebUI 头像与右侧动态实时更新；重启 Sidecar 用同 `callId` 重放返回原响应，同 `turnId` 累计成功移动达 3 次后换新 `callId` 继续移动被拒（空参数查询与失败调用不计次）。
6. **L1-Delta 事务一致**（若启用 `delta`）：不调 `/v1/complete` 时重复拉取仍见同批未读事件；提交后游标推进；WebUI 改家具并重新发布后，下轮自动收到 `你的房屋被重新装修了：...`。

---

## 三、核心运行逻辑与二次改造指南

```mermaid
flowchart LR
  WebUI["house-web 编辑 / 作息"] -->|/api/house/*| Core["HouseCore 单一串行队列"]
  Core --> Baker["baker.ts 纯程序空间烘焙"]
  Baker --> Storage["HouseStorage WAL 原子落盘"]
  Core --> FSM["fsm.ts 24h 作息状态机"]
  Core --> Ledger["ledger.ts 多会话增量账本"]
  FSM --> Ledger
  Ledger --> V1["/v1/* Bearer 机器协议"]
  Core -.->|ESM 订阅与直调| NativeHost["L2 TypeScript 宿主"]
  V1 --> Adapter["各平台适配插件"]
```

### 1. 纯程序空间烘焙管线（`baker*.ts`）

采用**“发布时一次性编译、运行时零大模型开销”**。点击「发布并应用」后，`bakeHouse(blueprint)` 生成不可变 `BakedHouse`：
- **拓扑与校验**：坐标归一化 → `floodFillRooms` 泛洪识别封闭房间与室外 → `validateParsedBlueprint` 区分阻断错误（无封闭房、不连通、门窗越界）与非阻断警告（无窗、轻度遮挡）。
- **网格与视线**：构建可行走网格、房间轮廓与不透明高大物件视线遮挡。
- **四大产物**：**L1 全屋静态骨架**（`l1StaticPrompt`，支持 WebUI 手动覆盖 `promptOverrides`）；**L2 房间/家具视角**（按进门入口与落脚点预渲染）；**最短路径与阻挡表**（`shortestPathEntryMatrix` / `blockedAnchors`，运行时 O(1) 判路）；**装修 Diff 指纹**（`diffFingerprint` + `computeHouseDiff`，自动算出增删搬迁摘要，同名同类型房间增删相抵）。

### 2. 24 小时作息状态机（`fsm.ts`）

- **时区展开**：按 `schedule.timeZone`（IANA 时区）向过去 3 天、未来 2 天展开精确 UTC 触发点，规避跨日与夏令时问题。
- **延迟顺延（`pendingTransition`）**：跨过时段起点时取 `idleDeadlineAt = lastReplyAt + idleEnterMinutes` 与 `forceDeadlineAt = start + forceEnterMinutes` 的较小值。默认均为 `0` 分钟准点切入；配置顺延（如初始睡觉时段）后，每次收到 `applyReplyTime` 都会动态后推 `idleDeadlineAt`，避免热聊中断。
- **降级与唤醒**：目标被家具堵死时原地更新活动不崩溃；L2 `forceWake()` 进入 `force_wake_window` 临时解除免打扰，超时后 `recoverWake()` 尝试返回原位恢复。

### 3. 多会话增量账本（`ledger.ts`）

- 全局共享唯一 `world_state.json`，每个 `scope`（`/v1` 层自动做 `sha256(tokenId, scope)`）持有独立 `session_ledger_<id>.json` 记录 `cursor` 与 `lastSeenRevision`。
- **`peek` 不消费、`commit` 才推进**：推理失败不丢事件；`dropLedger`/`resetLedgerBaselines` 递增 `generation` 自动作废旧回执；内置 3 分钟同房过渡移动合并、24 小时过期墓碑裁剪、7 天不活跃会话清理。

### 4. 串行队列与 WAL 事务存储（`core.ts` / `storage.ts`）

- `HouseCore` 将 WebUI 编辑、`/v1` 请求与内部 `armTimer` 定时器全部排入 `HouseStorage.enqueue()` 单队列，彻底避免竞态。
- `storage.mutate()` 先以 `wx` + `fsync` + `rename` 写入 `.house-transaction.json`（WAL），再原子替换各脏 JSON 文档，最后删除日志；异常退出重启时 `storage.load()` 自动重放日志恢复多文件一致性。

| 数据目录文件（全部位于仓外 `--data-dir`） | 职责 |
|---|---|
| `house_config.json` | 开关、人格昵称/头像、自定义提示词与状态模板 |
| `draft_blueprint.json` / `blueprint.json` | 编辑器未发布草稿 / 当前已发布图纸 |
| `baked_house.json` / `l1_history.json` | 当前烘焙产物 / 最近 5 版 L1 与 Diff 指纹历史 |
| `schedule.json` | 24 小时作息表与 IANA 时区配置 |
| `world_state.json` / `recent_activity_log.json` | 全局实时状态 / 最近 30 条动态流水 |
| `active_sessions_index.json` / `session_ledger_*.json` | 会话索引、代次计数与各 `scope` 独立游标 |
| `idempotency.v1.json` / `.youabode.lock.sqlite` | `/v1` 幂等、回执与 `snapshot` 黏性表 / 目录互斥锁 |

### 5. 二次改造切入点

- **新增家具 / 绘图样式**：注册 `src/house/catalog-extended.ts`，在 `src/house-web/canvas/furniture/` 新增绘制函数并挂入 `registry.ts`。
- **调整烘焙文案**：修改 `baker-l1.ts`、`baker-l2-render.ts`、`baker-diff.ts`、`house-text.ts`，跑 `npx vitest run tests/house-baker-*` 验证预算。
- **扩展 `/v1` 接口或命令**：同步改 `v1-protocol.ts`、`v1-snapshot.ts`、`v1-context.ts`、`v1-operations.ts`、`v1-routes.ts`（含 `v1-idempotency.ts`），补齐 `tests/house-sidecar-*.spec.ts`。
- **发版门禁**：每次改动后执行 `pnpm run typecheck && pnpm test && pnpm run check:file-size:index && pnpm run check:oss-hygiene`。
