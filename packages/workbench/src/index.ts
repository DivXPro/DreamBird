/** Public Workbench workspace. Loading the module does not start an editor. */
// 词条注册必须最先执行:模块按 import 顺序求值,WorkbenchViewport 依赖链里有模块
// 加载期就 translate 的调用(ShotCamera 属性标签)
import './scene/i18n'
export {setWorkbenchLocale} from './scene/i18n'
export type {ModelingConfig} from './scene/modeling/runtime'
export {WorkbenchViewport} from './scene/WorkbenchViewport'
export type {SharedTextureAssets} from './scene/collaboration/sharedUiEditing'
export {connectSharedWorkbench} from './scene/collaboration/sharedUi'
export type {SharedWorkbench} from './scene/collaboration/sharedUi'
export {WORKBENCH_VERSION} from './scene/version'
export {parseStoryboardFocalLength} from './scene/cameraLens'
export {useWorkbench} from './scene/useWorkbench'
export {mountWorkbench} from './scene/desktop'
export type {
  WorkbenchDesktop,
  WorkbenchDesktopExport,
  WorkbenchDesktopHost,
  WorkbenchDesktopOptions,
  WorkbenchDesktopScene,
} from './scene/desktop'
export {
  HttpPatchAdapter,
  HttpSnapshotAdapter,
  loadSceneSyncState,
  SceneCommitRejectedError,
  SceneRevisionConflictError,
} from './scene/sceneSync'
export type {
  SceneCommit,
  ScenePatchCommit,
  ScenePatchOperation,
  SceneSyncSnapshot,
  SceneSyncAdapter,
  SceneSyncState,
} from './scene/sceneSync'
export type {
  WorkbenchConfig,
  WorkbenchHandle,
  WorkbenchViewportProps,
  WorkbenchExport,
  WorkbenchSaveExport,
  ViewportRenderingConfig,
  WorkbenchAgentConfig,
  // 桥接连接配置(agent.bridge);桥接客户端本身不公开(内部接线)
  WorkbenchAgentBridgeConfig,
} from './scene/config'
export type {ViewportRenderMode} from './scene/mangaViewport'
export type {MangaShadingPreset} from './scene/mangaShading'
export type {WorkbenchTheme} from './scene/styles/theme'
export type {WorkbenchObjectContextMenu} from './scene/config'
// flows.onFlows 回调句柄类型(指南 §2 config 表已点名)及其签名用到的类型
export type {WorkbenchFlows, Vec3} from './scene/hostFlows'
export type {PathPreset} from './scene/pathPresets'
export type {
  WorkbenchError,
  WorkbenchErrorHandler,
  WorkbenchErrorSource,
} from './scene/errors'
// 测试与高级宿主可用:绕过 hook 直接管 init/dispose 生命周期
export {
  createWorkbench,
  disposeWorkbench,
  resetWorkbench,
} from './scene/session'
export type {WorkbenchSession} from './scene/session'
// Agent JS API(spec §7/§9):门面、命名空间类型、DTO 与错误族。
// 内部接线口(activate/dispose/bindSceneHandlers/getActiveAgentRuntime)
// 与 objectResolver 等内部实现不公开
export type {WorkbenchApi} from './scene/agent/api'
export type {PipeApi, PipePlan, PipeResult} from './scene/agent/commands/pipe'
export {AgentApiError, AGENT_API_ERROR_CODES} from './scene/agent/errors'
export type {AgentApiErrorCode} from './scene/agent/errors'
export type {
  RegistryDescription,
  CommandDescription,
} from './scene/agent/registry'
export type {
  SceneObjectId,
  SceneObjectKind,
  JobSnapshot,
  JobState,
  AgentErrorDto,
  CompletionPhase,
  // describe() 元数据链路引用(CommandDescription 的字段类型)
  JsonSchema,
  CommandContext,
  CommandDefinition,
} from './scene/agent/types'
export type {
  ContextApi,
  ContextInspection,
} from './scene/agent/commands/context'
export type {
  SceneApi,
  ObjectsApi,
  SceneSnapshot,
  SceneObjectSummary,
} from './scene/agent/commands/scene'
export type {CollectionsApi} from './scene/agent/commands/outline'
export type {SelectionApi} from './scene/agent/commands/selection'
export type {ModelsApi} from './scene/agent/commands/models'
export type {PrimitivesApi} from './scene/agent/commands/primitives'
export type {
  ModelingApi,
  ModelingCapabilities,
  ModelingReceipt,
  ModelingInspection,
  ModelingStats,
  ModelingFace,
} from './scene/agent/commands/modeling'
export type {ModelingBase, ModelingOp} from './scene/modeling/edits'
export type {BakeAssetArgs} from './scene/agent/commands/bakeAsset'
export type {PrimitiveKind} from './scene/primitives'
export type {MaterialsApi} from './scene/agent/commands/materials'
export type {MaterialSlot, MaterialValues} from './scene/materials/types'
export type {AssetsApi} from './scene/agent/commands/assets'
export type {MotionSummary} from './scene/assetLibrary/motionSummary'
export type {
  GeneratedModelMesh,
  SaveModelArgs,
} from './scene/agent/commands/generatedModel'
export type {PosesApi, PosesSessionApi} from './scene/agent/commands/poses'
export type {
  AnimationsApi,
  AnimationStatusDto,
} from './scene/agent/commands/animations'
export type {CamerasApi} from './scene/agent/commands/cameras'
export type {AnchorsApi} from './scene/agent/commands/anchors'
export type {
  PathsApi,
  PathsSessionApi,
  PathPresetInfo,
} from './scene/agent/commands/paths'
export type {SequenceApi, SequenceState} from './scene/agent/commands/sequence'
export type {KeyframesApi, KeyframeInfo} from './scene/agent/commands/keyframes'
export type {HistoryApi} from './scene/agent/commands/history'
export type {ViewApi, ViewState} from './scene/agent/commands/view'
export type {CharacterPathClipsApi} from './scene/agent/commands/characterPathClips'
export type {
  ActionsApi,
  ActionChannel,
  ActionValue,
  ActionDetails,
  ActionKeyTarget,
} from './scene/agent/commands/actions'
export type {
  ActionEditorComponent,
  ActionEditorComponentCurve,
  ActionEditorInterpolation,
  ActionEditorHandles,
} from './scene/actionEditor'
export type {PlaybackCurve} from './scene/animationStrips/playbackCurve'
export type {BoneMask, BoneMaskPreset} from './scene/animationStrips/boneMask'
export type {AnimationStripsApi} from './scene/agent/commands/animationStrips'
export type {
  RootMotionInspection,
  RootMotionDiagnostic,
} from './scene/rootMotion/inspection'
export type {RootMotionInfo} from './scene/rootMotion/registry'
export type {
  RootMotionSettings,
  FootPlacementSettings,
} from './scene/rootMotion/types'
export type {
  AnimationTrackBlend,
  AnimationStripBlend,
  AnimationTrack,
  AnimationTrackKind,
  AnimationStrip,
  AnimationStripTiming,
  ObjectAnimationChannel,
} from './scene/animationStrips/model'
export type {
  CharacterPathsApi,
  CharacterPathState,
} from './scene/agent/commands/characterPaths'
export type {PoseIkApi} from './scene/agent/commands/poseIk'
export type {
  IkPoint,
  IkTarget,
  PoseSettings,
  FkJoint,
  MirrorDirection,
} from './scene/poseMode/fullbodyControls'
export type {
  ViewRenderingApi,
  ViewRenderingState,
} from './scene/agent/commands/viewRendering'
export type {UiApi, UiPanelKind} from './scene/agent/commands/ui'
export type {ProjectApi} from './scene/agent/commands/project'
export type {ExportsApi} from './scene/agent/commands/exports'
export type {
  ExportRenderArgs,
  ExportRenderMode,
  ExportBackground,
  ExportAspectRatio,
  CaptureCameraReference,
  CaptureFrameArgs,
  CreateCaptureTaskArgs,
  DollyCaptureTaskArgs,
  OrbitCaptureTaskArgs,
  PanCaptureTaskArgs,
  ReleaseCaptureTaskArgs,
  RuntimeCaptureCameraOptions,
  StillExportArgs,
  VideoExportArgs,
  StillExportResult,
  UpdateCaptureTaskArgs,
} from './scene/videoExport/previsTypes'
export type {JobsApi} from './scene/agent/commands/jobs'
export type {VideoExportResult} from './scene/agent/runtime/exportRuntime'
export type {GizmoMode} from './scene/PlacementManager'
export type {PoseBones} from './scene/poseMode/poseOverride'
export type {GestureSide} from './scene/gestureProps'
export type {PoseFrameMode} from './scene/poseMode/poseFrame'
// 内置静态姿势库:引用本包的项目可直接取姿势数据并应用到自己的骨架,
// 不必先启动编辑器。轻量消费可走 `@dreamerbird/workbench/poses` 子路径
export {
  BUILTIN_POSE_RIG,
  BUILTIN_POSE_SOURCES,
  listBuiltinPoses,
  getBuiltinPose,
  applyPose,
  capturePose,
  captureBindPose,
} from './scene/poses'
export type {BuiltinPoseSourceId} from './scene/poses'
// 统一数据源公开契约(spec §5):宿主实现/组合存储用的类型族、错误族与
// 内置 IndexedDB 实现;宿主自实现源可对 contract-tests 子路径跑契约套件
export type {
  LibrarySource,
  LibrarySourceCapabilities,
  WritableLibrarySource,
  LibraryErrorCode,
} from './scene/assetLibrary/source'
export {LibraryError, isWritableSource} from './scene/assetLibrary/source'
export type {
  RigId,
  RigAlias,
  EntryKind,
  ModelEntry,
  PoseEntry,
  AnimationEntry,
  LibraryEntry,
} from './scene/assetLibrary/types'
export {IndexedDBBackend} from './scene/assetLibrary/indexedDBBackend'
export {importModelFiles} from './scene/assetLibrary/importModelFiles'
export {
  registerModelPicker,
  unregisterModelPicker,
} from './scene/pickerRegistry'
export type {ModelPickerProps} from './scene/pickerRegistry'

export {
  createSceneWorkspace,
  createLocalSceneSync,
  createLocalCoediting,
  createLocalJournal,
} from './scene/collaboration'
export type {
  SceneObserver,
  LocalSceneSession,
  SceneWorkspace,
  SceneWorkspaceOptions,
  SessionViewSnapshot,
  LocalSceneSync,
  LocalCoediting,
  LocalCoeditingOptions,
  DelegatedAgent,
  StaticTarget,
  StaticPosition,
  LocalScenePersist,
  Actor as SceneActor,
  CommitResult as SceneCommitResult,
  Receipt as SceneCommitReceipt,
  HistoryEntry as SceneHistoryEntry,
} from './scene/collaboration'
export {GeometryReferenceError} from './scene/collaboration'
export type {
  DerivedGeometry,
  GeometryInput as SceneGeometryInput,
} from './scene/collaboration'
