# 场景 Pipe

[English](scene-pipe.md) · **简体中文**

场景 Pipe 把建模、动作、路径和运镜写进同一个文件。它在 Workbench 的当前场景中执行，创建的修改器、路径动画块、骨骼动画条和关键帧都能继续用编辑器调整。使用 [DreamBird 2.1.0 或更高版本](workbench-embedding.md#1-安装)。可通过 `api.describe().commands` 或 HTTP 的 `GET /v1/schema` 确认已注册 `pipe.validate` 和 `pipe.execute`。

[人物弧线行走脚本](../../examples/pipe/character-walk.pipe) · [效果与分步说明](../../README.zh-CN.md#人物动画与运镜) · [HTTP 桥接](studio-agent-http.md)

## 运行文件

### 连接本地 Playground

在仓库根目录安装依赖后，打开三个终端。为本地演示准备一个临时令牌，分别通过环境变量注入，三个终端使用相同的值。`VITE_` 变量会暴露给浏览器，请勿使用生产凭据或提交令牌。

1. **桥接服务**　设置 `STUDIO_BRIDGE_TOKEN`，运行 `pnpm --filter @dreamerbird/workbench-bridge build:ts`，再运行 `node packages/workbench-bridge/dist/cli.js --port 43110 --cors-origin http://localhost:8082`。
2. **Playground**　设置 `VITE_STUDIO_AGENT_WS=ws://127.0.0.1:43110`、`VITE_STUDIO_AGENT_HTTP=http://127.0.0.1:43110` 和 `VITE_STUDIO_AGENT_TOKEN`。运行 `pnpm playground` 并打开 [localhost:8082](http://localhost:8082)。如果页面地址不同，请同步修改桥接的 `--cors-origin`。
3. **命令行客户端**　设置 `STUDIO_API_URL=http://127.0.0.1:43110` 和 `STUDIO_TOKEN`，然后在这个终端中运行下方命令。

### 预检和执行

确认当前场景允许编辑。示例需要内置 Male 模型、匹配的 Walking 动作和至少 3 秒的时间轴。

```sh
client=.claude/skills/studio-agent/scripts/scene-api.mjs
file=examples/pipe/character-walk.pipe
node "$client" health
node "$client" pipe validate "$file"
```

查看预检返回的 `revision` 和 `assetIds`。假设版本为 7，执行下列命令时将 7 换为实际值。路径参数用 `-` 可以从标准输入读取脚本。

```sh
node "$client" pipe execute "$file" --revision 7 --request-id character-walk-1
```

在浏览器中，从 `useWorkbench()` 取得 `api`，直接传入文本即可。下面的例子用几何 Pipe 生成圆角底板，并用场景 Pipe 修改材质和位置。宿主需要启用原生建模。

```js
await api.ready
const geometry = 'result = box(2.8, 2.8, 0.36) | bevel("vertical", 0.38, 8)'
const script = `part = solid(${JSON.stringify(geometry)})
  | material("#2288cc", roughness=0.4)
  | position(0, 0, 0)`
const plan = await api.pipe.validate({script})
const result = await api.pipe.execute({script, expectedRevision: plan.revision})
console.log(result.objects.part)
```

## 写脚本

每条语句独占一行，也可用分号分隔。`#` 开始行注释。字符串使用 JSON 双引号，换行写作 `\n`。变量名由Unicode 字母（含中文）、数字和下划线组成，不能以数字开头，每个变量只能赋值一次。命名参数写在位置参数之后。单次最多 32,768 个 UTF-16 码元、128 个操作。脚本没有任意 JavaScript 求值、动态命令分发或文件读写指令。

场景坐标使用米，Y 轴向上。所有场景时间使用秒，角度使用度。内层几何脚本沿用建模内核的局部坐标约定。高级建模修改器只接受几何脚本。

### 检查交互条件

要在手势进行中读取交互状态，可调用 `api.pipe.validate({script: "inspect_context()"})`。返回的 `context` 与 `context.inspect` 字段相同；这个只读语句必须单独使用。空闲时 `pipe.execute` 也会返回该状态。

如果宿主的命令表包含 `context.inspect`，可先调用 `await api.context.inspect()` 或运行 `node "$client" call context.inspect '{}'`。需要限定操作条件时，把 `require_context` 放在脚本首句。下例仅在视口处于物体模式、选中一个对象且移动操作可用时暂停播放。

```pipe
require_context(mode="object", region="viewport", selectionCount=1, operator="transform.move")
pause()
```

至少指定一项条件。选择数必须为非负整数，其他参数按字符串精确匹配。`operator` 只检查操作是否列在 `operators` 中，不会调用操作。用 `selection.get` 确认对象 ID。预检和执行都检查条件，并要求没有交互预览。即使项目版本没变，条件不符也会在写入前返回 `INVALID_STATE`，可比较 `details.cause.expected` 与 `details.cause.actual`。如果执行途中用户开始预览，后续写入可能失败，恢复前先检查 `details.completed`。 进入编辑模式本身不会占用场景：动作和姿态手势完成后即提交，可撤销；Esc 取消正在进行的手势。F9 可打开最近适用的建模操作并调整参数，写入场景前请先确认或取消。Agent 姿态会话使用独立的提交与取消流程。

### 创建或引用对象

| 创建或引用 | 行为 |
| --- | --- |
| `actor = model("Male")` | 在原点放置模型。模型、姿势和动作优先精确匹配资产 ID，其次按名称匹配，重名时须指定 ID。 |
| `part = solid("result = box(1, 2, 3)")` | 以一米立方体为基体，将几何脚本作为初始修改器一起提交。支持 `base`，脚本上限 8,192 个码元。 |
| `route = path([(0,0,0), (1,0,1), (2,0,0)])` | 在原点创建开放路径，至少两个三维控制点。 |
| `shot = camera()` | 创建位于原点、旋转为零的相机。用 `active()` 激活并切换到镜头视图。 |
| `item = object("model:…")` | 引用当前场景中已有的对象。传入上次回执或 `scene.getSnapshot` 中的真实 ID。变量只在本次执行中有效。 |

| 管道操作 | 行为 |
| --- | --- |
| `position(x,y,z)`、`rotate(x,y,z)`、`scale(x,y,z)` | 设置对象支持的静态属性。已经插帧的属性用 `keyframe`。 |
| `primitive("box")` | 新建 plane、box、sphere 或 cylinder。 |
| `material("#2288cc", slot=0, metalness=0.1, roughness=0.4)` | 设置模型材质。槽序号从 0 开始，默认修改第一个槽。金属度和粗糙度可省略，取值 0 到 1。 |
| `pose("姿势名")` | 对有匹配骨架的角色应用姿势资产。 |
| `animate("动作名", start=0, repeat=1)` | 插入动作条，开始时间默认 0，重复次数为正整数。等待动作就绪，最多轮询 15 秒。 |
| `follow(route, orient=true)` | 插入线性进度的角色路径片段，默认沿切线转向。起点和时长取同一变量最近一次动作的实际回执，支持 `start` 和 `duration` 覆盖。没有动作时须指定时长。 |
| `root_motion("auto")` | 修改同一变量最近添加的动作条，支持 `auto`、`inPlace`、`apply`、`original`。 |
| `fov(82)`、`active()` | 设置相机视场角、启用镜头视图。 |
| `keyframe("position.x", 1, 2)` | 在第 1 秒把 X 设为 2。支持位置、旋转和缩放的单轴数值及相机 `fov`。时间按帧网格吸附，写完恢复播放头。 |
| `linear("position.x")`、`curve("position.x", 0.2, 0, 0.8, 1)` | 为本脚本在该变量和轨道上最近写入的两个关键帧设置线性或三次贝塞尔插值。两帧须按时间递增、相邻且相连。 |

### 透明玻璃与物件名称

新建 `solid`、`mesh` 和 `primitive` 时可指定一次名称，用 `name="玻璃板"` 或 `| name("玻璃板")`。物理玻璃保持不透明度为 1，使用透射率控制透光。普通半透明用 `opacity=0.35, transmission=0`。不透明度、透射率范围为 0 到 1，折射率范围为 1 到 2.333。

```text
glass = solid("result = box(1, 1, 0.04)", name="Glass")
  | material("#e1f6ff", roughness=0.06, metalness=0, opacity=1, transmission=0.96, ior=1.52)
```

### 动作分层与编辑

[分层动作示例](../../examples/pipe/layered-motion.pipe)在行走动作上叠加跑步动作，并为髋部设置自定义曲线。

`animate("Walk", start=0, repeat=1, layer="replace", weight=0.8, mute=false, solo=false, influence=0.75, fade_in=0.2, fade_out=0.3)` 在 `layer` 为 `replace` 或 `additive` 时新建骨骼轨道。轨道的 `weight`、`mute`、`solo` 必须与 `layer` 一起使用；`influence` 和淡入淡出作用于片段。时间单位为秒。已有轨道和片段可分别用 `blend_track("track-id", weight=0.8, mode="additive", mute=false, solo=false)` 和 `blend_strip("strip-id", influence=0.75, fade_in=0.2, fade_out=0.3)` 调整。

动作操作默认使用该变量最近插入的片段，也可传 `strip="id"` 指定片段。例如 `action_key("bone:Hips", 0.3, [0,0,0], [0,0,0,1], [1,1,1])`、`action_duplicate("bone:Hips", 0.3, 0.4)`、`action_move("bone:Hips", 0.3, 0.4)`、`action_delete("bone:Hips", 0.3)` 和 `action_curve("bone:Hips", 0.3, "bezier", handles=[0.25,0.1,0.25,1])`。位置、缩放和四元数通道使用单个向量。传 `scope="all"` 可编辑共享引用。

[行走中挥手](../../examples/pipe/masked-motion.pipe)使用右臂遮罩，保留下层行走的腿部动作和根运动。

`animate` 和 `blend_strip` 还支持 `mask="right_arm"`，或自定义遮罩 `mask=[["boneName",0.7],["other",1]]`，以及 `auto_crossfade=true`。自定义遮罩使用精确骨骼名称；未指定的骨骼权重为零。

批量编辑支持 `action_move_keys([["position",.05],["bone:Hips",.2]],.3)`、`action_duplicate_keys(keys,delta)`、`action_scale_keys(keys,factor,pivot)`、`action_copy_keys(keys,toTime)` 和 `action_delete_keys(keys)`，并接受 `strip`、`scope`、`snap` 选项。时间单位为秒。分量编辑使用 `action_component("position",.05,"position.x",1,to=.25)`，曲线使用 `action_component_curve("bone:Hips",.2,"quaternion.w","bezier",handles=[.25,1,.75,-1])`；模式为 `linear`、`hold`、`bezier` 或 `reset`。

`move_strip("stripId", "targetTrackId", start=1.2)` 在同一事务中移动片段，并可选设置开始时间（秒）。

姿势操作 `mirror_pose("swap")`、`fk("jointId", [0,0,0,1], limits=true)` 和 `ik("pointId", [0,0,0], mode="local", limits=true)` 各自打开并提交一个临时姿势会话。先通过姿势会话 API 查询关节和控制点 ID。Pipe 默认使用局部 IK，传 `mode="fullbody"` 可启用全身求解。为兼容已有调用，直接使用 `poses.session.setIkTarget` 时默认全身求解。

全局命令 `length(3)` 设置序列时长，`seek(0)` 定位并暂停，`pause()` 暂停，`play()` 从当前播放头播放并等待结束或被暂停。导出指令必须放在最后。可以将人物示例末行替换为以下任意一行。

```pipe
still(at=1, width=1280, height=720)
```

```pipe
video(start=0, end=2.067, fps=30, width=1280, height=720)
```

静帧默认使用当前播放头，视频默认导出整个序列，帧率范围为 1 到 60。指定视频起点时须提供终点。宽高一起指定或一起省略。导出提交后用 `api.jobs.get({jobId: result.jobIds[0]})` 查询，或运行 `node "$client" wait "$jobId"`。任务状态为 `succeeded` 后再读取文件。

## 预检与失败恢复

- `validate` 不写场景，检查语法、命令、参数、变量类型、资产和已有对象引用，返回 `steps`、`assetIds` 和 `revision`。实际几何求值、骨架适配、材质槽、轨道冲突和导出能力仍要在执行时验证。
- `execute` 重新预检，按原有 Agent 命令的提交边界顺序执行。可传入 `expectedRevision` 检查并发写入。成功返回版本、变量与对象 ID 对照表 `objects`，以及按创建顺序排列的 `stripIds`、`clipIds` 和 `jobIds`。
- 解析失败时查看 `details.line` 和 `column`。执行失败时还会返回 `command`、已完成的操作数 `completed`、已取得的 ID 和底层错误详情 `cause`。已提交操作会保留，撤销沿用各命令的历史记录。先读场景快照，再用 `object(...)` 继续编辑，避免重跑整个文件造成重复对象。

## 用命名顶点制作薄板

先检查当前宿主返回的 `modeling.capabilities()` 中，`topologyOperations` 是否包含 `fill`。[薄板示例](../../examples/pipe/plate.pipe) 属于**几何 Pipe**。可以直接粘贴到高级建模编辑器，在 `modeling.create` 的长方体基体上用 `recipe` 执行，或像下面这样交给 Scene Pipe。

```js
const geometry = `result = mesh()
  | vertex("a", 0, 0, 0)
  | vertex("b", 2, 0, 0)
  | vertex("c", 2, 1, 0)
  | vertex("d", 0, 1, 0)
  | face(["a", "b", "c", "d"])
  | extrude("all", 0.2)`
const script = `plate = solid(${JSON.stringify(geometry)})`
const {revision} = await api.pipe.validate({script})
const {objects} = await api.pipe.execute({script, expectedRevision: revision})
const plate = await api.modeling.inspect({
  objectId: objects.plate, topology: true, sectionHeight: 0.1,
})
console.log(plate.topology.mesh.faces.length, plate.analysis.metrics.volume)
```

结果有六个面，在 Z 向上的几何坐标系中尺寸为 2 × 1 × 0.2 米，体积为 0.4 立方米。几何 Pipe 要求把最终结果赋给 `result`。每次调用 `mesh()` 都有独立的名称表。顶点需要唯一名称和三个坐标。可选的 `connect("a","b")` 创建一条边。`face` 会复用已有边、补齐缺边。按简单共面多边形的边界顺序传入顶点名，每个顶点只写一次。挤出独立面会同时生成底面。

构造阶段结束时，所有点和边都必须属于面。整个脚本要返回有效闭合实体。几何求值失败不会留下空对象。Scene Pipe 在执行时求值，先前已成功的步骤会保留。要保存开放面或独立点，请用 `modeling.create({base:{kind:"mesh"}})` 和 `modeling.apply`。每次拓扑批处理只提交一次，使用局部 **Y 向上**的坐标。提交前用 `modeling.inspect({objectId,topology:true})` 获取最新的 `revision`、`inputHash`、`topology.mesh.generation` 和持久元素 ID。前三项分别传给 `expectedRevision`、`expectedInputHash`、`expectedGeneration`。发生冲突时重新读取并构造批次。

### 按名称编辑拓扑

[滑移板示例](../../examples/pipe/sliding-plate.pipe) 先将前边向后滑移四分之一，再向右移动 0.4 米。后边处于线性衰减半径的一半处，随之向右移动 0.2 米。最后挤出平行四边形，得到体积 0.3 立方米的闭合实体。将文件内容作为几何脚本字符串传给 `solid(...)`。

```pipe
outline = mesh()
  | vertex("a", 0, 0, 0)
  | vertex("b", 2, 0, 0)
  | vertex("c", 2, 1, 0)
  | vertex("d", 0, 1, 0)
  | polyline(["a","b","c","d"], closed=true, edges=["front","right","back","left"])
  | face(edges=["front","right","back","left"], name="panel")
result = outline
  | slide(edges=["front"], factor=0.25)
  | transform(edges=["front"], offset=[0.4,0,0], radius=1.5, falloff="linear", connected=true)
  | extrude(face="panel", delta=[0,0,0.2], name="cap")
  | validate(solid=true)
```

在常规多边形修改器之前使用 `mesh()` 的拓扑命令。用 `vertices`、`edges`、`faces` 按名称选择。中间网格可保存到变量供多个分支使用。转换为多边形后，可以用 `tag:cap` 选取同名面。

| 操作 | 行为 |
| --- | --- |
| `connect("a","b",name="front")`、`polyline(["a","b","c"])` | 按顺序连接已有顶点。闭环使用 `closed=true`，不重复首点。可选的边名数量须与线段数一致。 |
| `face(["a","b","c"],name="panel")` | 按顺序填写一个共面环，也可传入闭合边环。 |
| `duplicate(faces=["panel"],offset=[0,0,1],prefix="copy_")` | 副本使用新 ID 和名称前缀。省略变换可原地复制。 |
| `weld(["a","near"])`、`merge(["a","near"],distance=0.01)` | 焊接至首点或按距离合并，名称跟随保留的顶点。 |
| `delete("onlyFaces",faces=["panel"])` | 仅删除面，保留轮廓。其余模式为 `vertices`、`edges`、`faces`、`onlyEdgesAndFaces` 和 `loose`。全局清理用 `delete("loose")`。 |
| `transform(vertices=["a"],offset=[0,0,1])` | 可传位移或列主序的 16 个数值组成的仿射矩阵。比例半径范围为 0.001 到 10000 米。支持平滑、线性和恒定衰减。仅连通模式按沿边最短距离计算。 |
| `slide(vertices=["a"],factor=0.25)` | 单独选点或选边。系数绝对值须大于 0 且小于 1，边界边用正数。分叉或方向不明确的选区可能被拒绝。 |
| `extrude(face="panel",delta=[0,0,1],name="cap")` | 按向量挤出一个面并重命名移动后的顶面。 |
| `separate(faces=["cap"])` | 返回选区形成的新网格值，可用另一变量保留原件。需要分离场景对象时使用 Agent 的分离命令。 |
| `validate()`、`validate(solid=true)` | 分别检查可编辑几何或要求当前结果为闭合实体。 |

向可编辑场景对象连续建点时，单独提交 `modeling.apply` 操作 `{op:"polyline",points:[[0,0,0],[2,0,0],[0,1,0]],closed:true}`。坐标使用物体局部 Y 向上体系，返回的 `selection.vertices` 按输入顺序排列。填面前重新读取版本。

### 多对象网格编辑

[多对象示例](../../examples/pipe/multi-mesh.pipe) 用 `mesh()` 创建两个空网格，再用 `meshEdit([left,right], [leftOpsJson,rightOpsJson])` 一次修改两个对象。第二个数组的每一项都是 JSON 字符串，按顺序描述对应对象的操作。执行前调用 `pipe.validate` 检查脚本。实际几何在执行时校验，任一对象失败会取消整个 `meshEdit`，之前创建对象的步骤仍然保留。跨对象分离请单独执行。

直接使用 `modeling.applyMulti` 时，先用 `modeling.inspect({objectId,topology:true})` 读取各对象。传入同一个 `expectedRevision` 和 2 至 64 个不同的目标，每个目标都要提供 `objectId`、`expectedInputHash`、`expectedGeneration` 和 `ops`。元素 ID 仅在所属对象内有效。操作成功后可以一次撤销全部目标。

### 几何 Pipe 高级边操作

在 `mesh()` 中用具名边调用以下操作，参见[多段倒角示例](../../examples/pipe/segmented-chamfer.pipe)。

| 几何 Pipe | Agent 操作 | 条件 |
| --- | --- | --- |
| `bridgeLoops(edges=[…])` | `bridge` | 两条互不相交的简单闭合边界或线环，可不等长；可选 `cuts` 和 `twist` |
| `gridFill(edges=[…])` | `gridFill` | 一条简单偶数边闭环；可选 `span` 和 `offset` |
| `dissolveEdges(edges=["diag"])` | `dissolve` | 每条边由两个可合并的面共用 |
| `bevelEdges(edges=["front"],amount=0.05)` | `bevel` | 可选 `segments`（1–32）和 `profile`（0–1）；拓扑与距离须有效 |

倒角后分裂成多个元素的名称失效。使用 Agent 操作时，请使用响应中的选区和映射更新引用。

将 `part` 绑定到原点在底面中心、边长 1 米的盒子。Scene Pipe 使用局部坐标，Y 向上。分别指定正面和背面的折线，避免跨越空隙。每条路径 2–512 个点，占一个修改器。两条路径一起提交，撤销一步即可恢复。

```pipe
meshKnife(part, [[[-0.5,0.25,0.5],[0.1,0.6,0.5],[0.5,0.65,0.5]],[[-0.5,0.25,-0.5],[0.1,0.6,-0.5],[0.5,0.65,-0.5]]])
```

可使用 `meshJoin([a,b])` 合并已绑定对象，再用 `meshSeparate(a)` 恢复一层来源。先仅选中参与对象；恢复前检查来源状态。局部改形或来源不明确时不要假设可以无损恢复。

### 语义墙体建模

[墙体与门洞示例](../../examples/pipe/wall-door.pipe) 使用 `wall(width,height,depth)` 创建盒体，用 `door(id,width,height)` 添加正面开口，通过表达式关联门洞中心，倒角后修改门宽。门洞 ID 使用 `opening` 加 2–12 位数字。`door` 还接受 `center`、`bottom`、`owner` 和 `face` 参数。`resize(id,field,value)` 修改参数，`bind(id,field,expression)` 将参数关联到其他参数。`unbind(id,field)` 移除关联。表达式支持算术运算及 `box.width`、`opening01.width` 等引用。

用 `features("{\"kind\":\"feature\",\"owner\":\"opening01\"}")` 查询特征；可用 `offset` 和 `limit` 命名参数分页（最大 `limit` 为 128）。结果和零匹配或多匹配诊断返回在 `features` 中。其他编辑可使用 `modeling` 步骤传入建模操作的 JSON 数组。`pipe.validate` 为现有且未修改的对象返回包含读取和写入依赖的 `modelingPlans`；新建对象或依赖前面写入的步骤使用整场景范围。执行时校验场景版本，并在每次编辑前重新检查输入哈希。每个建模步骤单独支持撤销。
