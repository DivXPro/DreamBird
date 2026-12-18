# P8～P10 独立审计与验收矩阵

> 后续候选 `986ceed9` 的构建、完整浏览器回归、性能复测及接入限制见[第二轮验收记录](dreamloom-readiness-986ceed9.md)。以下保留此前候选的证据。

## 读表方法

初审基线为 `main@d3e243876`，包括 `4240ea3d7`。当前环境没有 Graft 可执行文件和索引，尝试构建后按 Git 跟踪的源码、测试和验收文档交叉核对。下表保留开发前结果，供增量复核。不能用已有测试文件数量推断全流程验收通过。

- **验** 表示该列范围内有已实现且已验收的记录，引用 [P4～P7 复审](p4-p7-review.md) 或 [12 月 18 日记录](../plans/M26-M31-modeling-and-collaboration.md#2026-12-18-验收结果)。**待** 表示源码已实现但缺相应模式的独立验收。**部** 表示部分实现。**无** 表示未实现对应总线能力。**缺** 表示存在缺陷。空缺证据不计通过。
- “本地”包含原有离线 Studio。只支持旧入口时写“旧”，表示原能力仍在而本地总线迁移未完成。两个共享列表示同一权威执行器的两种在线人数。原生列明确控件和限制。验收某一命令不代表所有控件和所有参数组合均已覆盖。
- Agent、Pipe、Headless 分别对应 `createAgentEditApi`、绑定 target 的受限 Pipe 和 `createHeadlessSession`。命令可解析不代表有实际执行权限。任意 Pipe 脚本、旧 JS 注册表与 HTTP 桥接另见下文。**逆** 表示个人逆操作，需要历史及依赖仍有效。**界** 表示成功后结束本作者的可撤销历史。**旧** 表示仅原生单机历史。**读** 表示不写入。
- 证据缩写对应 [三模式集成 P](../../examples/playground/devEnv/editBusParity.integration.ts)、[网络集成 N](../../examples/playground/devEnv/collaboration.integration.ts)、[协作浏览器 C](../../examples/playground/src/collaboration.e2e.ts)、[网格浏览器 G](../../examples/playground/src/shared-modeling.e2e.ts)、[结构浏览器 S](../../examples/playground/src/shared-structure.collaboration.e2e.ts)、[原生单机 M](../../examples/playground/src/modeling.e2e.ts)、[领域 D](../../packages/workbench/src/scene/collaboration/domain.test.ts)、[权威领域 A](../../packages/workbench/src/scene/collaboration/domainAuthority.test.ts)、[权威事务 T](../../packages/workbench/src/scene/collaboration/authority.test.ts)、[Agent 转换 E](../../packages/workbench/src/scene/agent/editCommands.test.ts)。数字为基线用例首行。仅有 M、D 或 A 不能视为多人浏览器验收。
- 依赖列省略每个操作隐含的目标和场景世代。**几何** 涵盖所有共享实例的对象、变换、网格、修改器栈和相关消费者。**结构** 涵盖场景注册表、生命周期、相关引用和全场景独占。**姿势** 涵盖所有同骨架对象的变换、绑定、资产、姿势、骨架。**动画** 涵盖轨道、动画块、动作、绑定、资产、骨架和被驱动资源。实际集合以 `applySharedEdits` 的结果为准。

## 工作流

|操作|本地单人|共享单人|共享多人|原生 UI|Agent API|Pipe|Headless|资源依赖|撤销|测试证据|基线缺口|
|---|---|---|---|---|---|---|---|---|---|---|---|
|position|验|验|验|视口、快捷键|验|验|验|变换、子级、驱动|逆|P142 C79 E46 T280|动画驱动拒绝|
|rotate、scale|待|待|待|视口、快捷键|待|待|待|变换、子级、驱动|逆|D75 M2933|负缩放和多选限制|
|多选变换、原子批次|验|部|部|Shift 多选、平移|待|部|待|合并各读写集|全可逆才逆|T122 E74 M3532|共享视口仅多选平移，Agent.pipe 单条|
|mesh 建空网格|验|待|验|结构面板|待|待|待|结构、网格、材质|界|S61|其他生成器创建需另验|
|duplicate|验|待|验|结构面板|待|待|待|结构、纹理、源对象|界|D140 A824 S61|绑定、层级及关联输入限制|
|name、delete|验|待|验|结构面板|待|待|待|结构、锚点、分组、引用|界|D68 A550 T504 S61|引用存在时拒绝，缺自动改写|
|parent|验|验|验|结构面板|待|待|待|结构、父链、世界矩阵|界|P179 A102 A713|只支持可验证的静态层级|
|makeIndependent|验|待|待|结构面板|待|待|待|结构、旧网格和新网格|界|D140|需逐模式重载|
|convertTopology、restoreTopology|验|待|待|网格面板|待|待|待|几何、程序源|界|C476 D111 M213|关联输入受限|
|meshEdit 挤出|验|验|验|面工具、Esc|待|验|待|几何、元素代际|界|P150 P219 G6 D86 D122|逐面、区域、法向需分别复测|
|顶点、连边、填面、桥接、网格填充|验|待|待|网格工具|待|待|待|几何、元素 ID|界|M6 M982 D86|缺逐操作协作与属性对照|
|变换、滑移、复制、删除、溶解、焊接、倒角|验|待|待|网格模式、GG、工具栏|待|待|待|几何、元素 ID|界|M34 M920 M3310 M4862|需分离验证修改器和可编辑网格|
|刀切、环切、细分|验|部|部|Knife、F9|部|部|部|几何、修改器输入|界|M920 M3168 M3567|拓扑 schema 无通用 Knife 命令|
|自由绘制与轮廓|验|无|无|旧视口绘制|无|无|无|网格、平面|旧|M2544 M4578 M4773|editSolid 拒绝 polyline|
|合并 join|验|无|无|旧多选工具|无|无|无|源与目标、变换、材质|旧|M3719 M4015|multiTopologyBatch 拒绝|
|按来源拆分|验|无|无|旧来源面板|无|无|无|来源栈、标识、材质|旧|M4069 M4946 [M26](m26.md)|需保留嵌套来源与退化边界|
|按连通区域或选择拆分|验|无|无|旧拆分工具|无|无|无|几何、对象创建|旧|M3719 M3789|multiTopologyBatch 拒绝|
|诊断、补洞、法线修复|验|无|无|旧网格检查|无|无|无|网格、诊断输入版本|旧|M4984 [M27](m27.md)|诊断为读，修复须另行提交|
|modeling 修改器栈、resize、bevel|验|部|部|面板、参数、手柄|部|部|部|几何、输入栈|界|G6 D173 M1163|线性阵列已测，所有手柄及重排未逐项验收|
|applyModifiers|验|待|待|修改器面板|待|待|待|几何、烘焙输入|界|D173|关联栈限制|
|boolean 快照及关联|验|验|验|属性面板|待|验|待|几何、工具网格、父链|界|P179 D221 D248 C1248|目标须独立，工具须封闭|
|复杂约束与参数绑定|验|部|部|旧约束预览|部|部|部|几何、外部对象与参数|界|M2425 D306|添加外部约束受限，禁止 code 参数|
|建模配方和受限脚本|验|部|部|旧高级建模|部|部|部|几何、导入资产|界|M2289 M2372 P388|仅允许带资产的固定 result = base|
|OBJ 导入|验|验|验|原始文件选择|待|部|待|几何、文件摘要|界|P388 P531 C1461|需附上传字节，纯文本不足|
|GLB、STL 导入|验|待|待|原始文件选择|待|部|待|几何、文件摘要|界|P468 M2289|传输校验不等于几何成功重开|
|OBJ、GLB 导出|验|待|待|对象菜单|旧|旧|部|只读网格、材质|读|M2271|无逐模式重导出比对|
|material 参数和赋值|验|验|验|材质属性|待|验|待|材质、实例、贴图|界|P179 D497 C1171 C1210|仅程序体 body 槽 0|
|创建材质、多槽、面材质与 UV|验|部|部|旧属性栏和面工具|部|部|部|资产、网格、槽|旧|M2746 materials.test.ts|无统一多槽创建与赋值闭环|
|texture 绑定、替换、解绑|验|待|待|属性栏资源 ID|待|待|待|登记表、材质、贴图绑定、旧新贴图|条件逆|A332 A377|须旧引用一致且可回写|
|贴图上传、删除资源、资产复制回收|旧|无|无|旧资产库|无|无|无|宿主库、所有引用|旧|assets.test.ts|解绑不等于回收，缺共享资产事务|
|fk|验|验|验|姿势模式|验|验|待|姿势|界|P179 C1097 D509 E46|动画驱动冲突须拒绝|
|ik 局部|验|待|待|姿势模式|待|待|待|姿势、控制点、求解器|界|D523|缺三模式逐控件验证|
|完整骨架求解|旧|无|无|旧姿势模式|无|无|无|姿势、约束链|旧|D523 只覆盖局部|局部完整链不等于全身模式|
|action_key 更新已有关键帧|验|验|验|属性栏|待|验|待|动画、全部动作引用|界|P150 C1248 A581|共享动作须显式 scope=all|
|action_move、action_delete|验|待|待|属性栏|待|待|待|动画、全部动作引用|界|D561 A581|缺跨模式删除及重开|
|新动作、通道、新增动作关键帧|旧|无|无|旧动作工具|无|无|无|动作、轨道、引用|旧|actions.realStudio.test.ts|只编辑既有动作键|
|move_strip|验|待|待|时间轴|验|验|待|动画|界|D561 E46|限已有块|
|blend_track、blend_strip、root_motion|验|待|待|时间轴、属性栏|待|待|待|动画、骨架|界|D430 D446|限已有骨架轨道与动画块|
|创建轨道和块、烘焙、自动键|旧|无|无|旧时间轴和动画工具|无|无|无|序列、动作、骨架|旧|timelineMenus.e2e.ts 仅相关入口|无完整领域命令|
|数值关键帧和曲线手柄|验|部|部|属性栏、旧曲线面板|部|部|部|驱动、通道和原值|界|A218|保留手柄不等于可编辑曲线|
|path 控制点及闭合|验|待|待|属性栏|待|待|待|路径、摄像机、角色引用|界|A160 A785|缺三模式逐控件验证|
|绘制新路径|旧|无|无|旧视口|无|无|无|路径注册表|旧|A785 仅已有路径|缺新建、绘制和删除|
|path_clip|验|待|待|属性栏|待|待|待|路径、角色、驱动|界|A291 A675 A728|需登记 ID|
|camera 镜头、目标和路径绑定|验|待|待|属性栏|待|待|待|相机、路径和目标|界|A160 A499|缺三模式视口、创建及删除|
|任意补丁与旧脚本等效编辑|旧|部|部|旧接管|部|部|部|逐命令分析|按批次|E74 N、takeover.e2e.ts|仅已注册子集有安全替代|

## 持久化入口与信任边界

1. 原生控件及快捷键从 `UIRoot/useKeyboardShortcuts.ts`、`scene/PlacementManager.tsx`、`WorkbenchViewport.tsx`、`propEditors`、`panels/OutlinePanel`、`panels/SequenceEditorPanel` 写入。共享入口 `collaboration/sharedUi.ts` 将工程设为只读并注册拖动和原生编辑回调，`SharedProperties.tsx`、`SharedStructure.tsx` 绑定目标。旧属性曲线、关键帧编辑器、对象树剪贴板、`modeling/commands.ts`、`meshObjects.ts`、`poseMode/poseTrack.ts`、`animationTools`、`animationStrips/storage.ts`、`characterPaths/storage.ts` 和相机、锚点、路径注册表仍可进入 Studio 事务。选区、临时 scrub、视角和布局排除出持久化结果。
2. 旧 JS、HTTP 和脚本由 `workbench-bridge/src/{httpServer,SceneSession,RequestDeduplicator,FileStore}.ts`、浏览器命令注册表及嵌套 Pipe 分发。文件 ID、异步 job 和 HTTP 请求去重各有生命周期，均不能代替领域租约与回执。`scene/agent/registry.ts` 的保护阻止旧写入，`agent/editCommands.ts` 另行绑定领域命令。传统 Agent 接口和 Headless 的方法名、可用操作及授权不可互推。
3. `collaboration/editBus.ts` 连接本地执行器或共享客户端。校验入口为 `domainPipe.ts`，目标筛选为 `domainScene.ts` 和 `sharedUiAccess.ts`。提交由 `authority.ts` 按当前状态重算资源、权限、冲突和历史。共享模式只接受宿主认证身份。离线 P1/P2 日志、P3 静态移动和 `StudioStore` 的历史与该回执索引相互独立。检查 `core/src/projects/initialiseProjectState.ts` 的载入和旧工程迁移时须区分启动初始化、投影视图及用户写入。
4. 参考宿主 `examples/playground/devEnv/{sharedHost,sceneStateServer}.ts` 管理协议、旧写保护、成员、持久化和重启。离线 `src/{localGeometryStore,playgroundStore}.ts` 使用浏览器存储。导入见 `importTransport.ts`，几何拆装和传输见 `geometryAssets.ts`、`geometryTransport.ts`，增量见 `snapshotDelta.ts`。工作区导出项目状态时须区分外部资产库和自包含归档。
5. Rust 与 Worker 版本以 `packages/modeling`、`scripts/check-modeling-abi.mjs` 为准。基线 Worker 25、ABI 24，运行中仍有 JSON 和 raw 字符串。存储拆块通过 `geometryAssets.test.ts` 与 P267、P358 覆盖部分损坏恢复。性能样本见 `scripts/bench-collaboration.ts`、`scripts/bench-modeling-storage.mjs`、`examples/playground/devEnv/modeling-bench/m31.mjs`。[历史设备](collaboration-performance.md) 数据不作为本轮优化比例。

## 异常路径证据

|边界|基线自动化证据|需要额外验证|
|---|---|---|
|同资源竞争、无关资源并行、批次原子性|T104、122、524，D122，A499，C79|扩展命令每种资源组合|
|续租、断网接管、过期响应、撤权|T150、315、403，C594、871、1006，N|发起到提交之间更新授权|
|个人历史、ABA、删除再建、乱序|T280、301、466、478、504|涉及资源块及新操作的历史保留|
|回执丢失、重试、重启、存储失败|T180、235，C938，P328、358|损坏清单与回执不匹配、实际磁盘容量不足|
|同版本、增量合并、缓存及回退|T561、610，P267，N|真实长期峰值和会话释放|
|旧客户端、旧存档和离线分叉|sceneStateServer.test.ts、C1308、1418|跨版本包、完整资产恢复及失败回滚|

## 候选改动独立交叉复核

以下结论针对 `d3e243876` 上本轮工作区改动。复核时尚未创建发布提交。以下表格覆盖上方初审矩阵的对应项。已验仅指所注明的验证层，不包含浏览器交互、安装或性能验收。

|操作|本地单人|共享单人|共享多人|原生 UI|Agent API|Pipe|Headless|资源依赖|撤销|测试证据|剩余边界|
|---|---|---|---|---|---|---|---|---|---|---|---|
|joinMeshes、separateMesh 来源拆分|验|验|验|网格对话框待|验|验|验|结构、源几何和材质|界|W、DG|仅独立静态目标，需兼容材质|
|separateMesh 连通、选区|待|待|待|网格对话框待|待|部|待|结构、几何、来源|界|DG 验证 loose|仍需逐选区及属性对比|
|mesh、meshEdit polyline|验|验|验|自由绘制待|验|验|验|结构、几何和代际|界|W、DG|W 验证闭合折线，单条 draw 与 profile 另有领域用例|
|mesh draw 和 profile|待|待|待|绘制和放置待|待|验|待|结构、网格、平面|界|DG|不同工作平面、洞和扫掠待核验|
|外部约束与预设|部|部|部|修改器面板待|待|验|待|引用对象、网格、变换|界|DG|验证有类型的预设和边界重算，未覆盖所有脚本和联动|
|action_create、action_key、action_delete|验|验|验|属性面板待|验|验|验|动作、动画块、轨道、通道，创建独占|界|W、DA|W 覆盖物体动作与新增缩放通道，骨骼通道另验|
|remove_strip|待|待|待|属性面板待|待|验|待|结构、动画及动作引用|界|DA|验证删末块恢复手动变换，跨引用另验|
|ik fullbody|待|待|待|姿势模式待|待|验|待|姿势、完整链和控制点|界|DA|已验证上游骨骼参与，缺多控制点组合对照|
|path、camera 新增删除键和曲线|待|待|待|属性面板待|待|验|待|驱动、数值轨道、序列|界|DA|仅数值属性，现有路径追加点与从零新建路径分别验收|
|Agent 事务、授权 HTTP 注册表|验|部|部|不适用|验|部|验|预检返回实际读写集|按回执|E、EB、W|注册表身份拒绝已验，HTTP 桥接进程到权威端仍需独立验证|

- **W** 为 [workflowParity.integration.ts](../../examples/playground/devEnv/workflowParity.integration.ts)。在仓库根目录执行 `node --import tsx --test examples/playground/devEnv/workflowParity.integration.ts`，独立运行通过。相同 `domainFixture()` 分别交给本地总线、单个 Alice 和轮流写入的两个授权 Headless 会话。共享部分使用实际 HTTP 和临时磁盘宿主。依次合并、按来源拆分、建空网格、绘制闭合三角、建动作、加缩放键、删除缩放键。逐版本对比工程内容和资源版本，检查预检不改版本、回执作者及写集合。对照第 2.5 秒的求值、引用清理、来源恢复、归档解包和磁盘重启。三组均到达版本 7。两个会话使用同一个测试进程，独立进程与双浏览器并发另见联合测试。
- **DG** 为 `domainGeometry.test.ts`，**DA** 为 `domainAuthoring.test.ts`，**EB** 为 `agent/editBridge.test.ts`。独立运行这三组及 `agent/editCommands.test.ts`、`authority.test.ts`、`modeling/topologyBinary.test.ts`，本次 6 组共 47 项通过。二进制用例检查新旧 ABI 同输入结果、非法帧、代际、元素 ID、属性、精度及转移缓冲区。
- 另执行 `node --import tsx --test examples/playground/devEnv/authorityStorage.test.ts`，本次 5 项通过。覆盖备份校验、按工程世代修复、旧工程迁移失败、过期写入者、历史引用与清理，以及释放后迟到的缓存响应。未由这些用例覆盖的内容包括外部资产库的完整归档、真实磁盘写满、崩溃时目录元数据耐久性与长期运行内存。

### 复现与关闭记录

|发现|复现方法|独立复核结果|
|---|---|---|
|恢复时错误回执、错误撤销次序、过期版本|对同一 box 连续两次提交 position，分别令第一个 request 指向第二条回执、倒序 undo 栈、令 transform:box 的版本回退为 1，再创建本地执行器|基线三种均接受，倒序撤销错误关联版本 1。首次修复仍接受倒序，补充按作者重演历史后，三种均拒绝|
|删除通道后仍占用缩放属性|执行 W 最后三步，比较动作 channels 与 strip.objectChannels|首次只清理了动作本身。修复后两边仅剩 position，W 额外检查采样值|
|新建动作阻断后续几何编辑|在 box、panel 上新增 position 动作后调用 readScene 检查操作列表|初次仅剩动画命令。修复后保留 material、modeling、meshEdit、texture，并可 remove_strip。DA 验证删末块后释放变换|
|新增命令缺少声明|在带动画块的场景调用 Headless.observe|remove_strip 缺签名导致读取 undefined.split。补登记后 W 的每次 observe 和 describeEdits 均成功|
|预设配方回归样本换行错误|运行 DG 的 typed preset，输入字面反斜线和 n|初次拒绝。改为预设真实换行后通过，保留非法脚本拒绝断言|

### 尚未关闭的风险

1. 新二进制导入在租约、Pipe 和幂等签名中保留摘要，直到生成兼容的 `solid-v1` 文档才内联。内存文档仍有 `raw:` 和 JSON 展开成本，不能把传输层去重视为完成轻量化。
2. 旧 Studio 事务、旧 Agent 注册表和受限领域接口仍需逐控件复核。`editBridge.integration.ts` 补充了真实 HTTP、WebSocket 和权威端的授权提交、重复请求和撤权验证。
3. 新增多槽材质、贴图归档、路径绘制和多控制点求解需逐项补充原生控件验收。仍需验证非预设脚本的安全等效命令、删除路径与镜头、完整时间轴及旧工作流的兼容性。

## 候选集成结果

**暂缓 DreamLoom 接入和 SDK 发布。** 本记录只涵盖 DreamBird。SDK 候选为 `98749d8629db66851019f5c5ddd8fb46c9c2e0d5`，基线为 `d3e243876`。没有执行 D1～D6，也没有发布 npm 包。

|范围|实测结果|边界|
|---|---|---|
|Rust 与 WASM|268 项通过，1 项显式忽略。Clippy、fmt、ABI 25 一致性检查通过|忽略项为一万三角形连续千次编辑的 release 专项基准|
|Workbench 和桥接|在候选提交上指定 Blender 4.3.2，Jest 272 套共 2555 项全部通过|主批次使用 --forceExit，不能据此证明所有后台资源已释放|
|参考宿主与持久化|7 个 Node 文件共 48 项通过，包含 ENOSPC、损坏校验、重启、重复请求、撤权、真实 HTTP 和 WebSocket|不等同于所有故障都经多人浏览器复核|
|二进制与升级|Workbench 构建、Playground 类型检查、独立安装、浏览器加载及 ABI 24 → 25 的旧记录升级通过|[迁移范围](sdk-migration-candidate.md)。候选提交上重建后再次独立安装，Worker 与 WASM 各请求 4 次|
|原生交互|FK、局部及全身 IK、路径和相机、离线撤销重载、房间可见性通过|路径和相机测试使用独立浏览器上下文、两个 Node 进程和磁盘参考宿主|
|绘制与贴图|自由绘制取消、填面、重开和多人同步通过。贴图三模式分别验证上传、替换、删除、像素与重开|绘制三模式合计运行 4.7 分钟，按每模式 4 分钟设置组合用例上限。贴图三项合计 10.3 分钟|
|原生编辑与导入|材质、草稿冲突、动作关键帧、布尔输入、旧记录迁移和标签页独立保存通过。HTTP 导入专项四项复测通过|首轮出现基础物体创建超时，改用 openBridge 等待首屏就绪。生产 Worker 超时仍为 5 秒|
|协作回归|首轮 17 项中 10 通过，7 项失败。分组复测 7 项均通过，含网格转换、断网提交与接管、撤权、回执恢复和过期续租|重连用例使用固定宿主时钟模拟租约有效期内断线，过期接管使用真实时钟。未取得同一轮全部通过的结果|
|多人观察|两个浏览器与两个 Headless 会话完成 13 次提交审计、失效会话拒绝及三次截图。另有路径与相机用例启动两个独立 Node 进程|截图宿主预载求值模块，等待目标具有可见几何。三次截图共用 15 分钟用例上限，协议租约和 Worker 超时不变|
|性能|[对照实测](p10-storage-performance.md)包含两版浏览器、存储和协作数据|大网格交互未达预算，最大样本、完整网络和长时间内存数据仍不齐全|

### 建模与接管浏览器回归

Playwright 在 Chromium 156 和 SwiftShader 上串行执行，关闭录像和 trace。运行时另有协作和构建进程并发。匹配 modeling.e2e.ts、modeling-http.e2e.ts、modeling-frames.e2e.ts、scene-pipe.e2e.ts、agent-skill.e2e.ts、takeover.e2e.ts，文件名匹配另含 shared-modeling.e2e.ts。完整批次耗时约 1.3 小时，159 项通过，3 项失败。

- 4 MiB OBJ 权限及大小限制与 GLB 导入在创建物体时超时。等待宿主首屏就绪后重跑两项及关联的 STL 和 OBJ 桥接用例，4 项通过。
- 曲线扫掠在前一个控制点尚未持久化时设置第二个坐标。新增坐标和持久化断言后，非法共线输入、历史不变、修正与撤销复测通过。

这些浏览器批次跨越开发过程，包含分组复测。尚无同一候选提交上不间断全绿的浏览器记录。旧入口迁移、资源内存表示、逐控件三模式覆盖及性能缺口仍按上文跟踪。
