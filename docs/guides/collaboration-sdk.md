# 资源级协作 SDK

浏览器和 Node.js 都可从 `@dreamerbird/workbench/collaboration` 导入协作 SDK。该
入口提供 ESM 和 TypeScript 声明，纯协议操作无需加载 React、DOM 或渲染
器。Workbench 的 React 接入从包根导入，参
见[嵌入指南](./workbench-embedding.md#资源级共享场景)。

## 协议与接口

资源级协作使用协议 4，`sharedHttp` 发送
`{protocol: 4, request}`。`createRemoteScene`、`submitRemotePosition` 和
`moveStaticTarget` 保留给 P3 客户端。P3 使用场景级版本与不同的写入接口。切换到协
议 4 后，宿主须关闭同一场景的 P3 写入入口及其他整场景写入路径。

| 接口                                                                   | 用途                                                                  |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `sharedHttp(url, token, clientKey?, timeoutMs?)`                       | 创建 HTTP 传输，默认请求超时 10 秒，支持 WebSocket 时订阅版本通知     |
| `createSharedClient({transport, pollMs?})`                             | 建立共享会话，协调租约、提交、同步与个人历史                          |
| `createHeadlessSession({transport, pollMs?, render?, domainContext?})` | 增加目标查询、依赖分析、Pipe、回执查询与观察                          |
| `createSharedAuthority(options)`                                       | 从宿主认证的身份、可选 `domainContext` 和当前工程验证并执行协议请求   |
| `configureSharedTextures(ids)`                                         | 构造该场景的贴图登记上下文，交由权威端与无头会话显式传入              |
| `sharedTargets(state)`、`sharedCapabilities`                           | 查询场景目标及协议支持的操作                                          |
| `applySharedEdits(state, edits, domainContext?)`                       | 从工程和 Pipe 推导变化及读写范围。正式提交使用权威端                  |
| `upgradeSharedScene(state)`                                            | 由宿主验证旧工程并为缺少 UID 的对象补齐标识。保存升级结果后再开放共享 |

## 提交与恢复

1. 调用 `client.join()`，检查结果并从 `client.view().snapshot` 读取工程和版本。
2. 用该版本规划 `{uid, source}`。例如，`source: 'target | position(1, 0, 0)'` 将
   指定 UID 绑定为 `target`，设置绝对位置，单位为米。
3. 可先调用 `await client.preflight(edits, base)`，检查结果中的 `ok` 和
   `scope`。权威端按当前授权、占用、版本和真实依赖核验，不分配租约，不写入历史。
4. 调用 `client.submit(edits, base)`。多个操作放入同一数组可以原子提交。交互预览
   使用 `begin(edits, base)` 和 `commit(finalEdits)`，或调用 `cancel()` 释放租
   约。只有变换操作可在提交时调整参数，目标、操作和依赖范围须与申请租约时一致。
5. 检查 `result.ok` 和 `result.receipt`，以回执确认事务提交。调用
   `subscribe(listener)` 观察本地快照推进，退出前结清未决请求并调用 `close()`。

`inspect()` 返回租约、参与者状态和权威版本。`presence(selection, action)` 更新当
前会话的临时选区和操作摘要。客户端定期轮询状态和续租，默认轮询周期为 1500 毫秒。
通知携带场景版本。SDK 合并短时间内的更新通知及同会话并发快照读取，并忽略已经处理
的版本。轮询查询权限和在线状态，在收到更高版本或连接恢复时追赶。显式调用
`refresh()` 会执行一次经过鉴权的快照探测，以发现同版本的成员撤销、共享关闭或场景
替换。

| 结果码               | 处理                                                            |
| -------------------- | --------------------------------------------------------------- |
| `LOCKED`             | 查询租约和本地待处理事务，待资源可用后重新观察                  |
| `CONFLICT`           | 读取最新快照，检查目标及依赖，重新决定操作                      |
| `EXPIRED`            | 原租约已失效，重新观察后可申请新租约                            |
| `UNKNOWN`            | 调用 `recover()` 核对原回执。回执缺失且场景世代一致时重试原请求 |
| `OFFLINE`            | 等待传输恢复。如有未决提交，先调用 `recover()`                  |
| `DENIED`、`DISABLED` | 停止写入，由宿主核对授权及共享模式                              |
| `INVALID`            | 检查 Pipe 参数、目标及依赖                                      |
| `BOUNDARY`           | 当前方向没有可安全执行的个人历史事务                            |

权威端的 `CONFLICT`、`LOCKED` 和 `EXPIRED` 结果包含结构化 `details` 和
`nextAction`，并保留既有 `code` 和 `message`。SDK 也在 `client.view().error` 中
保留这些字段。`details.revision` 和 `details.incarnation` 指向当前权威版本。出现
资源争用或旧基线时，结果可附带 `base`、`resources`、`targets` 或 `expires`。按
`nextAction` 的 `observe`、`inspect`、`acquire` 或 `join` 值选择下一步。兼容客户
端可按 `code` 处理缺少可选字段的结果。

SDK 保存已确认回执，即使随后的同步出现错误，调用方仍可从原成功结果和
`client.view().receipt` 获取该回执。结果未知或回执查询遭拒时保留原请求，调用
`recover()` 后先确认回执，再验证场景世代。SDK 将待确认请求保存在当前实例内存中。
跨进程或页面重载时，宿主如需继续核对回执，应保留原会话标识及请求 ID。关闭会话会
释放租约和在线状态。已提交的数据由权威端保留。

## 增量快照

`{kind: 'snapshot'}` 返回完整 `snapshot`。持有快照的客户端可在请求中添加
`since: {scene, incarnation, revision}`。权威端返回完整 `snapshot` 或 `delta`。
增量的 `base` 对应请求版本，`revision` 对应当前版本。 `put` 按对象键替换
`sheetsById.Scene.staticOverrides.byObject` 中的完整对象字段，`remove` 列出需删
除的对象键，`versions` 包含该区间内写入资源的最终版本戳。推进版本的增量须有对象
变更和资源版本戳。`checksum` 校验替换键、删除键和资源版本戳的完整性。共享网格或
材质可由多个对象共用，因此校验覆盖整个清单。

计算校验和时，依次将替换键数组、删除键数组和 `[资源键, generation, revision]` 数
组放入一个数组。各数组按键的 UTF-16 码元顺序排列。使用 `JSON.stringify` 序列化
后，对 UTF-8 字节计算 32 位 FNV-1a，并编码成 8 位小写十六进制。校验和用于检测缺
项，传输鉴权由宿主处理。同版本返回空增量，SDK 保留已有快照引用。仅有资源版本变化
的区间返回完整快照。

缓存缺失、超出限制、工程其他字段变化或世代不匹配时，权威端返回完整快照。旧宿主可
直接返回完整快照。旧宿主以 `INVALID` 拒绝带游标的请求时，SDK 改用无游标请求并在
该会话中沿用完整快照。增量校验失败或旧宿主返回缺少校验和的跨版本增量时，SDK 会执
行一次完整快照读取。使用 `createSharedClient` 或 `createHeadlessSession` 可由
SDK 自动处理合并、校验与回退。应用层仍从 `client.view().snapshot` 获取完整工
程。SDK 发布的快照及内部对象均为只读，应用需要修改副本时可使用
`structuredClone(snapshot)`。

## 资源版本与历史

快照包括 `scene`、`incarnation`、`state`、`revision` 和资源版本表
`versions`。SDK 申请租约时自动携带快照的工程世代标识 `incarnation`，避免将整份场
景替换前的基线应用到新的权威记录上。每项资源版本由 `generation` 和最近写入的全局
`revision` 组成。资源的删除和创建推进代际，版本表保留删除后的记录。未写入版本表
的资源以初始版本处理。对象使用工程中持久保存的 UID。独立资源可以共享同一个提交基
线，两笔提交分别获得新场景版本。读写依赖发生变化时，旧基线会被拒绝。场景独占操作
要求最新全局版本，并为更早的基线建立边界。

申请租约时，权威端重新推导全部读写范围，原子拒绝写写或读写重叠。租约使用权威时
间，绑定场景、作者、会话和 fencing token。提交时重新验证范围、基线、租约及当前权
限。场景变更和回执落盘后才发布版本通知。

`undo()` 和 `redo()` 以当前快照版本申请新事务。历史按参与者类型、ID 和委托来源保
存，可逆变换和满足旧值一致的贴图绑定支持跨会话个人历史。其他作者对关联资源的后续
提交会阻止撤销和重做，即使资源数值已恢复。不同资源上的其他作者提交保留。当前只有
可构造可靠逆操作的 `position`、`rotate`、`scale` 及贴图绑定事务支持个人撤销。包
含不可逆操作的事务清除该作者可撤销历史，场景独占提交也会建立历史边界。

## 协作操作范围

`sharedCapabilities` 描述操作级规则，`sharedTargets(state)` 返回当前场景中每个目
标的候选 `operations`。目标能力随工程状态变化，实际授权和依赖以提交结果为准。

| 范围     | Pipe 命令                                                                                               | 约束                                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 资源并行 | `position`、`rotate`、`scale`                                                                           | 已验证的静态原生物体。位置使用米，旋转使用度，缩放使用正数                                                                                                   |
| 资源独占 | `material`                                                                                              | 受支持的材质槽及参数。共享材质涉及全部实例                                                                                                                   |
| 资源独占 | `bevel`、`resize`、`modeling`、`meshEdit`、`applyModifiers`                                             | 使用现有建模 WASM。共享网格更新全部一致的实例，拓扑写入独占。关联修改器的新建和依赖外部求值的操作受限                                                        |
| 资源独占 | `fk`、`ik`                                                                                              | 受支持的自定义姿势。共享骨架的所有关联实例纳入范围。IK 需要已登记的控制点和宿主配置的求解器                                                                  |
| 资源独占 | `blend_track`、`blend_strip`、`move_strip`、`action_move`、`action_key`、`action_delete`、`root_motion` | 已存在且可分析的轨道、动画块和动作。共享动作修改关键帧须显式传入 `scope="all"`，并校验所有引用文档的通道、资产和骨架兼容性                                   |
| 资源独占 | `path`、`path_clip`、`camera`                                                                           | 路径控制点/进度和已有数值关键帧、第 2 版角色路径片段、拍摄相机参数与已验证静态绑定。追踪被驱动对象变换及下游资源，拒绝未验证动态绑定和冲突通道               |
| 资源独占 | `texture`                                                                                               | 绑定程序化共享材质槽的五类贴图引用，空字符串解除绑定。须由宿主提供该场景的 `domainContext`；空登记表只能解除已有绑定，拒绝未登记引用、原始图片内容和资源冲突 |
| 场景独占 | `mesh`、`duplicate`、`name`、`delete`、`makeIndependent`、`parent`                                      | 支持受控的原生网格创建、复制、改名、删除、独立化及静态程序化模型父级重设。仍被修改器、路径或大纲引用的对象无法删除或改名；父级拒绝循环、剪切和动态层级       |

独立资源上的资源独占操作也可并行。协议 4 的单条 Pipe 编辑接受一个 `target` 命
令，批量提交使用条目数组。现有本地 Scene Pipe 脚本支持更广的语法。Workbench 原生
协作交互目前覆盖上述静态变换，复杂操作通过协作 SDK 提交。

路径、路径片段、摄像机和贴图的语法示例见[复杂资源验收](../verification/p5.md)。
`configureSharedTextures(ids)` 返回当前工程的 `SharedDomainContext`，由宿主传入
`createSharedAuthority({domainContext, ...})`；无头会话可将同一上下文传入
`createHeadlessSession` 与 `analyze()`。未提供上下文时贴图目标被隐藏或拒绝；空登
记表仍允许解除已有绑定，用于显式关闭新贴图引用。

运行方式见[无头协作指南](./headless-collaboration.md)，服务端集成
见[宿主指南](./collaboration-host-integration.md)。
