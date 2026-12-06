压缩上下文时，压缩摘要只保留 `AGENTS.md` 及适用的本机/场景规范文件路径，**压缩后首步重读**。

动手前先按场景读取对应文档：

| 场景 | 对应文件 |
| :---: | :---: |
| 本机实测、联调或部署（若文件存在） | `AGENTS.local.md`（未入库，见 `.gitignore`） |
| 架构改造、接口契约与构建打包 | [docs/architecture-and-api.md](docs/architecture-and-api.md) |
| 外部平台接入与分层适配 | [ADAPTION_GUIDE.md](ADAPTION_GUIDE.md) |

冲突优先级：用户最新明确指令 ＞ `AGENTS.local.md`（若存在） ＞ `AGENTS.md` ＞ 其他项目文档 ＞ 代理自主决策。

## 核心原则

- **禁擅自建文件与推送**：无用户明确指令或任务必需不得新建无关文件；未经用户明确要求不主动 `git push`。
- **独立与常驻约束**：保持单内核双导出与零宿主硬耦合；坚持唯一权威定义、最小修复与可重复契约测试（禁锁死本机绝对路径或未入库产物）。
- **适配文案对齐**：适配胶水注入模型的文案须与主仓原生接入在同一场景使用的文案对齐。主仓接口已返回的文案须原样透传；胶水只负责宿主所需的格式和位置，不得改写或添加回复指令。
- **提交与开源卫生门禁**：提交前须通过 `pnpm run check:file-size:index`（见 [scripts/file-size/policy.mjs](scripts/file-size/policy.mjs)）与 `pnpm run check:oss-hygiene`（见 [scripts/check-oss-hygiene.mjs](scripts/check-oss-hygiene.mjs)）。

## 项目文档入口

- **项目总览与安装入口**：[README.md](README.md)、[独立 Sidecar 与 ESM 说明](docs/house-sidecar.md)
- **架构契约与运行逻辑**：[架构与接口切面文档](docs/architecture-and-api.md)
- **平台适配指南与进度**：[适配指南](ADAPTION_GUIDE.md)、[各平台适配情况](docs/adaption-status.md)
