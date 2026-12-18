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
