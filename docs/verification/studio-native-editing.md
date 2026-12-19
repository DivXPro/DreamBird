# Studio 原生协作编辑

旧 Studio 组件通过项目注册表取得编辑能力。共享项目的底层 Studio 事务仍然只读。宿主在载入快照时更新 Studio 投影，用户操作携带对象标识和开始编辑时的版本提交。未授权、断线、对象已替换、历史版本过期时应取消操作或显示拒绝原因。客户端禁止降级到本地工程写入。

## 入口和范围

| 原生入口 | 共享命令 | 使用条件和验收文件 |
| --- | --- | --- |
| 大纲右键菜单、行内改名、拖放、眼睛按钮 | `display_name`、`collection`、`tree_layout`、`paste_object`、`delete` | 名称和稳定标识分离。粘贴按来源标识从权威状态读取独立静态建模对象，拒绝悬空资源和跨版本粘贴。见 `outline.collaboration.e2e.ts`、`domainOutline.test.ts`、`domainClipboard.test.ts` |
| 数值属性、关键帧开关、曲线编辑器 | `transform_key`、`camera`、`path` | 保留未选择的轴。检查播放头、会话和编辑版本。见 `propertyKeyframeControls.test.tsx`、`sharedGraph.test.ts` |
| 时间轴、时长、混合框选 | `sequence_length`、多条关键帧操作的单次提交 | 不能缩短到已有关键帧或片段以内。混合编辑要求每一项均可编辑，单次最多 64 条命令。见 `domainLength.test.ts`、`mixed.collaboration.e2e.ts` |
| 相机、锚点、路径、模型放置 | `camera_create`、`anchor_create`、`path_create`、`path_clip`、`place_model` 等 | 加载资源和拖动预览留在本地。创建相机时支持传入导演视角。见 `nativePath.test.ts`、`nativePlacement.test.tsx`、`domainPlacement.test.ts` |
| 姿势、骨骼轨道、动画条 | `pose_preset`、`insert_strip`、`move_strip`、`blend_track`、`blend_strip`、`root_motion`、`align_strips` | 创建动画条前检查素材、骨架、时长和轨道重叠。见 `domainBoneAnimation.test.ts`、`domainPosePreset.test.ts`、`transition.test.ts` |
| 动作编辑器、变换转换、动画烘焙 | `action_key`、`action_move`、`action_delete`、`pack_transform`、`unpack_transform`、`bake_animation` | 应用动作草稿要等提交确认。烘焙由渲染端采样，权威端验证通道、骨骼、帧数和时间，重建新增轨道。见 `actionSession.test.ts`、`domainTransformConversion.test.ts`、`domainBake.test.ts` |

## 宿主接入注意事项

- 本地编辑和协作服务使用相同的可信资产目录。示例见 `examples/playground/src/editCatalog.ts`。模型 ID、模型对应骨架、动画时长和骨骼名称须来自宿主。导入项目中的资源标识本身不能授予访问权。
- 旧接口保留原有调用形式。对未注册素材、已受其他驱动控制的轴、锁定对象、无法无损表达的动作差异，按可用能力和预检结果处理。用户选区、当前视角、播放头、临时草稿不写入共享快照。
- 在提交前查看 `describeEdits()` 和预检的资源范围、权限、可逆性。可逆编辑按事务撤销和重做。创建或移除资源、变换转换、烘焙等操作可能形成历史边界，宿主应提示用户。烘焙可通过移除烘焙片段恢复原有轨道。
- 烘焙支持每秒 1 至 240 帧，最多 250,000 个通道关键帧，仍受单条命令 8 MiB 文本长度上限及宿主请求大小限制。超限时应缩短序列或降低帧率。快照格式、建模 ABI 和回滚步骤见 [SDK 迁移说明](sdk-migration-candidate.md)。

## 从原生控件追踪写入

在仓库根目录运行 `node scripts/audit-studio-entrypoints.mjs`。脚本按文件、行号和调用名列出 Studio 源码中的候选写入和只读分支，不读取命令注册表。它也会列出预览、面板布局和组件状态。需要从调用方继续核对提交、取消、授权、断线和重开行为。动态回调、别名和第三方扩展可能不在扫描结果中，不能用行数推算迁移率。

| 用户操作 | 提交与校验 | 复核位置 |
| --- | --- | --- |
| 大纲、视口的扩展菜单，公开事务中的组合属性、删除覆盖值 | `sharedTransaction.ts` 按项目和版本归并命令。回调失败时整批放弃。清除单对象和场景另行检查绑定、锁和授权 | `sharedTransaction.test.ts`、`outline.collaboration.e2e.ts` |
| 灯光、颜色、字符串、布尔、文件、复合字段，轨道增删、行内编辑和图表 | `property` 和专用轨道命令共用属性采集。未保存过的自定义字段需要宿主提供可信类型。普通文件和纹理分别验证 | `domainProperty.test.ts`、`propertyKeyframeControls.test.tsx`、`textureStorage.integration.ts` |
| 复制、粘贴当前帧、带父级或实时修改器的对象 | 检查源模板、依赖闭包、锁和引用身份，使用权威状态采样。拒绝循环和会连带覆盖其他实例的修改 | `domainSnapshot.test.ts`、`domainSceneSnapshot.test.ts` |
| 尺寸轨道、草图、开孔、表达式、布尔、约束、重选输入、重复与调整、网格手势 | 从原检查器和工具栏进入建模事务。独立实体的宽高深轨道用 `modeling_key`，受驱动或共享资源限制的字段按能力开放 | `inspectorChange.ts`、`repeat.test.ts`、`advanced.collaboration.e2e.ts` |
| 模型和动作导入、替换、重试、改名、删除，材质槽和纹理 | 导入时验证内容和槽位。旧项目由宿主在首次建立权威记录前调用 `upgradeSharedScene(state, context)` 并持久化，已保存的槽位优先 | `domainAssets.test.ts`、`domainPlacement.test.ts` |
| 双击骨骼动作草稿、手势、默认姿势、待提交姿势、IK 接触 | 草稿应用前只做预览。场景和局部动作分别提交，校验骨架、左右手和会话版本 | `domainPoseTimeline.test.ts`、`PosePropEditor.test.tsx`、`useAnimationStrips.tsx` |
| 锁定相机视图后平移、环绕和推拉 | 按手势开始版本批量提交静态轴和关键帧，拒绝过期手势 | `cameraViewNavigation.test.ts` |
| 锚点换父、相机绑定、角色路径方向与片段 | 使用可信模型枢轴、骨架和可重建轨道求值。内置目录提供 216 个模型的元数据。导入模型从经验证的 GLB 重建校准数据，骨骼按指定时间和权威工程的动画、姿势及接触求值 | `devEnv/domainAnchor.test.ts`、`delegatedResources.test.ts` |

`editBusParity.integration.ts` 对照本地、单人共享、双人共享和带委托的 Agent 在重开后的项目状态。相同编辑要求相同权限、资产目录、工程版本和依赖。视图模式、运动轨迹显隐、面板布局、播放头及未应用草稿保留为个人状态。测试覆盖的流程不能替代逐个宿主扩展的接入验收。

## 第三方模型和动画混合

- `anchorCalibration.test.ts` 对照静态模型、带骨骼模型、压缩网格、形态目标和实例化网格。校准只读取宿主登记的数据或通过摘要验证的工程 GLB，重开旧项目时仍从原始数据重建。
- `sampleAnchorWorld.test.ts` 检查根运动、角色路径、动作叠加、接触和地面求解。`readAnchorClip.test.ts` 将解码结果与 Three.js 加载器对照。
- `devEnv/crossModeAnchors.test.ts` 独立构造含两段等权动画及对象动作的项目，核对锚点、相机和权限。剔除必要的素材、动作或骨架授权后，拒绝请求并保留原版本。
- `examples/playground/devEnv/editBusParity.integration.ts` 通过 HTTP 和本地总线对照导入模型、内置动画、委托提交和重开。宿主接线见[协作 SDK 接入指南](../guides/collaboration-host-integration.md)。

可重建范围以场景数据及登记的素材为准。无法可靠绑定的重名关节、损坏数据、缺失素材或外部脚本临时修改的骨骼，不能视作已验证的可回放动画。地面射线检测只使用可重建的碰撞表面，排除蒙皮网格。

### 本轮验收记录

基线为 `dabbb53b`。浏览器使用 Chromium 和 SwiftShader，在独立端口及独立场景记录上执行。完整主套件开始后新增的动画锚点用例单独执行。

| 验收范围 | 结果 |
| --- | --- |
| Playground 主套件 | 213 项通过，用时约 1.4 小时 |
| `anchor.collaboration.e2e.ts` | 1 项通过，包括本地、单人共享、双人同步及刷新恢复 |
| Workbench 浏览器组件，包括恢复执行的撤销和重做 | 10 项通过 |
| Node 集成 | 67 项通过，包含导入骨架、动画绑定、授权和重启 |
| 全仓 Jest | 402 组通过，3361 项通过，4 组共 9 项跳过 |
| 独立构造的跨模式验收 | 15 项通过，计入 Jest 总数 |
| 外部消费项目 | SDK 安装、构建、Worker、WASM 加载及失败恢复通过 |

上述结果针对 DreamBird 的内置目录、可验证的工程资产和相同权限下的编辑结果。播放器的瞬时预览、宿主独有脚本及未提供的外部素材不在比对范围内。未运行 DreamLoom 宿主集成。
