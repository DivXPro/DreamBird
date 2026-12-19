import {RuntimePlayback} from './collaboration/RuntimePlayback'
import {bindJointNames, mappingProject} from './collaboration/mappingProject'
import {mappedClip} from './collaboration/boneMapping'
import {observationRoots} from './videoExport/observationRoots'
import {MotionPath} from './animationTools/MotionPath'
import {useMotionPathsVisible} from './animationTools/trajectoryVisibility'
import {registerBakeSource} from './animationTools/bake'
import {
  registerContactModel,
  restoreContacts,
  solveAt,
} from './animationTools/contact'
import {clickObjectSelection} from './boxSelect'
import {registerShortcuts} from './interaction'
import {HiddenObjects, useObjectVisible} from './outlineVisibility'
import {transformShortcut} from './viewportKeymap'
import {editable as e, useCurrentSheet} from '@dreamerbird/r3f'
import {getWorkbenchSync, onChange, types as t, val} from '@dreamerbird/core'
import type {IProject, ISheet, ISheetObject} from '@dreamerbird/core'
import {type ObjectAddressKey, privateAPI} from '@dreamerbird/core'
import {usePrism, useVal} from '@dreamerbird/react'
import {migratedPathTrack, migratePathTrack} from './characterPaths/migration'
import {translate} from '@dreamerbird/workbench/i18n'
import {
  useCancelUserEdit,
  useProjectReadOnly,
  useProjectUserEditing,
} from './projectUserEditing'
import {useTransformScrub} from './useTransformScrub'
import type {SharedWorkbench} from './collaboration/sharedUi'
import {sharedUiEditing} from './collaboration/sharedUiEditing'
// 内部 Workbench 通道:删除合并事务需要 stateEditors.forgetObject
// (按地址清持久数据,不要求对象已挂载)——与 keyframeTracks 同先例
import {getWorkbench} from '../runtime'
import {useFBX} from '@react-three/drei'
import {useFrame, useThree} from '@react-three/fiber'
import type {ThreeEvent} from '@react-three/fiber'
import React, {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  MathUtils,
  AnimationMixer,
  Box3,
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  Vector3,
} from 'three'
import type {Object3D, AnimationClip, AnimationAction} from 'three'
import {SkeletonUtils} from 'three-stdlib'
import {registerBoneAnchors, unregisterBoneAnchors} from './boneAnchors'
import {
  CharacterNameLabel,
  findCharacterNameAnchor,
  type CharacterNameStyle,
} from './CharacterNameLabel'
import {notifyTargetRegistryChange, sheetObjectExists} from './aimTargets'
import {animationClipForModel} from './assetLibrary/animationClipForModel'
import {createGLTFLoader} from './assetLibrary/gltfLoader'
import {metricScaleFactor} from './assetLibrary/exportGLB'
import {measureMixamoCalibration} from './assetLibrary/mixamoScale'
import {getFirstScreenGate} from './firstScreenGate'
import {getLibrary} from './assetLibrary/library'
import type {Library} from './assetLibrary/library'
import {LibraryError, retryAssetRead} from './assetLibrary/source'
import {entryOptions} from './assetLibrary/options'
import {animationTracksProp} from './animationStrips/storage'
import type {AnimationTracksObject} from './animationStrips/storage'
import {parseAnimationTracks} from './animationStrips/model'
import type {FootPass} from './rootMotion/feet'
import {samplePlacementAt} from './rootMotion/placementSample'
import type {SurfaceSampler} from './rootMotion/ground'
import {mergeKeyed} from './animationStrips/actionSampling'
import {useAnimationStrips} from './animationStrips/useAnimationStrips'
import {
  characterPathModelOrientProp,
  characterPathPropConfig,
  characterPathOrientationProp,
  registerCharacterPathBindingValidator,
} from './characterPaths'
import {readFollowPathInfluence} from './followPath'
import {createPlacementTransform} from './placementTransform'
import {computeDropPoint} from './dropPoint'
import {registerEditorOnly} from './editorOnly'
import {getExportAnimationTime} from './videoExport/exportAnimationClock'
import {
  createSelectionOutlineRenderer,
  type SelectionOutlineRenderer,
} from './selectionOutline'
import {useModalGrab, type ModalGrabStart} from './modalGrab'
import {TransformGizmo, useLastPointer} from './TransformGizmo'
import {readSettings} from './viewportSettings'
import {captureSelectionTransform, selectionPivot} from './selectionTransform'
import {disposeObjectTree} from './assetLibrary/dispose'
import {enableSkinnedMeshPicking} from './skinnedMeshPicking'
import {enableStaticMeshPicking} from './staticMeshPicking'
import {createPoseWriter, captureBindPose} from './assetLibrary/pose'
import {
  isPoseEntryUsed,
  posePropConfigShape,
  shouldApplyPoseDuringPlayback,
  shouldApplyPoseWhenIdle,
  supportsHumanoidPoseProps,
} from './placementPoseProps'
import {PoseModeRig} from './poseMode/PoseModeRig'
import {
  enterPoseSession,
  getPoseSession,
  noteModelDoubleClick,
  requestPoseCancel,
  usePoseSessionKey,
} from './poseMode/poseSession'
import {resolveControlSpec} from './poseMode/controlSpec'
import {prefetchLibPoses} from './poseMode/poseLibResolve'
import {
  collectLibPoseIdsForProps,
  getPropTrackMap,
  resolveDefaultPose,
  readPoseAdjustment,
} from './poseMode/poseTrack'
import {gesturePropConfigShape, resolveGestureBones} from './gestureProps'
import {computeLegacyPoseMigration} from './poseMode/poseMigration'
import {parsePoseValue} from './poseMode/poseValue'
import type {ModelEntry, PoseEntry} from './assetLibrary/types'
import {
  modelingProps,
  useSolidBinding,
  disposeSolid,
} from './modeling/placement'
import {createSolidGroup} from './modeling/mesh'
import {encode} from './modeling/document'
import {primitiveKinds} from './modeling/primitiveModel'
import {primitiveNames} from './modeling/primitiveLabels'
import type {Seed} from './modeling/commands'
import {findFreeSpot} from './pathPresets'
import {createPrimitive} from './primitives'
import type {PrimitiveKind} from './primitives'
import {
  cloneModelMaterials,
  collectMaterialSlots,
  createMaterialOverridesConfig,
} from './materials/modelMaterials'
import {useModelMaterials} from './materials/useModelMaterials'
import {formatSceneObjectId} from './agent/objectIds'
import type {Vec3} from './agent/types'
import {
  registerSceneSheetObject,
  unregisterSceneSheetObject,
} from './agent/runtime/objectRuntime'
import {
  createPlacementWaiter,
  rejectPlacement,
  resolvePlacementPersisted,
} from './agent/runtime/placementLifecycle'
import {
  clearAnimationLoadStatus,
  setAnimationLoadStatus,
} from './agent/runtime/animationStatus'

/**
 * FBX 模型放置:页面顶部按钮选文件进入放置模式,半透明 ghost 跟随光标
 * (落点取物体表面优先,y=0 地面兜底),左键确认、Esc/右键取消。
 *
 * 确认后模型成为 theatre 可编辑对象(位置/旋转/缩放 + source 文件属性),
 * 放置清单写进 "Placements" sheet 对象(string prop 存 JSON),一次 scrub
 * 提交 = 一步撤销(撤销即模型消失)。模型文件本体走 studio 的资产库存进
 * IndexedDB,刷新后按清单 + 资产 id 恢复。
 *
 * 带骨架动画的 FBX:每个实例克隆独立骨架 + AnimationMixer,自动播放第一个
 * 动画片段,但只在 theatre 序列播放(空格/播放键)时驱动——编辑时模型静止,
 * 方便摆姿势。ghost 预览始终静止。
 *
 * 点选与移动:画布左键点已放置的模型即加入 studio 选中(放置模式下点击
 * 仍是确认落点),选中后对象上挂三轴移动箭头(SelectionGizmo),拖箭头
 * 实时改位置,一次拖动 = 一步撤销。想让别的可编辑对象也有箭头,
 * 用 useSelectionGizmoTarget 登记即可(App 里的 Thingy 就是)。
 *
 * 已知边界:
 *  - 撤销放置后,theatre 里会留下一个空的 "Placed/..." 对象(对象一经创建
 *    不能从公开 API 删除),重新加载后消失于大纲是 theatre 自身行为,不影响场景
 *  - 资产 blob 只存本地 IndexedDB;另一个客户端收到同步的清单但本地没有文件时,
 *    该模型不渲染(错误边界兜住,不影响其它内容)
 */

export type PlacementEntry = {
  key: string
  uid?: string
  parentUid?: string
  /** 本地 FBX 路径的 theatre 资产 id;库来源的条目没有此字段 */
  assetId?: string
  /** 库来源条目的 id;存在时优先从资产库加载 GLB */
  libraryEntryId?: string
  primitive?: PrimitiveKind
  procedural?: {schema: number; uid?: string; sourceId?: string}
  loadAttempt?: number
  position: {x: number; y: number; z: number}
}

type LoadedLibraryModel = {group: Group; animations: AnimationClip[]}
/** 已确认但尚未提交进清单的放置:先渲染,挂载后在 effect 里一次性提交 */
type PendingPlacementEntry = PlacementEntry & {
  pending: true
  solid?: Seed & {rotation?: Vec3; canCommit: () => boolean}
  loaded?: LoadedLibraryModel
  selectOnPersist?: boolean
}

type LocalPlacingState = {
  url: string
  label: string
  source: {type: 'local'; file: File; assetId: string}
}

type LibraryPlacingState = {
  label: string
  source: {type: 'library'; entryId: string}
  mode: 'click' | 'drag'
  loaded: LoadedLibraryModel | null
  point: Vec3 | null
}

export type PlacingState = LocalPlacingState | LibraryPlacingState

/** 注册表对象的 theatre key(大纲顶层 "Placements" 行;Agent resolver 只读探测用) */
export const PLACEMENTS_REGISTRY_KEY = 'Placements'

// IProject 的公开类型上没有 assetStorage:它在内部 Project 实例上,
// 由 studio attach 完成后挂上真实存储(之前是会抛错的占位实现)。
// 这里通过 privateAPI 取内部实例,只用到两个方法。
type AssetStorage = {
  getAssetUrl: (assetId: string) => string
  createAsset: (file: File) => Promise<string | null>
}

function assetStorageOf(project: IProject): AssetStorage | undefined {
  const internal = privateAPI(project as any) as unknown as
    | {assetStorage?: AssetStorage}
    | undefined
  return internal?.assetStorage
}

/**
 * 每个资产 id 的 file 属性配置,模块级缓存。
 * t.file/t.number 每次调用都会生成新的闭包(interpolate 等),而 sheet.object
 * 对同一个 key 的重复调用要求配置 fast-deep-equal(函数按引用比)——
 * 只有缓存成同一个对象引用,命令式创建和 `<e.group additionalProps>`
 * 两条路径的配置才能相等。
 */
const fileConfigCache = new Map<string, ReturnType<typeof t.file>>()

/**
 * 动作/姿势下拉配置,按 (属性, 模型库条目 id) 缓存。
 * 和上面 fileConfigCache 同一个原因:sheet.object 对同一 key 的重复调用
 * 要求配置 fast-deep-equal(函数按引用比),所以闭包不能每次新建。
 * 选项函数本身不闭包骨架族,而是闭包模型条目 id,调用时才从库快照解析
 * rig——配置从首次渲染起引用稳定,快照就绪后筛选自动生效。
 */
const literalConfigCache = new Map<string, ReturnType<typeof t.stringLiteral>>()

function literalConfigFor(kind: 'animation', modelEntryId: string | undefined) {
  const cacheKey = `${kind}:${modelEntryId ?? ''}`
  let config = literalConfigCache.get(cacheKey)
  if (!config) {
    config = t.stringLiteral(
      '',
      () => entryOptions(getLibrary().getEntriesSnapshot(), kind, modelEntryId),
      // label 用函数形式:studio 每次渲染现调(resolvePropLabel),
      // 语言切换热改;箭头在缓存首次创建时定义,引用稳定
      {
        label: () => translate('pg.props.animation'),
        as: 'menu',
        hidden: true,
      },
    )
    literalConfigCache.set(cacheKey, config)
  }
  return config
}

/** 已放置模型的 theatre 对象 → `{PlacementEntry, 场景实例}` 映射,
 * App 通过 selection 反查 rig,Task 6 用 instance 抽帧。
 */
const placementObjects = new Map<
  ISheetObject<any>,
  {entry: PlacementEntry; instance: Group}
>()

export function findPlacementObject(
  key: string,
): ISheetObject<any> | undefined {
  for (const [object, placement] of placementObjects) {
    if (placement.entry.key === key) return object
  }
  return undefined
}

export function getPlacementEntryForObject(
  obj: ISheetObject<any>,
): PlacementEntry | undefined {
  return placementObjects.get(obj)?.entry
}

/** 按 theatre 对象取已放置实例的 entry 与场景 Group,供 App 抽帧/查 rig 用 */
export function getPlacementInstanceForObject(
  obj: ISheetObject<any>,
): {entry: PlacementEntry; instance: Group} | undefined {
  return placementObjects.get(obj)
}

/** 统计场景里引用某库条目的已放置实例数(模型本体/动作/姿势三种引用) */
export function countLibraryEntryUsage(entryId: string): number {
  let n = 0
  for (const [obj, {entry}] of placementObjects.entries()) {
    if (entry.libraryEntryId === entryId) n++
    const tracks = parseAnimationTracks(
      (val(obj.props.animationTracks) as string) ?? '',
    )
    if (
      val(obj.props.animation) === entryId ||
      (tracks.kind === 'tracks' &&
        tracks.document.tracks.some((track) =>
          track.strips.some((strip) => strip.assetId === entryId),
        ))
    ) {
      n++
    }
    if (isPoseEntryUsed((val(obj.props.pose) as string) ?? '', entryId)) n++
  }
  return n
}

function fileConfigFor(assetId: string) {
  let config = fileConfigCache.get(assetId)
  if (!config) {
    // label 函数形式:面板每次渲染现调,语言切换热改(对齐
    // literalConfigFor);缓存在首次创建时固化引用,满足 deep-equal
    config = t.file(assetId, {
      label: () => translate('pg.props.source'),
    })
    fileConfigCache.set(assetId, config)
  }
  return config
}

export function getRegistry(sheet: ISheet) {
  // 注册表只是存数据的对象,不出现在大纲树
  return sheet.object(
    PLACEMENTS_REGISTRY_KEY,
    {list: t.string('[]'), runtime: t.string('[]')},
    {hideFromOutline: true, reconfigure: true},
  )
}

/**
 * 放置时射线检测的目标清单(模块级登记表)。
 * 只有登记过的分组才参与落点检测——ghost 本身、星星、gizmo、相机子树
 * 都不在表里,检测时直接跳过,不用测完再过滤。模型面数越高省得越多。
 * 想让人能把模型摞在已有模型上,就把对应分组登记进来。
 */
const placementSurfaces = new Set<Object3D>()
// Each placement refreshes its sampler before the shared foot pass.
const surfaceSamplers = new WeakMap<Object3D, SurfaceSampler>()

/** 把 ref 指向的分组登记为落点表面,卸载时自动移除 */
export function usePlacementSurface(ref: React.RefObject<Object3D | null>) {
  useEffect(() => {
    const obj = ref.current
    if (!obj) return
    placementSurfaces.add(obj)
    return () => {
      placementSurfaces.delete(obj)
      surfaceSamplers.delete(obj)
    }
  }, [ref])
}

/** 落点表面登记表的只读视图(路径预设落点标记也用这套射线目标) */
export function getPlacementSurfaces(): ReadonlySet<Object3D> {
  return placementSurfaces
}

/**
 * 「放置的模型」子集:placementSurfaces 里属于库放置实例的根(背景
 * 场景模型不在此列)。路径预设拖拽吸附用——拖到放置的模型上对到它的
 * 中心,拖到背景/地面保持精确落点
 */
const placedModelRoots = new Set<Object3D>()

/** 放置实例登记自己的场景根,卸载时自动移除 */
function usePlacedModelRoot(ref: React.RefObject<Object3D | null>) {
  useEffect(() => {
    const obj = ref.current
    if (!obj) return
    placedModelRoots.add(obj)
    return () => {
      placedModelRoots.delete(obj)
    }
  }, [ref])
}

/** 放置模型根集合的只读视图 */
export function getPlacedModelRoots(): ReadonlySet<Object3D> {
  return placedModelRoots
}

/** 放置实例登记表:placementKey → 场景实例根(父级绑定的 model: 解析用) */
const placedInstances = new Map<string, Group>()

/**
 * 登记/注销放置实例并广播目标登记表变更:持久化的瞄准/父级绑定在
 * 异步实例(模型加载)挂载瞬间即可解析,ShotCamera/Anchors 无需等
 * 无关重渲染(对齐 registerAnchorObject 的广播语义;注销同理——
 * 被瞄准的模型删除后 tracking/看护立即回退,不卡死)。usePlacedInstance
 * 的 hook 语义拆成命令式对,测试可直接断言广播。
 */
export function registerPlacedInstance(key: string, instance: Group): void {
  placedInstances.set(key, instance)
  notifyTargetRegistryChange()
}

export function unregisterPlacedInstance(key: string): void {
  placedInstances.delete(key)
  notifyTargetRegistryChange()
}

/** 放置实例登记/注销的便利 hook(PlacedModelCore 用) */
function usePlacedInstance(key: string, instance: Group | null) {
  useEffect(() => {
    if (!instance) return
    registerPlacedInstance(key, instance)
    return () => {
      unregisterPlacedInstance(key)
    }
  }, [key, instance])
}

export function getPlacedInstances(): ReadonlyMap<string, Group> {
  return placedInstances
}

/**
 * 选中 gizmo 的目标登记表:"theatre 对象 → 场景节点 + 高亮方式"。
 * 想让某个可编辑对象被选中后挂移动箭头,就用 useSelectionGizmoTarget
 * 把它的 theatre 对象和场景节点登记进来(已放置的模型、Thingy 都是)。
 * boxHighlight:选中时是否画橙色包围盒线框——相机/路径/锚点有自己的
 * 变色高亮,登记时关掉,不重复画。
 */
type GizmoTargetOptions = {boxHighlight?: boolean; transformable?: boolean}
type SelectionGizmoTargetEntry = {node: Object3D} & Required<GizmoTargetOptions>
const selectionGizmoTargets = new Map<
  ISheetObject<any>,
  SelectionGizmoTargetEntry
>()

/**
 * 登记表变更通知:SelectionGizmo 只在选中变化时重算附着目标,
 * 但"登记发生变化"也要立刻反映(比如路径驱动启用时,正选中的相机
 * 箭头要马上收起来)——登记/注销都通过这里广播
 */
const gizmoRegistryListeners = new Set<() => void>()

/** 订阅登记表变更,返回退订函数 */
export function onGizmoRegistryChange(listener: () => void): () => void {
  gizmoRegistryListeners.add(listener)
  return () => {
    gizmoRegistryListeners.delete(listener)
  }
}

function notifyGizmoRegistryChange() {
  gizmoRegistryListeners.forEach((l) => l())
}

/** 查某个 theatre 对象的登记项(SelectionGizmo 取附着目标用) */
export function getGizmoTargetEntry(
  obj: ISheetObject<any>,
): SelectionGizmoTargetEntry | undefined {
  return selectionGizmoTargets.get(obj)
}

/** 当前所有可框选目标(物体 + 场景节点),顺序与登记顺序一致 */
export function getGizmoTargets(): Array<[ISheetObject<any>, Object3D]> {
  return Array.from(selectionGizmoTargets, ([obj, entry]) => [obj, entry.node])
}

/** 登记/注销选中 gizmo 目标;boxHighlight 默认开,返回注销函数 */
export function registerGizmoTarget(
  obj: ISheetObject<any>,
  node: Object3D,
  opts?: GizmoTargetOptions,
): () => void {
  selectionGizmoTargets.set(obj, {
    node,
    boxHighlight: opts?.boxHighlight ?? true,
    transformable: opts?.transformable ?? true,
  })
  notifyGizmoRegistryChange()
  return () => {
    selectionGizmoTargets.delete(obj)
    notifyGizmoRegistryChange()
  }
}

/**
 * 把 ref 指向的节点登记为选中 gizmo 的附着目标,卸载时自动移除。
 * enabled=false 时不登记;transformable=false 时可选中但不出现变换手柄。
 */
export function useSelectionGizmoTarget(
  objRef: React.RefObject<ISheetObject<any> | undefined>,
  nodeRef: React.RefObject<Object3D | null>,
  enabled = true,
  {boxHighlight, transformable}: GizmoTargetOptions = {},
) {
  useEffect(() => {
    if (!enabled) return
    const obj = objRef.current
    const node = nodeRef.current
    if (!obj || !node) return
    return registerGizmoTarget(obj, node, {boxHighlight, transformable})
  }, [objRef, nodeRef, enabled, boxHighlight, transformable])
}

/**
 * 点 gizmo 箭头时射线会穿过箭头打到后面的模型,松手那一下会被误当成
 * "点击选中别的模型"。拖 gizmo 期间和松手后一小段时间内,点选一律忽略。
 */
let suppressSelectUntil = 0

/** 当前这次点击是否该被 gizmo 吞掉(场景里所有点选入口共用一个判断) */
export function isSelectSuppressed() {
  return performance.now() < suppressSelectUntil
}

/** 拖 gizmo 期间/松手后短暂屏蔽场景点选(路径控制点的手柄也在用) */
export function suppressSelectBriefly() {
  suppressSelectUntil = performance.now() + 200
}

/** 解析放置清单 JSON;坏数据一律回退空(注册表是底账,勿手改)。
 *  导出给 Agent resolver:无副作用查询在注册表对象已存在时复用同一解析 */
export function readRegistry(
  registry: ISheetObject<{list: string}>,
): PlacementEntry[] {
  return parsePlacementEntries(registry.value.list)
}

function parsePlacementEntries(value: string): PlacementEntry[] {
  try {
    const list = JSON.parse(value)
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** 所有已放置模型的落点(给 findFreeSpot 算默认位用) */
export function readPlacementPositions(
  sheet: ISheet,
): Array<{x: number; y: number; z: number}> {
  return readRegistry(getRegistry(sheet)).map((e) => e.position)
}

/** 读放置清单全部 entry(App 判右键对象是否库来源用)。registry 对象由
 *  PlacedModels 挂载时已创建,同 key 同配置的 sheet.object 是安全的重复调用 */
export function readPlacementEntries(sheet: ISheet): PlacementEntry[] {
  return readRegistry(getRegistry(sheet))
}

/**
 * 放置模型的 theatreKey:顶层扁平化(不再套 "Models /" 文件夹),名字取自
 * 文件名(去扩展名,不安全字符换下划线)。撞名才追加 -2/-3 序号,平时保持
 * 干净(theatreKey 必须唯一,同名模型放两次需要区分)。防撞查两处:放置
 * 清单(注册表已写、对象尚未挂载的空窗) + 全场景路径探测(顶层名字可能与
 * 相机/灯光/演示模型撞,如 "Camera.fbx"、"Thingy.fbx",只查不建)
 */
export function uniquePlacedModelKey(
  sheet: ISheet,
  label: string,
  pendingKeys: Iterable<string> = [],
  name?: string,
): string {
  const base =
    name?.replaceAll('/', '／') ??
    (label
      .replace(/\.[^.]+$/, '')
      .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '_')
      .trim() ||
      'model')
  const taken = new Set(pendingKeys)
  try {
    for (const entry of readPlacementEntries(sheet)) taken.add(entry.key)
  } catch {}
  let key = base
  for (let i = 2; taken.has(key) || sheetObjectExists(sheet, key); i++) {
    key = `${base}-${i}`
  }
  return key
}

/**
 * 等资产存储就绪:attach 完成前 project.assetStorage 还是占位实现,
 * getAssetUrl 只会返回 "undefined/<id>" 假地址(theatre 官方也要求
 * project.ready 之后再取资产地址)。就绪前渲染已放置模型必然 404。
 */
function useProjectReady(project: IProject): boolean {
  const [ready, setReady] = useState(() => project.isReady)
  useEffect(() => {
    if (ready) return
    let cancelled = false
    void project.ready.then(() => {
      if (!cancelled) setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [project, ready])
  return ready
}

/** 响应式读放置清单:scrub 提交/撤销/同步都会触发 onValuesChange */
function usePlacementsList(sheet: ISheet): PlacementEntry[] {
  const registry = useMemo(() => getRegistry(sheet), [sheet])
  const subscribe = useCallback(
    (listener: () => void) => registry.onValuesChange(listener),
    [registry],
  )
  const getSnapshot = useCallback(() => registry.value.list, [registry])
  const value = useSyncExternalStore(subscribe, getSnapshot)
  return useMemo(() => parsePlacementEntries(value), [value])
}

/** 内置 GLB 和校准后的 Mixamo 模型都以 1 为放置缩放基线。 */
export function useNormalizedModel(
  model: Group,
  libraryEntryId?: string,
  procedural = false,
) {
  const isBuiltin = libraryEntryId?.startsWith('seed-model-') === true
  return useMemo(() => {
    if (procedural) return {scale: 1, lift: 0}
    const mixamo = measureMixamoCalibration(model)
    if (mixamo) return {scale: 1, lift: mixamo.lift, modelScale: mixamo.scale}

    const box = new Box3().setFromObject(model)
    const size = box.getSize(new Vector3())
    const maxDim = Math.max(size.x, size.y, size.z)
    return {
      scale: !isBuiltin && maxDim > 0 ? metricScaleFactor(maxDim) : 1,
      // lift 是模型局部单位,放进 scale 过的组里后底部正好落在 y=0
      lift: -box.min.y,
    }
  }, [model, isBuiltin, procedural])
}

/** ghost:克隆一份(SkinnedMesh 安全),材质全部换成半透明 */
function makeGhost(fbx: Group): Group {
  const ghost = SkeletonUtils.clone(fbx) as Group
  ghost.traverse((obj) => {
    const mesh = obj as Mesh
    if (!mesh.isMesh) return
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material]
    const ghosted = materials.map((m) => {
      const c = m.clone()
      c.transparent = true
      c.opacity = 0.4
      c.depthWrite = false
      return c
    })
    mesh.material = Array.isArray(mesh.material) ? ghosted : ghosted[0]
  })
  return ghost
}

/**
 * 放置状态的控制器:选文件 → 存资产 + 进放置模式;确认 → 先放入 pending
 * (模型立刻渲染),持久化由 PlacedModel 挂载后一次性提交(清单 + source
 * 静态覆盖同一个 scrub,一步撤销);取消/确认后释放 blob URL。
 */
export function usePlacementController(project: IProject, sheet: ISheet) {
  const editing = useProjectUserEditing(project.address?.projectId)
  const [placing, setPlacing] = useState<PlacingState | null>(null)
  const placingRef = useRef<PlacingState | null>(null)
  const confirmedPlacement = useRef<{
    key: string
    persisted: Promise<void>
  } | null>(null)
  const requestId = useRef(0)
  const getPlacing = useCallback(
    () => (editing.readOnly ? null : placingRef.current),
    [editing],
  )
  const updatePlacing = useCallback((next: PlacingState | null) => {
    placingRef.current = next
    setPlacing(next)
  }, [])
  const pendingRef = useRef(new Map<string, PendingPlacementEntry>())
  const [pendingEntries, setPendingEntries] = useState<PendingPlacementEntry[]>(
    [],
  )
  const reservePlacement = useCallback(
    (label: string, name?: string) => {
      const keys = [...pendingRef.current.keys()]
      if (confirmedPlacement.current) keys.push(confirmedPlacement.current.key)
      const key = uniquePlacedModelKey(sheet, label, keys, name)
      const persisted = createPlacementWaiter(key)
      void persisted.catch(() => {})
      return {key, persisted}
    },
    [sheet],
  )
  const enqueuePlacement = useCallback(
    (
      label: string,
      entry: Omit<PendingPlacementEntry, 'key' | 'pending'>,
      {key, persisted} = reservePlacement(label),
    ) => {
      const pending = pendingRef.current
      pending.set(key, {...entry, key, pending: true})
      setPendingEntries(Array.from(pending.values()))
      return {key, persisted}
    },
    [reservePlacement],
  )

  const releasePreview = useCallback(() => {
    requestId.current++
    if (confirmedPlacement.current) {
      rejectPlacement(
        confirmedPlacement.current.key,
        new Error('[placement] Cancelled before the model finished loading'),
      )
      confirmedPlacement.current = null
    }
    const current = placingRef.current
    placingRef.current = null
    if (!current) return
    if ('mode' in current) {
      if (current.loaded) disposeObjectTree(current.loaded.group)
    } else {
      URL.revokeObjectURL(current.url)
    }
  }, [])
  useEffect(() => releasePreview, [releasePreview])

  const cancelPlacing = useCallback(() => {
    releasePreview()
    updatePlacing(null)
  }, [releasePreview, updatePlacing])
  const cancelDraft = useCallback(() => {
    if (!confirmedPlacement.current) cancelPlacing()
  }, [cancelPlacing])
  useCancelUserEdit(editing, cancelDraft)

  const startPlacing = useCallback(
    async (file: File) => {
      if (editing.readOnly || confirmedPlacement.current) return
      const canEdit = editing.guard()
      const request = ++requestId.current
      const isCurrent = () =>
        canEdit() &&
        !confirmedPlacement.current &&
        request === requestId.current
      // 等 attach 完成:占位存储的 createAsset 会直接抛错
      await project.ready
      if (!isCurrent()) return
      const storage = assetStorageOf(project)
      if (!storage) {
        console.warn('[placement] 没有 studio 资产存储,无法放置')
        return
      }
      // 重名且内容不同时 createAsset 会弹窗让用户改名;返回 null 即用户取消或失败
      let assetId: string | null = null
      try {
        assetId = await storage.createAsset(file)
      } catch (err) {
        console.warn('[placement] 创建资产失败', err)
        return
      }
      if (!assetId || !isCurrent()) return
      releasePreview()
      updatePlacing({
        url: URL.createObjectURL(file),
        label: file.name,
        source: {type: 'local', file, assetId},
      })
    },
    [editing, project, releasePreview, updatePlacing],
  )

  const commitLibraryPlacement = useCallback(
    (
      current: LibraryPlacingState,
      position: Vec3,
      loaded: LoadedLibraryModel,
    ) => {
      const reservation = confirmedPlacement.current ?? undefined
      confirmedPlacement.current = null
      enqueuePlacement(
        current.label,
        {
          libraryEntryId: current.source.entryId,
          position,
          loaded,
          selectOnPersist: true,
        },
        reservation,
      )
      updatePlacing(null)
    },
    [enqueuePlacement, updatePlacing],
  )

  const startPlacingFromLibrary = useCallback(
    async (entry: ModelEntry, mode: LibraryPlacingState['mode'] = 'click') => {
      if (editing.readOnly) return
      const canEdit = editing.guard()
      const previous = placingRef.current
      if (previous && 'mode' in previous && previous.point) return
      releasePreview()
      const source = {type: 'library' as const, entryId: entry.id}
      updatePlacing({
        source,
        mode,
        label: entry.name,
        loaded: null,
        point: null,
      })
      try {
        const loaded = await loadLibraryModel(entry.id)
        const current = placingRef.current
        if (
          !current ||
          !('mode' in current) ||
          current.source !== source ||
          (!canEdit() && !confirmedPlacement.current)
        ) {
          disposeObjectTree(loaded.group)
          return
        }
        if (current.point) {
          commitLibraryPlacement(current, current.point, loaded)
        } else {
          updatePlacing({...current, loaded})
        }
      } catch (err) {
        if (placingRef.current?.source === source) {
          if (confirmedPlacement.current) {
            rejectPlacement(confirmedPlacement.current.key, err)
            confirmedPlacement.current = null
          }
          cancelPlacing()
          if (canEdit()) throw err
        }
      }
    },
    [
      editing,
      cancelPlacing,
      commitLibraryPlacement,
      releasePreview,
      updatePlacing,
    ],
  )

  const confirmPlacing = useCallback(
    (point: Vec3) => {
      if (editing.readOnly) return
      const current = placingRef.current
      if (!current) return
      if ('mode' in current) {
        if (current.point) return
        if (current.loaded) {
          commitLibraryPlacement(current, point, current.loaded)
        } else {
          confirmedPlacement.current = reservePlacement(current.label)
          updatePlacing({...current, point})
        }
        return
      }
      enqueuePlacement(current.label, {
        assetId: current.source.assetId,
        position: point,
      })
      cancelPlacing()
    },
    [
      editing,
      cancelPlacing,
      commitLibraryPlacement,
      enqueuePlacement,
      reservePlacement,
      updatePlacing,
    ],
  )

  /** 宿主和 Agent 提供明确落点,直接排队创建。 */
  const placeLibraryEntryAt = useCallback(
    (entry: ModelEntry, point: Vec3, name?: string) =>
      enqueuePlacement(
        entry.name,
        {
          libraryEntryId: entry.id,
          position: point,
        },
        reservePlacement(entry.name, name),
      ),
    [enqueuePlacement, reservePlacement],
  )

  const placePrimitiveAt = useCallback(
    (kind: PrimitiveKind, point: Vec3, name?: string) =>
      enqueuePlacement(
        kind,
        {primitive: kind, position: point},
        reservePlacement(kind, name),
      ),
    [enqueuePlacement, reservePlacement],
  )

  const clearPending = useCallback((key: string) => {
    const pending = pendingRef.current
    if (pending.delete(key)) setPendingEntries(Array.from(pending.values()))
  }, [])

  return {
    placing,
    getPlacing,
    pendingEntries,
    startPlacing,
    startPlacingFromLibrary,
    cancelPlacing,
    confirmPlacing,
    placeLibraryEntryAt,
    placePrimitiveAt,
    placeSolid(
      seed: Seed,
      canCommit: () => boolean,
      includeDemoModel: boolean,
      origin?: Vec3 & {rotation?: Vec3},
      agent?: {name?: string},
    ) {
      // The built-in demo occupies the origin but has no PlacementEntry.
      const position = origin
        ? {x: origin.x, y: origin.y, z: origin.z}
        : findFreeSpot(
            [
              ...(includeDemoModel ? [{x: 0, y: 0, z: 0}] : []),
              ...readPlacementPositions(sheet),
              ...Array.from(
                pendingRef.current.values(),
                (entry) => entry.position,
              ),
            ],
            includeDemoModel ? {x: -2, y: 0, z: 0} : undefined,
          )
      const first = seed.shape.effects?.[0]
      const primitiveIndex =
        first?.kind === 'operation' && first.enabled
          ? primitiveKinds.findIndex((kind) => kind === first.op)
          : -1
      const label =
        primitiveIndex >= 0
          ? primitiveNames()[primitiveIndex]
          : translate(
              seed.shape.kind === 'profile'
                ? 'pg.modeling.profile'
                : seed.shape.editable
                  ? 'pg.modeling.mesh.base'
                  : 'pg.modeling.box',
            )
      return enqueuePlacement(
        label,
        {
          position,
          procedural: {schema: 1, uid: MathUtils.generateUUID()},
          solid: {...seed, rotation: origin?.rotation, canCommit},
          selectOnPersist: !agent,
        },
        reservePlacement(label, agent?.name),
      )
    },
    clearPending,
  }
}

/**
 * 放置模式下的 Canvas 内容:半透明 ghost 跟随光标。
 * 事件走 canvas 的 DOM 监听 + 手动射线检测,不用不可见网格接事件——
 * 视线与地面平行时网格永远打不中,事件根本不触发,看起来就是"没反应"。
 * 落点规则:物体表面优先;y=0 地面(数学平面,无限大)兜底;视线与地面
 * 平行或朝天时再退到"前方 30 个单位、压到地面",保证任何视角都有落点预览。
 */
export function PlacementRig({
  placing,
  getPlacing,
  onConfirm,
  onCancel,
}: {
  placing: PlacingState | null
  getPlacing: () => PlacingState | null
  onConfirm: (point: Vec3) => void
  onCancel: () => void
}) {
  const invalidate = useThree((s) => s.invalidate)
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const previewRef = useRef<Group>(null!)
  const markerRef = useRef<Mesh>(null)
  const raycaster = useMemo(() => new Raycaster(), [])
  const cursorRef = useRef<{x: number; y: number} | null>(null)
  const pointRef = useRef<Vector3 | null>(null)
  const needsRaycast = useRef(false)

  const computePoint = useCallback(
    (clientX: number, clientY: number) => {
      const point = computeDropPoint(
        raycaster,
        camera,
        placementSurfaces,
        gl.domElement.getBoundingClientRect(),
        clientX,
        clientY,
      )
      return point.distanceTo(camera.position) <= 300 ? point : null
    },
    [gl, camera, raycaster],
  )

  // 鼠标事件只记坐标并申请一帧,真正的落点计算在帧回调里做一次——
  // pointermove 一秒能来上百次(每次都全量射线检测会很卡),渲染帧一秒最多 60 次
  useLayoutEffect(() => {
    needsRaycast.current = true
    invalidate()
  }, [placing, computePoint, invalidate])
  useEffect(() => registerEditorOnly(previewRef.current), [])

  useFrame(() => {
    const preview = previewRef.current
    if (!placing || !preview) return
    const fixed = 'point' in placing ? placing.point : null
    if (!fixed && needsRaycast.current) {
      needsRaycast.current = false
      const cursor = cursorRef.current
      pointRef.current = cursor ? computePoint(cursor.x, cursor.y) : null
    }
    const point = fixed ?? pointRef.current
    preview.visible = !!point
    if (!point) return
    preview.position.set(point.x, point.y, point.z)
    const marker = markerRef.current
    if (marker) {
      marker.quaternion.copy(camera.quaternion)
      marker.scale.setScalar(
        preview.position.distanceTo(camera.position) * 0.014,
      )
    }
  })

  useLayoutEffect(() => {
    const el = gl.domElement
    let down: {x: number; y: number; source: PlacingState['source']} | null =
      null
    let nativeDrag = false

    const updateCursor = (ev: MouseEvent | null) => {
      cursorRef.current = ev ? {x: ev.clientX, y: ev.clientY} : null
      needsRaycast.current = true
      if (getPlacing()) invalidate()
    }
    const onMove = (ev: PointerEvent) => updateCursor(ev)
    const onLeave = () => updateCursor(null)
    const onDown = (ev: PointerEvent) => {
      const current = getPlacing()
      if (ev.button === 0 && current)
        down = {x: ev.clientX, y: ev.clientY, source: current.source}
    }
    const pointAt = (ev: MouseEvent): Vec3 | null => {
      const point = computePoint(ev.clientX, ev.clientY)
      return point && {x: point.x, y: point.y, z: point.z}
    }
    const onClick = (ev: MouseEvent) => {
      const current = getPlacing()
      if (ev.button !== 0 || !current) return
      ev.stopPropagation()
      if ('mode' in current && (current.mode === 'drag' || current.point))
        return
      const start = down
      down = null
      if (start?.source !== current.source) return
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 2) return
      const point = pointAt(ev)
      if (point) onConfirm(point)
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && getPlacing()) {
        ev.preventDefault()
        onCancel()
      }
    }
    const onContextMenu = (ev: MouseEvent) => {
      if (!getPlacing()) return
      ev.preventDefault()
      ev.stopPropagation()
      onCancel()
    }
    const isDragging = () => {
      const current = getPlacing()
      return (
        current &&
        'mode' in current &&
        current.mode === 'drag' &&
        !current.point
      )
    }
    const confirmDrop = (ev: MouseEvent) => {
      const target = el.ownerDocument.elementFromPoint(ev.clientX, ev.clientY)
      const point = target === el ? pointAt(ev) : null
      if (point) onConfirm(point)
      else onCancel()
    }
    const onUp = (ev: PointerEvent) => {
      if (ev.isPrimary && ev.button === 0 && !nativeDrag && isDragging())
        confirmDrop(ev)
    }
    const onDragStart = (ev: DragEvent) => {
      if (!ev.defaultPrevented && isDragging()) nativeDrag = true
    }
    const onDragOver = (ev: DragEvent) => {
      if (!isDragging()) return
      ev.preventDefault()
      nativeDrag = true
      updateCursor(ev)
    }
    const onDrop = (ev: DragEvent) => {
      if (!isDragging()) return
      ev.preventDefault()
      nativeDrag = false
      confirmDrop(ev)
    }
    const cancelDrag = () => {
      nativeDrag = false
      if (isDragging()) onCancel()
    }
    const onPointerCancel = () => {
      if (!nativeDrag) cancelDrag()
    }

    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('click', onClick, true)
    el.addEventListener('contextmenu', onContextMenu, true)
    el.addEventListener('dragover', onDragOver)
    el.addEventListener('dragleave', onLeave)
    const offKey = registerShortcuts('tool', onKey)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('blur', cancelDrag)
    window.addEventListener('dragstart', onDragStart)
    window.addEventListener('dragend', cancelDrag)
    window.addEventListener('drop', onDrop)
    return () => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('click', onClick, true)
      el.removeEventListener('contextmenu', onContextMenu, true)
      el.removeEventListener('dragover', onDragOver)
      el.removeEventListener('dragleave', onLeave)
      offKey()
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('blur', cancelDrag)
      window.removeEventListener('dragstart', onDragStart)
      window.removeEventListener('dragend', cancelDrag)
      window.removeEventListener('drop', onDrop)
    }
  }, [gl, computePoint, getPlacing, invalidate, onConfirm, onCancel])

  const library = placing && 'mode' in placing ? placing : null
  return (
    <group ref={previewRef} visible={false}>
      {library?.loaded && (
        <PlacementRigErrorBoundary onCancel={onCancel}>
          <PlacementGhost
            model={library.loaded.group}
            libraryEntryId={library.source.entryId}
          />
        </PlacementRigErrorBoundary>
      )}
      {library && !library.loaded && (
        <mesh ref={markerRef} renderOrder={20}>
          <ringGeometry args={[0.65, 1, 32]} />
          <meshBasicMaterial color="#80c8ff" depthTest={false} />
        </mesh>
      )}
      {placing && 'url' in placing && (
        <PlacementRigErrorBoundary key={placing.url} onCancel={onCancel}>
          <Suspense fallback={null}>
            <PlacementRigFBX url={placing.url} />
          </Suspense>
        </PlacementRigErrorBoundary>
      )}
    </group>
  )
}

function PlacementRigFBX({url}: {url: string}) {
  return <PlacementGhost model={useFBX(url)} />
}

function PlacementGhost({
  model,
  libraryEntryId,
}: {
  model: Group
  libraryEntryId?: string
}) {
  const ghost = useMemo(() => makeGhost(model), [model])
  const {
    scale,
    lift,
    modelScale = 1,
  } = useNormalizedModel(model, libraryEntryId)
  useEffect(
    () => () => {
      ghost.traverse((object) => {
        const mesh = object as Mesh
        if (!mesh.isMesh) return
        const materials = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material]
        for (const material of materials) material.dispose()
      })
    },
    [ghost],
  )
  return (
    <group scale={scale * modelScale}>
      <primitive object={ghost} position={[0, lift, 0]} />
    </group>
  )
}

/** FBX 解析失败(文件损坏/格式太老)时取消放置,而不是崩掉画布、卡住按钮 */
export class PlacementRigErrorBoundary extends React.Component<
  {onCancel: () => void; children: React.ReactNode},
  {failed: boolean}
> {
  state = {failed: false}
  static getDerivedStateFromError() {
    return {failed: true}
  }
  componentDidCatch(err: unknown) {
    console.warn('[placement] 模型文件解析失败,已取消放置', err)
    this.props.onCancel()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const CharacterNameStyleContext = React.createContext<
  CharacterNameStyle | undefined
>(undefined)

/** 已放置的模型们:按清单渲染(外加刚确认、待提交的那条),每个是独立的 theatre 可编辑对象 */
const PlacementChildren = React.createContext<React.ReactNode>(null)

export function PlacedModels({
  sheet,
  project,
  pendingEntries,
  characterNameStyle,
  onPersisted,
  selectLocked,
  onObjectMenu,
}: {
  sheet: ISheet
  project: IProject
  pendingEntries: PendingPlacementEntry[]
  characterNameStyle?: CharacterNameStyle
  onPersisted: (key: string) => void
  selectLocked?: boolean
  onObjectMenu?: (key: string, x: number, y: number) => void
}) {
  const list = usePlacementsList(sheet)
  const ready = useProjectReady(project)
  // pending 提交后,同一个 React key 从清单读取,保留已挂载的实例。
  const persistedKeys = new Set(list.map((entry) => entry.key))
  const entries = [
    ...list,
    ...pendingEntries.filter((entry) => !persistedKeys.has(entry.key)),
  ]
  // 首屏闸门(firstScreenGate 机制):先登记本批要等的模型、再报工程就绪,
  // 顺序不可换——先报就绪而 pending 为空会提前揭幕。已落定的 key gate
  // 内部防回加,清单变化重跑只补登新条目;落定后全部调用是 no-op
  const entriesKey = entries.map((e) => e.key).join('|')
  // Register before primitive children settle in passive mount effects.
  useLayoutEffect(() => {
    if (!ready) return
    const gate = getFirstScreenGate()
    for (const e of entries) gate.expect(e.key)
    gate.setProjectReady()
    // entries 用 join 串做依赖:内容没变不重复跑
  }, [ready, entriesKey])
  if (!ready) return null
  const byUid = new Map(
    entries.flatMap((entry) => {
      const uid = entry.procedural?.uid ?? entry.uid
      return entry.procedural && uid ? [[uid, entry] as const] : []
    }),
  )
  const children = new Map<PlacementEntry, PlacementEntry[]>()
  const roots = entries.filter((entry) => {
    const parent = entry.parentUid ? byUid.get(entry.parentUid) : undefined
    if (!entry.procedural || !parent) return true
    const visited = new Set([entry])
    let ancestor: PlacementEntry | undefined = parent
    while (ancestor) {
      if (visited.has(ancestor)) return true
      visited.add(ancestor)
      ancestor = ancestor.parentUid ? byUid.get(ancestor.parentUid) : undefined
    }
    children.set(parent, [...(children.get(parent) ?? []), entry])
    return false
  })
  const render = (entry: PlacementEntry): React.ReactNode => (
    <Suspense key={`${entry.key}:${entry.loadAttempt ?? 0}`} fallback={null}>
      <PlacementChildren.Provider value={children.get(entry)?.map(render)}>
        <PlacedModelErrorBoundary
          entry={entry}
          project={project}
          sheet={sheet}
          onPersisted={onPersisted}
          selectLocked={selectLocked}
          onObjectMenu={onObjectMenu}
        />
      </PlacementChildren.Provider>
    </Suspense>
  )
  return (
    <CharacterNameStyleContext.Provider value={characterNameStyle}>
      <RuntimePlayback
        sheet={sheet}
        registry={getRegistry(sheet)}
        entries={entries}
        targets={getGizmoTargets}
      />
      {roots.map(render)}
    </CharacterNameStyleContext.Provider>
  )
}

function PlacedModel({
  entry,
  project,
  sheet,
  onPersisted,
  selectLocked,
  onObjectMenu,
}: {
  entry: PlacementEntry | PendingPlacementEntry
  project: IProject
  sheet: ISheet
  onPersisted: (key: string) => void
  selectLocked?: boolean
  onObjectMenu?: (key: string, x: number, y: number) => void
}) {
  if (entry.procedural) {
    return (
      <ProceduralPlacedModel
        entry={entry}
        sheet={sheet}
        onPersisted={onPersisted}
        selectLocked={selectLocked}
        onObjectMenu={onObjectMenu}
      />
    )
  }
  if (entry.primitive) {
    return (
      <PrimitivePlacedModel
        entry={entry}
        sheet={sheet}
        onPersisted={onPersisted}
        selectLocked={selectLocked}
        onObjectMenu={onObjectMenu}
      />
    )
  }
  if (entry.libraryEntryId) {
    return (
      <LibraryPlacedModel
        entry={entry}
        project={project}
        sheet={sheet}
        onPersisted={onPersisted}
        selectLocked={selectLocked}
        onObjectMenu={onObjectMenu}
      />
    )
  }
  return (
    <FBXPlacedModel
      entry={entry}
      project={project}
      sheet={sheet}
      onPersisted={onPersisted}
      selectLocked={selectLocked}
      onObjectMenu={onObjectMenu}
    />
  )
}

function ProceduralPlacedModel(
  props: Omit<React.ComponentProps<typeof PlacedModel>, 'project'>,
) {
  const group = useMemo(createSolidGroup, [])
  useEffect(() => () => disposeSolid(group), [group])
  return (
    <PlacedModelCore
      {...props}
      group={group}
      animations={[]}
      sourceType="procedural"
    />
  )
}

function PrimitivePlacedModel({
  entry,
  sheet,
  onPersisted,
  selectLocked,
  onObjectMenu,
}: {
  entry: PlacementEntry | PendingPlacementEntry
  sheet: ISheet
  onPersisted: (key: string) => void
  selectLocked?: boolean
  onObjectMenu?: (key: string, x: number, y: number) => void
}) {
  const group = useMemo(() => {
    const primitiveGroup = new Group()
    primitiveGroup.add(createPrimitive(entry.primitive!))
    return primitiveGroup
  }, [entry.primitive])
  return (
    <PlacedModelCore
      entry={entry}
      sheet={sheet}
      group={group}
      animations={[]}
      sourceType="primitive"
      onPersisted={onPersisted}
      selectLocked={selectLocked}
      onObjectMenu={onObjectMenu}
    />
  )
}

/** 旧本地 FBX 路径:通过 theatre assetStorage 取 URL,再用 useFBX 加载 */
function FBXPlacedModel({
  entry,
  project,
  sheet,
  onPersisted,
  selectLocked,
  onObjectMenu,
}: {
  entry: PlacementEntry | PendingPlacementEntry
  project: IProject
  sheet: ISheet
  onPersisted: (key: string) => void
  selectLocked?: boolean
  onObjectMenu?: (key: string, x: number, y: number) => void
}) {
  const url = useMemo(() => {
    const storage = assetStorageOf(project)
    if (!storage || !entry.assetId) throw new Error('asset storage unavailable')
    return storage.getAssetUrl(entry.assetId)
  }, [project, entry.assetId])
  const fbx = useFBX(url)
  return (
    <PlacedModelCore
      entry={entry}
      sheet={sheet}
      group={fbx}
      animations={fbx.animations}
      sourceType="local"
      onPersisted={onPersisted}
      selectLocked={selectLocked}
      onObjectMenu={onObjectMenu}
    />
  )
}

export async function loadLibraryModel(
  entryId: string,
  lib: Library = getLibrary(),
): Promise<LoadedLibraryModel> {
  try {
    return await retryAssetRead(async () => {
      const libEntry = await lib.getEntry(entryId)
      if (!libEntry || libEntry.kind !== 'model') {
        throw new LibraryError('not-found', `库模型条目不存在: ${entryId}`)
      }
      const url = await lib.getBlobUrl(libEntry.blobId)
      const gltf = await createGLTFLoader().loadAsync(url)
      if (libEntry.blobId.startsWith('project:')) bindJointNames(gltf)
      return {group: gltf.scene as Group, animations: gltf.animations}
    })
  } catch (err) {
    const wrapped =
      err instanceof LibraryError
        ? err
        : new LibraryError('network', `库模型加载失败: ${entryId}`, err)
    lib.reportError(wrapped)
    throw wrapped
  }
}

/** 资产库 GLB 路径:解析条目、取 blob URL、用 GLTFLoader 异步加载 */
function LibraryPlacedModel({
  entry,
  project,
  sheet,
  onPersisted,
  selectLocked,
  onObjectMenu,
}: {
  entry: PlacementEntry | PendingPlacementEntry
  project: IProject
  sheet: ISheet
  onPersisted: (key: string) => void
  selectLocked?: boolean
  onObjectMenu?: (key: string, x: number, y: number) => void
}) {
  const [preloaded] = useState(() => ('loaded' in entry ? entry.loaded : null))
  const [loaded, setLoaded] = useState<LoadedLibraryModel | null>(
    preloaded ?? null,
  )
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (preloaded) return
    let cancelled = false
    loadLibraryModel(entry.libraryEntryId!)
      .then((result) => {
        if (cancelled) disposeObjectTree(result.group)
        else setLoaded(result)
      })
      .catch((err) => {
        console.warn('[placement] 库模型加载失败', err)
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [entry.libraryEntryId, preloaded])
  // 卸载或条目变化时释放已加载模型
  useEffect(() => {
    return () => {
      if (loaded?.group) disposeObjectTree(loaded.group)
    }
  }, [loaded?.group])
  if (failed) throw new Error('[placement] 库模型加载失败')
  if (!loaded) return null
  return (
    <PlacedModelCore
      entry={entry}
      sheet={sheet}
      group={loaded.group}
      animations={loaded.animations}
      sourceType="library"
      onPersisted={onPersisted}
      selectLocked={selectLocked}
      onObjectMenu={onObjectMenu}
    />
  )
}

/** 已加载 Group 之后的公共逻辑:克隆、归一化、动画 mixer、点选菜单、持久化 */
function PlacedModelCore({
  entry,
  sheet,
  group,
  animations,
  sourceType,
  onPersisted,
  selectLocked,
  onObjectMenu,
}: {
  entry: PlacementEntry | PendingPlacementEntry
  sheet: ISheet
  group: Group
  animations: AnimationClip[]
  sourceType: 'local' | 'library' | 'primitive' | 'procedural'
  onPersisted: (key: string) => void
  selectLocked?: boolean
  onObjectMenu?: (key: string, x: number, y: number) => void
}) {
  const editing = useProjectUserEditing(sheet.address?.projectId)
  useLayoutEffect(
    () =>
      editing.onCancel(() => {
        if (getPoseSession()?.key === entry.key) requestPoseCancel()
      }),
    [editing, entry.key],
  )
  // 文件和基础几何体挂载时已就绪。程序化模型由求值回调上报首屏闸门。
  useEffect(() => {
    if (sourceType !== 'procedural') getFirstScreenGate().settle(entry.key)
    // entry.key 挂载期内不变
  }, [])
  const instance = useMemo(() => {
    if (sourceType === 'procedural') return group
    const cloned = SkeletonUtils.clone(group) as Group
    enableSkinnedMeshPicking(cloned)
    enableStaticMeshPicking(cloned)
    cloneModelMaterials(cloned, {
      whiteManga: resolveControlSpec(cloned) !== null,
    })
    return cloned
  }, [group, sourceType])
  const materialSlots = useMemo(
    () => collectMaterialSlots(instance),
    [instance],
  )
  const materialOverrides = useMemo(
    () => createMaterialOverridesConfig(materialSlots),
    [materialSlots],
  )
  const poseProp = useMemo(() => posePropConfigShape(instance), [instance])
  const humanoidPoseProps = useMemo(
    () => supportsHumanoidPoseProps(instance),
    [instance],
  )
  const additionalProps = useMemo(() => {
    const modelEntryId =
      sourceType === 'library' ? entry.libraryEntryId : undefined
    const props: Record<string, any> = {
      ...(sourceType === 'procedural' ? modelingProps : {}),
      animation: literalConfigFor('animation', modelEntryId),
      animationTracks: animationTracksProp,
      animationRootMotion: t.string('', {hidden: true}),
      // 默认姿势 = 角色的基础静态姿势；场景姿势仍是可打帧的 pose 属性。
      // 两者共用同一套姿态解析器，但保存目标和覆盖层不同。
      poseAdjustments: t.string('', {hidden: true}),
      animationContacts: t.string('', {hidden: true}),
      defaultPose: t.string('', {
        label: () => translate('pg.props.defaultPose'),
        editor: 'defaultPose',
        hidden: !humanoidPoseProps,
      }),
      // 姿势 = 时间轴单属性(spec §6.1 + 2026-10-01 属性行化):值
      // JSON(lib 引用|custom 快照),面板显示为属性行,值区域走注册表
      // 的 pose 编辑器(弹框选预设);自定义插值器让它可打帧且平滑混合
      pose: t.string(poseProp.defaultValue, {
        ...poseProp.opts,
        label: () => translate('pg.props.scenePose'),
        editor: 'pose',
      }),
      ...characterPathPropConfig,
      characterPathOrient: characterPathOrientationProp(humanoidPoseProps),
      // 手势(2026-10-05):姿势的纯选择叠加层,左右手各一行;值是库手势
      // 引用(或 ''=无手势),应用只写本侧手指骨,可打帧(同姿势插值器)
      gestureL: t.string('', {
        ...gesturePropConfigShape('left').opts,
        hidden: !humanoidPoseProps,
      }),
      gestureR: t.string('', {
        ...gesturePropConfigShape('right').opts,
        hidden: !humanoidPoseProps,
      }),
      // 迁移过渡(spec §9):读取/清理旧值用,面板隐藏;下个大版本删 key
      poseOverride: t.string('', {
        label: () => translate('pg.props.poseOverride'),
        hidden: true,
      }),
      materialOverrides,
    }
    if (!humanoidPoseProps)
      props.characterPathModelOrient = characterPathModelOrientProp
    if (sourceType === 'local' && entry.assetId) {
      props.source = fileConfigFor(entry.assetId)
    }
    return props
  }, [
    sourceType,
    entry.assetId,
    entry.libraryEntryId,
    materialOverrides,
    poseProp,
    humanoidPoseProps,
  ])
  const {scale, lift, modelScale} = useNormalizedModel(
    group,
    entry.libraryEntryId,
    sourceType === 'procedural',
  )
  const objRef = useRef<ISheetObject<any> | undefined>(undefined)
  const [sheetObject, setSheetObject] = useState<ISheetObject<any> | undefined>(
    undefined,
  )
  // Agent 运行时登记(2026-10-17,Task 8):objRef 填充即「运行时 SheetObject
  // 已挂载」信号,models.create 的 resolver 复核与 scene/objects 查询都读
  // 这份登记;清空/卸载时按 id + 同一对象清理,防过期 cleanup 误删新代次
  const setObjRef = useCallback(
    (obj: ISheetObject<any> | null) => {
      const id = formatSceneObjectId('model', entry.key)
      const prev = objRef.current
      objRef.current = obj ?? undefined
      setSheetObject(obj ?? undefined)
      if (obj) {
        registerSceneSheetObject(id, obj)
      } else {
        unregisterSceneSheetObject(id, prev)
      }
    },
    [entry.key],
  )
  // 登记为落点表面:之后的放置可以把模型摞到这个模型上
  const groupRef = useRef<Group>(null!)
  useLayoutEffect(() => {
    const root = groupRef.current
    if (!root) return
    observationRoots.set(root, formatSceneObjectId('model', entry.key))
    return () => {
      observationRoots.delete(root)
    }
  })
  usePlacementSurface(groupRef)
  // 同时登记进「放置的模型」子集:路径拖拽吸附只认放置实例,不认背景
  usePlacedModelRoot(groupRef)
  // 登记为选中 gizmo 的附着目标:被选中时身上挂三轴移动箭头
  useSelectionGizmoTarget(objRef, groupRef)
  const invalidate = useThree((s) => s.invalidate)
  const validSource =
    entry.procedural?.schema === 1 &&
    !entry.primitive &&
    !entry.assetId &&
    !entry.libraryEntryId
  const solidPicker = useSolidBinding(
    sourceType === 'procedural' ? sheetObject : undefined,
    instance,
    invalidate,
    validSource,
    'solid' in entry ? entry.solid : undefined,
    entry.procedural?.uid,
  )
  useModelMaterials({instance, sheetObject, slots: materialSlots, invalidate})
  const migrationReadOnly = useProjectReadOnly(editing)
  const migratedTrack = usePrism(
    () => sheetObject && migratedPathTrack(sheetObject),
    [sheetObject],
  )
  useEffect(() => {
    if (
      sheetObject &&
      migratedTrack !== undefined &&
      !migrationReadOnly &&
      !editing.readOnly
    )
      migratePathTrack(sheetObject, migratedTrack)
  }, [sheetObject, migratedTrack, editing, migrationReadOnly])
  const strips = useAnimationStrips(
    sheetObject as AnimationTracksObject | undefined,
    instance,
    entry.libraryEntryId,
    invalidate,
    entry.key,
    humanoidPoseProps,
    modelScale,
    migratedTrack,
  )
  const keyed = usePrism(() => {
    if (!sheetObject) return
    const {position, rotation, scale} = sheetObject.props
    const has = (pointer: any) =>
      sheetObject.sheet.sequence.getKeyframes(pointer).length > 0
    return {
      x: has(position.x),
      y: has(position.y),
      z: has(position.z),
      yaw: has(rotation.y),
      otherTransform: [rotation.x, rotation.z, scale.x, scale.y, scale.z].some(
        has,
      ),
    }
  }, [sheetObject])
  const hasSkeletalStripLayer = strips.hasLayer()

  // 主画面点选:和 App 里 Model 的 selectThingy 同款。放置模式下点击是
  // 确认落点,不选中、不拦截;点 gizmo 箭头穿透过来的误点也要吞掉。
  const selectSelf = (event: ThreeEvent<MouseEvent>) => {
    if (selectLocked || isSelectSuppressed()) return
    // 摆姿势期间单击(自己或别的模型)都不改选中;stopPropagation 保持
    // "点击被模型处理"的语义,onPointerMissed 不会触发
    if (getPoseSession() && !editing.readOnly) {
      event.stopPropagation()
      return
    }
    event.stopPropagation()
    const studio = getWorkbenchSync()
    if (studio && objRef.current) {
      if (!editing.readOnly)
        solidPicker.current?.hit(event, true, event.shiftKey)
      studio.setSelection(
        clickObjectSelection(studio.selection, objRef.current, event.shiftKey),
      )
    }
  }

  // 右键:选中自己 + 弹操作菜单(切换手柄模式/删除)。
  // 放置模式下右键是取消放置(PlacementRig 的监听),这里不抢。
  const openMenu = (event: ThreeEvent<MouseEvent>) => {
    if (selectLocked || !onObjectMenu) return
    if (editing.readOnly) {
      const api = sharedUiEditing(objRef.current ?? undefined)
      if (
        !api ||
        ![
          'delete',
          'position',
          'rotate',
          'scale',
          'fk',
          'ik',
          'pose_preset',
          'pose_key',
          'pose_clear',
          'add_bone_track',
          'insert_strip',
        ].some((op) => api.accepts(op))
      )
        return
    }
    event.stopPropagation()
    event.nativeEvent.preventDefault()
    const studio = getWorkbenchSync()
    if (studio && objRef.current) {
      studio.setSelection([objRef.current])
    }
    onObjectMenu(
      entry.key,
      event.nativeEvent.clientX,
      event.nativeEvent.clientY,
    )
  }

  // 双击已选中的人形模型进入姿势模式。第一件事记录 timeStamp:
  // App 的"双击空白退出"靠它区分落在模型上的双击。
  const enterPoseViaDoubleClick = (event: ThreeEvent<MouseEvent>) => {
    noteModelDoubleClick(event.nativeEvent.timeStamp)
    if (selectLocked || isSelectSuppressed()) return
    const studio = getWorkbenchSync()
    const object = objRef.current
    if (!studio || !object) return
    // 未选中不进:双击的第一击已由 selectSelf 选中,第二击这里自然满足
    if (!studio.selection.includes(object)) return
    if (!resolveControlSpec(instance)) return // 骨架不支持:静默不进
    // 动作编辑器打开时，双击模型沿用局部帧的骨骼姿势进入 draft 会话；
    // 否则场景姿势会话会按时间轴当前帧重新求值，画面会跳到另一套姿势。
    if (strips.enterActionPose()) {
      event.stopPropagation()
      return
    }
    const shared = sharedUiEditing(object)
    if (
      editing.readOnly &&
      !shared?.accepts('fk') &&
      !shared?.accepts('ik') &&
      !shared?.accepts('pose_key')
    )
      return
    event.stopPropagation()
    enterPoseSession(entry.key, 'scene')
  }

  const mixer = useMemo(() => new AnimationMixer(instance), [instance])
  const updateTransform = useMemo(createPlacementTransform, [
    instance,
    lift,
    modelScale,
  ])
  const poseDirty = useRef(false)
  const writePose = useMemo(() => {
    const apply = createPoseWriter(instance)
    return (bones: PoseEntry['bones']) => {
      if (apply(bones).applied) poseDirty.current = true
    }
  }, [instance])
  // 登记进 placedInstances 表:锚点父级绑定的 model: 解析用
  usePlacedInstance(entry.key, instance)
  const bindPoseRef = useRef<PoseEntry['bones']>({})
  // 实例刚克隆出来时同步捕获绑定姿势,确保后续姿势应用 effect 运行前已就位
  useLayoutEffect(() => {
    bindPoseRef.current = captureBindPose(instance)
  }, [instance])
  const loadStrip = strips.load
  const rootSettings = useVal(sheetObject?.props.animationRootMotion)
  const animationId = useVal(sheetObject?.props.animation) ?? ''
  const poseJson = (useVal(sheetObject?.props.pose) as string | undefined) ?? ''
  const adjustment = usePrism(() => {
    if (!sheetObject) return ''
    const json = val(sheetObject.props.poseAdjustments) as string
    if (!json || val(sheet.sequence.pointer.playing)) return ''
    return readPoseAdjustment(
      json,
      sheet.sequence.closestGridPosition(val(sheet.sequence.pointer.position)),
    )
  }, [sheetObject, sheet])
  const defaultPoseJson =
    (useVal(sheetObject?.props.defaultPose) as string | undefined) ?? ''
  const gestureLJson =
    (useVal(sheetObject?.props.gestureL) as string | undefined) ?? ''
  const gestureRJson =
    (useVal(sheetObject?.props.gestureR) as string | undefined) ?? ''
  const poseSessionKey = usePoseSessionKey()
  // 本模型正处于姿势模式会话:期间骨骼归 IK 骨架每帧重解算
  const poseModeActive = poseSessionKey === entry.key
  const [clip, setClip] = useState<AnimationClip | null>(null)
  const currentActionRef = useRef<AnimationAction | null>(null)
  const pendingUncachesRef = useRef<Array<ReturnType<typeof setTimeout>>>([])

  // 登记当前 theatre 对象与 PlacementEntry 的映射,App 用 selection 反查 rig;
  // 同时保留场景实例,供资产库面板统计引用与 Task 6 抽帧。
  // 骨骼锚点:按实例骨架登记头/胸口/双手/双腿(运行时,非 theatre 对象),
  // 登记/注销都广播目标登记表——持久化的瞄准/父级绑定在模型加载完、
  // 或模型被删的瞬间立即生效/回退,ShotCamera 与 Anchors 订阅见各自组件。
  // deps 只挂 entry.key:注册表 list 任何增删都会 parse 出全新 entry 身份,
  // 挂 entry 本体等于"增删任一模型重建全部骨骼锚点节点",已绑在骨骼锚点
  // 上的锚点网格会随之脱离场景树;entry 内容放置后不可变,同 key 内容恒等。
  useEffect(() => {
    if (!sheetObject) return
    placementObjects.set(sheetObject, {entry, instance})
    registerBoneAnchors(entry.key, instance)
    notifyTargetRegistryChange()
    return () => {
      placementObjects.delete(sheetObject)
      unregisterBoneAnchors(entry.key)
      notifyTargetRegistryChange()
    }
  }, [sheetObject, entry.key, instance])

  // animation 属性变化时加载库动画 GLB。加载状态登记进
  // agent/runtime/animationStatus(animations.getStatus 的唯一数据源,
  // 不从 props 猜测):开始=loaded:false、成功=loaded:true、失败=error;
  // cleanup(卸载或 animationId 切换)必须删 key,不留陈旧 loaded。
  useEffect(() => {
    if (!animationId) {
      setClip(null)
      return
    }
    let cancelled = false
    setAnimationLoadStatus(entry.key, {assetId: animationId, loaded: false})
    const load = async () => {
      if (rootSettings) {
        setClip(null)
        await loadStrip(animationId)
        if (!cancelled)
          setAnimationLoadStatus(entry.key, {
            assetId: animationId,
            loaded: true,
          })
        return
      }
      const animEntry = await getLibrary().getEntry(animationId)
      if (!animEntry || animEntry.kind !== 'animation') {
        if (!cancelled) {
          setClip(null)
          setAnimationLoadStatus(entry.key, {
            assetId: animationId,
            loaded: false,
            error: {
              code: 'RESOURCE_LOAD_FAILED',
              message: `动画资产不存在或类型不符: ${animationId}`,
              retryable: false,
            },
          })
        }
        return
      }
      const mapped =
        entry.libraryEntryId &&
        mappedClip(
          mappingProject(getLibrary()),
          entry.libraryEntryId,
          animationId,
        )
      if (mapped) {
        if (!cancelled) {
          setClip(mapped)
          setAnimationLoadStatus(entry.key, {
            assetId: animationId,
            loaded: true,
          })
        }
        return
      }
      const url = await getLibrary().getBlobUrl(animEntry.blobId)
      const gltf = await createGLTFLoader().loadAsync(url)
      if (!cancelled) {
        setClip(animationClipForModel(gltf, instance) ?? null)
        setAnimationLoadStatus(entry.key, {assetId: animationId, loaded: true})
      }
    }
    retryAssetRead(async () => {
      if (!cancelled) await load()
    }).catch((err) => {
      console.warn('[placement] 动画加载失败', err)
      if (!cancelled) {
        setClip(null)
        setAnimationLoadStatus(entry.key, {
          assetId: animationId,
          loaded: false,
          error: {
            code: 'RESOURCE_LOAD_FAILED',
            message: err instanceof Error ? err.message : String(err),
            retryable: true,
          },
        })
      }
    })
    return () => {
      cancelled = true
      clearAnimationLoadStatus(entry.key)
    }
  }, [
    animationId,
    entry.key,
    entry.libraryEntryId,
    instance,
    rootSettings,
    loadStrip,
  ])

  const [libResolveTick, setLibResolveTick] = useState(0)
  // 旧两字段 → 新 pose 值迁移(spec §9):一个事务(可撤销、经 saaz 同步),
  // 幂等——新值已存在或旧值双空即不触发;迁移后旧 override unset 即天然标记
  useEffect(() => {
    if (!sheetObject) return
    const migrate = () => {
      const legacyPose = (val(sheetObject.props.pose) as string) ?? ''
      const legacyOverride =
        (val(sheetObject.props.poseOverride) as string) ?? ''
      const migrated = computeLegacyPoseMigration({
        pose: legacyPose,
        poseOverride: legacyOverride,
      })
      // 至多一次(spec §9.2):override 空=天然标记;裸 id 迁移靠「结果与现值相同」
      // 判定——已迁移过的对象两个开关都假,不再开事务(否则每次挂载重复同值写,
      // 空撤销步/saaz 噪音)
      const needsSet = migrated !== null && migrated !== legacyPose
      const needsUnset = !!legacyOverride.trim()
      if (!needsSet && !needsUnset) return
      const studio = getWorkbenchSync()
      if (!studio) return
      studio.transaction(({set, unset}) => {
        if (needsSet && migrated !== null) set(sheetObject.props.pose, migrated)
        if (needsUnset) unset(sheetObject.props.poseOverride)
      })
    }
    // 恢复/镜像对象也可能带旧字段。只读代次只负责展示，迁移留待对象在
    // 可编辑代次重新挂载；解锁时补跑会把镜像快照回写出去。
    if (editing.readOnly) return
    migrate()
  }, [editing, sheetObject])
  const poseBones = useMemo(
    () => poseProp.resolveBones(parsePoseValue(adjustment || poseJson)),
    // libResolveTick:库引用异步解析到手后 onReady 自增,静止态下逼 memo 重算
    // (r3f invalidate 只排帧不重渲染 React,spec §5 的「重求值」需要这一跳)
    [poseProp, adjustment, poseJson, libResolveTick],
  )
  const defaultPoseBones = useMemo(() => {
    if (!sheetObject) return null
    return poseProp.resolveBones(
      parsePoseValue(resolveDefaultPose(sheetObject)),
    )
    // defaultPose 属性与旧静态 pose 都可能改变基础姿势；libResolveTick
    // 负责库引用解析完成后重算。
  }, [sheetObject, poseProp, defaultPoseJson, poseJson, libResolveTick])
  // 手势层(叠加):本侧手指骨;解析不出 = null(跳过应用,保持姿势层)
  const gestureLBones = useMemo(
    () => resolveGestureBones(gestureLJson, 'left'),
    [gestureLJson, libResolveTick],
  )
  const gestureRBones = useMemo(
    () => resolveGestureBones(gestureRJson, 'right'),
    [gestureRJson, libResolveTick],
  )
  const applyDefaultPose = useCallback(() => {
    if (defaultPoseBones) writePose(defaultPoseBones)
  }, [writePose, defaultPoseBones])
  const applyPoseOverlays = useCallback(
    (
      values: Record<string, any>,
      tracks: Record<string, unknown> | undefined,
    ) => {
      const hasPose = !tracks || typeof tracks.pose === 'string'
      const hasLeft = !tracks || typeof tracks.gestureL === 'string'
      const hasRight = !tracks || typeof tracks.gestureR === 'string'
      if (!shouldApplyPoseDuringPlayback(hasPose || hasLeft || hasRight)) return
      if (hasPose) {
        const pose = poseProp.resolveBones(parsePoseValue(values.pose ?? ''))
        if (pose) writePose(pose)
        else if (tracks) writePose(defaultPoseBones ?? bindPoseRef.current)
      }
      if (hasLeft) {
        const left = resolveGestureBones(values.gestureL ?? '', 'left')
        if (left) writePose(left)
      }
      if (hasRight) {
        const right = resolveGestureBones(values.gestureR ?? '', 'right')
        if (right) writePose(right)
      }
    },
    [writePose, poseProp, defaultPoseBones],
  )
  // 摆姿势会话的入口预览：静态姿势只看默认姿势；场景姿势看完整合成。
  const preparePose = useCallback(
    (target: 'static' | 'scene', position: number) => {
      if (target === 'static') {
        writePose(bindPoseRef.current)
        applyDefaultPose()
        return
      }
      if (!sheetObject) return
      // 播放头可能刚刚移动，预览必须使用当前求值值。
      const values = sheetObject.value as Record<string, any>
      const frame = strips.frameAt(
        position * 1000,
        getExportAnimationTime() !== null,
        values.animationTracks ?? '',
      )
      const edit = readPoseAdjustment(values.poseAdjustments, position)
      if (!frame.apply(applyDefaultPose)) {
        writePose(bindPoseRef.current)
        applyDefaultPose()
      }
      if (!frame.bakedPose)
        applyPoseOverlays(edit ? {...values, pose: edit} : values, undefined)
    },
    [sheetObject, strips, writePose, applyDefaultPose, applyPoseOverlays],
  )
  // 库姿势引用预取(spec §5):当前值与轨道全部帧值里的 lib id 异步进缓存,
  // 到手 invalidate 触发重求值,阶跃变平滑
  useEffect(() => {
    if (!sheetObject) return
    const ids = collectLibPoseIdsForProps(sheetObject, [
      'defaultPose',
      'pose',
      'gestureL',
      'gestureR',
    ])
    if (ids.length === 0) return
    let cancelled = false
    void prefetchLibPoses(ids, () => {
      if (cancelled) return
      setLibResolveTick((t) => t + 1)
      invalidate()
    })
    return () => {
      cancelled = true
    }
  }, [
    sheetObject,
    defaultPoseJson,
    poseJson,
    gestureLJson,
    gestureRJson,
    invalidate,
  ])

  // 绑定路径前先检查动作是否自带前移/对象位置通道，避免路径和动作同时写位置。
  // 已绑定时也保留校验器，换片段后时间轴工具行会显示同一份冲突原因。
  useEffect(() => {
    if (!sheetObject) return
    return registerCharacterPathBindingValidator(sheetObject, ({orient}) =>
      strips.pathConflict(orient, clip),
    )
  }, [sheetObject, strips, clip])

  // 动画片段切换:0.2s 淡入淡出
  useEffect(() => {
    if (!clip) {
      const oldAction = currentActionRef.current
      if (oldAction) {
        const oldClip = oldAction.getClip()
        oldAction.fadeOut(0.2)
        // 淡出结束再 uncache;立即 uncache 会中断淡出插值、骨骼瞬间回弹
        pendingUncachesRef.current.push(
          setTimeout(() => {
            const act = mixer.existingAction(oldClip, instance)
            if (act && act.isRunning()) return
            mixer.uncacheAction(oldClip, instance)
          }, 250),
        )
        currentActionRef.current = null
      }
      return
    }
    const oldAction = currentActionRef.current
    const oldClip = oldAction?.getClip()
    const action = mixer.clipAction(clip)
    action.reset().fadeIn(0.2).play()
    if (oldAction && oldAction !== action) {
      oldAction.fadeOut(0.2)
      if (oldClip) {
        // 同上:等淡出完成再清缓存,避免打断交叉淡化
        pendingUncachesRef.current.push(
          setTimeout(() => {
            const act = mixer.existingAction(oldClip, instance)
            if (act && act.isRunning()) return
            mixer.uncacheAction(oldClip, instance)
          }, 250),
        )
      }
    }
    currentActionRef.current = action
  }, [clip, mixer, instance])

  useEffect(() => {
    return () => {
      for (const t of pendingUncachesRef.current) clearTimeout(t)
      pendingUncachesRef.current = []
      mixer.stopAllAction()
      mixer.uncacheRoot(instance)
      disposeObjectTree(instance, {disposeTextures: false})
    }
  }, [mixer, instance])

  // 只在 theatre 序列播放时驱动动画:编辑/摆姿势时模型保持静止。
  // demand 帧循环下没有持续帧,播放状态翻成 true 时主动起一帧,
  // 之后 useFrame 里边播边续帧;暂停的那帧起不再 invalidate,画面静止。
  // 序列停止时把当前姿势(或绑定姿势)写回骨骼;播放时由 clip effect + useFrame 驱动,
  // animation 为空时 mixer 不更新,骨骼保持停止前的姿势,无需额外处理。
  // 旧的 action fadeOut 残余权重在停止后直接由 applyPose 覆盖,不必 stopAllAction。
  useEffect(() => {
    return onChange(sheet.sequence.pointer.playing, (playing) => {
      if (playing || hasSkeletalStripLayer) {
        invalidate()
      } else {
        writePose(poseBones ?? defaultPoseBones ?? bindPoseRef.current)
        // 手势叠加层:姿势层整写之后,只补本侧手指骨(顺序不能反)
        if (gestureLBones) writePose(gestureLBones)
        if (gestureRBones) writePose(gestureRBones)
        invalidate()
      }
    })
  }, [
    sheet,
    invalidate,
    writePose,
    poseBones,
    defaultPoseBones,
    gestureLBones,
    gestureRBones,
    hasSkeletalStripLayer,
  ])
  // pose 数据变化且当前未播放时立即应用,覆盖 pose 值切换与撤销/重做路径。
  // poseModeActive 进 deps:姿势模式期间不抢骨骼(IK 骨架每帧重解算,应用了
  // 也会被压回);会话退出(true→false)时本 effect 重跑,把当前值补刷回骨骼——
  // 修「会话期间值被弹框/撤销/同步改掉,Esc 后模型停在旧姿势、再点同值因
  // 值没变不重刷而永久卡死」的脱节。
  useEffect(() => {
    const playing = val(sheet.sequence.pointer.playing)
    if (
      !shouldApplyPoseWhenIdle(playing, poseModeActive, hasSkeletalStripLayer)
    ) {
      if (hasSkeletalStripLayer) invalidate()
      return
    }
    writePose(poseBones ?? defaultPoseBones ?? bindPoseRef.current)
    // 手势叠加层:姿势层整写之后,只补本侧手指骨(顺序不能反)
    if (gestureLBones) writePose(gestureLBones)
    if (gestureRBones) writePose(gestureRBones)
    invalidate()
  }, [
    writePose,
    poseBones,
    defaultPoseBones,
    gestureLBones,
    gestureRBones,
    invalidate,
    sheet,
    poseModeActive,
    hasSkeletalStripLayer,
  ])
  useLayoutEffect(() => {
    if (!sheetObject || !groupRef.current) return
    return registerContactModel(entry.key, {
      instance,
      group: groupRef.current,
      object: sheetObject,
    })
  }, [entry.key, sheetObject, instance])
  const contactJson = useVal(sheetObject?.props.animationContacts)
  useEffect(() => {
    invalidate()
    if (contactJson)
      return onChange(sheet.sequence.pointer.position, () => invalidate())
  }, [contactJson, sheet, invalidate])
  const contactTime = useRef<number | undefined>(undefined)
  const footPass = useRef<FootPass | undefined>(undefined)
  const evaluatePlacement = (delta: number, bakeTime?: number) => {
    restoreContacts(instance)
    contactTime.current = undefined
    footPass.current = undefined
    if (groupRef.current) surfaceSamplers.delete(groupRef.current)
    if (!sheetObject) return
    const exportTime = bakeTime ?? getExportAnimationTime()
    const playing = val(sheet.sequence.pointer.playing)
    const timeMs = (exportTime ?? sheet.sequence.position) * 1000
    const group = groupRef.current
    const values = sheetObject.value as Record<string, any>
    const exporting = exportTime !== null
    const frame = strips.frameAt(
      timeMs,
      exporting,
      values.animationTracks ?? '',
      keyed &&
        (keyed.x || keyed.y || keyed.z || keyed.yaw || keyed.otherTransform),
    )
    const objectValues = group ? frame.sampleObject() : undefined
    const bonesLocked = !exporting && poseModeActive && frame.hasLayer
    const preview = !bonesLocked && !exporting && strips.previewBones()
    const sampled = !bonesLocked && !preview && frame.apply(applyDefaultPose)
    if (sampled && !frame.bakedPose) {
      const edit = !playing && !exporting && adjustment
      applyPoseOverlays(edit ? {...values, pose: edit} : values, undefined)
    }

    let childrenChanged = bonesLocked || preview || sampled
    if (!childrenChanged && (exporting || playing)) {
      if (mixer.stats.actions.inUse > 0) {
        if (exporting) mixer.setTime(exportTime)
        else mixer.update(delta)
        childrenChanged = true
      }
      if (strips.hasBones)
        applyPoseOverlays(values, getPropTrackMap(sheetObject))
    }
    if (group) {
      const influence = readFollowPathInfluence(values.characterPathInfluence)
      updateTransform(
        group,
        frame.properties?.values ?? values,
        objectValues,
        frame.path,
        influence,
        humanoidPoseProps,
        childrenChanged || poseDirty.current || poseModeActive,
        frame.motion,
        modelScale,
        mergeKeyed(keyed, frame.properties?.owned),
      )
      const source = frame.placement
      if (source) {
        // Reuse a simultaneous two-foot touchdown only within this frame.
        let lastMs = NaN
        let matrix: typeof group.matrixWorld
        surfaceSamplers.set(group, (ms) => {
          if (ms !== lastMs) {
            matrix = samplePlacementAt(source, group, keyed, ms).transform
            lastMs = ms
          }
          return matrix
        })
      }
      if (sampled) footPass.current = frame.feet
      if (
        values.animationContacts &&
        !frame.bakedPose &&
        (exporting || (!poseModeActive && !preview))
      )
        contactTime.current = timeMs
      poseDirty.current = false
    }
    // 导出时主循环已切到 never,由导出核心手动 advance;不额外请帧。
    if (exportTime === null && playing) invalidate()
  }
  useFrame((_, delta) => evaluatePlacement(delta), -2)

  // Wait for every placement (including terrain) before solving either foot.
  // Manual export advance runs this pass with the same priorities.
  const solvePlacement = () => {
    const pass = footPass.current
    footPass.current = undefined
    if (pass && groupRef.current)
      pass(groupRef.current, placementSurfaces, keyed, surfaceSamplers)
    if (contactTime.current !== undefined)
      solveAt(entry.key, contactTime.current)
  }
  useFrame(solvePlacement, -1.9)
  useLayoutEffect(() => {
    const group = groupRef.current
    if (!sheetObject || !group) return
    return registerBakeSource(entry.key, {
      object: sheetObject,
      instance,
      group,
      ready: () =>
        getExportAnimationTime() === null &&
        !getPoseSession() &&
        strips.readyForBake() &&
        (!animationId || strips.hasLayer() || !!clip),
      evaluate: (seconds) => evaluatePlacement(0, seconds),
      solve: solvePlacement,
      prepare() {
        restoreContacts(instance)
        const time = mixer.time
        const transforms: Array<() => void> = []
        group.traverse((node) => {
          const pos = node.position.clone()
          const rot = node.quaternion.clone()
          const scale = node.scale.clone()
          transforms.push(() => {
            node.position.copy(pos)
            node.quaternion.copy(rot)
            node.scale.copy(scale)
          })
        })
        return () => {
          restoreContacts(instance)
          if (mixer.stats.actions.inUse > 0) mixer.setTime(time)
          for (const restore of transforms) restore()
          group.updateMatrixWorld(true)
          contactTime.current = undefined
          footPass.current = undefined
          surfaceSamplers.delete(group)
          invalidate()
        }
      },
    })
  })

  // pending 条目:对象已由 e.group 建好后,一次性提交清单。
  // 本地来源额外写 source 静态覆盖,让 theatre 项目状态引用到资产(避免被清理);
  // 库来源不写 source,清单里的 libraryEntryId 足够恢复。
  const isPending = 'pending' in entry && entry.pending
  useEffect(() => {
    if (!isPending) return
    if (entry.solid && !entry.solid.canCommit()) {
      rejectPlacement(entry.key, new Error('Modeling cancelled'))
      onPersisted(entry.key)
      return
    }
    const obj = objRef.current
    const studio = getWorkbenchSync()
    if (obj && studio) {
      const registry = getRegistry(sheet)
      const list = readRegistry(registry)
      // 已在清单里 = 重做/同步/StrictMode 二次触发,不重复提交
      if (!list.some((e) => e.key === entry.key)) {
        const scrub = studio.scrub()
        scrub.capture(({set}) => {
          const {
            pending: _pending,
            loaded: _loaded,
            solid: _solid,
            selectOnPersist: _selectOnPersist,
            ...rest
          } = entry as PendingPlacementEntry
          set(registry.props.list, JSON.stringify([...list, rest]))
          if (entry.solid) {
            set(obj.props.modelingDocument, encode(entry.solid.shape))
            set(obj.props.modelingParams, entry.solid.size)
            if (entry.solid.rotation)
              set(obj.props.rotation, entry.solid.rotation)
          }
          if (sourceType === 'local' && entry.assetId) {
            set(
              obj.props.source as any,
              {
                type: 'file',
                id: entry.assetId,
              } as any,
            )
          }
        })
        scrub.commit()
        if (entry.selectOnPersist && !editing.readOnly)
          studio.setSelection([obj])
        onPersisted(entry.key)
        // Agent models.create 的 mounted 信号(Task 8):注册表提交 +
        // pending 清理之后才兑现;waiter 不存在(UI 路径)时是 no-op
        resolvePlacementPersisted(entry.key)
      }
    }
    // pending 条目未持久化即卸载(场景拆解等):拒绝 waiter,Agent 侧
    // 不悬挂;正常路径 waiter 已 settle 并从 Map 删除,这里是 no-op
    return () => {
      rejectPlacement(
        entry.key,
        new Error(`[placement] 模型 ${entry.key} 未持久化即卸载`),
      )
    }
  }, [])

  const shown = useObjectVisible(entry.key)
  const characterNameStyle = React.useContext(CharacterNameStyleContext)
  const showCharacterName = characterNameStyle !== undefined
  const characterNameAnchor = useMemo(
    () => (showCharacterName ? findCharacterNameAnchor(instance) : null),
    [instance, showCharacterName],
  )
  const children = React.useContext(PlacementChildren)
  const modelContent = <primitive object={instance} position={[0, lift, 0]} />
  return (
    <e.group
      ref={groupRef}
      theatreKey={entry.key}
      visible={shown}
      objRef={setObjRef}
      additionalProps={additionalProps}
      applyValuesToObject={false}
      position={[entry.position.x, entry.position.y, entry.position.z]}
      scale={scale}
      onPointerMove={
        validSource
          ? (e: ThreeEvent<PointerEvent>) => {
              if (!selectLocked && !editing.readOnly)
                solidPicker.current?.hit(e)
            }
          : undefined
      }
      onPointerOut={validSource ? () => solidPicker.current?.hit() : undefined}
      onClick={selectSelf}
      onContextMenu={openMenu}
      onDoubleClick={enterPoseViaDoubleClick}
    >
      {modelScale === undefined ? (
        modelContent
      ) : (
        <group scale={modelScale}>{modelContent}</group>
      )}
      {children}
      {sheetObject && poseModeActive && (
        <PoseModeRig
          instance={instance}
          sheetObject={sheetObject}
          placementKey={entry.key}
          sheet={sheet}
          preparePose={preparePose}
        />
      )}
      {shown && characterNameStyle && characterNameAnchor && (
        <CharacterNameLabel
          name={entry.key.replace(/^Models \/ /, '')}
          anchor={characterNameAnchor}
          appearance={characterNameStyle}
          posing={poseModeActive}
        />
      )}
    </e.group>
  )
}

export function createFailedModelPlaceholder(key: string): Group {
  const group = new Group()
  group.name = `Failed/${key}`
  const marker = new Mesh(
    new BoxGeometry(1, 1, 1),
    new MeshBasicMaterial({color: 0xcc4444, wireframe: true}),
  )
  marker.name = `Failed/${key}/Placeholder`
  group.add(marker)
  return group
}

function FailedPlacedModel({
  entry,
  sheet,
}: {
  entry: PlacementEntry
  sheet: ISheet
}) {
  const group = useMemo(
    () => createFailedModelPlaceholder(entry.key),
    [entry.key],
  )
  useEffect(() => () => disposeObjectTree(group), [group])
  const children = React.useContext(PlacementChildren)
  const {project, address} = privateAPI(sheet)
  const stored = useVal(
    project.pointers.historic.sheetsById[address.sheetId].staticOverrides
      .byObject[entry.key as ObjectAddressKey],
  ) as
    | {
        position?: Partial<Vec3>
        rotation?: Partial<Vec3>
        scale?: Partial<Vec3>
      }
    | undefined
  const position = {...entry.position, ...stored?.position}
  const rotation = stored?.rotation
  const scale = stored?.scale
  return (
    <group
      position={[position.x, position.y, position.z]}
      rotation={[rotation?.x ?? 0, rotation?.y ?? 0, rotation?.z ?? 0]}
      scale={[scale?.x ?? 1, scale?.y ?? 1, scale?.z ?? 1]}
    >
      <primitive object={group} />
      {children}
    </group>
  )
}

class PlacedModelErrorBoundary extends React.Component<
  {
    entry: PlacementEntry | PendingPlacementEntry
    project: IProject
    sheet: ISheet
    onPersisted: (key: string) => void
    selectLocked?: boolean
    onObjectMenu?: (key: string, x: number, y: number) => void
  },
  {failed: boolean}
> {
  state = {failed: false}
  static getDerivedStateFromError() {
    return {failed: true}
  }
  componentDidCatch(err: unknown) {
    console.warn(`[placement] 模型 ${this.props.entry.key} 加载失败`, err)
    // 失败也是落定:首屏闸门不能因一个坏模型一直挂遮罩
    getFirstScreenGate().settle(this.props.entry.key)
    // Agent models.create 正等着挂载完成(Task 8):失败必须 reject waiter,
    // 不能悬挂;UI 路径没有 waiter,rejectPlacement 是 no-op
    rejectPlacement(this.props.entry.key, err)
    if ('pending' in this.props.entry)
      this.props.onPersisted(this.props.entry.key)
  }
  render() {
    if (!this.state.failed) return <PlacedModel {...this.props} />
    if ('pending' in this.props.entry && this.props.entry.pending) return null
    return (
      <FailedPlacedModel entry={this.props.entry} sheet={this.props.sheet} />
    )
  }
}

/** gizmo 的操作模式(标签文案在 menuModel 里经 t() 取);select = 只点选不挂手柄 */
export type GizmoMode = 'select' | 'translate' | 'rotate' | 'scale'

/** W returns to selection. G/R/S are temporary modal operations. */
export function useGizmoMode(
  canEdit: () => boolean,
  initialMode: GizmoMode = 'select',
): [GizmoMode, (mode: GizmoMode) => void] {
  const [mode, setMode] = useState<GizmoMode>(initialMode)
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!canEdit()) return
      if (getPoseSession()) return
      const next = transformShortcut(ev, 'object')
      if (next !== 'select') return
      setMode(next)
    }
    return registerShortcuts('viewport', onKey)
  }, [canEdit])
  return [mode, setMode]
}

/**
 * 从放置清单里删除一个模型:单个事务完成 forgetObject + 清单移除 =
 * 一步撤销(2026-10-19,Task 14 合并;原先只退清单)。
 * forgetObject 按地址清持久数据(变换/姿势/动画覆盖与轨道,同步到所有
 * 客户端),撤销一步把清单行和覆盖一起还原;不再残留"同名重放复活旧
 * 变换"的幽灵数据。theatre 对象本身删不掉(公开 API 没有删除),会留个
 * 空壳在大纲里,刷新后消失——和撤销放置的已知行为一样。FBX 文件本体
 * 留在 IndexedDB。
 */
export function retryPlacement(
  sheet: ISheet,
  key: string,
  replacementEntryId?: string,
): boolean {
  const studio = getWorkbench()
  if (!studio) return false
  const registry = getRegistry(sheet)
  const list = readRegistry(registry)
  const current = list.find((entry) => entry.key === key)
  if (!current || (current.procedural && replacementEntryId !== undefined))
    return false
  const next: PlacementEntry = {
    ...current,
    loadAttempt: (current.loadAttempt ?? 0) + 1,
  }
  if (replacementEntryId !== undefined) {
    delete next.assetId
    delete next.primitive
    next.libraryEntryId = replacementEntryId
  }
  studio.transaction(({set}) => {
    set(
      registry.props.list,
      JSON.stringify(list.map((entry) => (entry.key === key ? next : entry))),
    )
  })
  return true
}

export function deletePlacement(sheet: ISheet, key: string) {
  const studio = getWorkbench()
  if (!studio) return
  const registry = getRegistry(sheet)
  const entries = readRegistry(registry)
  const entry = entries.find((entry) => entry.key === key)
  const uid = entry?.procedural?.uid ?? entry?.uid
  if (uid && entries.some((entry) => entry.parentUid === uid)) return
  const list = entries.filter((entry) => entry.key !== key)
  studio.transaction(({set, stateEditors}) => {
    stateEditors.coreByProject.historic.sheetsById.forgetObject({
      projectId: sheet.address.projectId,
      sheetId: sheet.address.sheetId,
      // 业务 key 跨适配层按不透明字符串传递,此处回到 core 的名义类型
      objectKey: key as ObjectAddressKey,
    })
    // Keep outline membership in the same undo step as the solid and its links.
    const {projectId, sheetId, sheetInstanceId} = sheet.address
    stateEditors.studio.historic.projects.stateByProjectId.outline.removeObjectFromAllCollections(
      {projectId, sheetId, sheetInstanceId, objectKey: key},
    )
    set(registry.props.list, JSON.stringify(list))
  })
}

/**
 * 选中对象的操作手柄:studio 选中状态里出现登记过的对象时,
 * 在它的节点上挂手柄(移动三轴/旋转圆环/缩放方块,由 mode 决定);
 * 取消选中或选中别的,手柄消失。
 * (登记见 useSelectionGizmoTarget:已放置的模型、Thingy 都在表里)
 *
 * 拖动写回和拖相机同一套:按下开一个 scrub,拖动中逐帧 capture
 * (theatre 状态实时更新,属性面板/同步方都能看到),松手一次 commit
 * ——一次拖动 = 一步撤销。轨道控制器是 makeDefault,drei 的
 * TransformControls 拖动期间会自动禁用它,视角不会跟着转。
 */
export function SelectionGizmo({
  collaboration,
  hidden,
  outlineOnly,
  mode,
}: {
  collaboration?: SharedWorkbench
  hidden: boolean
  outlineOnly: boolean
  mode: GizmoMode
}) {
  const [outlineNodes, setOutlineNodes] = useState<Object3D[]>([])
  const [targets, setTargets] = useState<
    {obj: ISheetObject<any>; node: Object3D}[]
  >([])
  const invalidate = useThree((s) => s.invalidate)
  const target = targets[0]
  const showMotionPath = useMotionPathsVisible()
  const canvas = useThree((s) => s.gl.domElement)
  const sheet = useCurrentSheet()
  const editing = useProjectUserEditing(
    collaboration ? undefined : sheet?.address?.projectId,
  )
  const readOnly = useProjectReadOnly(editing)
  const transform = useTransformScrub(editing, invalidate)
  const {scrubRef, cancel} = transform
  const hiddenObjects = React.useContext(HiddenObjects)
  const pointer = useLastPointer(!hidden && !outlineOnly)
  const {
    start: startGrab,
    active: grabActive,
    cancel: cancelGrab,
  } = useModalGrab(editing)
  const poseKey = usePoseSessionKey()
  // 姿势模式期间:被摆模型的三轴手柄让位给 threeIK 操纵器(描边保留——只取
  // 模型子树,控制点不在其中,互不干扰)
  const isPosingTarget =
    !!poseKey &&
    !!target &&
    getPlacementEntryForObject(target.obj)?.key === poseKey

  useEffect(() => {
    const studio = getWorkbenchSync()
    if (!studio) return
    const sync = () => {
      const selected = studio.selection.flatMap((item) => {
        const obj = item as ISheetObject<any>
        const entry =
          obj.sheet === sheet && !hiddenObjects.has(obj.address.objectKey)
            ? getGizmoTargetEntry(obj)
            : undefined
        return entry ? [{obj, entry}] : []
      })
      const movable = selected.filter(({entry}) => entry.transformable)
      const selectedNodes = new Set(movable.map(({entry}) => entry.node))
      const roots = movable.filter(({entry}) => {
        for (let parent = entry.node.parent; parent; parent = parent.parent) {
          if (selectedNodes.has(parent)) return false
        }
        return true
      })
      setTargets((current) =>
        current.length === roots.length &&
        roots.every(
          ({obj, entry}, i) =>
            current[i]?.node === entry.node && current[i]?.obj === obj,
        )
          ? current
          : roots.map(({obj, entry}) => ({obj, node: entry.node})),
      )
      const nextOutlineNodes = selected
        .filter(({entry}) => entry.boxHighlight)
        .map(({entry}) => entry.node)
      setOutlineNodes((current) =>
        current.length === nextOutlineNodes.length &&
        current.every((node, index) => node === nextOutlineNodes[index])
          ? current
          : nextOutlineNodes,
      )
      invalidate()
    }
    sync()
    // 选中变化、登记表变化(路径驱动启用把相机注销了等)都重算附着目标
    const offRegistry = onGizmoRegistryChange(sync)
    const untapSelection = studio.onSelectionChange(sync)
    return () => {
      offRegistry()
      untapSelection()
    }
  }, [invalidate, sheet, hiddenObjects])

  const prepare = useCallback(
    (operation: Exclude<GizmoMode, 'select'>): ModalGrabStart => {
      const nodes = targets.map(({node}) => node)
      const objects = new Map(targets.map(({node, obj}) => [node, obj]))
      const settings = readSettings(canvas)
      const selection = captureSelectionTransform(nodes, settings)
      return {
        openScrub: collaboration
          ? (onInterrupted) =>
              collaboration.begin(
                Array.from(objects.values()),
                operation === 'translate' ? 'position' : operation,
                onInterrupted,
                operation === 'translate'
                  ? []
                  : selection.orbiting.map((node) => objects.get(node)!),
              )
          : undefined,
        mode: operation,
        startPos: selection.pivot,
        orientation: selection.orientation,
        exclude: nodes,
        dragging: false,
        initialPointer: pointer.current,
        capture: (scrub, _, delta) => {
          const updates = selection.apply(operation, delta)
          scrub.capture(({set}) => {
            for (const update of updates) {
              const obj = objects.get(update.node)!
              if (update.position) {
                const {x, y, z} = update.position
                set(obj.props.position, {x, y, z})
              }
              if ('rotation' in update && update.rotation) {
                const {x, y, z} = update.rotation
                set(obj.props.rotation, {x, y, z})
              }
              if ('scale' in update && update.scale) {
                const {x, y, z} = update.scale
                set(obj.props.scale, {x, y, z})
              }
            }
          })
        },
      }
    },
    [canvas, targets, pointer, collaboration],
  )

  useEffect(() => {
    if (hidden || outlineOnly || !target || poseKey || readOnly) return
    const onKey = (ev: KeyboardEvent) => {
      const operation = transformShortcut(ev, 'object')
      if (
        !operation ||
        operation === 'select' ||
        (collaboration &&
          !collaboration.supportsMode(
            targets.map(({obj}) => obj),
            operation,
          )) ||
        getPoseSession() ||
        scrubRef.current
      )
        return
      if (startGrab(prepare(operation))) {
        ev.preventDefault()
        ev.stopImmediatePropagation()
      }
    }
    return registerShortcuts('object', onKey)
  }, [
    hidden,
    outlineOnly,
    target,
    poseKey,
    readOnly,
    collaboration,
    targets,
    prepare,
    startGrab,
    scrubRef,
  ])

  // A modal preview belongs to the selection it was started with. Cancel if
  // one of those nodes goes away or its transform becomes driven.
  useEffect(() => {
    const stop = () => {
      cancelGrab()
      cancel()
    }
    if (hidden || outlineOnly || poseKey || readOnly) stop()
    for (const {node} of targets) node.addEventListener('removed', stop)
    return () => {
      for (const {node} of targets) node.removeEventListener('removed', stop)
      stop()
    }
  }, [targets, hidden, outlineOnly, poseKey, readOnly, cancel, cancelGrab])

  // 卸载兜底:对象被撤销掉(节点已不在场景里)时不挂手柄;
  // 模态抓取期间也不挂:两套拖动不撞车(抓取结束后自动回来);
  // 选择模式(W)只点选不挂手柄(Blender 的 Select 工具)
  const showControls =
    !hidden &&
    !outlineOnly &&
    !readOnly &&
    !!target &&
    !!target.node.parent &&
    !grabActive &&
    mode !== 'select' &&
    (!collaboration ||
      collaboration.supportsMode(
        targets.map(({obj}) => obj),
        mode,
      )) &&
    !isPosingTarget
  return (
    <>
      {!hidden && outlineNodes.length > 0 && (
        <SelectionOutlineHighlight
          nodes={outlineNodes}
          cameraView={outlineOnly}
        />
      )}
      {showMotionPath &&
        !collaboration &&
        !hidden &&
        !outlineOnly &&
        !readOnly &&
        !grabActive &&
        targets.length === 1 &&
        target &&
        getPlacementEntryForObject(target.obj) && (
          <MotionPath object={target.obj} node={target.node} />
        )}
      {showControls && (
        <TransformGizmo
          mode={mode}
          transform={transform}
          pointer={pointer}
          prepare={() => prepare(mode)}
          suppress={suppressSelectBriefly}
          align={(pivot) => {
            pivot.position.copy(
              selectionPivot(
                targets.map(({node}) => node),
                readSettings(canvas),
              ),
            )
            target.node.getWorldQuaternion(pivot.quaternion)
          }}
        />
      )}
    </>
  )
}

function SelectionOutlineHighlight({
  nodes,
  cameraView,
}: {
  nodes: readonly Object3D[]
  cameraView: boolean
}) {
  const invalidate = useThree((s) => s.invalidate)
  const rendererRef = useRef<SelectionOutlineRenderer | null>(null)
  useEffect(() => {
    const renderer = createSelectionOutlineRenderer(cameraView)
    rendererRef.current = renderer
    return () => {
      renderer.dispose()
      rendererRef.current = null
    }
  }, [cameraView])
  // 选中切换/卸载都要触发重画:demand 模式下不 invalidate,
  // 画面上会留着上一帧的描边残影
  useEffect(() => {
    invalidate()
    return () => invalidate()
  }, [nodes, cameraView, invalidate])
  useFrame(({gl, scene, camera, size, viewport}) => {
    rendererRef.current?.render(gl, scene, camera, nodes, size, viewport.dpr)
  }, 1.5)
  return null
}
