# DreamBird 多人协作 P0 决策记录

排期见 [M26～M37 建模与 P1～P10 协作实施计划](M26-M31-modeling-and-collaboration.md)。现有能力见 [P4～P7 协作实施计划](P4-P7-collaboration.md)。DreamLoom 正式接入前的开发与验收范围见 [P8～P10 统一编辑与协作验收](M26-M31-modeling-and-collaboration.md#统一编辑与协作验收)。

研究基线为 DreamBird 868546ae 和 DreamLoom 10fa4858。P0 完成源码核查和进程内对照实验。[P1 本地预览](../verification/p1.md)和 [P2 本地人机协作](../verification/p2.md)已实现。[P3 双客户端验收](../verification/p3.md)记录联网位置提交和恢复范围。P4～P7 已实现权威端资源保护、受控领域操作、协作者状态及 Headless SDK，完整验收以各阶段记录为准。

## 产品目标和限制

两位用户能在同一个场景同时移动不同的物体。Agent 以受委托的参与者身份加入，独立观察和提交。用户拖动沙发时，其他人可以移动灯光，不能抢写沙发。协作以在线服务端确认为准，允许重新连接。暂不承诺离线自动合并、并发拓扑编辑或实时同步每帧拖动。

**选择** 保留 Saaz 作为 Workbench 本地事务与预览机制。DreamBird 定义会话、变更校验和协调协议，提供本地适配器。联网时 DreamLoom 作为唯一提交裁决方，沿用场景条件保存、回执和变更通知。剧本文档继续使用 Loro。先验证双客户端完整流程，再决定是否优化增量传输。

P4～P7 沿用唯一权威写入方，并将资源校验、租约、领域执行和个人历史封装于共享 SDK。Playground 的参考宿主负责测试传输、授权和持久化。DreamLoom 仍需在现有成员鉴权和场景保存入口接入新协议，确保启用共享后所有写入使用同一权威状态。[宿主接入指南](../guides/collaboration-host-integration.md)

## P0 结论与后续验收

P0 新增 9 个用例，覆盖 Saaz 5 个、Loro 3 个、宿主路由 1 个。连同既有回归，Saaz 75 项、script-core 431 项、场景路由 11 项通过。以下保护措施属于后续开发。保留底层实验记录原始行为，另外在协调器入口验证保护是否生效。

| 风险与证据 | 处理决定 | 必须通过的验收 |
| --- | --- | --- |
| Saaz 实测旧写入覆盖新值 | P2–P3 按场景版本提交。P4 增加资源版本和租约代号 | 暂停 A 的移动，B 提交位置 2，再放行 A 的位置 1。A 收到冲突，重开仍为 2。租约过期后旧持有者也不能写入 |
| Saaz 实测撤销抹掉他人修改 | P3 在远程提交处截断撤销和重做。P6 将个人撤销作为有条件的新事务 | A 移动沙发后 B 再移动，A 撤销不得改变 B 的结果。P6 若 B 只改无依赖的灯光，A 可以撤销沙发移动 |
| Loro 实测收敛后仍有悬空引用 | 新开操作先检查目标和引用。P5 开放删除前先支持依赖扫描，按性能需要再建索引 | 删除沙发和相机跟踪沙发以两种顺序提交，都不能留下失效引用。解除引用与删除必须全部成功或全部回滚 |
| Saaz 源码允许跳过失败回放并推进时钟 | P1 定义提交结果，P2 起以宿主持久化回执为准 | 注入回放失败、落库失败、回执丢失，前两者不能报成功，最后一种重试不得再次执行或增加版本 |
| 仅验证新会话重新加入，未覆盖真实断网 | P3 断线暂停共享写入并保留草稿，重连先查未决提交，再取最新状态 | 分别在发送前、落库后丢回执时断网。重连既不丢草稿也不重复提交。冲突须人工处理或重新观察 |
| 整轮接管会占用编辑器 | P2 将会话与写保护分开，观察和推理不持锁 | 模拟 30 秒推理，用户仍可编辑。用户进入网格编辑后即使松开鼠标，也不得执行积压的 Agent 修改 |

### P1 需要确定的事务边界

本地和网络适配器共用结果语义。宿主先校验身份和作用域，再检查幂等回执。对于新请求，在同一原子提交中校验版本、租约和引用，更新场景并写入回执。确认持久化后再广播。校验失败不能留下部分场景修改。

历史记录应保留事务 ID、作者和委托人、读写资源及其版本、撤销所需的前后值或等价差异，以及原提交回执。撤销关联原事务，使用独立提交 ID。Agent 回滚和用户撤销遵守相同规则。

| 拟议结果 | 调用方行为 |
| --- | --- |
| `COMMITTED` | 记录权威版本并确认保存。旧请求的原回执不能令本地版本倒退 |
| `CONFLICT` | 保留草稿，重新读取场景并评估操作 |
| `LOCKED` | 等待释放或取消，再次提交前复核基线 |
| `INVALID_REFERENCE` | 返回有权限查看的失效目标或阻塞依赖，修正后再提交 |
| `PERMISSION_DENIED` | 停止操作，禁止切换到其他入口重试 |
| `REJECTED` | 明确拒绝并提供原因，保留可修正的输入 |
| `UNKNOWN` | 客户端无法确定结果，先查回执，必要时以原 ID、原基线和相同载荷重试 |

## 可复现实验

[Saaz 探针](../../packages/saaz/src/sceneCollaboration.test.ts)使用两个 SaazFront、独立内存存储和一个 SaazBack。sofa 与 lamp 各为一个数值，模拟位置。测试通过说明复现了下列行为，包括不安全的结果。它们不是期望长期保留的产品行为。

| 条件 | 观测 | 约束 |
| --- | --- | --- |
| 同一基线，A 修改沙发，B 修改灯光 | 两端均保留两项，迟加入者取得 Snapshot | 仅覆盖独立键，整段序列化数据不能照此推断 |
| A 拖动再取消 | B.state 看见 5，B.committedState 仍是 0，取消后显示恢复 | 预览不得参与保存、导出和 Agent 写入基线 |
| 挂起 A 的提交，让 B 先把沙发移到 2，再放行 A 的 1 | 两端最终是 1 | 服务器必须校验基线，禁止旧值直接覆盖 |
| A 把沙发从 0 移到 1，B 再移到 2，A 执行 undo | 两端回到 0 | 跨作者撤销必须有条件，禁止直接发送本地逆操作 |
| B 退出，A 改灯光，B 以新会话重进 | 新会话取回最新值 | 只验证重新加载，未验证同连接重试和未提交草稿恢复 |

DreamLoom 中另有两组对照。

- `packages/script-core/test/scene-collaboration-p0.test.ts` 使用 Loro 1.13.9，两份文档从共同快照离线编辑后交换增量。不同键都保留，重复接收仍收敛。同一标量只留下一个值。删除沙发和新增指向它的相机目标并发执行后，两端都保留了悬空引用。即使更换同步库也需要场景约束校验。
- `apps/server/test/stage-routes.test.ts` 用 Fastify inject 和真实场景保存路由模拟两个操作者的提交顺序。A 的回执丢失后重试取得原 ETag。B 已修改时，携带 A 原 ETag 的逆操作返回 412，保留 B 的 2。此处由测试构造逆请求，当前编辑器还没有自动保护撤销。未验证多账户鉴权。

在 DreamBird 根目录执行 `node_modules/.bin/jest --runInBand packages/saaz/src/`。DreamLoom 根目录执行 `node scripts/with-temp-dir.mjs vitest run packages/script-core/test/scene-collaboration-p0.test.ts`，在其 apps/server 执行 `node ../../scripts/with-temp-dir.mjs vitest run test/stage-routes.test.ts`。

## 源码依据

- [SaazFront](../../packages/saaz/src/front/SaazFront.ts#L235-L252) 将其他参与者的临时事务叠加到显示状态。[committedState](../../packages/saaz/src/front/SaazFront.ts#L1011-L1029) 含本地乐观更新。[waitForBackendSync](../../packages/saaz/src/front/SaazFront.ts#L1338-L1344) 仅等待本地待推送队列清空。三者均不能代替宿主持久化回执。
- [SaazBack](../../packages/saaz/src/back/SaazBack.ts#L182-L261) 按 peerClock 去重，按收到的顺序回放。失败的回放可能跳过并确认。保存异步发起。[读取](../../packages/saaz/src/back/SaazBack.ts#L119-L140) 时钟不一致时返回快照。不能用这个时钟直接充当 If-Match。
- [StudioStore](../../packages/workbench/src/StudioStore/StudioStore.ts#L155-L221) 的历史包含面板选区，直接共享整个 Cell 会带出个人状态。applyCommittedProjectState 会清理项目历史，远程刷新必须验证撤销边界。[远程后端](../../packages/workbench/src/StudioStore/StudioStore.ts#L359-L443) 已能接 tRPC，[现有路由](../../packages/sync-server/src/trpc/routes/projectStateRouter.ts#L27-L55) 接收 dbName 和通用 opts。不可将其与 DreamLoom 的保存接口同时用作权威写入口。
- [Mixer 数据代理](https://github.com/ubisoft/mixer/blob/master/mixer/blender_data/bpy_data_proxy.py#L412-L490) 分离创建、删除、改名和更新。[房间](https://github.com/ubisoft/mixer/blob/master/mixer/broadcaster/apps/server.py#L268-L395) 回放命令追赶进度。[编辑模式](https://github.com/ubisoft/mixer/blob/master/docs/collaborate/work-together.rst) 延迟收发。借用编辑边界，重连时不清空本地草稿。
- Multi-User 的 [DynamicRightSelectTimer](https://gitlab.com/slumber/multi-user/-/blob/74c20b5cbc7a89b80fc55fcc28dbc4b78745a169/multi_user/timers.py#L188-255) 按选区差异调用 lock 和 unlock。[handlers](https://gitlab.com/slumber/multi-user/-/blob/74c20b5cbc7a89b80fc55fcc28dbc4b78745a169/multi_user/handlers.py#L53-108) 结合所有权判断是否提交。DreamBird 允许多人同时查看选中对象，写入开始时再申请排他权，避免 Agent 观察占锁。
- [Unreal Multi-User](https://dev.epicgames.com/documentation/en-us/unreal-engine/multi-user-editing-overview-for-unreal-engine) 拖动期间独占 Actor。借鉴短时保护。以上仅参考设计，不引入插件源码。

## P0 协议草案

1. 宿主校验成员和委托权限，签发作用于剧目、场景和编辑器实例的 sessionId。actorId 记录实际执行者，Agent 另记委托人。peerId 只用于传输。重开窗口生成新会话。
2. 共享对象、资源引用、动画和项目摄像机。观察视角、播放头、选择、工具、临时拖动及面板独立。在线状态可丢弃，不写入工程。Agent 从同一次已提交快照获取图像和对象信息，等待推理时释放保护。
3. 提交携带 sessionId、commitId、baseRevision、操作和目标稳定 ID。Workbench 本地 revision 与服务器 ETag 单独记录。宿主推导受影响资源、验证权限和引用。P2 至 P3 限定绝对位置操作，无法判定安全即拒绝。P3 按整场景版本串行写入。
4. 授权后按作用域、提交 ID 和载荷摘要检查回执。相同请求重放原回执，不同内容拒绝。状态、版本和回执原子落库后通知。网络超时仅重试同一请求。冲突保留草稿，暂停新写入，禁止换新 ETag 重放旧意图。客户端丢失通知时主动比对版本。远程应用不得触发写回循环。
5. P4 才允许不同资源并行。宿主原子取得有序资源集合的短租约，每次授予生成递增代号，提交时复核代号、到期时间、读写依赖版本。旧持有者迟到一律拒绝。仅在读写依赖未变化时，在当前场景上重新求值受支持的语义命令。旧 JSON Patch 不可直接套用。其余命令继续整场景版本校验。协作启用时旧客户端和其他写入口同样受限。
6. P5 的实例移动锁 Object，网格编辑锁共享 Mesh，修改器或布尔操作检查输入及输出，骨架与动作各按实际共享资源保护。删除、改父级等无法可靠列举依赖时退回场景独占。断线停止共享写入，过期草稿保留供检查。
7. P3 起对远程更新前的历史设置撤销边界。P6 的个人撤销作为新提交，要求原操作影响的资源及依赖未再变更。即使值相同也核对版本，冲突时拒绝。租约不替代版本检查。

当前实现使用 `ResourceScope` 和 `ResourceStamp` 表示事务影响范围及资源版本。P4 参考传输以 WebSocket 发送版本通知，客户端按版本游标请求增量快照，缓存缺失或校验失败时回退完整快照，并通过状态查询追赶。P5 使用已验证的网格、动画、路径、相机、贴图和结构操作集合。P6 对可逆变换及满足条件且可生成逆操作的贴图绑定维护个人历史。P7 沿用同一协议接入 Node.js，并由可选渲染适配器提供图像观察。[P4～P7 架构与能力矩阵](P4-P7-collaboration.md#架构与-p3-对照)

## 交付与停止条件

| 阶段 | 验收后才进入下一步 |
| --- | --- |
| P1 会话隔离 | 同进程两会话分别选择、观察和定位时间，互不改变，快照无个人数据。先验证全局单例边界，无需两个完整 UI |
| P2 本地人机 | 一人一 Agent 观察和移动静态物体。输入、拖动、编辑模式优先。旧观察拒绝，保存超时不重复写入，关闭试验可回原模式 |
| P3 双客户端 | 两个已授权用户用独立浏览器交替提交，另一端无需重载。相同版本竞争仅一方成功。断线、丢回执、缺通知、跨剧目和权限撤销均有回归。记录真实场景快照大小与延迟 |
| P4 不同物体并行 | 两人同基线分别移动沙发和灯光均成功，同一沙发只允许一人，租约过期后旧提交拒绝。无法验证依赖的功能留在 P3 |
| P5 复杂资源 | 两实例共享 Mesh、骨骼与动作、布尔输入删除等案例均不能产生悬空引用或覆盖。逐类开放 |
| P6 协作体验 | 独立选区提示和按作者撤销，A 无法撤销 B 的后续编辑，二次撤销和重做也受校验 |
| P7 多 Agent | 独立委托、资源限制、审计与按需渲染。无头执行只扩展已通过相同协议验收的命令 |
| P8 统一编辑 | 各入口复用领域命令，单人可离线提交，共享写入由权威端校验。变换与挤出在两种模式下保存重开结果一致 |
| P9 操作覆盖 | 逐项核对单人工作流与共享原生界面、SDK，验证建模、姿势和动画的预览、提交、取消及撤销边界 |
| P10 一致性验收 | 对照本地单人、共享单人和多人执行结果，验证性能与异常恢复。通过后正式接入 DreamLoom |

P0 没有验证真实 WebSocket 断线、跨进程租约、两个 Workbench 实例或大型网格性能。若 P1 无法隔离状态，先交付只读独立观察。若 P3 同步成本不可接受，先测增量与快照恢复，暂缓并发扩展。
