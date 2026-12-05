# 各平台 / 插件适配情况

本页汇总「筑由（youabode）」在各类机器人框架与聊天桥接插件上的真实适配进度，便于**普通用户查能不能直接装**、**开发者认领未适配平台**，也便于 **AI 编程助手快速判断当前平台该走现成插件还是按 [ADAPTION_GUIDE.md](../ADAPTION_GUIDE.md) 现场接线**。

> **当前状态**：AstrBot `v4.29.1` 与 `qq_official` 已完成 `L0 + Cmd + Move + L2` 实测，宿主源码零改动。欢迎在 [Issue](https://github.com/Stonogic086/youabode/issues) 或 PR 登记其他平台的实测。

---

## 一、状态与能力图例（人机共读口径）

### 适配状态

| 标记 | 含义 | 准入门槛 |
|---|---|---|
| ![开箱可用](https://img.shields.io/badge/%E5%BC%80%E7%AE%B1%E5%8F%AF%E7%94%A8-166534) | 平台一键安装或一行安装命令即可直接使用 | 至少 1 次完整端到端实测通过 |
| ![完全适配](https://img.shields.io/badge/%E5%AE%8C%E5%85%A8%E9%80%82%E9%85%8D-22c55e) | 已有包含 L2 的适配方案，可以按文档安装 | 至少 1 次实测跑通 L2 闭环，各增强项见能力矩阵 |
| ![部分适配](https://img.shields.io/badge/%E9%83%A8%E5%88%86%E9%80%82%E9%85%8D-ca8a04) | 尚未达到 L2 层级的适配（如仅完成 L0 或 L0 + 部分 L1 能力） | 至少 1 次实测跑通 L0 及所声明能力位 |
| ![适配中 / 待验证](https://img.shields.io/badge/%E9%80%82%E9%85%8D%E4%B8%AD%20%2F%20%E5%BE%85%E9%AA%8C%E8%AF%81-ea580c) | 正在开发、已有理论方案或等待真机复测 | 需附关联 Issue / PR 链接 |
| ![暂不可行](https://img.shields.io/badge/%E6%9A%82%E4%B8%8D%E5%8F%AF%E8%A1%8C-dc2626) | 宿主缺少关键扩展点或存在已知阻断 | 需写明具体阻断原因 |
| ![尚无记录](https://img.shields.io/badge/%E5%B0%9A%E6%97%A0%E8%AE%B0%E5%BD%95-64748b) | 暂无公开实测登记或社区认领 | — |

### 核心能力短码（对应 `GET /v1/meta` 特性位）

- `L0`：基础空间与作息上下文注入（`POST /v1/context` `snapshot` 模式）
- `Cmd`：`/状态` 0 Token 确定性回复（`POST /v1/ingress`）
- `Move`：AI 自主移动工具（`POST /v1/move` / `position_move`）
- `Delta`：精准持久化增量 `[事件]` 游标与单次装修 Diff（`POST /v1/complete`；未开启时由 `snapshot` 闭环提供近期时间窗、装修黏性提醒与热聊顺延）
- `L2`：通过 Sidecar 可选 HTTP 或 ESM 实现代收补发、`/强制唤醒` 与 `/new` 重锚

### 可选扩展（`op` 组）

- `op-Assets`（原 `Img`）：按需调用插件内图片，由 `GET /v1/assets/{id}` 返回 PNG 字节供宿主处理。

单项取值统一使用：`✅` 实测通过 / `⚠️` 受限可用（须在卡片写明限制） / `❌` 不支持或未接 / `—` 未测试。其中 `op-Assets` 为独立并列于 L 系列的非必选档，不影响核心适配状态定级。

### 宿主改动标记

- `0 改动`：纯外挂插件或独立扩展，不修改宿主/桥接核心源码
- `微改宿主`：需改动宿主或桥接源码（须在详情卡片注明改动文件与大致行数）
- `原生内置`：宿主官方/分支原生集成

---

## 二、已登记适配总览

| 平台 / 桥接插件 | 目标版本 | 适配形态 | 状态 | 能力矩阵 (`L0` / `Cmd` / `Move` / `Delta` / `L2` \| `op-Assets`) | 宿主改动 | 仓库 / Issue | 最后验证 |
|---|---|---|---|---|---|---|---|
| **AstrBot**（`astrbot_plugin_youabode`） | `v4.29.1`（`qq_official`） / 插件 `v0.1.0` / `youabode v0.1.1` 开发构建 | 独立 Star 插件（Python） | ![开箱可用](https://img.shields.io/badge/%E5%BC%80%E7%AE%B1%E5%8F%AF%E7%94%A8-166534) | ✅ / ✅ / ✅ / ❌ / ✅ \| ❌ | `0 改动` | 首发准备中 | 2026-12-06 |

### 优先关注队列（尚未登记实测，欢迎认领）

以下平台已在 [ADAPTION_GUIDE.md](../ADAPTION_GUIDE.md) 整理了架构调研与专项接线卡，但仍缺少独立开源仓的真机实测与开箱插件登记：

| 平台 / 插件 | 预研基线版本 | 预期形态 | 当前状态 | 参考接线卡 |
|---|---|---|---|---|
| **MaiBot** | `v1.4.9` + SDK `v2.23.0` | MaiSaka Runner 插件（Python） | ![尚无记录](https://img.shields.io/badge/%E5%B0%9A%E6%97%A0%E8%AE%B0%E5%BD%95-64748b) | `ADAPTION_GUIDE.md` 专项卡 B |
| **DSH + `@xmanrui/dsh-im`** | `5.10.0`（官方 QQ Bot） | DSH 插件（`Cmd` 需征得同意微改桥） | ![尚无记录](https://img.shields.io/badge/%E5%B0%9A%E6%97%A0%E8%AE%B0%E5%BD%95-64748b) | `ADAPTION_GUIDE.md` 专项卡 C |
| **DSH + `luyanci/dsh-im`** | OneBot v11 分支 | DSH 插件（`Cmd` 需征得同意微改桥） | ![尚无记录](https://img.shields.io/badge/%E5%B0%9A%E6%97%A0%E8%AE%B0%E5%BD%95-64748b) | `ADAPTION_GUIDE.md` 专项卡 D |

---

## 三、单平台适配详情卡片

> 总览表每新增一条 `开箱可用` / `完全适配` / `部分适配` / `适配中` / `暂不可行` 记录，均在本节追加一张对应卡片（按平台字母序排列），把安装入口、验收证据与已知坑点写清楚，避免主表塞进大段文字。

### AstrBot（`astrbot_plugin_youabode`）

- **目标版本**：宿主 `AstrBot v4.29.1`（`qq_official`）/ `astrbot_plugin_youabode v0.1.0` / `youabode v0.1.1` 开发构建
- **适配形态**：独立 Star 插件（Python，纯 HTTP 调 Sidecar，独立插件仓待公开）
- **当前状态**：![开箱可用](https://img.shields.io/badge/%E5%BC%80%E7%AE%B1%E5%8F%AF%E7%94%A8-166534)，首发准备中，官方市场待提交审核。
- **能力实测**：`L0` ✅ | `Cmd` ✅ | `Move` ✅ | `Delta` ❌ | `L2` ✅ | `op-Assets` ❌。房屋控制台仍可导出平面图。
- **宿主改动**：`0 改动`
- **最后验证**：2026-12-06（Node 24 + Python 3.12，QQ 官方 Bot 私聊与 AstrBot WebUI）。
- **QQ 验收**：睡眠免打扰静默代收、自然醒补发、`/强制唤醒` 当轮模型回复、`/new` 切换后的房屋快照与旧批撤销通过。强制唤醒沿用 AstrBot 分段。QQ 未确认投递时，代收留待下一条新来信。
- **侧栏验收**：在实际管理面板打开总览、装修与作息。草稿保存、户型发布、作息写入和跨页实时更新在独立测试房屋验证。侧栏需要支持插件页面的宿主和带嵌入入口的 Sidecar 构建。
- **已知限制与避坑**：
  1. 若宿主 `cmd_config.json` 启用了 `plugin_set` 插件白名单，必须将 `astrbot_plugin_youabode` 加入白名单（或设为 `["*"]`），否则 `WakingCheckStage` 会跳过插件的全部命令与 `on_llm_request` 钩子；
  2. 宿主启用 `wake_prefix: ["/"]` 时 `event.message_str` 会剥离前缀 `/`，需基于 `event.get_messages()` 原始消息段判定精确 `/状态` 与 `shape`；
  3. `qq_official` 适配器在 C2C 私聊场景会自动前置合成 `@qq_official` 段，判 `shape` 时需忽略该合成段，同时保留 `Reply`/`Image`/`Video`/`Record`/`File` 的 `other` 判定；
  4. `on_llm_response` / `on_agent_done` 均早于历史落库，`Delta` 保持关闭，聊天使用 `snapshot`（近期动态、装修提醒和热聊顺延）；
  5. ⚠️ 群聊发送经过自动测试，群聊真机和其他适配器的 L2 待验证。QQ 主动发送受平台限制。分段补发中途失败时，下一轮可能重复已送达的段落。
- **安装 / 接线入口**：插件仓公开后可用仓库地址安装；市场审核通过后可在客户端搜索「筑由」安装。完整功能需要 AstrBot `v4.29.1` 或以上版本及兼容的 Node.js。其他宿主的接线方法见 [适配指南](../ADAPTION_GUIDE.md)。

---

## 四、文档维护规矩（给贡献者与 AI 助手）

为了保证后续人类与 AI 助手都能放心采信本页信息，更新本文件请遵守以下 5 条规矩：

1. **实测为准，拒绝脑补**：只读过源码未跑通真机/实测的方案，最高只能标 `适配中 / 待验证`；标 `开箱可用`、`完全适配` 或 `部分适配` 必须跑过 [架构与接口切面文档](./architecture-and-api.md) 中的端到端验收标准。
2. **能力位逐项诚实填报**：不要写“全部兼容”等模糊描述，6 个能力位必须逐项标清 `✅ / ⚠️ / ❌ / —`，且所有 `⚠️` 必须在详情卡片说明具体边界或取舍。
3. **版本三要素齐全**：每条记录必须写清「宿主版本 + 桥接插件版本（如有）+ `youabode` 版本」及最后验证日期（`YYYY-MM-DD`）。
4. **隐私与脱敏红线**：禁止贴出真实 QQ 号、群号、Token、Cookie、个人目录路径（如本机用户名路径）或未脱敏的私人聊天记录。
5. **两种登记方式均可**：熟悉 Git 的开发者可直接提 PR 同时更新总览表与详情卡片；不方便提 PR 或仅想反馈坑点、提建议的，直接开 [Issue](https://github.com/Stonogic086/youabode/issues) 粘贴下面模板发帖即可。

### 快速登记模板（可直接复制到 Issue 或详情卡片）

```markdown
### <平台或桥接插件名称>

- **目标版本**：宿主 `<版本号>` / 桥接 `<名称与版本，无则填无>` / `youabode` `<如 v0.1.0>`
- **适配形态**：独立插件 / 接线脚本 / 宿主补丁（附仓库或 PR 链接）
- **当前状态**：开箱可用 / 完全适配 / 部分适配 / 适配中 / 暂不可行
- **能力实测**：`L0` ✅ | `Cmd` ✅ | `Move` ✅ | `Delta` ❌ | `L2` ❌ | `op-Assets` —
- **宿主改动**：0 改动 / 微改宿主（说明改动文件与大致行数）
- **最后验证**：YYYY-MM-DD（模型/运行环境简述，如 Node 22 + Python 3.12）
- **一句话结论**：
- **已知限制与避坑**：
- **安装 / 接线入口**：
```
