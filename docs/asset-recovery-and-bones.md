# 项目资产恢复与骨骼映射

本文说明 Workbench 的项目资产隔离、恢复及动画骨骼映射。此功能面向项目 `libraryAssets` 和场景引用，本地素材库另有独立的检查和恢复面板。

## 资产检查与隔离

Studio 的“资产健康”面板会列出问题、问题代码和可见引用。扫描不会修改项目，也不依赖 WebGL。检查包括元数据、哈希、GLB/姿势内容、重复 ID、资源安全性以及场景中的缺失引用。错误代码包括 `MISSING`、`DIGEST_MISMATCH`、`INVALID_BYTES`、`INVALID_GLB`、`UNSAFE_RESOURCE`、`INVALID_METADATA`、`INVALID_POSE`、`DUPLICATE`、`INVALID_REFERENCE` 和 `SIZE_LIMIT`。

打开项目时，损坏的程序几何或资产会被标记到 `assetFailures` 并在临时视图中隔离，原引用与可恢复版本由存储层保留。隔离的几何在恢复前不可编辑。修复会作为独占事务提交并重新校验，避免不完整或过期的恢复结果进入项目。

修复前，先根据问题类型选择来源。

- `retry`：依次尝试当前来源、缓存、备份，来源必须通过完整性校验。
- `cache`、`backup`：只尝试指定来源。
- `history`：尝试历史版本，可显式传入历史 revision。历史内容可能不同于当前编辑内容。
- `replace`：为有引用的损坏模型选另一个兼容模型，更新关联实例，并重算相关骨骼映射。

Studio 的项目资产健康面板提供上述操作，本地素材库面板检查文件可读性、已登记的内容摘要和姿势结构，并可重试扫描。私有 IndexedDB 库可以用与已保存内容完全一致的 GLB 备份恢复。导入时如果做过格式转换，原始文件的摘要可能不同。若没有可用恢复来源、校验失败、几何已锁定，或替换模型不兼容，操作会失败，问题仍需处理。恢复来源由宿主通过 `assetRecovery` 提供，没有此回调时项目资产无法执行 retry/cache/backup/history。

## 骨骼映射

映射把某个模型（target）的骨架与动画或姿势资产（source）的骨架关联。系统先按稳定路径、名称、语义别名和骨架拓扑进行自动匹配，重复候选不会靠节点顺序猜测。Studio 面板可逐骨选择目标骨骼，并展示未解决与歧义数量。只有必需骨骼全部无歧义后才能保存。

保存映射带有版本号并记录在目标模型资产上。映射用于姿势重定向及动画片段重定向，源/目标骨架修订与已保存映射不兼容时，映射视为不可用。删除映射仅在没有场景活动引用时允许。替换模型时系统会尝试兼容地迁移映射，骨骼路径歧义或骨架不兼容需要明确重新确认。

## SDK 与 Agent

工作台从 `@dreamerbird/workbench/collaboration` 导出 `scanAssetHealth`、`assetSkeleton`、`matchSkeletons`、`previewBoneMapping` 和 `hasBoneMapping` 等只读辅助 API。项目写操作通过场景编辑命令 `repair_asset` 与 `map_bones` 提交，载荷为 JSON，权限与并发版本由共享编辑/租约层检查，不应直接改写项目快照绕过事务。

委托 Agent 可以调用以下方法。以下各行代表独立调用，写入后需更新修订号。

```ts
assetHealth.list({expectedRevision})
assetHealth.repair({expectedRevision, assetId, action: 'retry'})
assetHealth.repair({expectedRevision, assetId, action: 'history', revision})
assetHealth.repair({expectedRevision, assetId, action: 'replace', replacementId})
bones.get({expectedRevision, assetId})
bones.preview({expectedRevision, targetId, sourceId, overrides})
bones.map({expectedRevision, targetId, sourceId, overrides, version})
bones.remove({expectedRevision, targetId, sourceId, version})
```

查询需持有对应操作与 `asset:<id>` 资源授权，列表只返回获授权资产及引用。修复、保存和移除映射会修改项目资源，属于场景独占事务，需要对应操作和全场景资源授权。这些操作形成撤销边界。预览后提交时应使用返回的映射 `version`，版本变化会以 `Stale mapping version` 拒绝。对外暴露的 Agent API 会校验参数并使用 `expectedRevision` 防止基于旧快照写入。

## 保留与恢复范围

Playground 的本地编辑总线与协作宿主为每个项目中的资产保留最多八个版本。没有可用的主文件、缓存或副本时，需要从外部备份找回原始内容。不可读取的历史步骤会阻止撤销越过该位置，后续独立编辑仍可保存和撤销。带有隔离资源或隔离历史的项目必须先修复才能导出完整归档。

骨骼映射保存在项目资产上。浏览器私有库中的独立条目需要先导入项目。没有摘要的旧姿势数据仅能校验结构和语义。

## 常见拒绝原因

无效恢复参数、未登记或无需恢复的资产、缺少恢复来源、没有通过完整性校验的来源、锁定几何、共享几何恢复版本不一致、模型不可替换、骨架映射不完整/有歧义、映射版本过期，以及缺少资源授权都会拒绝事务。可先重新扫描或刷新快照，骨骼映射需处理所有必需骨骼后再保存。
