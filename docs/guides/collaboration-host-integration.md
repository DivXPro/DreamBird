# 共享场景宿主接入

DreamBird 提供领域验证、资源锁定、幂等回执与客户端。宿主决定谁可以读取或编辑哪一
个场景，并负责网络、权威时间、持久化和多进程协调。

## 权威端初始化

每个场景设置一个权威写入实例。加载宿主已有的工程时可调用
`upgradeSharedScene(state)`，验证并补齐安全旧工程缺少的对象 UID。升级结果应先持
久化，后续使用保存的 UID。验证失败时应隔离异常引用并修复工程后再开放协作。恢复已
运行过的场景要从完整的 `AuthorityRecord` 创建实例，保留原来的工程世代标识、版本
和历史。

```ts
import {
  createSharedAuthority,
  upgradeSharedScene,
  type AuthorityRecord,
  type SharedReceipt,
} from '@dreamerbird/workbench/collaboration'

export function openAuthority(options: {
  scene: string
  initialState: unknown
  restore?: AuthorityRecord
  save: (record: AuthorityRecord) => void
  broadcast: (revision: number) => void
}) {
  const {scene, initialState, restore, save, broadcast} = options
  const authority = createSharedAuthority({
    scene,
    state: restore ? restore.state : upgradeSharedScene(initialState),
    now: Date.now,
    ttl: 6000,
    restore,
    persist: save,
    notify: (receipt: SharedReceipt) => broadcast(receipt.revision),
  })
  if (!restore) save(authority.record())
  return authority
}
```

启用建模事务的 Node.js 宿主可从发行包的公开 WASM 路径加载与当前 SDK 匹配的内核。

```ts
import {readFile} from 'node:fs/promises'
import {configureSharedModeling} from '@dreamerbird/workbench/collaboration'

const kernelUrl = import.meta.resolve(
  '@dreamerbird/workbench/collaboration/kernel.wasm',
)
const bytes = await readFile(new URL(kernelUrl))
const {instance} = await WebAssembly.instantiate(bytes)
configureSharedModeling(instance)
```

启用 IK 还须通过 `configureSharedIK(FullbodySolver)` 传入兼容的
`@dreamerbird/threeik/fullbody` 求解器，并支持工程中已登记的骨架和控制点。模型文
件及其他二进制资产仍由宿主库提供。

启用贴图协作时，宿主按当前场景调用 `configureSharedTextures(ids)` 构造
`SharedDomainContext`，并在 `createSharedAuthority({..., domainContext})` 中传
入。登记表随权威实例显式提供，不与其他场景共享；未提供上下文时贴图写入返回
`INVALID`。无头客户端在本地分析或按能力筛选目标时，也应通过
`createHeadlessSession({..., domainContext})` 传入该场景的上下文。空登记表可用于
只允许解除已有贴图绑定，并拒绝新增未登记引用。

## 动画锚点与模型校准

Playground 的本地和服务端入口分别见 `examples/playground/src/browserEditCatalog.ts` 和 `examples/playground/devEnv/nodeEditCatalog.ts`。两端使用同一份校准目录和动画求值器。已导入工程的模型和动画从工程保存的 GLB 解码。内置和宿主资产通过可信 ID 查找，调用者只提交目标和时间，不能提交视口矩阵。

```ts
import {
  configureAnchorIK,
  createProjectAnchorSampler,
  prepareAnchorDecoder,
  type SharedDomainContext,
} from '@dreamerbird/workbench/collaboration'

async function withAnchorSampling(
  context: SharedDomainContext,
  getClipBytes: (id: string) => Uint8Array | undefined,
): Promise<SharedDomainContext> {
  await prepareAnchorDecoder()
  configureAnchorIK(await import('@dreamerbird/threeik'))
  if (!context.animationCatalog) throw new Error('Missing animation catalog')
  return {
    ...context,
    animationCatalog: {
      ...context.animationCatalog,
      sampleAnchorWorld: createProjectAnchorSampler(context, getClipBytes),
    },
  }
}
```

浏览器部署时需提供 `/draco/` 下的解码器 WASM。服务端可根据登记的动画 ID 同步读取文件，浏览器先用 `createLocalEditClient` 的 `prepareEdit` 加载所需数据。不要将请求中的 ID 直接用作文件名。启用场景地面求解时，宿主静态模型的 `anchorPivots` 可提供 `surface()`，每次返回新建的可射线检测几何体。

宿主也可以通过 `createAnchorWorldSampler` 提供已解码的动画，或者实现 `sampleAnchorWorld`。自定义回调应按传入的工程版本和秒数确定性地重建世界变换，返回列主序 4×4 可逆仿射矩阵。返回 `undefined` 时使用内置静态求值。宿主自定义的实时脚本和未保存的预览不会自动复制到权威端。

## 请求身份与委托

HTTP 入口使用 `POST /collaboration`。SDK 发送
`Authorization: Bearer …`、`X-Scene-Client` 和 JSON 请求信封
`{protocol: 4, request}`。宿主按凭证和项目成员关系创建 `SharedActor`，再调用
`authority.handle(actor, request)`。需要处理浏览器跨域调用时，由宿主明确配置允许
的来源和请求头。

原生导入使用同一 POST 地址，媒体类型为 `application/vnd.dreambird.import-v1`。SDK 调用 `bindEdit(uid, importCommand(modifierId, format, bytes))` 创建编辑，再通过编辑总线提交。`format` 为 `obj`、`glb` 或 `stl`，`bytes` 为 Uint8Array。调用方应保留上传字节直至提交结束。`sharedHttp` 自动打包，宿主校验身份并限制请求体大小后，用 `decodeImportRequest` 解析，再将请求交给同一权威端。旧 JSON 请求继续走原解析路径。

二进制请求的前四字节是大端无符号头长度，随后为 UTF-8 JSON 协议头和按编辑顺序排列的原始文件。每条导入声明字节数和 SHA-256 摘要。权威端在建模前校验内容，导入仅允许固定的 `result = base` 配方。单个文件和每份文档的累计导入上限均为 4 MiB，含头部的请求上限为 8 MiB。

快照可选用二进制传输。客户端在信封顶层传入 `geometry` 数组，最多列出 1,024 个已缓存块的 SHA-256 摘要，空数组表示首次请求。宿主仅在快照请求包含该数组时设置 `request.binary = true`，否则设为 `false`。成功后调用 `encodeGeometryReply(result, geometry)`，有二进制帧时以 `geometryMime` 返回，其他情况沿用 JSON。`sharedHttp` 自动解码并校验内容。参考宿主限制请求体为 8 MiB，快照展开后和分块后各限 128 MiB，增量超过 1 MiB 时回退至完整快照。

持久化可使用 `packGeometry` 和 `unpackGeometry`，通过 `geometryIds` 枚举引用，使用 `geometryId` 校验块内容。先保存块再原子替换清单。文件级备份须同时保留工程文件、同名的 `.geometry` 目录及工程代际对应的 `.textures-*` 目录。也可使用下述独立工程归档。

### 工程归档、复制和缺块恢复

从 `@dreamerbird/workbench/collaboration` 导入 `exportProjectArchive` 与 `importProjectArchive`。仅在可信宿主执行备份。下例中的 `record` 是 `authority.record()` 返回的已展开工程，包含版本、历史、幂等索引和审计回执。

```ts
const bytes = exportProjectArchive(record)
const restored = importProjectArchive(bytes)
```

包含内容寻址贴图时，使用 `exportProjectArchive(record, readTexture)`，读取回调必须在当前授权工程中按 ID 返回原始字节。归档自动使用 `dreambird-project-v2`，在几何块后追加清单 `textures` 指定的贴图块，覆盖当前绑定和历史引用。恢复时传入空的 `Map<string, Uint8Array>` 作为 `importProjectArchive` 第二参数，校验成功后将其中的贴图与工程一同发布。外部宿主定义的资源 ID 仍依赖宿主服务。参考宿主提供 `backup()`，只在独占维护重启且已确认没有未决上传时使用 `collectUnusedTextures: true` 清理孤立贴图。

同工程灾备时，校验备份来源和当前授权，再将 `restored` 传给 `createSharedAuthority` 的 `restore`。宿主另行保管成员、凭证、外部贴图等独立服务的数据。跨工程复制时，宿主先验证源工程读取权限和目标工程创建权限，用 `restored.state` 初始化新权威实例，重新建立成员、代际和请求索引。摘要只校验内容。归档没有签名，不可将用户上传的文件直接当成权威记录。

`dreambird-project-v1` 文件的前 4 字节为大端 uint32 清单字节数，接下来 64 字节为清单 SHA-256 的小写 ASCII 十六进制。UTF-8 JSON 清单含 `format`、`record` 和 `lengths`。块按 `geometryIds(record)` 首次遍历出现顺序连续写入，每个摘要只出现一次，长度同序，拒绝截断、尾随数据、校验失败和未知版本。`$geometry: 1` 记录原文 UTF-16 长度与顺序片段，片段可以是文本、摘要数组或需再引用为 JSON 字符串的嵌套文档。块头为 1 字节类型和 4 字节小端原文码元数，类型 1 至 4 分别表示数组或命令文本、旧 Base64、原始导入和带转义的原始导入。历史中的长命令也采用相同块引用，可与当前文档复用导入数据。

参考宿主每份文件仅允许一个权威写入者。保存先校验现有清单，再写几何块，最后原子重命名带校验和的 `dreambird-authority-v1` 清单。旧版明文记录在下次成功保存时迁移。仅在提交成功后清理本工程目录内未被任何当前对象和撤销、重做记录引用的块。未提交编辑和增量在内存中持有独立值。清理失败在下次保存重试。通过 `createExampleHost({..., recoveryArchive: bytes})` 可用同工程、同代际的可信备份补齐当前清单引用的缺失或损坏块，保留现有权限与回执。备份不全或清单损坏时停止加载。回归用例见 `examples/playground/devEnv/authorityStorage.test.ts`。

| 步骤       | 宿主职责                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 选择场景   | 按路由、凭证和成员记录确定场景，拒绝协议版本不匹配及缺少 `incarnation` 的 `acquire`                                                |
| 绑定会话   | 使用宿主认证的会话与客户端标识派生内部 `session`。同一用户的不同标签页使用不同会话                                                 |
| 检查写权限 | 每个请求重新检查共享模式、场景权限和委托。只读成员只允许读取或临时在线状态请求                                                     |
| 验证委托   | 签发 `delegation: {from, expires, operations, resources, maxEdits}`，将委托主体和范围绑定到该 Agent 会话                           |
| 撤销授权   | 先使凭证失效，再调用 `authority.revoke(actor)` 清理对应会话，或用 `revokeAuthor(actor)` 清理该作者的全部会话，同时终止相关通知连接 |

`preflight` 与 `acquire` 均须携带快照中的 `incarnation`。只读成员设置
`canEdit: false`，状态中的 `access` 返回运行时能力及当前委托范围。每次创建连接应
生成独立的 `X-Scene-Client`。正常退出后，权威端会在租约时长与 10 秒中的较长时间
内拒绝同一会话迟到的在线登记和租约申请。浏览器离开页面时发送可在导航后继续传输的
`leave` 请求，异常退出由权威时钟回收租约。

真实身份、场景、会话和委托全部来自宿主认证。客户端提交的操作意图只包含目标
UID、Pipe 源码与基线等协议数据。Agent 的资源授权覆盖同时读写的全部资源。例如只允
许移动独立盒子时，`operations: ['position']` 的资源范围至少包括其 `object:<uid>`
和 `transform:<uid>`。场景独占操作要求资源通配符，操作通配符与资源通配符分别配
置。宿主额外限制请求体、速率、会话数量、运行时间和渲染资源。

参考宿主在已认证的会话内接收 WebSocket 首帧凭证，再发送十进制场景版本。部署时对
HTTP 和 WebSocket 使用 TLS，校验 WebSocket 的来源和授权，限制认证时长及消息体大
小。标准快照和占用查询返回该场景的数据，资源授权用于限制操作范围。宿主应只向具备
场景级读取权限的会话授予该协议访问。

## 持久化、重启与审计

`persist(record)` 是同步提交点，返回时整条记录必须已可靠保存，失败必须抛出。记录
包含场景内容、工程世代标识 `incarnation`、全局及资源版本、独占边界、防护令牌预留
上限、幂等请求索引、个人历史及审计。恢复时原样传入 `restore`。活跃租约和在线状态
存放在内存，重启时清空，已预留的 fencing token 区间不会重复发放。已有回执可由原
会话和请求 ID 查询。若宿主切换到全新记录，客户端检测工程世代变化后停止写入并需要
创建新会话。

参考宿主将共享开关和成员授权写入记录的 `membership`，不保存访问凭证。重启后保留
撤权和关闭状态。缺少成员记录的旧文件默认关闭共享，迁移时由宿主核实授权并补齐成
员。Agent 历史按身份和委托来源隔离，撤销及重做回执用 `linked` 与
`linkedRevision` 指向原请求及版本。

参考宿主默认使用内存，可选择用临时文件写入并原子重命名保存整条记录。生产环境若使
用异步数据库，应在权威进程或事务协调适配层实现可确认的同步持久化边界。同一场景由
多个进程接入时，宿主应将请求集中到唯一权威所有者，或提供覆盖租约、校验、持久化和
故障切换的等价协调。简单地在多个工作进程中各自创建内存权威实例会产生分叉。当前参
考实现保存完整历史和回执索引，大型长运行工程需要宿主设计备份、容量管理及保持幂等
和历史语义的保留策略。

权威端在内存中保留最近有限版本的增量索引，用于按版本游标返回对象变化补丁；索引只
保存变化键和资源键，不保留历史工程副本。重启恢复后缓存为空，已有客户端会自动回退
读取一次完整快照，随后恢复增量请求。宿主不需要持久化补丁缓存。若后续工程字段超出
对象表补丁覆盖范围，权威端会清空缓存并回退完整快照。

`notify(receipt)` 在持久化成功后触发。回执包含 `requestId`、`base`、`revision`、
认证后的参与者与会话、可选委托来源、权威时间、操作名、实际读写资源和撤销或重做关
联。重复提交返回原回执。临时在线状态独立于持久化历史，生产日志须避免存放凭证及
Pipe 中可能含有的敏感内容。

## 从 P3 宿主迁移

1. 进入共享模式前完成当前工程保存，核对稳定 UID 和资产引用，初始化协议 4 记录。
2. 用同一共享模式开关保护 P3 位置接口、旧的整场景保存接口、Saaz 写入及其他直写入
   口。退出共享模式前结清未决请求、撤销租约，恢复最后确认的权威工程。
3. 用协议 4 的客户端替换 P3 位置编辑表单。挂载 Workbench 时以权威快照作为初始场
   景，调用 `connectSharedWorkbench` 并订阅协议通知。
4. 提供独立 Agent 凭证及可选的隔离渲染适配器。为集成测试保留权限撤销、丢回执重
   试、权威重启和旧客户端写入保护用例。

可运行的单进程参考见
[Playground 宿主](../../examples/playground/devEnv/sharedHost.ts)和[网络集成测试](../../examples/playground/devEnv/collaboration.integration.ts)。
这些文件演示协议适配与本机持久化，宿主仍需实现自身的认证、路由和存储。

## 查询领域命令与恢复事务

从 `@dreamerbird/workbench/collaboration` 导入 `describeEdits`、`createAgentEditApi` 和 `createSharedEditBus`。本地总线可直接传给 `createAgentEditApi`。以下示例的 `client` 已完成 `join()`，`uid` 来自当前快照。

```ts
const bus = createSharedEditBus(client)
const agent = createAgentEditApi(bus)
const {revision} = bus.snapshot()!
const commands = [{uid, operation: 'position' as const, args: [1, 2, 3]}]
const plan = await agent.preflight(commands, revision)
if (plan.ok) {
  console.log(plan.scope, plan.reversible)
  const result = await agent.submit(commands, revision)
  if (result.ok) console.log(result.receipt)
}
```

`describeEdits()` 列出参数、目标种类、运行时要求、权限与历史边界。参数名后的 `?` 表示可选值，`parameters...` 的形式由第一个子命令决定。调用者以 `preflight` 返回的 `scope.reads`、`scope.writes`、`scope.exclusive` 和 `reversible` 判断具体依赖与撤销能力。预检不会占用资源，执行时仍会重新校验。需要交互确认时先 `begin`，再 `commit` 或 `cancel`。旧静态变换可调用 `agent.patch(uid, {rotation: {x, y, z}}, revision)`。旋转使用弧度，位置、旋转及缩放均需完整 XYZ，混入其他字段会拒绝整个批次。

共享提交失去回执时调用 `recover()` 或 `retry()`。客户端先查询待确认请求，再决定是否重放。已知请求 ID 可调用 `receipt(requestId)`。本地异步保存失败后可立即 `retry()`，同一个总线实例只保留最近一次失败的候选记录。取消或发起下一次保存将放弃该候选。宿主的异步持久化适配器应按请求 ID 幂等写入，成功后才兑现 Promise。

### 绑定 Scene Pipe 与旧 Agent 命令

独立的 `describeEdits()` 是完整语法表。`agent.describeEdits()`、共享总线和 Headless 会话按已知的运行时和授权筛选候选操作。具体资源及参数仍需预检。用 `preflightScript` 和 `submitScript` 将多个已登记操作作为一个原子批次提交，最多 64 步，且不能超过委托上限。每个别名必须由调用者绑定到 UID。选区、显示名称、任意函数、表达式和脚本内的变量查找均不能充当隐式授权。

```ts
const input = {
  script: 'part | position(1,2,3) | rotate(0,90,0)',
  bindings: {part: uid},
}
const base = bus.snapshot()!.revision
const check = await agent.preflightScript(input, base)
if (check.ok) await agent.submitScript(input, base)
```

已有 JS 调用可从同一包导入 `createDelegatedAgentApi`，传入独立授权且已加入场景的 Agent 客户端。读取 `legacy.describe().revision` 并显式传给 `expectedRevision`。支持 `legacy.objects.update({objectId: 'model:Box', props: {position: {x: 1, y: 2, z: 3}}, expectedRevision})`、`legacy.objects.delete({objectId, expectedRevision})` 和 `legacy.history.undo({expectedRevision})`、`redo`。对象 ID 的后缀为登记键，更新仅支持完整静态变换。删除只支持领域允许的模型、路径和相机。撤销和重做只使用本作者的历史。场景代际变化后需重新加入并创建新适配器。

`connectSharedWorkbench` 保护已连接工程，旧 Studio 事务和临时预览的提交均不能直接改写其工程数据。读取存档返回已提交状态，不包含拖动预览。客户端用经过授权的快照更新投影。断开后保持保护，切换工程需按原流程卸载并调用 `resetWorkbench()`。旧注册表不会继承用户权限。旧 `objects.rename` 修改显示标签，与修改登记键的 `name` 语义不同，不能互换。

### 为 HTTP Bridge 单独委托权限

将一个已加入场景、具有独立 Agent 授权的客户端传入 `agent.bridge.editClient`。宿主负责关闭此客户端。此连接的 `POST /v1/commands` 仅公开以下方法，并继续使用原有 Bridge 认证与请求去重。未配置时沿用旧的 Bridge 命令集。

- `edits.describe` 接受空对象，返回场景、代际、版本、授权允许的候选操作和批次上限。
- `edits.preflight` 和 `edits.submit` 接受 `{incarnation, base, commands}`。代际和版本取自上一步，`commands` 为示例中的命令数组。两者均由权威端核对实际目标与全部依赖。
- `edits.preflightScript` 和 `edits.submitScript` 接受 `{incarnation, base, script, bindings}`。同一批次内任何操作失败，整个批次都不会提交。
- `edits.preflightPatch` 和 `edits.submitPatch` 接受 `{incarnation, base, uid, props}`，遵循上文的完整 XYZ 静态变换约束。
- `objects.update`、`objects.delete`、`history.undo` 和 `history.redo` 使用上文委托 JS 接口的参数，版本取自 `edits.describe`。回执中的作者为受委托的 Agent。
- `edits.recover` 接受空对象，恢复该客户端的待确认请求。无待确认请求时刷新场景。
- 二进制上传使用前文的导入协议。此 Bridge 只接受结构化 JSON 命令，未开放旧工程补丁、任意脚本、任务流或文件水合。

### 受委托会话的数值关键帧

使用 `createDelegatedAgentApi(client)` 或已绑定该会话的 HTTP 桥接。方法 `keyframes.list`、`inspect`、`set`、`move`、`delete` 和 `setCurve` 都需要当前 `expectedRevision`。目标采用 `camera:Shot` 或 `path:Rail` 这样的登记 ID。属性路径按层级拆开，例如 `['position', 'x']`。仅支持已声明的数值轨道。后端按观察版本将时间解析为关键帧 ID，遇到版本过期应重新观察。

```ts
const api = createDelegatedAgentApi(client)
const target = {objectId: 'camera:Shot', propPath: ['position', 'x']}
const {revision} = api.describe()
const result = await api.keyframes.set({
  ...target, expectedRevision: revision, at: 1, value: 2, snap: true,
})
const keys = await api.keyframes.list({...target, expectedRevision: result.revision})
```

`inspect` 不读取用户的播放头，省略 `at` 时从第 0 秒检查。贝塞尔区间需要同时调整相邻两端的控制柄，委托限额必须允许一次事务提交两条命令。原生时间轴支持单个数值关键帧的吸附拖动和删除。多选操作保持禁用，避免只提交选区中的一部分。
