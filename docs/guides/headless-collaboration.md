# 无头 Agent 协作

Node.js 进程可通过共享场景协议查询和编辑工程。一个 Agent 使用一个宿主签发的凭证
和一个 `createHeadlessSession` 实例。会话随任务开启和关闭。以下示例使用 Node.js
24，可直接运行 ESM、原生 `fetch` 和 WebSocket。

## 运行本机多 Agent 程序

在仓库根目录执行以下命令。程序启动临时回环宿主，两个 Agent 基于同一初始版本分别
修改不同物体，通过回执和再次观察核对结果。

```sh
pnpm install
node packages/workbench/devEnv/buildCollaboration.cjs
node --import tsx examples/playground/devEnv/multiAgent.ts
```

## 运行 Playground 多 Agent 示例

在仓库根目录安装依赖，构建协作入口，然后启动参考宿主。

```sh
DREAMBIRD_COLLABORATION=1 pnpm playground
```

在两个浏览器标签页分别打开 [Alice](http://localhost:8082/?collaboration=alice)
和 [Bob](http://localhost:8082/?collaboration=bob)。参考宿主的测试凭证仅供本地联
调。需要保留重启前的工程时，启动时设置 `DREAMBIRD_SHARED_FILE`，指向可写目录中的
记录文件。

在另一个终端从仓库根目录运行以下代码。它为两个 Agent 分别读取各自的基线，通过
Pipe 并行设置不同物体的位置，并检查两个回执。无头客户端可在浏览器未打开时独立运
行。

```sh
cd packages/workbench
node --input-type=module <<'JS'
import {
  createHeadlessSession,
  sharedHttp,
} from '@dreamerbird/workbench/collaboration'

const url = 'http://localhost:8082/collaboration'
const assignments = [
  {token: 'agent-a', uid: 'box-c', source: 'target | position(0.75, 1.8, 0)'},
  {token: 'agent-b', uid: 'box-d', source: 'target | position(2.25, 1.4, 0)'},
]
const clients = assignments.map(({token}) =>
  createHeadlessSession({transport: sharedHttp(url, token)}),
)

function requireSuccess(result) {
  if (!result.ok) throw new Error(JSON.stringify(result))
  return result
}

try {
  const tasks = assignments.map(async ({uid, source}, index) => {
    const client = clients[index]
    requireSuccess(await client.join())
    const {revision, targets} = requireSuccess(await client.observe())
    const target = targets.find((item) => item.uid === uid)
    if (!target?.operations.includes('position')) {
      throw new Error('Target unavailable: ' + uid)
    }
    requireSuccess(await client.presence([uid], 'position'))
    requireSuccess(await client.preflight([{uid, source}], revision))
    let result = await client.pipe({uid, source, base: revision})
    if (!result.ok && client.view().pending) result = await client.recover()
    const {receipt} = requireSuccess(result)
    if (!receipt) throw new Error('Missing commit receipt')
    return {uid, revision: receipt.revision, requestId: receipt.requestId}
  })
  for (const task of await Promise.allSettled(tasks)) {
    if (task.status === 'rejected') {
      console.error(task.reason.message)
      process.exitCode = 1
    } else {
      console.log(task.value)
    }
  }
} finally {
  await Promise.all(clients.map((client) => client.close()))
}
JS
```

## 建模、姿势和动画

`observe()` 等待本次观察发起后的权限和状态读取。同批并发观察共用这次读取。客户端
在版本落后或连接恢复时同步工程，并优先请求增量，同版本的正常观察复用本地完整快
照。缓存缺失或旧宿主不支持游标时使用完整快照。从同一次 `observe()` 返回的
`targets` 和 `revision` 规划事务。对象 UID 来自 `targets`。面、骨骼、轨道或动画
块标识来自对应工程数据，工程可从 `client.view().snapshot.state` 获取。以下参数对
应 Playground 的参考工程。执行前确认目标的能力和当前数据，尤其是拓扑编辑使用的面
ID。

| 目标 UID | `source`                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------ |
| `panel`  | `'target \| meshEdit(' + JSON.stringify(JSON.stringify([{op: 'extrude', face: 9, delta: [0, 0, 1]}])) + ')'` |
| `actor`  | `target \| fk("mixamorigHead", [0, 0, 0.6, 0.8])`                                                            |
| `film`   | `target \| move_strip("slide", "main", start=2)`                                                             |

`targets` 按当前写权限、委托范围及宿主的建模和 IK 能力筛选候选操作。只读会话返回
空列表。具体参数可能涉及其他网格、骨骼或轨道。用
`await client.preflight(edits, revision)` 查询权威端实际的
`scope.reads`、`scope.writes` 和 `scope.exclusive`。预检不占用资源，最终申请和提
交均重新核验。

使用 `await client.pipe({uid, source, base: revision})` 提交一条命令，或用
`await client.submit(edits, revision)` 作为一笔事务提交多条命
令。`client.capabilities` 是操作能力表，`client.targets()` 是当前缓存的目标列
表。宿主在执行建模命令前须配置建模内核。客户端如需在本地用 `analyze(edits)` 求值
建模操作，也要配置相同内核。`analyze()` 可能因目标、参数或依赖无效而抛错，返回的
范围仅供规划，权威端会重新计算。

宿主启用贴图协作时，用 `configureSharedTextures(ids)` 构造当前场景的登记上下文，
并作为 `domainContext` 传给 `createHeadlessSession` 及对应的权威端。未提供上下文
时，`targets()` 隐藏 `texture`，`analyze()` 和提交都会拒绝贴图写入。空登记表仍会
显示 `texture`，用于解除已有绑定且不能新增引用。父级、路径、路径片段、拍摄相机和
贴图的 Pipe 语法及边界见 [SDK 指南](./collaboration-sdk.md#协作操作范围)和
[P5 验收](../verification/p5.md)。

## 租约、冲突与退出

`await client.inspect()` 返回资源占用及在线状态。将任务分给不同 Agent 时，为每个
会话配置最小必要范围，优先选用读写依赖不重叠的目标。普通 `pipe()` 和 `submit()`
自动申请并释放租约。确需跨步骤保留租约时使用 `begin()`，完成后用 `commit()`，取
消时用 `cancel()`。等待推理或人工决策期间可只持有观察结果。

- `LOCKED` 时查看状态。资源释放后重新观察。
- `CONFLICT` 或 `EXPIRED` 时用 `observe()` 检查最新工程，重新推导变更。权威端在
  `details` 中提供当前 `revision`、`incarnation` 及可用的冲突资源或目标，并通过
  `nextAction` 给出下一项操作，例如 `observe` 或 `acquire`。旧宿主缺少这些可选字
  段时使用 `code` 和 `message`。
- 结果未知时使用 `recover()`。需要直接核对时使用 `receipt(requestId)` 并保留原会
  话标识。收到结果前保留原请求和任务意图。
- `undo()` 和 `redo()` 提交当前作者的个人历史。示例中成功提交位置后可调用
  `await client.undo()` 并检查新回执。其他作者已修改关联资源时，撤销返回冲突。
- 任务取消或退出时，先释放尚未提交的租约并核对未决提交，再
  `await client.close()`。进程异常退出后由权威端按 TTL 回收。

## 按需观察图像

图像观察通过宿主提供的 `SharedRenderer` 执行。每次渲染使用本次观察确认后的快照副
本，返回的图像、目标和版本对应同一份工程。适配器接受
`(snapshot, {command, quality})`，返回 `Promise<Uint8Array>`。参考实现从本次快照
启动隔离的 Chromium 页面，加载资产，调用现有观察渲染器并返回 PNG，退出时关闭页
面。客户端通过 `createHeadlessSession({transport, render})` 注入适配器。

```js
const observed = await client.observe({
  command: 'object model:Box C',
  quality: 'standard',
})
if (observed.ok) {
  const {image, revision, targets} = observed
  // 使用 image 和 targets 规划修改，提交时传入 base: revision。
}
```

参考渲染器使用 `model:Box C` 一类浏览器模型 ID，提交使用 `box-c` 一类持久 UID。
观察支持 `object model:Box C` 四视角、`angle 45 30 model:Box C` 自定义角度及
`floorplan`、`structure`、`interior` 等场景视图。三档边长为 `draft`
256、`standard` 512 和 `high` 768 像素。默认标准档的四视角图为 1024×1024。观察返
回的版本与适配器收到的快照一致。期间权威工程仍可更新，提交时由服务端检查受影响的
资源版本。

参考适配器和四方联合验收见
[sharedRenderer.ts](../../examples/playground/devEnv/sharedRenderer.ts) 和
[collaboration.e2e.ts](../../examples/playground/src/collaboration.e2e.ts)。运行
验收前需已安装 Playwright Chromium。

```sh
node packages/workbench/devEnv/buildCollaboration.cjs
pnpm test:e2e collaboration.e2e.ts --project=chromium
node --import tsx --test examples/playground/devEnv/collaboration.integration.ts
```
