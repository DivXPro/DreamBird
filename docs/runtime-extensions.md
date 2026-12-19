# 外部运行时扩展

扩展以稳定的实例 ID、目标 UID 和精确的扩展版本绑定到场景。每个实例输出一个局部变换分量，可选 `position`、`rotation` 或 `scale` 的 x、y、z 轴。需要多个分量时，分别创建实例。旋转使用弧度，时间使用秒。

## 在权威端注册

```ts
import {
  RuntimeRegistry,
  createSharedAuthority,
  type RuntimeManifest,
} from '@dreamerbird/workbench/collaboration'

const runtime = new RuntimeRegistry()
const lift: RuntimeManifest = {
  id: 'studio.lift',
  version: '1.0.0',
  mode: 'deterministic',
  property: 'position.y',
  inputs: {height: {min: 0, max: 10, default: 1}},
  reads: ['transform'],
  writes: ['transform'],
}
const grant = {reads: ['transform'], writes: ['transform'], targets: ['box']}
runtime.register(
  lift,
  ['base', 'time', Math.PI, '*', 'sin', 'input:height', '*', '+'],
  grant,
)
const authority = createSharedAuthority({
  scene: 'stage',
  state: initialScene,
  ttl: 5000,
  now: Date.now,
  domainContext: {runtime},
})
```

`new RuntimeRegistry()` 创建空目录。省略目录时使用内置的 wind、gust 和 sway，调用 `createRuntimeRegistry()` 可在内置目录的独立副本上注册。相同 ID 可并存多个三段数字版本。重复注册同一版本会被拒绝。通过 `runtime.catalog()` 列出清单，`runtime.unregister(id, version)` 停用一个版本。升级时保留旧版本直到所有需要重新运行的项目完成迁移。

宿主独立指定 grant。省略 targets 表示允许所有可编辑的目标。声明读取 transform 后，扩展只能取得选中分量的静态基值。程序不能读取完整工程、发起网络请求或提交额外操作。协作权限另行校验，需授权 `runtime_extension` 和预检返回的全部资源，包括实例、目标对象、变换及其依赖。烘焙还需要目标的原生序列资源。

## 执行与隔离

| 模式 | 执行方式 | 回放与烘焙 |
| --- | --- | --- |
| deterministic | 数值指令按种子求值 | 回放已记录值，允许烘焙 |
| authoritative | 通过权限、租约和版本校验后，由权威端计算一次 | 重试已提交请求、回放和重做都读取记录，允许烘焙 |
| visual-only | 写权限为 `['visual']`，只影响视口中的临时变换 | 可同步记录和回放，禁止烘焙 |

第三方程序使用后缀表达式。每条程序最多 128 条指令，求值栈最后必须有一个数。允许数值常量、`base`、`input:参数名`、`time`（时间轴绝对秒数）、`random`（0 到 1 之间）、`sin`、`cos`、`+`、`-`、`*`。确定性和仅视觉模式使用输入种子。指令集没有循环、动态代码、模块加载或对象访问。

只有受信任的权威端代码可以注册本地适配器。例如，接入外部物理模拟服务预先生成的缓存。

```ts
runtime.registerHost(
  {...lift, id: 'studio.physics', mode: 'authoritative'},
  ({times, target, property}) =>
    times.map(time => physicsCache.sample(target, property, time)),
  grant,
)
```

适配器与权威端同进程同步运行。传入的请求、输入和采样时间均被冻结。返回值必须是与时间数组等长的普通数值数组。异常、缺值、非有限数或非正缩放会使整个事务失败。耗时或不受信任的服务应独立运行，由适配器读取缓存。适配器应无副作用，失败的事务可能再次请求采样。

## Agent 调用

先调用 `runtimeExtensions.catalog` 查看允许使用的清单。以下为 `runtimeExtensions.run` 的参数，目标应支持 `transform_key`，对应分量上不能已有原生轨道或其他启用中的实例。

```json
{
  "expectedRevision": 0,
  "instanceId": "lift-01",
  "extension": "studio.lift",
  "version": "1.0.0",
  "target": "box",
  "inputs": {"height": 2},
  "seed": 7,
  "start": 0,
  "end": 1,
  "fps": 24
}
```

按实际修订号更新 expectedRevision。提供清单中的全部输入。种子为无符号 32 位整数。帧率为 1 至 120 的整数，区间应在时间轴内，每次记录包含首尾帧，最多 601 个采样点。每个场景最多保存 64 个实例。

调用 `runtimeExtensions.list` 查看已记录的采样值。使用实例 ID 和最新修订号调用 `runtimeExtensions.pause`、`runtimeExtensions.replay`、`runtimeExtensions.bake` 或 `runtimeExtensions.remove`。暂停后可以修改原属性。回放时会再次检查目标和通道。烘焙创建原生关键帧并停用临时变换。删除已烘焙的实例会保留关键帧，撤销烘焙可恢复原始记录。

记录随场景同步和保存。缺失精确版本时，`listRuntime(state, {runtime})` 将记录标记为 `missing`，仍可回放、烘焙、撤销或重做。通过 `sampleRuntime(record, seconds)` 可以直接定位并线性插值，区间外返回 undefined。客户端无需安装扩展代码。

## 无界面客户端

已加入会话的客户端可用公开的 `runtimeEdit` 构造操作。以下代码使用前文注册的 `studio.lift`，运行前需要存在可编辑的 box 对象和至少一秒的时间轴。

```ts
import {runtimeEdit} from '@dreamerbird/workbench/collaboration'

const edit = runtimeEdit('lift-01', {
  action: 'run',
  extension: 'studio.lift',
  version: '1.0.0',
  target: 'box',
  inputs: {height: 2},
  seed: 7,
  start: 0,
  end: 1,
  fps: 24,
})
const result = await client.pipe({...edit, base: client.view().snapshot!.revision})
if (!result.ok) throw new Error(result.message)
```

Studio 中打开结构面板并选择支持变换关键帧的对象，展开“运行时扩展”即可设置输入、区间、帧率和种子。已保存的实例可在该面板暂停、回放、烘焙或移除。
