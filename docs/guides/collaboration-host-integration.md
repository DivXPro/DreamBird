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

## 请求身份与委托

HTTP 入口使用 `POST /collaboration`。SDK 发送
`Authorization: Bearer …`、`X-Scene-Client` 和 JSON 请求信封
`{protocol: 4, request}`。宿主按凭证和项目成员关系创建 `SharedActor`，再调用
`authority.handle(actor, request)`。需要处理浏览器跨域调用时，由宿主明确配置允许
的来源和请求头。

原生导入使用同一 POST 地址，媒体类型为 `application/vnd.dreambird.import-v1`。SDK 调用 `bindEdit(uid, importCommand(modifierId, format, bytes))` 创建编辑，再通过编辑总线提交。`format` 为 `obj`、`glb` 或 `stl`，`bytes` 为 Uint8Array。调用方应保留上传字节直至提交结束。`sharedHttp` 自动打包，宿主校验身份并限制请求体大小后，用 `decodeImportRequest` 解析，再将请求交给同一权威端。旧 JSON 请求继续走原解析路径。

二进制请求的前四字节是大端无符号头长度，随后为 UTF-8 JSON 协议头和按编辑顺序排列的原始文件。每条导入声明字节数和 SHA-256 摘要。权威端在建模前校验内容，导入仅允许固定的 `result = base` 配方。单个文件和每份文档的累计导入上限均为 4 MiB，含头部的请求上限为 8 MiB。

快照可选用二进制传输。客户端在信封顶层传入 `geometry` 数组，最多列出 1,024 个已缓存块的 SHA-256 摘要，空数组表示首次请求。宿主仅在快照请求包含该数组时设置 `request.binary = true`，否则设为 `false`。成功后调用 `encodeGeometryReply(result, geometry)`，有二进制帧时以 `geometryMime` 返回，其他情况沿用 JSON。`sharedHttp` 自动解码并校验内容。参考宿主限制请求体为 8 MiB，快照展开后和分块后各限 128 MiB，增量超过 1 MiB 时回退至完整快照。

持久化可使用 `packGeometry` 和 `unpackGeometry`，通过 `geometryIds` 枚举引用，使用 `geometryId` 校验块内容。先保存块再原子替换清单。备份与恢复参考宿主时须同时保留工程文件和同名的 `.geometry` 目录。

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
