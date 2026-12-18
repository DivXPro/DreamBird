<p align="center">
  <img src="examples/playground/public/playground.svg" width="80" alt="" />
</p>

<h1 align="center">DreamBird</h1>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">An AI-native 3D modeling and animation workbench for the web.</p>

<p align="center">
  <a href="#语义化建模">语义化建模</a> ·
  <a href="#人物动画与运镜">动画与运镜</a> ·
  <a href="#运行场景-pipe">运行脚本</a> ·
  <a href="#运行-playground">Playground</a> ·
  <a href="docs/guides/workbench-embedding.md">嵌入 Workbench</a> ·
  <a href="docs/guides/studio-agent-js-api.md">Agent API</a> ·
  <a href="MIGRATION.md">迁移指南</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

**用 Pipe 描述形状和动作，在 Workbench 里接着改。** 写下 `bevel("vertical", 0.38, 8)` 给竖边倒圆角，或用 `follow(route, orient=true)` 让角色沿弧线行走、随路径转身。你和 AI Agent 编辑的是同一个场景，生成的修改器、动画块和相机关键帧都能在编辑器里继续调整。

| 想做什么 | 脚本入口 | 示例 |
| --- | --- | --- |
| 编辑选中的几何体 | 在「高级建模」里应用几何 Pipe，局部 Z 轴向上 | [带安装孔的法兰座](#语义化建模) |
| 编排模型、角色、路径和镜头 | 用命令行或 `api.pipe` 执行场景 Pipe，场景 Y 轴向上 | [低机位跟拍](#人物动画与运镜) · [脚本文件](examples/pipe/character-walk.pipe) |

在场景 Pipe 运行[墙体开门示例](examples/pipe/wall-door.pipe)，改宽后仍可按语义定位门框。写入前可[预检受影响的对象和尺寸](docs/guides/studio-agent-js-api.md#建模预检与关联参数)。[存储实测](docs/verification/m31-a.md)说明了现有几何预算的适用范围。

## 语义化建模


可编辑网格支持多段倒角、区域及法线挤出，以及保留来源的合并和分离。每次编辑后重新检查网格，更新元素 ID。

![左侧为 DreamBird Pipe 脚本，右侧为生成的法兰座，方形底板有四个圆角、四个安装孔和一个带阶梯孔的中央凸台](docs/images/dreambird-semantic-modeling.png)

要给方形底板的四条竖边倒圆角，只需写 `bevel("vertical", 0.38, 8)`。内核按方向找边，省去了逐条查询边编号的步骤。再用 `radial(4)` 将一个圆柱绕中心复制成四个，用 `cut` 一次切出四个安装孔。

<details>
<summary><strong>复制 Pipe 脚本，在 Workbench 中试做法兰座</strong></summary>

[启动 Playground](#运行-playground)，新建并选中一个原生长方体。在属性面板打开「高级建模」，粘贴下方脚本，点击「应用」。脚本以米为单位，Z 轴向上。

```text
hub = cyl(0.78, 0.7, 64, z0=0.25)
bolt = cyl(0.15, 1, z0=-0.1)
  | move(1, 1, 0) | radial(4)
result = box(2.8, 2.8, 0.36)
  | bevel("vertical", 0.38, 8)
  | union(hub)
  | cut(cyl(0.6, 1, 64, z0=0.8))
  | cut(cyl(0.44, 2, 64, z0=-0.1))
  | cut(bolt)
```

**试着改孔径。** 重新编辑这个修改器，把第二行的半径从 `0.15` 改为 `0.2`，四个安装孔会一起变大。整段脚本保存为一个修改器，撤销一次即可还原这次编辑。

本例用 `box(...)` 重新构造形状。如果要加工已有几何体，用 `base` 引用上一步的结果。图中的几何由 DreamBird 的 Rust / WebAssembly 内核生成，材质与灯光在 Blender 中设置。

</details>

<details>
<summary><strong>用场景 Pipe 创建同一个法兰座并设置材质</strong></summary>

在[启用建模的宿主](#在-react-中使用)中，从 `useWorkbench()` 取得 `api`，将上面的几何脚本存为字符串 `geometry`。`solid()` 将基体和初始修改器一起提交，`material()` 设置第一个材质槽的颜色和粗糙度。

```js
await api.ready
const script = `part = solid(${JSON.stringify(geometry)})
  | material("#2288cc", roughness=0.4)`
const plan = await api.pipe.validate({script})
const {objects} = await api.pipe.execute({script, expectedRevision: plan.revision})
console.log(await api.modeling.inspect({objectId: objects.part}))
```

</details>

要批量修改已有模型，可以用 `modeling.inspect()` 读取面标签和版本，再用 `modeling.apply()` 提交修改器。例如，用 `selector: "top"` 选中唯一的顶面并挤出。同一次 `modeling.apply()` 中的修改可以一步撤销。

[几何 Pipe 与预设](packages/workbench/SCENE.md#高级建模) · [语义选面与批量修改](packages/workbench/SCENE.md#原生建模-api-与静态资产) · [JavaScript 建模示例](docs/guides/studio-agent-js-api.md#原生可编辑建模)

## 人物动画与运镜

**人物沿弧线迎面走来，在镜头前迈开大步，再转身走远。** 骨骼动画控制步态，路径动画块控制位移和朝向，相机沿自己的关键帧轨道横移。

![左侧俯视图中人物沿金色弧线行走，相机沿绿色直线横移。右侧是人物从斜前方走过广角镜头的动画](docs/images/dreambird-character-path.webp)

左侧轨迹来自场景采样。右侧人物由 Workbench 逐帧导出，背景网格和时间标注用于说明机位。

**[查看完整的 character-walk.pipe](examples/pipe/character-walk.pipe)** · [运行这个示例](#运行场景-pipe) · [复现浏览器测试](#验证-pipe-示例)

五个控制点定义弧线。`animate` 连续播放两遍行走动作，`follow` 按动作的实际时长创建路径动画块，`root_motion("auto")` 让 Workbench 协调动作自带的位移与路径位移。相机离地 14 厘米，仰拍约 25°，横移 1.8 米。

```pipe
seek(0)
actor = model("Male")
route = path([
  (-1.4, 0, -0.55), (-0.85, 0, 0.15),
  (0, 0, 0.42),
  (0.85, 0, 0.15), (1.4, 0, -0.55)
])
actor
  | animate("Mixamo Locomotion - Walking", repeat=2)
  | follow(route, orient=true)
  | root_motion("auto")

shot = camera()
  | position(-0.9, 0.14, 1.58)
  | rotate(24.64, 0, -6.88)
  | fov(82)
  | keyframe("position.x", 0, -0.9)
  | keyframe("position.x", 2.067, 0.9)
  | linear("position.x")
  | active()
play()
```

### 运行场景 Pipe

场景 Pipe 从 [DreamBird 2.1.0](CHANGELOG.md#210) 起可用。请[安装同版本的 Core 和 Workbench](docs/guides/workbench-embedding.md#1-安装)，或直接运行仓库源码。请准备一个至少 3 秒的空白场景，等内置的 `Male` 模型和 `Mixamo Locomotion - Walking` 动作加载完成。场景 Pipe 的长度单位是米，时间单位是秒，旋转角度用度数表示。下面两种方式任选一种，重复执行会再创建一组对象。

**命令行**　按照 [本地桥接指南](docs/guides/scene-pipe.zh-CN.md#连接本地-playground) 连接 Workbench，设置 `STUDIO_API_URL` 和 `STUDIO_TOKEN`。如果使用本地 Playground，桥接的 `--cors-origin` 应与实际页面地址一致，默认是 `http://localhost:8082`。在仓库根目录运行预检，检查语法、变量引用和资产名称。预检不会修改场景。

```sh
client=.claude/skills/studio-agent/scripts/scene-api.mjs
file=examples/pipe/character-walk.pipe
node "$client" health
node "$client" pipe validate "$file"
```

确认场景已连接、预检返回两个资产 ID。将下面的 `7` 换成预检返回的 `revision`。如果有人在预检之后编辑了项目，版本检查会阻止这次执行。

```sh
node "$client" pipe execute "$file" --revision 7
```

**JavaScript**　在已挂载的 Workbench 中，从 `useWorkbench()` 取得 `api`，将上面的场景脚本存为字符串 `script`。

```js
await api.ready
const plan = await api.pipe.validate({script})
const result = await api.pipe.execute({script, expectedRevision: plan.revision})
console.log(result.objects, result.stripIds, result.clipIds)
```

执行后，时间轴上会出现一条骨骼动画和一个约 2.07 秒的路径动画块。相机的 X 轴轨道有两个关键帧。`play()` 会等待序列播完或被暂停。

| 想查看的效果 | 修改示例中的哪一行 |
| --- | --- |
| 缩小广角镜头的取景范围 | 将 `fov(82)` 改为 `fov(50)` |
| 让相机缓入缓出 | 将 `linear("position.x")` 改为 `curve("position.x", 0.42, 0, 0.58, 1)` |
| 导出第 1 秒的静帧 | 用 `still(at=1, width=1280, height=720)` 替换末行 `play()` |
| 导出行走片段 | 用 `video(start=0, end=2.067, fps=30)` 替换末行 `play()` |

导出命令返回任务 ID。用 `api.jobs.get({jobId: result.jobIds[0]})` 查询进度，或用 `node "$client" wait "$jobId"` 等待导出完成。

**执行中断时**，已提交的操作会保留，可以逐步撤销。先查看 `details.completed` 和 `details.objects`，再用 `object()` 引用已有对象继续编辑，避免重复创建。[完整命令与错误处理](docs/guides/scene-pipe.zh-CN.md)

### 用 JavaScript 分步实现

如果需要逐步控制角色和镜头，可以在另一个空白场景中依次运行下面两段代码。

<details>
<summary><strong>示例一 · 让人物沿弧线行走</strong></summary>

两段代码共用同一个异步函数中的 `api` 和变量。使用自己的素材时，请选择骨架匹配的角色和动作。

```js
await api.ready
await api.sequence.seek({position: 0})
const models = await api.assets.list({kind: 'model'})
const clips = await api.assets.list({kind: 'animation'})
const actor = models.find(item => item.name === 'Male')
const walk = clips.find(item => item.name === 'Mixamo Locomotion - Walking')
if (!actor || !walk) throw new Error('未找到示例角色或行走动作')

const {objectId} = await api.models.create({
  assetId: actor.id, position: {x: 0, y: 0, z: 0},
})
const {stripId, endMs} = await api.animationStrips.insert({
  objectId, assetId: walk.id, startMs: 0, repeat: 2,
  rootMotion: {mode: 'auto'},
})
const {pathId} = await api.paths.create({
  at: {x: 0, y: 0, z: 0},
  points: [
    {x: -1.4, y: 0, z: -0.55},
    {x: -0.85, y: 0, z: 0.15},
    {x: 0, y: 0, z: 0.42},
    {x: 0.85, y: 0, z: 0.15},
    {x: 1.4, y: 0, z: -0.55},
  ],
})
await api.characterPathClips.insert({
  objectId, pathId, orient: true, startMs: 0, durationMs: endMs,
  progressCurve: [
    {time: 0, value: 0, interpolation: 'linear'},
    {time: 1, value: 100, interpolation: 'linear'},
  ],
})
```

五个控制点定义弧线，`orient: true` 让人物沿切线转身。动作从零开始，因此可以直接用 `endMs` 作为路径片段时长。进度曲线的 `time` 是片段内的相对时间，`value` 是路径百分比。[根运动与动作诊断](docs/guides/studio-agent-js-api.md#14-动画条) · [角色路径](docs/guides/studio-agent-js-api.md#15-角色路径绑定) · [全身 IK](docs/guides/studio-agent-js-api.md#16-fullbody-ik)

</details>

<details>
<summary><strong>示例二 · 用低机位广角镜头跟拍</strong></summary>

继续使用上面的 `objectId`、`stripId` 和 `endMs`。先等待动作可用，再沿 X 轴移动摄影机。动作片段使用毫秒，关键帧使用秒。

```js
const sample = {objectId, stripId, timeMs: endMs / 2}
const deadline = performance.now() + 15000
let motion = await api.animationStrips.inspectRootMotion(sample)
while (motion.status === 'loading' && performance.now() < deadline) {
  await new Promise(resolve => setTimeout(resolve, 100))
  motion = await api.animationStrips.inspectRootMotion(sample)
}
if (motion.status !== 'ready') throw new Error(JSON.stringify(motion.diagnostics))
console.log(motion.controls)

const camera = await api.cameras.create({
  transform: {
    position: {x: -0.9, y: 0.14, z: 1.58},
    rotation: {x: 0.43, y: 0, z: -0.12},
  },
})
await api.objects.update({objectId: camera.objectId, props: {fov: 82}})
const track = {objectId: camera.objectId, propPath: ['position', 'x']}
for (const [at, value] of [[0, -0.9], [endMs / 1000, 0.9]]) {
  await api.keyframes.set({...track, at, value})
}
const [start, end] = await api.keyframes.list(track)
await api.keyframes.setCurve({
  ...track, from: start.position, to: end.position, curve: [0, 0, 1, 1],
})
await api.cameras.setActive({objectId: camera.objectId})
await api.view.setShotView({on: true})
await api.sequence.seek({position: 0})
await api.sequence.play()
```

相机离地 14 厘米，仰拍约 25°，横滚约 −7°，以 82° 视场角横移 1.8 米。将 `rotation.z` 设为 `0` 可以拉平地平线。曲线端点使用实际写入的帧位置，以适应时间轴的网格精度。需要弧形运镜时，可改用[相机路径绑定](docs/guides/studio-agent-js-api.md#18-自定义路径与相机跟随)。

</details>

## 运行 Playground

从源码运行 DreamBird 2.0 需要 Node.js 22 或 24 和仓库指定的 pnpm 10.34.7。首次启动请在仓库根目录运行以下命令。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm playground
```

用支持 WebGL 2 的浏览器打开 [localhost:8082](http://localhost:8082)。默认场景在本机运行，无需登录或启动 Agent 服务。仓库已包含建模用的 WASM 文件。

### 试拍 Courier 01

![DreamBird Workbench 中的 Courier 01 双翼飞机、场景树和六秒时间轴](docs/images/dreambird-playground.png)

1. **编辑飞机**　从左侧场景树选择 `Body`，把宽度从 3.22 m 改为 3.5 m，观察机身变化。机翼、起落架和云朵也可以单独选择。
2. **播放动画**　点击时间轴上的播放键。六秒内，`Propeller` 旋转十二圈，`Key Light` 横移。拖动播放头，比较阴影的位置。
3. **调整运镜**　选择 `Shot Camera` 查看取景。相机沿 `Dolly Arc` 移动，始终看向 `Focus`。调整路径或目标，再次播放检查构图。
4. **保存副本**　打开顶部文件夹菜单，选择「下载项目」或按 Ctrl / ⌘ + S。项目 JSON 保存几何文档和动画轨道，本地导入的素材需另行保留。

**已经用过旧 Playground？** 同一浏览器和站点会优先恢复本地存档。想试用新场景，先下载当前项目，再选择「项目 → 恢复示例场景」。旧的 `.theatre.json` 也能通过「打开本地场景」导入。[更多操作与同步配置](docs/guides/playground.md)

## 在 React 中使用

请使用版本一致的 `@dreamerbird/core` 和 `@dreamerbird/workbench`，参见[安装指南](docs/guides/workbench-embedding.md#1-安装)。宿主需要 React 和 React DOM 19、React Three Fiber 9、Three.js 0.185 或更高版本。

```bash
pnpm add @dreamerbird/core@2.2.0 @dreamerbird/workbench@2.2.0 \
  react@19 react-dom@19 'three@>=0.185' @react-three/fiber@9
```

下例为全屏编辑器启用原生建模。

```tsx
import {useWorkbench, WorkbenchViewport} from '@dreamerbird/workbench'

export function Editor() {
  const {ready, error, sceneProps} = useWorkbench({
    project: 'Flight',
    modeling: {enabled: true},
    ui: {locale: 'zh-CN', projectName: 'Flight'},
  })
  if (error) return <p role="alert">{error.message}</p>
  if (!ready) return <p>正在加载场景…</p>
  return <WorkbenchViewport {...sceneProps} />
}
```

一个页面使用一个 Workbench 实例。桌面宿主可用 `mountWorkbench` 管理场景生命周期。只需时间轴时，从 `@dreamerbird/workbench/animation` 调用 `startWorkbench()`。[完整接入示例](examples/playground/src/main.tsx)

同一编辑器可以打开多个[本地观察会话](docs/guides/workbench-embedding.md#p1-本地会话预览)。每个会话独立维护视角、播放头、选择和工具。宿主可通过本地场景适配器订阅已确认的保存。

宿主可启用[本地人机协作预览](docs/guides/workbench-embedding.md#p2-本地人机协作预览)。一名用户和一个受委托的 Agent 共享已保存场景，Agent 只能移动符合条件的静态实体。用户编辑优先，旧观察无法覆盖新修改。

[双客户端协作](docs/guides/workbench-embedding.md#p3-双客户端协作)支持两位授权用户交替移动静态物体。宿主校验场景版本、保存回执并通知另一端。断线时，当前标签页保留未确认的位置草稿。

尚未发布的协作 SDK 支持并行编辑独立资源。用独立的浏览器配置分别打开带有 `?collaboration=alice` 和 `?collaboration=bob` 的 Playground。通过视口变换控件分别移动不同物体，也可同时尝试编辑同一个物体，观察租约如何保护进行中的编辑。撤销与重做作用于作者本人的可逆变换，保留对方的无关修改。[协作 SDK 指南](docs/guides/collaboration-sdk.md)

候选 SDK 支持在相机、路径和模型变换的数值轨道上混选最多 64 个关键帧，一次拖动或删除整组选区。复制与粘贴限于当前编辑会话。共享结构面板可修改显示名称，保留对象原有的键和引用。

使用 `DREAMBIRD_COLLABORATION=1 pnpm playground` 启动参考宿主，使用 `?collaboration=local` 离线体验同一组编辑命令。共享工程仅一人在线时仍通过权威端提交。委托 Agent 写入、权限检查和恢复见[宿主接入指南](docs/guides/collaboration-host-integration.md)。升级时请配套使用 Worker 协议 26 和 ABI 25。

Node.js Agent 可通过 `@dreamerbird/workbench/collaboration` 加入同一共享场景，获取带工程版本的观察结果并执行受支持的场景 Pipe 操作，涵盖变换、网格、修改器、姿势和动画。每个 Agent 使用宿主签发的独立会话和委托权限。宿主提供认证、存储与传输，并可提供图像观察的渲染适配器。[Headless 指南](docs/guides/headless-collaboration.md) · [宿主接入](docs/guides/collaboration-host-integration.md)

## 代码与文档

| 模块 | 用途 | 指南 |
| --- | --- | --- |
| [Workbench](packages/workbench) | 三维视口、时间轴、角色与运镜 | [宿主集成](docs/guides/workbench-embedding.md) · [导出](packages/workbench/SCENE.md) |
| [Core](packages/core) | 工程状态、关键帧求值与播放 | [公开 API](packages/core/etc/core.api.md) |
| [Modeling](packages/modeling) | Rust 几何计算、WebAssembly 和 Worker | [内核与测试](packages/modeling/README.md) |
| [Scene Pipe](examples/pipe/character-walk.pipe) | 用脚本创建模型、编排角色动作与相机、提交导出任务 | [命令参考](docs/guides/scene-pipe.zh-CN.md) · [示例测试](#验证-pipe-示例) |
| [Workbench Bridge](packages/workbench-bridge) | 外部 Agent 通过 HTTP 访问已打开的场景 | [HTTP 接口](docs/guides/studio-agent-http.md) · [Skill](.claude/skills/studio-agent/SKILL.md) |
| [协作 SDK](packages/workbench/src/scene/collaboration) | 资源租约、条件编辑、个人历史与无头会话 | [操作矩阵与验收](docs/plans/P4-P7-collaboration.md) |
| [Playground](examples/playground) | 完整的浏览器宿主与本地项目存储 | [示例场景源码](examples/playground/src/playgroundScene.ts) |

## 验证 Pipe 示例

在仓库根目录安装依赖后，可以先跑 [Pipe 单元测试](packages/workbench/src/scene/agent/commands/pipe.test.ts)。它们覆盖参数校验、资源缺失和重名、版本冲突、动作与路径的时长同步，以及执行中断后的回执。

```sh
pnpm exec jest --runInBand --runTestsByPath packages/workbench/src/scene/agent/commands/pipe.test.ts
```

要在真实 Workbench 中复现示例，首次运行先安装 Chromium。Playwright 会启动独立的 Playground 和 HTTP 桥接，使用测试场景，无需手动配置令牌。

```sh
pnpm --filter dreambird-playground exec playwright install chromium
pnpm test:e2e --project=chromium --grep 'scene Pipe|camera edits keep'
```

| 浏览器用例 | 实际检查 |
| --- | --- |
| [人物与跟拍](examples/playground/src/scene-pipe.e2e.ts) | 直接执行本页的场景脚本，在三个时刻核对角色与相机位置，并检查静帧和短视频导出的文件非空 |
| [建模与材质](examples/playground/src/scene-pipe.e2e.ts) | 读取本页法兰座脚本，核对原生修改器中的脚本、材质颜色和粗糙度 |
| [相机关键帧](examples/playground/src/scene-pipe.e2e.ts) | 设置贝塞尔曲线，检查写帧后播放头位置和旋转角度 |
| [CLI 与 HTTP 桥接](examples/playground/src/agent-skill.e2e.ts) | 核对 README 与 `.pipe` 文件内容一致，通过命令行预检、执行并读回角色路径绑定 |

<details>
<summary>类型检查、Playground 构建与交互测试</summary>

```sh
pnpm typecheck
pnpm --filter dreambird-playground build
pnpm test:e2e --project=chromium playground.e2e.ts
```

</details>

## 许可与来源

DreamBird 源自 [Theatre.js](https://github.com/theatre-js/theatre)。项目代码采用 [Apache License 2.0](LICENSE)。第三方库、模型、动作与姿势素材保留各自的许可和署名，详见 [Workbench 第三方说明](packages/workbench/NOTICE.scene.md)。
