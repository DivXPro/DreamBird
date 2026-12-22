# DreamBird changelog

## 2.16.3

- Open Transform and Motion path by default and collapse the modeling sections below them. Align geometry keyframe controls with other properties.
- Use compact add buttons for modifiers and constraints, and explain geometry filters and expressions in the inspector.

## 2.16.2

- Fix missing inspector, property panel and timeline imports in the published Workbench. Scene modules now share the bundled editor runtime.
- Declare lodash-es and react-icons as runtime dependencies and check the packed Workbench entry in isolation before publishing.

## 2.16.1

- Simplify the scene toolbar and keep export and exit visible on narrow screens. Open More for camera view and command search on smaller screens.
- Move pivot, orientation and snap target controls into Viewport settings (N). Find motion paths and free roam under Display, and switch editing modes in the selection toolbar.

## 2.16.0

- Move shared scene operations into the scene tree, main toolbar and property inspector. Use object selectors and parameter controls for edits that previously required IDs or JSON.
- Create animation strips and keyframes from the timeline Add menu. Edit the selected strip or keyframes alongside track properties in the timeline sidebar.
- Rename transform, bone and character path tracks from the timeline or sidebar. Names sync across collaborators and persist after reload.

## 2.15.1

- Show the specific reason when model placement fails in shared drafts, distinguishing unavailable or damaged models, object name conflicts and resource conflicts.

## 2.15.0

- Restructure the modeling property panel into clear sections with consistent spacing, compact modifier summaries, status controls and overflow actions.
- Move procedural geometry scripts out of modifier cards into a dedicated Base UI editor with templates, input validation and explicit apply and cancel actions.
- Use shared Base UI controls and typography across the inspector, modifier stack and procedural geometry workflow.

## 2.14.0

- Add the DB-01 spatial computation layer with read-only snapshots, shared geometry BVH caching, spatial queries, collision and clearance detection, placement solvers, camera projection and visibility analysis, layout solving and scene diagnostics.
- Add the frozen `spatial.*` Agent commands, Scene Pipe tools, authorized collaboration bridge and Headless Session, with resource, transform, playback and external asset freshness checks. Export `@dreamerbird/workbench/spatial` and `@dreamerbird/workbench/spatial/node` for browser and Node.js consumers.
- Add real-asset, Worker, WebGL, collaboration, performance and DreamLoom HTTP integration verification. See the [DB-01 documentation](docs/db01/i4-i4r.md).

## 2.13.1

- Complete modeling and modifier translations for the seven non-English studio locales, including Boolean operations, modifier controls, constraints and primitive names.

## 2.13.0

- Let agents preflight and apply Boolean differences, unions and intersections in local and shared scenes. Agents can replace cutters, freeze linked geometry and duplicate modifiers as disabled copies.
- Update the studio-agent Skill with separate HTTP and collaboration workflows, modifier examples and guidance on retrying writes within a scene session.

## 2.12.0

- Search, edit, duplicate and reorder modifiers in the object inspector. Copies start disabled to prevent overlapping geometry.
- Choose a Boolean operation with a segmented control and pick the tool object directly in the viewport.

## 2.11.0

- Add collision-free director free roam with WASD movement, Q/E vertical movement, mouse look, temporary Shift acceleration and wheel speed control. The mode isolates editing shortcuts and pointer input, then preserves the current view and restores editing on exit.

## 2.10.2

- Validate large embedded geometry imports with a bounded, single-pass Base64 scan.

## 2.10.1 (unpublished)

- Build the Workbench Bridge before the Playground integration and resolve the anchor tests through the TypeScript project graph.

## 2.10.0 (unpublished)

- Preserve per-author undo and redo across transform packing and unpacking, including conflicts on shared animation tracks.

- Keep shared geometry lazy during client freeze, snapshot copy and delta sizing. Reuse unchanged geometry within atomic batches. Encode plain meshes and triangles directly in DBT1.
- Submit native Studio outline, visibility, ordering, collections, compatible object paste, property keys, graph handles, sequence length, camera paths, animation strips and action drafts through revision-checked shared commands. Hosts explicitly register permitted library models and animation clips.
- Route local Studio edits and history through a common dispatcher. Discard temporary flags on failed scrub, replacement and rejected commit.
- Support atomic mixed timeline moves, deletion, duplication and paste on compatible numeric tracks. Add delegated partial transforms, registered material updates and shared display names.
- Verify and reuse binary geometry blocks within one session. Defer document assembly until read. Reuse exact topology inputs in WASM and update only changed GPU buffer ranges.

- Protect shared Studio writes and add revision-checked delegated Agent operations. Revoke delegated access with the granting user. Preserve absent transform, material and texture fields on reversible edits. Edits without a safe inverse end the current undo history.
- Add camera creation, guarded camera and path deletion, per-axis transform keyframes and curves. Project copies and backups validate referenced geometry and texture bytes, including placement and animation references.
- Upgrade the modeling ABI to 25 and Worker protocol to 26 together. Keep binary imports out of live shape strings and retain self-contained solid-v1 exports. Older clients must upgrade before writing. See the [migration notes](docs/verification/sdk-migration-candidate.md).

- Extend `@dreamerbird/workbench/collaboration` with resource revisions, generation tracking, short leases and idempotent commits. Workbench supports shared position, rotation and scale through existing viewport controls. [P4 verification](docs/verification/p4.md)
- Add shared Scene Pipe operations for selected mesh, modifier, material, pose, animation and structure edits. The authority derives resource dependencies before acquiring a lease and again before committing. [P5 verification](docs/verification/p5.md) · [Operation matrix](docs/plans/P4-P7-collaboration.md#协作操作矩阵)
- Show collaborator selection, resource occupancy and connection status in Workbench. Add author-scoped undo and redo for reversible transforms. [P6 verification](docs/verification/p6.md)
- Add Node.js headless sessions, host-issued Agent grants, revision-linked observations and transaction audit records. The Playground reference host exercises browsers and Agents over HTTP and WebSocket. [P7 verification](docs/verification/p7.md) · [Headless guide](docs/guides/headless-collaboration.md)

- Add the browser and server ESM entry `@dreamerbird/workbench/collaboration` for [two-browser editing](docs/verification/p3.md). It supports absolute static positions, conditional writes, lost-acknowledgement recovery, draft conflicts and notification catch-up. Existing hosts opt in explicitly.

- Add opt-in [local coediting](docs/verification/p2.md) with a delegated static position command, a restricted Scene Pipe binding, human editing guards and a local snapshot/receipt journal. Existing hosts keep single-editor behavior. No network synchronization or concurrent topology edits.

- Add local read-only observers to Workbench, the React hook and the desktop host. Each observer has its own view and transient editing state.
- Add a local scene coordinator with serialized writes, idempotent receipts, guarded undo and a snapshot adapter. Track static geometry dependencies and release derived buffers when their last user closes.
- P1 supports one mounted editor with read-only observation. See [P1 verification](docs/verification/p1.md).

## 2.9.0

- Query faces, edges and active features from the inspector, Agent API and Scene Pipe. Link opening dimensions and chamfer width to other parameters on the same box.
- Preview the targets, dependencies, writes and geometry budget of a modeling edit with `modeling.preflight`. Apply checks the scene revision and geometry again.
- Add [storage and runtime benchmarks](docs/verification/m31-a.md). Existing inline documents and size limits remain supported. Expressions require an updated reader. Keep an original copy when exchanging projects with older builds.

## 2.7.0

- Add nested mesh joins and recovery of the original objects one layer at a time, with guarded Agent and Scene Pipe operations.
- Extend editable mesh bevel, extrusion, bridge and grid fill options. Invalid or folded geometry is rejected.
- Track unambiguous generated geometry across upstream edits, add through cuts, and preview hole filling with bounded intersection and non-manifold checks. Deploy the ABI 24 Worker and WASM together. See [M26](docs/verification/m26.md) and [M27](docs/verification/m27.md) for limits.

## 2.5.1

- Allow hosts to grant scoped native modeling access during an agent command while interactive editing remains locked.
- Support Unicode variable names, named solids and meshes, and primitive creation in [Scene Pipe](https://github.com/DivXPro/DreamBird/blob/v2.5.1/docs/guides/scene-pipe.md).
- Add opacity, transmission and index of refraction controls for glass. Save and restore these material settings with the scene.
- Fix missing number input imports in packaged modeling panels.

## 2.5.0

- Request a single [observation sheet](docs/observation.md) from the Workbench Agent API. Isolate a model, inspect its surroundings, or review floor plans, elevations and interior views.
- Rank complementary viewpoints using a low-resolution visibility pass. Keep the active camera and editing state intact.
- Choose draft, standard or high quality with 256, 512 or 768 pixels per tile. The PNG dimensions adapt to the selected views.
- Register placements before first-screen readiness checks to avoid a timeout when loading primitives.

## 2.4.0

- Edit multiple meshes in one undoable operation and use advanced mesh tools across selected objects.
- Edit animation curves and keyframes in batches, blend masked layers, and refine character poses with IK/FK controls, auto-keying and contacts.
- Edit motion paths, bake animation and preserve the final baked pose when seeking or exporting the last frame.
- Apply Workbench edits live with consistent gesture undo and contextual controls. Access the new modeling and animation tools through the Agent API and Pipe.
- Add scene regression tests with numerical comparisons, mesh checks, visual baselines and project reload coverage.

## 2.3.3

- Keep Tab and Shift+Tab from moving focus between workbench controls and scene tree visibility buttons.
- Place delete actions last in scene tree and viewport context menus, after extension actions.

## 2.3.2

- Detect animated hips and roots in unskinned glTF scenes, refresh cached motion summaries and report invalid root transforms separately.

## 2.3.1

- Keep transform and snapping tools in the top toolbar across camera views. Toggle snapping separately from its options.
- Shift-click objects in the viewport or Ctrl-click nonadjacent entries in the scene tree to adjust a selection.
- Improve the docked action editor with integer frame ticks, compact navigation, grouped pose controls and persistent save actions.

## 2.3.0

- Draw a mesh directly in the viewport with Free Modeling. Close the outline to create a face or press Enter to keep an open chain.
- Use the mode menu next to Add to switch between object, mesh or path editing, and character posing. Character IK starts in local mode.
- Keep the selection tool available in mesh edit mode. Clicking empty space or another object keeps the current mesh in edit mode.

## 2.2.0

- Edit mesh topology with stable element selections, conversion tools and Geometry Pipe commands.
- Workbench now shares interaction context and operator availability across the viewport, panels, Agent API and Scene Pipe.

## 2.1.1

- Right-click a native solid and choose **Export model** to download GLB or OBJ. Geometry reports remain available in the inspector.
- Modeling tools now share the centered top toolbar. F3 opens command search, and Tab switches to mesh editing with move, rotate, and scale actions for the current selection.
- The scene tree supports multiple selection, grouping, reordering, visibility controls, and object type icons.
- Shift-dragging keeps the manipulator aligned with the object.

## 2.1.0

- [Scene Pipe](docs/guides/scene-pipe.md) brings modeling, materials, poses, skeletal animation, root motion, character paths, camera keyframes, interpolation, and export into a single script.
- The JavaScript API and HTTP bridge now expose `pipe.validate` and `pipe.execute`. The Agent CLI reads `.pipe` files directly. Validation leaves the scene unchanged. Execution can check the project revision and reports completed steps and object IDs on failure. Each command keeps its existing undo behavior.
- `modeling.create` accepts a `recipe` to evaluate and commit the initial geometry script together with the base shape.
- The [flange](README.md#semantic-modeling) and [low-angle tracking shot](examples/pipe/character-walk.pipe) examples run directly in browser tests that check paths, camera movement, materials, and still and video exports.

## 2.0.0

- Theatre 更名为 DreamBird，Studio 与 Camera Studio 合并为 Workbench。包名改为 `@dreamerbird/workbench` 和 `@dreamerbird/workbench-bridge`。公开 API 有不兼容变更，升级步骤见[迁移指南](MIGRATION.md)。旧 `.theatre.json` 工程仍可导入。
- 新增原生建模工具，支持在工作平面绘制、编辑拓扑、推拉、倒角、布尔运算和修改器。视口与 Agent 共用建模命令，几何运算由 Rust 编译的 WebAssembly 内核执行。
- 统一路径动画与角色根运动控制。支持在时间轴调整片段曲线，在属性面板直接插帧，并在导出时采样动画。
- 更新视口选择、上下文工具栏与显示菜单。Playground 使用可编辑的 Courier 01 双翼飞机场景，支持本地保存、恢复和下载工程。

## 1.9.14

- Camera Studio 使用 BVH 加速静态网格拾取，大型网格在 Web Worker 中构建索引。构建期间仍可选取模型。蒙皮网格复用拾取边界，减少重复计算。
- 场景变换更新跳过未变化的模型子树。对象和骨骼动画共享同一帧的轨道数据，使用索引加速关键帧、动画片段和角色路径查找。

## 1.9.13

- Camera Studio 接入 threeIK 0.3.0，使用 Rust 编译的 WebAssembly 加速全身和局部 IK 求解。WebAssembly 不可用或骨架存在非均匀缩放时，自动切换到 TypeScript 求解器。

## 1.9.12

- Camera Studio 支持从空白路径开始绘制，也可继续使用运镜预设。控制点支持直接拖动、右键细分路径段，在右侧属性面板可调整手柄、倾斜角和时间绑定。缩放视图时，路径线宽、控制点和方向标记保持固定的屏幕尺寸。
- 相机跟随路径时可使用共享或独立进度，设置偏移、影响权重、切线朝向、倾斜和滚转。角色路径绑定也支持偏移、影响权重和倾斜。
- 时间轴可切换时间轴、关键帧和曲线视图，按选中对象过滤轨道，切换时间码与帧号，调整可见范围。改进数值拖动、菜单勾选标记和面板文字选择行为。
- Agent 支持创建和查询路径、编辑控制点、配置相机跟随及调整时间轴视图。同步更新 JS、HTTP 接口指南和 Camera Studio 技能示例。

## 1.9.11

- Camera Studio 支持设置摄像机焦距、传感器尺寸和适配方式，可在相机视图中锁定相机并调整运镜。
- 调整时间轴工具栏和片段属性面板，改进动画片段的添加、选择和编辑操作。
- Agent 支持自动建轨、按帧定位和角色路径片段编辑，可读取、采样和编辑片段内的骨骼与物体变换关键帧。默认只修改当前片段，也可同步修改共享同一动作的片段。

## 1.9.10

- Camera Studio 将图片和视频导出合并到工具栏菜单，宿主可决定文件保存方式。
- 修复模型库测试对内置人体模型名称的检查。

## 1.9.9

- 内置 X Bot 和 Y Bot 替换为采用 Mixamo 骨架的 Female 与 Male 人体模型，保留旧场景中的模型引用。
- 模型保持标准 T 姿势，不含预设动画，可使用内置姿势和 Mixamo 动作库。
- 修复浏览器 Draco 模型压缩初始化及 GLB Mixamo 骨架匹配。

## 1.9.8

- Camera Studio 左右面板可分别收起为对称的标题栏，按 `Alt + Shift + \` 可隐藏两侧面板，再按一次恢复原来的布局。
- 模型库根据搜索结果调整高度，搜索无结果时可一键清空搜索条件。
- Studio 属性面板支持用键盘添加轨道和切换关键帧，改进坐标轴标识、数值对齐和动画菜单翻译。
- 调整场景树选中样式、时间轴刻度和播放控件，避免连接状态提示遮挡工具栏。

## 1.9.7

- Camera Studio 支持局部与全身姿势编辑，改进人体模型选择和场景树横向滚动。
- 选中多个物体后可通过 G 键或移动手柄整体移动。
- Agent 支持查询座椅接触几何信息。

## 1.9.6

- Camera Studio 支持在视口空白处直接拖拽框选，按住 Shift 可追加选择。
- 人体姿势编辑的移动和旋转切换统一使用顶部工具栏。

## 1.9.5

- Camera Studio 支持宿主为视口和场景树中的对象添加自定义右键菜单项。
- 工作区将 Three.js 和对应类型定义更新至 r187。在 Node.js 20.9 中，通过原生 CommonJS 加载 Three.js r187 会报 `ERR_REQUIRE_ESM`。

## 1.9.4

- Camera Studio 姿势选择器按来源显示插件姿势分组。

## 1.9.3

- Studio 时间轴展开和收起时都全宽贴底，并适配移动端安全区。
- 拖动数字属性时，按住 `Shift` 精调，按住 `Ctrl` 或 `⌘` 吸附。
- 位置、旋转和缩放各有自己的吸附步长。
- Camera Studio 支持从 GLB 文件导入角色姿势。

## 1.9.2

- Camera Studio 从动作库添加的角色动作现在绑定到时间轴片段，默认从当前播放头开始。移除时间轴左栏的对象级动作下拉框，旧场景中已保存的动作仍可播放。
- 修复长动作名称导致时间轴控件溢出的问题。

## 1.9.1

- 修复 Camera Studio 在空白场景中持续双指放大后，视口无法继续缩放或平移的问题。

## 1.9.0

- Camera Studio Agent 支持原生集合的查询、新建、改名、调整成员、解散和整组静态变换。场景存档保留集合与对象显示名。
- 模型和基础几何体可以按实例命名，已摆放的对象可以重命名并保留对象 ID、共享资产和动画轨。

## 1.8.1

- 修复在无动画轨道的场景中选中物体时，收起的时间轴自动展开并遮挡视口的问题。

## 1.8.0

- Camera Studio 新增 Blender 风格的物体框选。在编辑视口按 `B`，用左键拖动追加选中，用中键或 `Shift` 加左键拖动减选。按 `Esc` 或右键取消本次框选。
- 导出复用像素缓冲，减少帧处理中的内存分配。路径轨道缓存解析结果，避免在路径数据未变化时重复解析。

## 1.7.1

- 简化 Studio 属性面板。属性直接显示在对象标题下，位置、旋转和缩放的标签与输入对齐，并移除叶属性的独立插帧按钮。
- Camera Studio 的摄像机取景框改为线框，四条视锥线都汇到相机原点的圆点。点击圆点或取景框内部即可选中摄像机。

## 1.7.0

- Camera Studio 为模型新增可在时间轴上编辑和打关键帧的路径轨道，并改进了动画片段的拖拽和吸附。Studio 支持从时间轴移除属性。
- 模型库按目录浏览，支持导入模型和搜索短名。内置模型短名提供简体中文和英文，内置姿势名称随界面语言切换。
- Agent 技能新增程序化建模配方，可生成模型网格、保存到资产库并放入场景。
- 漫画预览开关改用 Halftone 网点图标。

## 1.6.1

- 修复深色主题下普通模式的画中画黑屏。普通和漫画模式的预览边框背景均为透明，保留边框和相机选择器。

## 1.6.0

- Camera Studio 的 Agent 临时相机会话新增 `updateCaptureTask`、`orbitCaptureTask`、`panCaptureTask` 和 `dollyCaptureTask`。Agent 可以在独立取帧实例中调整视角后按指定时间取帧，不影响用户机位、场景 revision 或播放头。

## 1.5.0

- Studio 支持按项目动态切换只读模式。Agent 接管时丢弃未提交的输入和拖拽，用户仍可选择对象、查看属性和浏览时间轴。
- Camera Studio 在本地保存用户的观察视角和活动机位。Agent 可以在独立实例中用临时摄像头或正式机位按指定时间取帧，用户可继续播放和拖动播放头。
- 宿主可以读取并原地应用已提交的场景快照，保留用户视角、有效选中项和播放头。[Agent 接管接入指南](docs/guides/workbench-embedding.md#agent-接管与后台取帧)

## 1.4.3

- 移除时间轴顶部的属性关键帧导航行。选中对象后，时间标尺直接接在播放栏下方，属性面板的菱形按钮仍可添加和移除关键帧。
- 嵌入式时间轴跟随宿主容器或其祖先上最近的 `data-theme` 设置。宿主在页面根元素切换明暗模式时，轨道、标尺和滚动条同步更新。

## 1.4.2

- Camera Studio 的视图坐标轴会随属性面板调整位置。画中画默认关闭，可从工具栏开启。
- 漫画模式的阴影开关和网点预设改由宿主通过 `scene.viewportRendering` 配置，工具栏保留漫画模式切换。
- 提高浅色主题下时间轴主刻度和次刻度网格线的对比度，暂停时切换主题也会立即更新。

## 1.4.1

- 修复 Camera Studio 的 npm 接入。Core、Studio 和 R3F 的同版本包共享编辑器运行时，发布包包含 Studio 类型声明、演示模型和 `@dreamerbird/camera-studio/scene-sync` 入口。
- 宿主可以异步读取场景后再启动 Camera Studio，并在关闭后重新打开场景。

## 1.4.0

- Studio 和 Camera Studio 新增浅色主题。宿主可通过 `data-theme` 即时切换工具栏、场景树、属性面板、时间轴和浮层。主题切换期间保留场景和编辑状态。[主题接入指南](docs/guides/workbench-embedding.md#宿主控制工作台主题)
- 工作台的外观和语言由宿主管理。网页和桌面示例移除了编辑器设置入口，Electron 示例在启动时读取系统语言，并实时同步系统外观。

## 1.3.0

- Camera Studio 新增 `assets.saveModel`。Agent 可以把多个程序生成的静态网格保存为一个可复用的模型资产，再通过 `models.create` 放进场景。示例宿主使用 IndexedDB 保存资产。调用示例见 [Agent HTTP 接口指南](docs/guides/studio-agent-http.md#保存生成的网格)。
- 新增日语、韩语、俄语、德语、西班牙语、巴西葡萄牙语和法语界面。
- Studio 的右键菜单改用 shadcn/ui 的 Radix Context Menu，支持键盘导航。对象树的右键菜单直接显示操作项，重命名时高亮边框只围住名称输入区。

## 1.2.0

- 新增 Camera Studio 单机桌面接入入口 `mountCameraStudioDesktop()` 和 Electron 示例。宿主可通过内部 JS API 和 IPC 加载场景、处理关闭通知、保存图片和视频、切换语言。接入步骤见 [单机桌面接入指南](docs/guides/workbench-embedding.md#单机桌面接入)。
- 嵌入式宿主可自定义工作台主题和 Studio 工具栏标识。Camera Studio 新增漫画渲染模式、网点阴影预设和视口人物名称开关。
- 时间轴新增角色动画片段与运镜路径相关操作。Agent API 新增动画片段、角色路径绑定、Fullbody IK 目标和视口渲染设置命令。
- 改进视频导出，支持 H.264 与 MediaRecorder 回退路径。

## 1.1.0

- Camera Studio 宿主可用 `HttpPatchAdapter` 从服务器加载场景，并通过 HTTP JSON Patch 保存增量。示例接口支持 ETag 版本校验、幂等提交和 WebSocket 版本通知。
- 宿主管理场景时，Studio 在内存中保留未保存编辑。空闲标签页收到远端更新后重新加载，编辑中的标签页会提示版本变化并保留本地编辑。
- 宿主可配置场景资产的上传与读取接口。接入步骤见 [Camera Studio 嵌入指南](docs/guides/workbench-embedding.md#5-场景状态接管)。

## 1.0.0

Theatre.js 1.0 将 npm scope 从 `@theatre/*` 迁至 `@dreamerbird/*`,定稿 `init()` 流程,并引入实验性的自托管协作。完整迁移步骤见 [MIGRATION.md](MIGRATION.md)。

* Breaking
  * npm scope 改名:`@theatre/*` → `@dreamerbird/*`。所有 install / import 都需更新,见 MIGRATION.md「scope 改名」。
  * `init()` 流程定稿:调用 `getStudio()` 前必须先调用 `theatre.init()`。此前顺序相反的代码现在会抛错,见 MIGRATION.md「init() 流程」。
  * `@dreamerbird/r3f` 升级到 `@react-three/fiber` 9:需要 react 19 + `@react-three/fiber@^9` + `@react-three/drei@^10`,仍在 react 18 的项目请留在旧版 r3f。fiber 9 移除了 `<line>` 元素,`<e.line>` 随之移除,见 MIGRATION.md「被删 / 改的 API」。
* 协作(实验性)
  * 自托管 sync-server minimal loop:`AUTH_DISABLED=true` 下无需 app / postgres 即可运行。
  * studio 支持直连 ws serverUrl(`ws://` / `wss://`),无需经 app 中转。
  * 断线时全局工具栏显示「Reconnecting…」徽标。
* 内部
  * 同步引擎改为 saaz 桥;StudioStore 后端按配置可选。
  * `@dreamerbird/studio` 内置 UI 升级到 react 19 + styled-components 6(均打包进 dist;消费端项目用 react 16/17/18/19 均可,无感知)。

## 0.4.5

* New features
  * `sequence.attachAudio()` now uses an internal [`GainNode`](https://developer.mozilla.org/en-US/docs/Web/API/GainNode) that you can customize by connecting it to your own audio graph. Docs [here](https://docs.theatrejs.com/in-depth/#sound-and-music).

## 0.4.4

* New features
  * Implemented [@theatre/browser-bundles](https://www.npmjs.com/package/@theatre/browser-bundles), a custom build of Theatre.js that can be used via a `<script>` tag and a CDN. This should enable Theatre.js to be used in CodePen or projects that don't use a bundler.

## 0.4.3

* New features
  * `sequence.attachAudio()` now [accepts](https://github.com/AriaMinaei/theatre/commit/3f0556b9eb66a0893b43e38a3ee889e13d3a6667) any `AudioNode` as destination.
  * Implemented `studio.createContentOfSaveFile()` for programmatically exporting the project's state.

## 0.4.2

* New features
  * `sequence.attachAudio` now handles autoplay blocking ([Docs](https://docs.theatrejs.com/in-depth/#sequence-attachaudio)).
  * `studio.selection` and co have a more [lax](https://github.com/AriaMinaei/theatre/commit/dcf90983a565e585661b631b457a807eb4a4d874) type constraint.
* Bug fixes
  * Fixed the builds of internal examples.

## 0.4.1

* Bug fixes
  * [Fixed](https://github.com/AriaMinaei/theatre/commit/fe4010c2c64626029a26e29b9ad9104df9c56ad4) the jumping issue with `sequence.play({range})`.
  * [Fixed](https://github.com/AriaMinaei/theatre/commit/769eefb5e521c8206152b0e23937d5a3cd872b8b) a typo in the `dependencies` field, thanks [Nikhil Saraf](https://github.com/nksaraf)!
