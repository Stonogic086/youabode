# 独立运行 筑由（youabode）

发行包同时提供 `youabode` 命令和 ESM 库；两者共享同一份内核。运行需要 Node `^22.19.0 || >=24.0.0`，不需要 DSH、Python 包、前端构建工具或额外运行时依赖。

## 启动

发行维护者在源码仓执行 `pnpm run pack:youabode`。使用者将生成的 `.tgz` 解包到程序目录，然后运行：

```sh
# 预先通过本地密钥管理器设置 HOUSE_API_TOKEN；不要把密钥写入命令历史。
node package/cli.mjs --data-dir "$HOME/.youabode/data" --features cmd,move
```

打开 `http://127.0.0.1:18790/`，选择模板并发布。新目录没有预置图纸或会话。WebUI 的可选口令 `HOUSE_WEBUI_PASSWORD` 与机器接口令牌独立。通过 `HOUSE_HOST` / `HOUSE_PORT` 或 `--host` / `--port` 更改监听；跨容器使用时在私网传输，并为控制台设置单独口令。同一数据目录只启动一个写入进程。退出用 SIGINT 或 SIGTERM。

默认启用 `cmd,move`。仅接文本快照可传 `--features ''`。`mode: "snapshot"` 默认提供近期动态时间窗、装修变化黏性提醒与热聊作息顺延；只有宿主可以确认回复已持久化且需要精确游标回执时才启用 `delta`。`assets` 为协议预留的图片资产切面（尚无对应正式功能，不计入核心评级），不要将私有接口地址发到聊天里。一个实例对应一个世界：人格之间分开数据目录；同一人格的世界状态共享，会话账本与回执按 `scope` 隔离。宿主负责群私分流、访问控制及命令回执去重。

```sh
curl --fail -H "Authorization: Bearer $HOUSE_API_TOKEN" http://127.0.0.1:18790/v1/meta
```

支持睡眠代收的宿主可用 `--features cmd,move,l2` 启动，通过 `/v1/meta` 确认 `features.l2`。Sidecar 暂存留言，宿主负责唤醒后的模型回复和聊天投递。接线细节见源码仓的 `docs/house-v1-l2.md`。

## 重试、回执、快照窗口与图片

- `snapshot` 闭环无需 `delta` 回执，也不创建 `session_ledger_*`。近期动态默认投影最近 12 小时内最多 8 条记录（`touchActivity: false` 时纯只读投影且不刷新活跃时间）；各 `scope` 的装修变化黏性状态（默认最多保留 3 轮或 30 分钟，先到者止）持久化于 `idempotency.v1.json`，闲置 7 天过期、最多保留 2,048 个活跃 `scope`。
- `move`、`ingress` 的原响应最多保留 7 天；操作结果共用最近 2,048 条窗口。窗口内按凭证、会话、操作及调用标识去重，更改参数使用原标识返回 `409`。这不是永久历史，一次入站事件是否已回到聊天仍由宿主管理。
- `delta` 回执另存最近 2,048 条，有效 15 分钟。只提交模型实际读取的那一份；保留原 `completedAt` 供重试。过期、图纸修订或会话代次不匹配时重新取上下文，不补造确认。
- `images` 的条目形如 `{ id, mimeType: 'image/png' }`；用同一凭证取 `GET /v1/assets/{id}`。引用限 5 分钟，单张限 4 MiB。`features.events` 为 `false`；控制台的 SSE 不是机器事件接口。
- 运行诊断日志默认写入仓外 `dataDir/logs/youabode.jsonl`（严格零聊天隐私与凭证脱敏，单文件上限 1.8 MiB、最多保留 3 份），CLI 同时将单行结构化 JSONL 按级别输出到 `stdout`（`info`/`debug`）与 `stderr`（`warn`/`error`），方便容器或托管宿主采集；可在控制台「设置 → 日志」实时查看、临时开启 30 分钟详细追踪或一键导出 ≤ 1.8 MiB 的可读 `.log` 文件；「设置 → 通用」支持自定义 `/状态` 与 `/强制唤醒` 命令别名，并经 `GET /v1/meta` 的 `commands` 同步下发。

## 嵌入 TypeScript 宿主

安装该归档后可以 `import { HouseCore, HouseStorage, createHouseSidecar, createHouseConsoleServer } from 'youabode'`；包根同时暴露 `/v1` 的 TypeScript 请求和响应类型，子路径 `youabode/settings` 导出配置校验与默认模板辅助。仅 `import` 不会监听端口。需要 HTTP 服务时调用 `await createHouseSidecar({ dataDir, token, onLog? })`（可选 `onLog` 回调用于直接订阅结构化日志事件），停机时 `await sidecar.close()`。直接构造内核或存储的宿主应显式指定独占的仓外数据目录，自行管理生命周期。前端产物 `house-web/app.js` 另导出平台无关的 `mountHouseConsole(container, transport)`（可选接入 `transport.adapterLogs` 混编宿主适配层日志），供带管理后台的宿主按需嵌入房屋控制台。
