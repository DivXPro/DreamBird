import {
  sharedUiEditing,
  useSharedUiEditing,
} from './collaboration/sharedUiEditing'
import {sharedPathGesture} from './collaboration/sharedPathGesture'
import {clickObjectSelection} from './boxSelect'
import {registerShortcuts} from './interaction'
import {transformShortcut} from './viewportKeymap'
import {useCurrentSheet} from '@dreamerbird/r3f'
import {getWorkbenchSync, onChange, types as t, val} from '@dreamerbird/core'
import {privateAPI} from '@dreamerbird/core'
import type {ISheet, ISheetObject} from '@dreamerbird/core'
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {useProjectReadOnly, useProjectUserEditing} from './projectUserEditing'
import {useTransformScrub} from './useTransformScrub'
import {useFrame, useThree} from '@react-three/fiber'
import type {ThreeEvent} from '@react-three/fiber'
import {TransformGizmo, useLastPointer} from './TransformGizmo'
import {readSettings} from './viewportSettings'
import {pathPivot, transformPathPoint} from './pathTransform'
import type {TransformMode} from './modalTransform'
import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  Line,
  LineBasicMaterial,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three'
import type {ColorRepresentation} from 'three'
import {createPathArrows, MAX_PATH_ARROWS} from './pathArrows'
import {createPathMarkerSizer, PATH_MARKER_SIZE_PX} from './pathMarker'
import {createPathStroke} from './pathStroke'
import {screenLineRaycast} from './viewportPicking'
import {PATH_WIDTH_PX} from './pathStyle'
import {registerEditorOnly} from './editorOnly'
import {useModalGrab, type ModalGrabStart} from './modalGrab'
import type {GizmoMode} from './PlacementManager'
import {translate} from '@dreamerbird/workbench/i18n'
// 模块顶层 label 用 translate:自带副作用导入,保证词条先注册(同 ShotCamera)
import './i18n'
import {
  isSelectSuppressed,
  suppressSelectBriefly,
  useSelectionGizmoTarget,
} from './PlacementManager'
import {
  buildCurve,
  buildLinePositions,
  composePathMatrix,
  directionArrowMatrices,
  effectiveHandles,
  buildPathSampler,
  isPathClosed,
  withoutPoint,
  IDENTITY_PATH_TRANSFORM,
  parsePathPoints,
  serializePathPoints,
} from './pathModel'
import type {PathPointEntry, PathTransform, Vec3Like} from './pathModel'
import {formatSceneObjectId} from './agent/objectIds'
import {
  registerSceneSheetObject,
  unregisterSceneSheetObject,
} from './agent/runtime/objectRuntime'
import {registerPathSampler} from './agent/runtime/pathRuntime'
import {useKeepPointsPropStatic} from './useKeepPointsPropStatic'

/**
 * 运镜路径:一条可编辑的空间曲线(机位用,同一个组件将来可复用)。
 * 模型对齐 Blender 的曲线对象:
 *
 * - 路径对象 = 变换(位置/旋转/缩放)+ 曲线(points:几何底账,隐藏)
 *   + 行进(progress:0~1 行进进度,可见可打关键帧)三部分——对齐
 *   Blender:物体模式动变换(整体移动/旋转/缩放),曲线数据里除了几何
 *   还有 Path Animation(Evaluation Time),行进节奏的家是曲线
 * - 控制点是纯数据,存在 `${metaKey}` 对象的 points 文本属性里(JSON 底账,
 *   勿手改),坐标是相对路径原点的局部坐标——不是 theatre 对象,不进大纲、
 *   不上时间轴,编辑全部在视口里;世界位置 = 变换矩阵 × 局部坐标
 * - 平时(对象模式)显示路径线(实线,普通蓝色);方向箭头(沿线细线箭头,
 *   指向行进进度 0→1 的方向,Blender 曲线方向刻度的对应物)只在编辑
 *   模式出现。选中路径(点线/大纲)线变黄、路径原点出现小黄标,挂整体
 *   移动箭头、G 整体抓取(改的是路径的变换属性,点数据不动);右键路径线
 *   或按 Tab 进入编辑模式:线变亮黄、控制点圆点出现,选择工具可直接拖动，移动工具显示三轴箭头，
 *   或按 G 进入 Blender 式模态抓取:点跟随鼠标(视图平面),X/Y/Z 锁轴,
 *   左键/回车确认,右键/Esc 取消
 * - 选中的控制点显示贝塞尔手柄(小圆点+连线):按住小圆点直接拖;
 *   默认自动(平滑穿过),拖动后转手动,两手柄方向共线(Blender 的"对齐");
 *   控制点/手柄都是屏幕恒定大小的实心标记(深度测试关掉、画在最上层),
 *   对齐 Blender 的屏幕空间编辑 UI:任何缩放级别下同样清晰、同样好点
 * - 拖动/增删都是一次 scrub 提交 = 一步撤销;镜头视角下整体隐藏
 */

export const POS_PATH_KEY = 'Pos Path'

export function pathLabel(metaKey: string): string {
  return pathObjectName(metaKey)
}

/** 路径对象自己的名字(大纲里显示的那个,如 "Pos Path"):取名单键
 *  的最后一段。给"选目标"类的下拉用——选项显示对象真名,不是功能标签 */
export function pathObjectName(metaKey: string): string {
  return metaKey.split('/').pop()?.trim() || metaKey
}

/** 路径线折线的顶点缓冲容量(段数多了会自动降低每段细分,不会溢出) */
const LINE_BUFFER_VERTS = 256
/** 控制点圆点的屏幕尺寸(px,恒定不随缩放——Blender 的屏幕空间编辑标记) */
const POINT_SIZE_PX = 13
/** 手柄圆点的屏幕直径(px,同上) */
const HANDLE_SIZE_PX = 10

// ---------------------------------------------------------------------------
// 名单元数据对象(theatre)

// t.string/t.number 每次调用生成新配置对象;sheet.object 对同一个 key 的
// 重复调用要求配置 deep-equal,函数按引用比——和 PlacementManager 的
// fileConfigCache 同一个原因,配置按 metaKey 缓存成同一个引用
type PathMetaConfig = {
  points: ReturnType<typeof t.string>
  progress: ReturnType<typeof t.number>
  position: ReturnType<typeof t.compound>
  rotation: ReturnType<typeof t.compound>
  scale: ReturnType<typeof t.compound>
}
const metaConfigCache = new Map<string, PathMetaConfig>()

/**
 * 路径对象 = 变换(位置/旋转/缩放,对齐 Blender 物体模式的对象变换,
 * 可打关键帧 = 整条路径的动画)+ 曲线(points:几何底账,隐藏)
 * + 行进(progress:0~1 行进进度,对齐曲线侧的 Evaluation Time,
 * 行进节奏的家是曲线,不是跟随者)三部分。
 *
 * 控制点是相对路径原点的局部坐标;默认变换是单位阵,老场景的点
 * (原本就是世界坐标)无缝过渡。
 */
export function getPathMeta(sheet: ISheet, metaKey: string) {
  let config = metaConfigCache.get(metaKey)
  if (!config) {
    // hidden: 纯数据底账不在属性面板出现(编辑全在视口/菜单,勿手改)
    config = {
      points: t.string('[]', {label: '控制点名单(JSON)', hidden: true}),
      progress: t.number(0, {
        range: [0, 1],
        label: () => translate('pg.props.pathProgress'),
        nudgeMultiplier: 0.01,
      }),
      position: t.compound(
        {
          x: t.number(0, {dragSnapStep: 0.1}),
          y: t.number(0, {dragSnapStep: 0.1}),
          z: t.number(0, {dragSnapStep: 0.1}),
        },
        {label: () => translate('pg.props.position')},
      ),
      rotation: t.compound(
        {
          x: t.number(0, {dragSnapStep: Math.PI / 180}),
          y: t.number(0, {dragSnapStep: Math.PI / 180}),
          z: t.number(0, {dragSnapStep: Math.PI / 180}),
        },
        {label: () => translate('pg.props.rotationRadian')},
      ),
      scale: t.compound(
        {
          x: t.number(1, {dragSnapStep: 0.1}),
          y: t.number(1, {dragSnapStep: 0.1}),
          z: t.number(1, {dragSnapStep: 0.1}),
        },
        {label: () => translate('pg.props.scale')},
      ),
    }
    metaConfigCache.set(metaKey, config)
  }
  const meta = sheet.object(metaKey, config)
  // 调试/自动化验证挂钩:page 上下文拿不到 sheet.object(配置校验),
  // 名单对象从这里直接读(同 __cameraShot 的用法)
  if (typeof window !== 'undefined') {
    ;((window as any).__cameraPathMeta ??= {})[metaKey] = meta
  }
  return meta
}

/** 响应式读名单:meta 为 null(对象不存在)时按空名单算 */
export function usePathPointEntries(
  meta: ISheetObject<{points: string}> | null,
): PathPointEntry[] {
  const [raw, setRaw] = useState(() => meta?.value.points ?? '[]')
  useEffect(() => {
    setRaw(meta?.value.points ?? '[]')
    if (meta) return onChange(meta.props.points, setRaw)
  }, [meta])
  return useMemo(() => parsePathPoints(raw), [raw])
}

/**
 * 路径对象是否存在(只探测,不创建):走内部对象表——sheet.object
 * 查不存在就会顺手创建,那是"没点就不出现"要躲开的
 */
export function pathExists(sheet: ISheet, metaKey: string): boolean {
  return (privateAPI(sheet) as any).getObject(metaKey) != null
}

/** 响应式存在性:订阅内部对象表,任何途径增删对象都会触发。
 *  返回渲染期直读的实时值(state 只负责触发重渲染)——
 *  key 切换时不存在"上一 key 的过期存在性"窗口 */
export function usePathExists(sheet: ISheet, metaKey: string): boolean {
  const [, setProbe] = useState(0)
  useEffect(() => {
    setProbe((n) => n + 1)
    return onChange((privateAPI(sheet) as any).objectsP, () =>
      setProbe((n) => n + 1),
    )
  }, [sheet, metaKey])
  return pathExists(sheet, metaKey)
}

/**
 * 响应式:路径是否有控制点。对象不存在(未注册/已删除)时算没有,
 * 绝不顺手创建——创建只发生在注册表加行后的组件挂载。
 * 空路径时驱动自动回退手动(见 ShotCamera),相机仍可拖;
 * ShotCamera 用它决定要不要锁掉移动箭头
 */
export function usePathHasPoints(sheet: ISheet, metaKey: string): boolean {
  const exists = usePathExists(sheet, metaKey)
  const meta = useMemo(
    () => (exists ? getPathMeta(sheet, metaKey) : null),
    [sheet, metaKey, exists],
  )
  return usePathPointEntries(meta).length > 0
}

type RegisteredPath = {
  entries: PathPointEntry[]
  sampler: ReturnType<typeof buildPathSampler>
  matrix: Matrix4
}

const pathRegistry = new Map<string, RegisteredPath>()

/** 读路径对象当前的变换属性(默认值兜底:对象还没持久化过时也是单位阵) */
export function readPathTransform(meta: ISheetObject<any>): PathTransform {
  return {
    position: (val(meta.props.position) as Vec3Like | undefined) ?? {
      ...IDENTITY_PATH_TRANSFORM.position,
    },
    rotation: (val(meta.props.rotation) as Vec3Like | undefined) ?? {
      ...IDENTITY_PATH_TRANSFORM.rotation,
    },
    scale: (val(meta.props.scale) as Vec3Like | undefined) ?? {
      ...IDENTITY_PATH_TRANSFORM.scale,
    },
  }
}

export function samplePathFrame(metaKey: string, progress: number) {
  const reg = pathRegistry.get(metaKey)
  if (!reg || !reg.entries.length) return null
  if (reg.sampler) {
    return {...reg.sampler.sample(progress), closed: isPathClosed(reg.entries)}
  }
  const {position, tilt} = reg.entries[0]!
  return {
    position: new Vector3().copy(position).applyMatrix4(reg.matrix),
    tangent: new Vector3(),
    tilt: tilt ?? 0,
    closed: false,
  }
}

export function samplePathPoint(
  metaKey: string,
  u: number,
  out: Vector3,
): boolean {
  const frame = samplePathFrame(metaKey, u)
  if (!frame) return false
  out.copy(frame.position)
  return true
}

/** 删掉指定控制点。点不在名单里返回 false,调用方提示 */
export function deletePathPoint(
  sheet: ISheet,
  metaKey: string,
  pointKey: string,
): boolean {
  const studio = getWorkbenchSync()
  if (!studio) return false
  const meta = getPathMeta(sheet, metaKey)
  const list = parsePathPoints(meta.value.points)
  const next = withoutPoint(list, pointKey)
  if (next.length === list.length) return false
  // Shared point deletion is asynchronous. WorkbenchViewport updates the
  // selection only after changeSharedPoints receives a committed reply.
  if (sharedUiEditing(meta)) return false
  const scrub = studio.scrub()
  scrub.capture(({set}) => set(meta.props.points, serializePathPoints(next)))
  scrub.commit()
  return true
}

/** 直接读一次名单(菜单动作用;不是响应式,组件里要响应式用 usePathHasPoints) */
export function readPathPoints(
  sheet: ISheet,
  metaKey: string,
): PathPointEntry[] {
  return parsePathPoints(getPathMeta(sheet, metaKey).value.points)
}

// ---------------------------------------------------------------------------
// 场景组件

function makePathLine(
  canvas: HTMLCanvasElement,
): Line<BufferGeometry, LineBasicMaterial> {
  const geo = new BufferGeometry()
  geo.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(LINE_BUFFER_VERTS * 3), 3),
  )
  const line = new Line(
    geo,
    new LineBasicMaterial({color: 0xffffff, toneMapped: false}),
  )
  line.raycast = screenLineRaycast(canvas, 6)
  line.frustumCulled = false
  return line
}

function makeProgressMarker(): Mesh {
  return new Mesh(
    new CircleGeometry(0.5, 24),
    new MeshBasicMaterial({color: 0xffffff, toneMapped: false}),
  )
}

function makeHandleLine(): Line<BufferGeometry, LineBasicMaterial> {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(2 * 3), 3))
  const line = new Line(
    geo,
    // 编辑标记画在场景最上层(Blender 同款:编辑 UI 不被模型挡住)
    new LineBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      depthTest: false,
      transparent: true,
    }),
  )
  line.frustumCulled = false
  line.renderOrder = 19
  return line
}

/** 选中态的线色:亮黄(Blender 的选中高亮),与路径底色无关;原点标记也用这档 */
const SELECTED_LINE_COLOR = new Color(0xffcc33)
/** 编辑态的线色:比选中再亮一档的黄,一眼看出"我在编辑这条路径" */
const EDITING_LINE_COLOR = new Color(0xffcc33).lerp(new Color(0xffffff), 0.45)

/** 路径原点标记(Blender 物体原点圆点的对应物):选中路径时显示,
 *  和整体移动箭头同位置——不然箭头悬在空白处不知道是啥的 */
function makeOriginMarker(): Mesh {
  const mesh = new Mesh(
    new CircleGeometry(0.5, 4),
    new MeshBasicMaterial({color: 0xffffff, toneMapped: false}),
  )
  mesh.visible = false
  mesh.frustumCulled = false
  return mesh
}

export type PathMenuRequest = {
  metaKey: string
  x: number
  y: number
} & (
  | {target: 'path'}
  | {target: 'segment'; afterKey: string; closed: boolean}
  | {
      target: 'point'
      pointKey: string
      onMove: (event: React.MouseEvent) => void
    }
)

export function CameraPath({
  metaKey,
  color,
  hidden,
  editing,
  gizmoMode,
  selectedKey,
  onSelectPoint,
  onContextMenu,
  progressOf,
}: {
  metaKey: string
  color: ColorRepresentation
  /** true = 镜头视角:路径是调度工具,入镜没意义 */
  hidden: boolean
  /** true = 编辑模式:控制点/手柄出现,可点可拖 */
  editing: boolean
  gizmoMode: GizmoMode
  /** App 管的选中控制点(跨两条路径全局唯一) */
  selectedKey: string | null
  onSelectPoint: (key: string | null) => void
  onContextMenu: (menu: PathMenuRequest) => void
  /** 读当前进度(0~1),给进度标记用;来源是 Shot Camera 的进度属性 */
  progressOf: () => number
}) {
  const sheet = useCurrentSheet()!
  const projectEditing = useProjectUserEditing(sheet.address?.projectId)
  const meta = useMemo(() => getPathMeta(sheet, metaKey), [sheet, metaKey])
  const shared = useSharedUiEditing(meta, 'path')
  const userEditing = useMemo(() => {
    if (!shared) return projectEditing
    const canEdit = () => shared.accepts('path') && shared.ready()
    return {
      get readOnly() {
        return !canEdit()
      },
      subscribe: shared.subscribe,
      guard: () => canEdit,
      onCancel: (cancel: () => void) =>
        shared.subscribe(() => {
          if (!canEdit()) cancel()
        }),
    }
  }, [projectEditing, shared])
  const readOnly = useProjectReadOnly(userEditing)
  // 卸载即脱离:注册表移除(含撤销"添加路径")会卸载本组件;路径对象
  // 不是 editable,不自动脱离,这里兜底。removePathFromRegistry 已显式
  // 脱离过的话,探测到不存在就跳过(detachObject 对不存在的 key 只告警,
  // 但没必要刷那条警告)
  useEffect(
    () => () => {
      if (pathExists(sheet, metaKey)) sheet.detachObject(metaKey)
    },
    [sheet, metaKey],
  )
  const committedEntries = usePathPointEntries(meta)
  const [preview, setPreview] = useState<PathPointEntry[]>()
  const entries = shared && preview ? preview : committedEntries
  useKeepPointsPropStatic(meta)
  const curve = useMemo(() => buildCurve(entries), [entries])

  const canvas = useThree((s) => s.gl.domElement)
  const line = useMemo(() => makePathLine(canvas), [canvas])
  const marker = useMemo(makeProgressMarker, [])
  const handleLineL = useMemo(makeHandleLine, [])
  const handleLineR = useMemo(makeHandleLine, [])
  const arrows = useMemo(() => createPathArrows(EDITING_LINE_COLOR), [])
  const strokes = useMemo(
    () => ({
      path: createPathStroke(line, PATH_WIDTH_PX.normal),
      left: createPathStroke(handleLineL, PATH_WIDTH_PX.handle),
      right: createPathStroke(handleLineR, PATH_WIDTH_PX.handle),
      arrows: createPathStroke(arrows.line, PATH_WIDTH_PX.arrow),
    }),
    [line, handleLineL, handleLineR, arrows],
  )
  useLayoutEffect(() => {
    const detach = Object.values(strokes).map((stroke) => stroke.attach())
    return () => {
      for (const remove of detach) remove()
    }
  }, [strokes])
  const arrowAnchors = useMemo(
    () => (editing ? directionArrowMatrices(curve, MAX_PATH_ARROWS) : []),
    [curve, editing],
  )
  const originMarker = useMemo(makeOriginMarker, [])
  // 控制点/手柄的场景节点:控制点挂三轴箭头用(纯数据,不是 theatre 对象)
  const pointNodesRef = useRef(new Map<string, Mesh>())
  const handleNodesRef = useRef<{left: Mesh | null; right: Mesh | null}>({
    left: null,
    right: null,
  })
  const invalidate = useThree((s) => s.invalidate)
  const transform = useTransformScrub(userEditing, invalidate)
  const {scrubRef, cancel: cancelDrag} = transform
  // Blender 式模态抓取:G 键抓控制点 / 按住手柄圆点直接拖,共用一套
  const {
    start: startGrab,
    active: grabActive,
    cancel: cancelGrab,
  } = useModalGrab(userEditing, 'path')
  useEffect(() => {
    if (!editing || hidden || !selectedKey) cancelGrab()
  }, [editing, hidden, selectedKey, cancelGrab])

  // 路径整体变换(Blender 物体模式):线/控制点/手柄/进度标记全挂在
  // 这个分组下,组内一律用局部坐标;世界位置由分组的变换算。分组本体
  // 同时是"选中路径 → 整体移动箭头"的附着目标(箭头在路径原点)
  const pathRoot = useMemo(() => new Group(), [])

  const inverse = useMemo(() => new Matrix4(), [])
  useLayoutEffect(() => {
    const reg: RegisteredPath = {
      entries: committedEntries,
      sampler: null,
      matrix: new Matrix4(),
    }
    const apply = () => {
      const tr = readPathTransform(meta)
      pathRoot.position.copy(tr.position)
      pathRoot.rotation.set(tr.rotation.x, tr.rotation.y, tr.rotation.z)
      pathRoot.scale.copy(tr.scale)
      pathRoot.updateMatrixWorld(true)
      if (!reg.sampler || !reg.matrix.equals(pathRoot.matrix)) {
        composePathMatrix(tr, reg.matrix)
        inverse.copy(reg.matrix).invert()
        reg.sampler = buildPathSampler(committedEntries, tr)
      }
      invalidate()
    }
    apply()
    pathRegistry.set(metaKey, reg)
    const unsubscribe = meta.onValuesChange(apply)
    return () => {
      unsubscribe()
      if (pathRegistry.get(metaKey) === reg) pathRegistry.delete(metaKey)
    }
  }, [meta, metaKey, committedEntries, pathRoot, inverse, invalidate])

  // Agent 运行时登记(2026-10-17,Task 11):meta 句柄填充即登记
  // path:<key> 的 SheetObject(objectRuntime;scene/objects 查询与领域
  // 命令的解析底账),并把当前曲线的采样函数注册到 pathRuntime——
  // paths.sample 与 ShotCamera 每帧采样读同一份登记表(samplePathPoint
  // 按 metaKey 直读上面的 pathRegistry,名单/矩阵随渲染更新)。卸载只
  // 解绑自己的 pathKey:两处清理都校验同一对象/函数引用,防过期
  // cleanup 抹掉新代次的登记
  useEffect(() => {
    const id = formatSceneObjectId('path', metaKey)
    registerSceneSheetObject(id, meta)
    const unbindSampler = registerPathSampler(metaKey, (u, out) =>
      samplePathPoint(metaKey, u, out),
    )
    return () => {
      unregisterSceneSheetObject(id, meta)
      unbindSampler()
    }
  }, [metaKey, meta])

  // 路径本身可被选中(对齐 Blender:曲线是一等公民物体)——左键点线
  // 选中对应的名单对象(大纲高亮、属性面板出现),线色微微提亮
  const [isSelected, setIsSelected] = useState(false)
  useEffect(() => {
    const studio = getWorkbenchSync()
    if (!studio) return
    const sync = () =>
      setIsSelected((studio.selection as unknown[]).includes(meta))
    sync()
    return studio.onSelectionChange(sync)
  }, [meta])

  // 对象模式的整体编辑(Blender):选中路径且不在编辑模式时,路径原点
  // (pathRoot)挂整体移动箭头,SelectionGizmo 的 G 抓取/R/S 模式也跟着
  // 生效——写回的都是路径对象的变换属性,控制点局部数据不动。编辑模式
  // 下注销,和控制点箭头不撞车
  const metaRef = useRef(meta)
  const pathRootRef = useRef(pathRoot)
  // 路径有自己的选中高亮(线变亮黄),不再画包围盒
  useSelectionGizmoTarget(metaRef, pathRootRef, !editing, {
    boxHighlight: false,
  })

  useEffect(() => registerEditorOnly(line), [line])
  useEffect(() => registerEditorOnly(marker), [marker])
  useEffect(() => registerEditorOnly(handleLineL), [handleLineL])
  useEffect(() => registerEditorOnly(handleLineR), [handleLineR])
  useEffect(() => registerEditorOnly(arrows.line), [arrows])
  useEffect(() => registerEditorOnly(originMarker), [originMarker])

  // 调试/自动化验证挂钩:浏览器里直接摸线对象(射线/包围球排查用),
  // 与 __cameraPathEdit 同套;卸载自清
  useEffect(() => {
    const bag = ((window as any).__cameraPathLines ??= {})
    bag[metaKey] = {line, pathRoot}
    return () => {
      delete bag[metaKey]
    }
  }, [line, pathRoot, metaKey])

  useLayoutEffect(() => {
    const attr = line.geometry.getAttribute('position') as BufferAttribute
    const count = buildLinePositions(entries, attr.array as Float32Array)
    line.geometry.setDrawRange(0, count)
    attr.needsUpdate = true
    strokes.path.sync()
    line.geometry.boundingSphere = null
    line.visible = !hidden && count > 0
    arrows.line.visible = line.visible && editing
    invalidate()
  }, [entries, line, arrows, strokes, hidden, editing, invalidate])

  // 模式/选中态 → 颜色和可见性(普通=蓝 → 选中=黄 → 编辑=亮黄)
  useEffect(() => {
    const lineColor = editing
      ? EDITING_LINE_COLOR
      : isSelected
        ? SELECTED_LINE_COLOR
        : new Color(color)
    line.material.color.copy(lineColor)
    strokes.path.material.linewidth = editing
      ? PATH_WIDTH_PX.editing
      : isSelected
        ? PATH_WIDTH_PX.selected
        : PATH_WIDTH_PX.normal
    ;(marker.material as MeshBasicMaterial).color.set(color)
    ;(originMarker.material as MeshBasicMaterial).color.copy(
      SELECTED_LINE_COLOR,
    )
    // 原点标记只在选中(对象模式)时出现;编辑模式选中态被清空,自然不出现
    originMarker.visible = isSelected && !hidden
    invalidate()
  }, [
    editing,
    isSelected,
    color,
    hidden,
    line,
    marker,
    originMarker,
    strokes,
    invalidate,
  ])

  const selectedIdx = entries.findIndex((e) => e.key === selectedKey)
  const selectedEntry = selectedIdx >= 0 ? entries[selectedIdx] : undefined

  // 选中的点被删/撤销掉了 → 通知 App 清选中
  useEffect(() => {
    if (
      selectedKey &&
      !selectedEntry &&
      !parsePathPoints(meta.value.points).some(({key}) => key === selectedKey)
    ) {
      onSelectPoint(null)
    }
  }, [meta, selectedKey, selectedEntry, onSelectPoint])

  // 进度标记 + 手柄连线:每帧跟(进度属性可能在上时间轴播放)
  useFrame(() => {
    // 只有一个点时没有曲线也没有线,进度标记钉在那个点上充当落点标识,
    // 否则单点路径在视口里完全不可见、不可选(只能从大纲进);
    // 编辑模式下控制点圆点已在,不叠这个标记
    const showMarker =
      !hidden && (curve ? true : entries.length > 0 && !editing)
    marker.visible = showMarker
    if (showMarker && curve) {
      if (samplePathPoint(metaKey, progressOf(), marker.position))
        marker.position.applyMatrix4(inverse)
    } else if (showMarker) {
      const p = entries[0]!.position
      marker.position.set(p.x, p.y, p.z)
    }
    // 手柄连线两端直接读节点当前位置:拖拽中也严丝合缝
    const pointNode = selectedKey
      ? pointNodesRef.current.get(selectedKey)
      : undefined
    const showHandles =
      editing && !hidden && !!pointNode && !!handleNodesRef.current.left
    handleLineL.visible = !!showHandles
    handleLineR.visible = !!showHandles
    if (showHandles && pointNode) {
      const {left, right} = handleNodesRef.current
      const writeLine = (lineObj: Line, target: Mesh | null) => {
        if (!target) return
        const attr = lineObj.geometry.getAttribute(
          'position',
        ) as BufferAttribute
        const arr = attr.array as Float32Array
        arr[0] = pointNode.position.x
        arr[1] = pointNode.position.y
        arr[2] = pointNode.position.z
        arr[3] = target.position.x
        arr[4] = target.position.y
        arr[5] = target.position.z
        attr.needsUpdate = true
      }
      writeLine(handleLineL, left)
      writeLine(handleLineR, right)
      strokes.left.sync()
      strokes.right.sync()
    }
  })

  const prepareMarkers = useMemo(createPathMarkerSizer, [])
  const getView = useThree((state) => state.get)
  const resizeEditMarkers = (resize: ReturnType<typeof prepareMarkers>) => {
    for (const node of pointNodesRef.current.values()) {
      resize(node, POINT_SIZE_PX)
    }
    resize(handleNodesRef.current.left, HANDLE_SIZE_PX)
    resize(handleNodesRef.current.right, HANDLE_SIZE_PX)
  }
  // 按需渲染时，指针事件可能早于下一帧。新挂载的手柄若保留单位
  // 矩阵，会在世界原点挡住其他控制点。
  useLayoutEffect(() => {
    if (hidden || !editing) return
    const {camera, size} = getView()
    resizeEditMarkers(prepareMarkers(pathRoot, camera, size.height))
    pathRoot.updateMatrixWorld(true)
  })
  useFrame(({camera, size}) => {
    if (hidden) return
    const resize = prepareMarkers(pathRoot, camera, size.height)
    resize(marker, PATH_MARKER_SIZE_PX)
    resize(originMarker, PATH_MARKER_SIZE_PX)
    if (!editing) return
    arrows.update(
      arrowAnchors,
      pointNodesRef.current.values(),
      camera,
      size.width,
      size.height,
    )
    strokes.arrows.sync()
    resizeEditMarkers(resize)
  })

  type Side = 'left' | 'right'
  const [selectedSide, setSelectedSide] = useState<Side>()
  useEffect(() => {
    setSelectedSide(undefined)
    if (!editing || hidden || !selectedKey) cancelDrag()
  }, [editing, hidden, selectedKey, cancelDrag])
  const selectPointByKey = (key: string) => {
    setSelectedSide(undefined)
    getWorkbenchSync()?.setSelection([])
    onSelectPoint(key)
  }

  const pointer = useLastPointer(editing && !hidden)
  const handles = selectedEntry
    ? effectiveHandles(entries, selectedIdx)
    : undefined
  const prepare = useCallback(
    (
      key: string,
      mode: TransformMode,
      side?: Side,
      dragging = false,
      initialPointer: {x: number; y: number} | undefined = pointer.current,
    ): ModalGrabStart | undefined => {
      if (!editing || hidden || userEditing.readOnly || scrubRef.current) return
      const gesture = shared && sharedPathGesture(shared, meta, setPreview)
      const baseline = readPathPoints(sheet, metaKey)
      const index = baseline.findIndex((entry) => entry.key === key)
      const point = baseline[index]
      if (!point) return
      const orientation = pathRoot.getWorldQuaternion(new Quaternion())
      const matrix = pathRoot.matrixWorld.clone()
      const offset = side && effectiveHandles(baseline, index)[side]
      const pivot = pathPivot(
        matrix,
        point.position,
        offset,
        mode,
        readSettings(canvas),
      )
      return {
        openScrub: gesture?.openScrub,
        startPos: pivot,
        mode,
        orientation,
        dragging,
        initialPointer,
        exclude: [pathRoot],
        capture: (scrub, _, delta) => {
          suppressSelectBriefly()
          const updated = transformPathPoint(
            baseline,
            index,
            side,
            matrix,
            pivot,
            mode,
            delta,
          )
          if (gesture) return gesture.update(updated)
          scrub.capture(({set}) =>
            set(meta.props.points, serializePathPoints(updated)),
          )
        },
      }
    },
    [
      pointer,
      editing,
      hidden,
      userEditing,
      shared,
      scrubRef,
      sheet,
      metaKey,
      pathRoot,
      canvas,
      meta,
    ],
  )

  const movePoint = (
    key: string,
    dragging: boolean,
    initial: {x: number; y: number},
    side?: Side,
  ) => {
    const start = prepare(key, 'translate', side, dragging, initial)
    if (start) startGrab(start)
  }

  const onPointDown = (key: string) => (event: ThreeEvent<PointerEvent>) => {
    if (
      userEditing.readOnly ||
      event.button !== 0 ||
      grabActive ||
      scrubRef.current
    )
      return
    event.stopPropagation()
    selectPointByKey(key)
    if (gizmoMode === 'select')
      movePoint(key, true, {x: event.clientX, y: event.clientY})
  }

  useEffect(() => {
    if (!editing || hidden || !selectedKey || readOnly) return
    const onKey = (event: KeyboardEvent) => {
      const mode = transformShortcut(event, 'object')
      if (!mode || mode === 'select') return
      const start = prepare(selectedKey, mode, selectedSide)
      if (start && startGrab(start)) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    return registerShortcuts('path', onKey)
  }, [editing, hidden, selectedKey, selectedSide, readOnly, prepare, startGrab])

  const startHandleDrag = (side: Side) => (event: ThreeEvent<PointerEvent>) => {
    if (
      userEditing.readOnly ||
      isSelectSuppressed() ||
      event.button !== 0 ||
      !selectedEntry ||
      grabActive ||
      scrubRef.current
    )
      return
    event.stopPropagation()
    setSelectedSide(side)
    movePoint(
      selectedEntry.key,
      true,
      {x: event.clientX, y: event.clientY},
      side,
    )
  }

  // 线的拾取半径比控制点大，命中两者时优先操作控制点。
  const hitPoint = (event: ThreeEvent<MouseEvent>) => {
    for (const {object} of event.intersections) {
      for (const [key, node] of pointNodesRef.current) {
        if (object === node) return key
      }
      if (
        object === handleNodesRef.current.left ||
        object === handleNodesRef.current.right
      )
        return selectedKey
    }
    return null
  }
  const handlePathClick = (event: ThreeEvent<MouseEvent>) => {
    if (hidden || isSelectSuppressed()) return
    event.stopPropagation()
    if (!editing) {
      const studio = getWorkbenchSync()
      studio?.setSelection(
        clickObjectSelection(studio.selection, meta, event.shiftKey),
      )
      return
    }
    const key = hitPoint(event)
    if (key) selectPointByKey(key)
  }
  const handlePathContextMenu = (event: ThreeEvent<MouseEvent>) => {
    if (hidden || userEditing.readOnly || grabActive || scrubRef.current) return
    event.stopPropagation()
    event.nativeEvent.preventDefault()
    const position = {metaKey, x: event.clientX, y: event.clientY}
    if (!editing) return onContextMenu({...position, target: 'path'})
    const key = hitPoint(event)
    if (key) {
      selectPointByKey(key)
      return onContextMenu({
        ...position,
        target: 'point',
        pointKey: key,
        onMove: (e) => movePoint(key, false, {x: e.clientX, y: e.clientY}),
      })
    }
    if (!curve) return
    // 路径线的拾取半径可能覆盖多段，按射线与实际曲线的距离确定目标。
    let closest = Infinity
    let afterKey: string | undefined
    const a = new Vector3()
    const b = new Vector3()
    for (const [i, segment] of curve.curves.entries()) {
      segment.getPoint(0, a).applyMatrix4(pathRoot.matrixWorld)
      for (let step = 1; step <= 32; step++) {
        segment.getPoint(step / 32, b).applyMatrix4(pathRoot.matrixWorld)
        const distance = event.ray.distanceSqToSegment(a, b)
        if (distance < closest) {
          closest = distance
          afterKey = entries[i]?.key
        }
        a.copy(b)
      }
    }
    if (afterKey)
      onContextMenu({
        ...position,
        target: 'segment',
        afterKey,
        closed: isPathClosed(entries),
      })
  }

  return (
    <>
      {/* 路径的一切可视内容都挂在变换分组下,组内一律局部坐标;
          世界位置 = 分组的位置/旋转/缩放(路径对象的变换属性) */}
      <primitive object={pathRoot} visible={!hidden && entries.length > 0}>
        <primitive
          object={line}
          onClick={handlePathClick}
          onContextMenu={handlePathContextMenu}
        />
        {/* 进度标记;单点路径时兼任落点标识,所以也要能点/右键 */}
        <primitive
          object={marker}
          onClick={handlePathClick}
          onContextMenu={handlePathContextMenu}
        />
        <primitive object={arrows.line} />
        <primitive object={originMarker} />
        {editing &&
          !hidden &&
          entries.map((entry) => (
            <mesh
              key={entry.key}
              ref={(node: Mesh | null) => {
                if (node) {
                  pointNodesRef.current.set(entry.key, node)
                  registerEditorOnly(node)
                } else {
                  pointNodesRef.current.delete(entry.key)
                }
              }}
              position={[entry.position.x, entry.position.y, entry.position.z]}
              onPointerDown={onPointDown(entry.key)}
              onContextMenu={handlePathContextMenu}
              onClick={handlePathClick}
              renderOrder={20}
            >
              {/* 单位圆片:每帧广告牌化 + 缩放到屏幕恒定大小(见上 useFrame) */}
              <circleGeometry args={[0.5, 24]} />
              <meshBasicMaterial
                color={entry.key === selectedKey ? '#ffffff' : color}
                toneMapped={false}
                side={DoubleSide}
                depthTest={false}
                transparent
              />
            </mesh>
          ))}
        {editing && !hidden && !readOnly && selectedEntry && handles && (
          <>
            <primitive object={handleLineL} />
            <primitive object={handleLineR} />
            {(['left', 'right'] as const).map((side) => {
              const h = handles[side]
              const p = selectedEntry.position
              return (
                <mesh
                  key={side}
                  ref={(node: Mesh | null) => {
                    handleNodesRef.current[side] = node
                    if (node) registerEditorOnly(node)
                  }}
                  position={[p.x + h.x, p.y + h.y, p.z + h.z]}
                  onPointerDown={startHandleDrag(side)}
                  onClick={(event: ThreeEvent<MouseEvent>) =>
                    event.stopPropagation()
                  }
                  onContextMenu={handlePathContextMenu}
                  renderOrder={20}
                >
                  <circleGeometry args={[0.5, 24]} />
                  <meshBasicMaterial
                    color={selectedSide === side ? '#ffffff' : color}
                    toneMapped={false}
                    depthTest={false}
                    transparent
                  />
                </mesh>
              )
            })}
          </>
        )}
      </primitive>
      {editing &&
        !hidden &&
        selectedEntry &&
        gizmoMode !== 'select' &&
        !readOnly &&
        !grabActive && (
          <TransformGizmo
            interactionMode="path"
            mode={gizmoMode}
            transform={transform}
            pointer={pointer}
            suppress={suppressSelectBriefly}
            prepare={() => prepare(selectedEntry.key, gizmoMode, selectedSide)}
            align={(pivot) => {
              pathRoot.getWorldQuaternion(pivot.quaternion)
              pivot.position.copy(
                pathPivot(
                  pathRoot.matrixWorld,
                  selectedEntry.position,
                  selectedSide && handles?.[selectedSide],
                  gizmoMode,
                  readSettings(canvas),
                ),
              )
            }}
          />
        )}
    </>
  )
}
