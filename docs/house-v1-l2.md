# Sidecar L2 接线协议

使用 `--features cmd,move,l2` 或在 `HOUSE_FEATURES` 中追加 `l2`。`GET /v1/meta` 返回 `apiMajor: 1` 与 `features.l2: true` 时才接入。所有接口沿用 `/v1` Bearer 鉴权。平台凭证、访问控制、模型调用、会话识别和消息发送均由宿主负责。

宿主为同一聊天入口使用稳定的 `scope`。请传不透明的标识，并在宿主侧维护它到平台会话的映射。机器接口按令牌和会话隔离。`epoch` 初始为 `0`，表示该聊天入口当前对话的代次，成功重锚后更新。`state` 可同步当前代次。在重锚前收到的旧事件须沿用原代次。

| 接口 | 请求 | 返回及用法 |
| --- | --- | --- |
| `POST /v1/l2/state` | `{scope}` | `{enabled,published,dnd,isSleep,forceWakeWindow,epoch}`。读取已结算状态，无业务写入。 |
| `POST /v1/l2/ingress` | `{scope,epoch,eventId,addressed,text,actorLabel?}` | `{decision:"held"}` 说明已持久化，可以静默阻断模型。`pass` 继续交给宿主。宿主先校验权限及消息是否面向机器人，并将附件转换为可阅读的说明。 |
| `POST /v1/l2/wake` | `{scope,epoch,eventId,actorLabel?,claimPending?}` | 成功返回 `{triggered:true,wakeText,batch?}`，临时解除免打扰。传 `claimPending:true` 时，同一事务领取当前会话的积压。未触发时返回 `{triggered:false,replyText}`。宿主仅在识别到已授权的精确唤醒命令（按 `/v1/meta` `commands` 中 `kind:"force_wake"` 动态读取，默认 `/强制唤醒`）后调用。 |
| `GET /v1/l2/ready` | 无 | `{scopes:[{scope,epoch}] }`。列出可主动补发的会话，无业务写入。自然离开免打扰后才列出，临时唤醒期间等来信或唤醒命令。宿主始终复核本地路由及权限。 |
| `POST /v1/l2/claim` | `{scope,epoch,requestId,trigger}` | `{batch:null}` 或 `{batch:{receipt,expiresAt,messages:[{receivedAt,text,actorLabel?}]}}`。`background` 用于主动补回，`inbound` 用于实际新来信。按收到顺序领取，每会话同时一批。 |
| `POST /v1/l2/settle` | `{scope,epoch,receipt,outcome}` | `{applied:true}`。宿主确认平台受理后提交 `delivered`，清除该批并刷新热聊活动时间。发送失败或结果不明时提交 `defer`，留言保留到下一次真实来信。 |
| `POST /v1/l2/reanchor` | `{scope,epoch,changeId}` | `{epoch,anchorText}`。在宿主确认对话切换后调用。撤销旧代次的待补发与领取记录，同时清理该会话的增量账本与快照装修提醒状态，并重新建立当前位置锚点。可用 `anchorText` 作为新对话第一轮的临时屋况，或用该会话的快照上下文。 |

自然醒后的主动发送失败时，收到新消息后用 `inbound` 领取，并结合当前来信处理。`wakeText` 仅供调用会话使用。可以继续使用既有 `/v1/context` 注入屋况。主动模型调用可用 `snapshot.touchActivity:false` 读取，投递确认后才刷新热聊时间。

当 `/v1/meta` 返回 `l2Options.claimLimit: true`，`claim` 和传入 `claimPending: true` 的 `wake` 可附带正整数 `limit`，按顺序领取最多指定条数。实际领取量受当前积压约束。省略时最多领取 15 条。升级前已领取的批次在重试时保持原样。

留言与重试记录最长保留 7 天。单会话最多代收 24 条，正文上限 2,048 个 UTF-16 代码单元。实例最多积压 512 条、登记 512 个会话。超额返回 `409 mailbox_full`，宿主应明确提示暂存失败。会话在闲置 7 天后可重新登记。留言正文仅进入仓外数据目录的 `mailbox.v1.json` 及写入期间的事务日志。

领取有效期为 5 分钟。重试同一个 `requestId` 可取回有效的同一批。后台领取逾期后由下次真实来信兜底。`stale_epoch` 表示宿主需核对当前对话，`invalid_delivery_receipt` 表示这次领取已失效。同一事件换参数或同一投递确认换结论时返回 `idempotency_conflict`。超时后的重复发送仍取决于平台是否提供去重能力。宿主须在发送前重新检查对话是否已切换。

已有 `/v1/ingress` 按当前生效命令别名（默认 `/状态` 与 `/强制唤醒`）保持原有行为。`features.events` 仍为 `false`，`GET /v1/events` 仍返回 `403`。
