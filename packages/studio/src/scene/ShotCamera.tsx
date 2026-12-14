import {CAMERA_FRAME_ASPECT, type CameraFrame} from './viewportLayout'
import {
  bindCameraViewNavigation,
  type CameraNavigation,
} from './cameraViewNavigation'
import {registerCameraLens, updateCameraLens} from './cameraLens'
import type {CameraLens} from './cameraLens'
import {
  FOCAL_LENGTH_EDITOR,
  SENSOR_HEIGHT_EDITOR,
  SENSOR_WIDTH_EDITOR,
} from './CameraLensPropEditor'
import {PerspectiveCamera, useCurrentSheet} from '@dreamerbird/r3f'
import {useProjectUserEditing} from './projectUserEditing'
import {getStudioSync, types as t, val} from '@dreamerbird/core'
import type {ISheet, ISheetObject} from '@dreamerbird/core'
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type {MutableRefObject} from 'react'
import {invalidate, useFrame, useThree} from '@react-three/fiber'
import type {ThreeEvent} from '@react-three/fiber'
import {Billboard, PerspectiveCamera as ViewCamera} from '@react-three/drei'
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Euler,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector3,
} from 'three'
import type {Group, PerspectiveCamera as PerspectiveCameraImpl} from 'three'
import {translate} from '@dreamerbird/studio/i18n'
// 副作用导入:本模块在模块加载时就 translate 属性标签,必须先注册词条,
// 否则入口文件 import 顺序不保险时会把原始 key 烘焙进配置
import './i18n'
import {registerEditorOnly} from './editorOnly'
import {useMangaViewport} from './MangaViewportFrame'
import type {MangaViewportOptions, ViewportRenderMode} from './mangaViewport'
import {useSelectionGizmoTarget} from './PlacementManager'
import {
  getPathMeta,
  samplePathFrame,
  usePathExists,
  usePathHasPoints,
} from './CameraPath'
import {resolveBoundPathKey} from './pathBinding'
import {
  readFollowPathInfluence,
  resolveShotCameraPathOrientation,
  sampleShotCameraPath,
} from './followPath'
import type {ShotCameraPathValues} from './followPath'
import {getPathsRegistry, readPathEntries, usePathsList} from './pathRegistry'
import {registerShotCameraObject} from './cameraRegistry'
import {
  resolveAimTarget,
  aimTargetOptions,
  subscribeTargetRegistry,
} from './aimTargets'
import {formatSceneObjectId} from './agent/objectIds'
import {
  registerSceneSheetObject,
  unregisterSceneSheetObject,
} from './agent/runtime/objectRuntime'
import {
  notifyCameraReady,
  rejectCameraMount,
} from './agent/runtime/cameraLifecycle'

/**
 * 场景摄像机(shot camera):独立于编辑主视角的"镜头",取景画面用于
 * 镜头预览和视频导出,对标 Blender 的场景 Camera 对象。
 *
 * - theatre 对象 Shot Camera(位置/旋转/fov 可上时间轴)。朝向不再自带
 *   Target 对象:由面板上的「瞄准目标」下拉(aimTarget 属性)选目标,
 *   目标可解析时相机 lookAt 它,对齐 Blender 的 Track To 约束
 *   (约束的目标槽换成运行时登记表里的锚点/骨骼/模型/相机);
 *   解绑或目标消失时把当前朝向定格进 rotation 属性,画面不跳
 * - 运镜驱动:机位可以切到"沿路径"(相机面板的「绑定路径」下拉选一条
 *   路径,对齐 Blender 的约束跟随),由 CameraPath 的曲线与选定进度驱动,
 *   进度打关键帧 = 调运镜节奏;路径为空时回退手动,不产生异常画面
 * - 编辑器里的视锥示意:从相机原点的圆点拉 4 条线到固定距离的取景框。
 *   圆点、线条和取景框内的透明拾取面都可选中摄像机,挂三轴箭头拖动摆机位;
 *   机位被路径接管时相机箭头不出现
 *   (对齐 Blender 的约束:驱动期间物体拖不动,要挪就挪路径/进度)
 */

const FRUSTUM_COLOR = 0x6fb7ff
/** 视锥示意线的末端距离(示意用,与相机实际 far 无关;0.75 = 早期 3 的四分之一) */
const FRUSTUM_DISPLAY_LENGTH = 0.75
/** 选中高亮色:与锚点同色(Blender 式选中橙),选中时整套视锥换色 */
const FRUSTUM_HIGHLIGHT = 0xffb020
const FRUSTUM_ORIGIN_RADIUS = FRUSTUM_DISPLAY_LENGTH * 0.03
const FRUSTUM_ORIGIN_RIM = FRUSTUM_ORIGIN_RADIUS * 1.3
/** 视锥线拾取:Three 的 Line raycast 默认阈值是 1 个世界单位,近距离会
 *  把旁边的模型也罩进去。这里按点击距离缩放成约 6px 的窄带。 */
const FRUSTUM_LINE_PICK_RATIO = 0.006
const FRUSTUM_LINE_PICK_MIN = 0.004
const frustumPickOrigin = new Vector3()

/**
 * 运镜驱动属性,挂在 Shot Camera 对象上(模块级常量:
 * sheet.object 重复调用要求配置 deep-equal,函数按引用比,
 * 每次 render 新建会在热更新后炸"called twice with different config")。
 *
 * 路径绑定与进度来源由相机选择,共享进度沿用路径对象的 progress 属性。
 * 路径被删回退手动(机位定格当前,
 * 对齐 Blender 约束目标消失),不产生异常画面。
 * 朝向绑定归「瞄准目标」下拉(aimTarget 属性):选「无」或目标消失
 * = 解除朝向绑定(对齐 Blender 关掉 Track To 约束):解绑瞬间把当前
 * 朝向定格进 rotation 属性,画面不跳。
 */

/**
 * 「绑定路径」下拉的动态选项:pathKey → 显示名。选项函数由 studio 在
 * 编辑器渲染/校验时调用(不在 React 上下文里),经 dropdownSheet 拿
 * 当前 sheet 读注册表;注册表对象还没建好时退化为只有「手动」一项。
 */
let dropdownSheet: ISheet | null = null

function pathBindingOptions(): {[key: string]: string} {
  // 选项函数每次读取都会调,经 t() 取词:语言切换后面板重渲染即生效
  const options: {[key: string]: string} = {
    '': translate('pg.props.pathManual'),
  }
  if (!dropdownSheet) return options
  try {
    for (const entry of readPathEntries(getPathsRegistry(dropdownSheet))) {
      options[entry.pathKey] = entry.pathKey
    }
  } catch {
    // 注册表对象尚未创建:只有手动项
  }
  return options
}

/**
 * 运镜驱动属性,挂在 Shot Camera 对象上(模块级常量:
 * sheet.object 重复调用要求配置 deep-equal,函数按引用比,
 * 每次 render 新建会在热更新后炸"called twice with different config")。
 *
 * pathKey 是绑定的单一直径:下拉选项动态来自注册表(见
 * pathBindingOptions),选「手动」= 解绑。moveMode 是双属性时代的
 * 历史属性,隐藏保留只为兼容已持久化的状态值,不再显示也不再读写。
 *
 * label 用函数形式(() => translate(...)):studio 属性面板每次渲染
 * 都会现调(resolvePropLabel),所以语言切换后这两个标签跟着热改,
 * 不再需要刷新页面。箭头函数在模块级定义,引用稳定,满足 deep-equal。
 * moveMode 已 hidden(双属性时代遗留),不再显示,硬编码留着无碍。
 */
const shotCameraAdditionalProps = {
  sensorFit: t.stringLiteral(
    'FOV',
    () => ({
      FOV: 'FOV',
      AUTO: translate('pg.props.sensorFit.auto'),
      HORIZONTAL: translate('pg.props.sensorFit.horizontal'),
      VERTICAL: translate('pg.props.sensorFit.vertical'),
    }),
    {label: () => translate('pg.props.sensorFit'), as: 'menu'},
  ),
  focalLength: t.number(50, {
    range: [1, Infinity],
    editor: FOCAL_LENGTH_EDITOR,
    label: () => translate('pg.props.focalLength'),
  }),
  sensorWidth: t.number(36, {
    range: [1, Infinity],
    editor: SENSOR_WIDTH_EDITOR,
    label: () => translate('pg.props.sensorWidth'),
  }),
  sensorHeight: t.number(24, {
    range: [1, Infinity],
    editor: SENSOR_HEIGHT_EDITOR,
    label: () => translate('pg.props.sensorHeight'),
  }),
  // 旧「朝向绑定」开关已并入 aimTarget 下拉(选「无」= 解绑):
  // 属性隐藏保留只为兼容已持久化的状态值,不再显示也不再读写
  trackTarget: t.boolean(true, {
    label: () => translate('pg.props.trackTarget'),
    hidden: true,
  }),
  aimTarget: t.stringLiteral('', aimTargetOptions, {
    label: () => translate('pg.props.aimTarget'),
    as: 'menu',
  }),
  moveMode: t.stringLiteral(
    'manual',
    {manual: '手动', path: '路径'},
    {label: '机位驱动', hidden: true},
  ),
  pathKey: t.stringLiteral('', pathBindingOptions, {
    label: () => translate('pg.props.pathKey'),
    as: 'menu',
  }),
  pathProgressMode: t.stringLiteral(
    'shared',
    () => ({
      shared: translate('pg.followPath.sharedProgress'),
      independent: translate('pg.followPath.independentProgress'),
    }),
    {label: () => translate('pg.followPath.progressMode'), as: 'menu'},
  ),
  pathProgress: t.number(0, {
    range: [0, 1],
    nudgeMultiplier: 0.01,
    label: () => translate('pg.followPath.progress'),
  }),
  pathOffset: t.number(0, {
    range: [-1, 1],
    nudgeMultiplier: 0.01,
    label: () => translate('pg.followPath.offset'),
  }),
  pathInfluence: t.number(1, {
    range: [0, 1],
    nudgeMultiplier: 0.01,
    label: () => translate('pg.followPath.influence'),
  }),
  pathOrient: t.boolean(false, {
    label: () => translate('pg.followPath.orient'),
  }),
  pathTilt: t.boolean(true, {
    label: () => translate('pg.followPath.tilt'),
  }),
  pathRoll: t.number(0, {
    label: () => translate('pg.followPath.roll'),
  }),
}

/** 视锥线:取景框 4 段 + 从相机原点出发的侧棱 4 段 */
function makeFrustumLines(): LineSegments {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(16 * 3), 3))
  const lines = new LineSegments(
    geo,
    new LineBasicMaterial({color: FRUSTUM_COLOR, toneMapped: false}),
  )
  // 顶点按 fov/aspect 重写,包围球留给射线拾取时计算
  lines.frustumCulled = false
  // 只收紧本对象的线拾取阈值;共享 raycaster 的参数同步恢复。
  const baseRaycast = lines.raycast
  lines.raycast = (raycaster, intersects) => {
    const threshold = raycaster.params.Line.threshold
    const distance = raycaster.ray.origin.distanceTo(
      lines.getWorldPosition(frustumPickOrigin),
    )
    raycaster.params.Line.threshold = Math.max(
      FRUSTUM_LINE_PICK_MIN,
      distance * FRUSTUM_LINE_PICK_RATIO,
    )
    try {
      baseRaycast.call(lines, raycaster, intersects)
    } finally {
      raycaster.params.Line.threshold = threshold
    }
  }
  return lines
}

/** 取景框内部可点选,不绘制填充色 */
function makeFrustumPickPlane(): Mesh {
  const plane = new Mesh(
    new PlaneGeometry(1, 1),
    new MeshBasicMaterial({side: DoubleSide, visible: false}),
  )
  plane.position.z = -FRUSTUM_DISPLAY_LENGTH
  return plane
}

/**
 * "上方"指示三角(对齐 Blender 相机 gizmo):末端矩形上边中点向上
 * 一根实心三角,随视锥一起按 fov/aspect 缩放、跟相机翻滚转动,
 * 一眼看出哪边是镜头的上。单位几何:底边宽 1、高 1,底边中点在原点。
 */
function makeUpTriangle(): Mesh {
  const geo = new BufferGeometry()
  geo.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0]), 3),
  )
  const tri = new Mesh(
    geo,
    new MeshBasicMaterial({
      color: FRUSTUM_COLOR,
      side: DoubleSide,
      toneMapped: false,
    }),
  )
  tri.frustumCulled = false
  return tri
}

/** 按相机当前 fov/aspect 重写视锥顶点、拾取面尺寸和上方三角 */
function updateFrustum(
  lines: LineSegments,
  pickPlane: Mesh,
  up: Mesh,
  cam: PerspectiveCameraImpl,
) {
  const {fov, aspect} = cam
  const tan = Math.tan((fov * Math.PI) / 360)
  const h = tan * FRUSTUM_DISPLAY_LENGTH
  const w = h * aspect
  const z = -FRUSTUM_DISPLAY_LENGTH
  const corners = [
    [-w, -h, z],
    [w, -h, z],
    [w, h, z],
    [-w, h, z],
  ]
  const origin = [0, 0, 0]
  const attr = lines.geometry.getAttribute('position') as BufferAttribute
  const arr = attr.array as Float32Array
  let o = 0
  const seg = (a: number[], b: number[]) => {
    arr[o++] = a[0]
    arr[o++] = a[1]
    arr[o++] = a[2]
    arr[o++] = b[0]
    arr[o++] = b[1]
    arr[o++] = b[2]
  }
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4
    seg(corners[i], corners[next])
    seg(origin, corners[i])
  }
  attr.needsUpdate = true
  lines.geometry.boundingSphere = null
  pickPlane.scale.set(2 * w, 2 * h, 1)
  // 上方三角:宽取矩形宽的一半,高 = 宽的一半(高宽比 1:2),
  // 底边与矩形上边之间留 1/8 底宽的间距
  up.position.set(0, h + w * 0.125, z)
  up.scale.set(w, w * 0.5, 1)
}

/** 响应式读对象的某个标量属性(值没变就返回原引用,不触发重渲染) */
export function useObjPropScalar<T>(
  objRef: MutableRefObject<ISheetObject<any> | undefined>,
  prop: string,
  fallback: T,
  select?: (raw: unknown) => T,
): T {
  const [value, setValue] = useState<T>(fallback)
  useEffect(() => {
    const obj = objRef.current
    if (!obj) return
    // onValuesChange 任何值变都会来(播放中的进度属性每帧都变),
    // 值没变就返回原引用,不触发重渲染
    const update = () => {
      const raw = val(obj.props[prop])
      const next = select ? select(raw) : (raw as T)
      setValue((prev) => (prev === next ? prev : next))
    }
    update()
    return obj.onValuesChange(update)
    // objRef 由下面的 wrapper 挂载时填充,效果跑时已就绪
  }, [objRef, prop, select])
  return value
}

function isPathInfluenceEnabled(raw: unknown) {
  return readFollowPathInfluence(typeof raw === 'number' ? raw : undefined) > 0
}

export function ShotCamera({
  cameraKey,
  isActive,
  shotView,
  lockToView,
  navigationRef,
  onDrivenCameraChange,
  orbitTarget,
  frame,
  renderMode,
  mangaOptions,
  cameraObjRef,
  onCameraContextMenu,
}: {
  cameraKey: string
  isActive: boolean
  /** 镜头视角全屏中(此时非活动相机的视锥也全部隐藏) */
  shotView: boolean
  lockToView: boolean
  navigationRef: MutableRefObject<CameraNavigation | null>
  onDrivenCameraChange: (key: string | null) => void
  orbitTarget: Vector3
  frame: CameraFrame | null
  renderMode: ViewportRenderMode
  mangaOptions?: MangaViewportOptions
  cameraObjRef: MutableRefObject<ISheetObject<any> | undefined>
  /** 右键相机:弹出相机菜单 */
  onCameraContextMenu?: (x: number, y: number) => void
}) {
  const sheet = useCurrentSheet()!
  const userEditing = useProjectUserEditing(sheet.address?.projectId)
  const camRef = useRef<PerspectiveCameraImpl>(null!)
  useEffect(() => {
    const camera = camRef.current
    if (!camera) return
    return registerCameraLens(
      camera,
      () => cameraObjRef.current?.value as CameraLens | undefined,
    )
  }, [cameraObjRef])
  // 登记 three 相机对象,供锚点父级绑定的 camera: 解析
  useEffect(() => {
    registerShotCameraObject(cameraKey, camRef.current)
    return () => registerShotCameraObject(cameraKey, null)
  }, [cameraKey])
  const aimPositionRef = useRef(new Vector3())
  const frustumRoot = useRef<Group>(null!)
  const frustum = useMemo(makeFrustumLines, [])
  const frustumPickPlane = useMemo(makeFrustumPickPlane, [])
  const upTriangle = useMemo(makeUpTriangle, [])

  // Agent 运行时登记(2026-10-17,Task 10):objRef 填充即「相机
  // SheetObject 已挂载」信号,cameras.create 的 resolver 复核与
  // scene/objects 查询都读这份登记;清空/卸载时按 id + 同一对象清理,
  // 防过期 cleanup 误删新代次。editable 的 objRef 支持回调形式
  // (与 Anchors/PlacedModelCore 同款)
  const setCameraObjRef = useCallback(
    (obj: ISheetObject<any> | null) => {
      const id = formatSceneObjectId('camera', cameraKey)
      const prev = cameraObjRef.current
      cameraObjRef.current = obj ?? undefined
      if (obj) {
        registerSceneSheetObject(id, obj)
      } else {
        unregisterSceneSheetObject(id, prev)
      }
    },
    [cameraKey, cameraObjRef],
  )

  // 通知 Agent 挂载等待者(cameras.create 的 completion:mounted)。
  useLayoutEffect(() => {
    // cameraObjRef 是稳定引用;子组件(editable)的 layout
    // effect 先跑,到这里 objRef 已填好(Agent 登记也在那完成)
    notifyCameraReady(cameraKey)
  }, [sheet, cameraKey])

  // 卸载即清空 App 侧的对象引用:editable 只填不清,注册表移除相机后
  // ref 若仍指向已删除的对象,播种/再删除等逻辑会读到失效数据。
  // 同时按 id + 同一对象清 Agent 登记;挂载等待未兑现即卸载时拒绝,
  // cameras.create 的等待方不悬挂(UI 路径无 waiter,no-op)
  useEffect(
    () => () => {
      const prev = cameraObjRef.current
      cameraObjRef.current = undefined
      unregisterSceneSheetObject(formatSceneObjectId('camera', cameraKey), prev)
      rejectCameraMount(
        cameraKey,
        new Error(`相机挂载未完成即卸载: ${cameraKey}`),
      )
    },
    [cameraObjRef, cameraKey],
  )

  // 驱动锁(对齐 Blender 的约束语义):机位被路径接管期间,
  // 相机拖了也不生效,干脆不登记选中 gizmo——箭头和 G 抓取
  // 都不出现,从源头消灭"拖了没反应、数据还悄悄岔开"的假动作。
  // 空路径驱动自动回退手动,不锁
  // 「绑定路径」下拉的选项函数在面板渲染时调用(非 React 上下文),
  // 把当前 sheet 喂给模块级 pathBindingOptions
  useEffect(() => {
    dropdownSheet = sheet
  }, [sheet])
  // 绑定解析:pathKey 非空且在册 = 绑定生效
  const paths = usePathsList(sheet)
  const registeredKeys = useMemo(() => paths.map((e) => e.pathKey), [paths])
  const camPathKey = useObjPropScalar<string>(cameraObjRef, 'pathKey', '')
  const boundKey = resolveBoundPathKey(camPathKey, registeredKeys)
  // boundKey 为 null 时用 '' 探测(getObject('') 恒不存在,不创建)
  const boundPathExists = usePathExists(sheet, boundKey ?? '')
  const boundHasPoints = usePathHasPoints(sheet, boundKey ?? '')
  // getPathMeta 会顺手创建不存在的对象,只有探测到存在才取
  const boundMeta = useMemo(
    () => (boundKey && boundPathExists ? getPathMeta(sheet, boundKey) : null),
    [sheet, boundKey, boundPathExists],
  )
  const readPathSample = useCallback(
    (values: ShotCameraPathValues) => {
      if (!boundKey || !boundMeta || values.pathKey !== boundKey) return null
      return sampleShotCameraPath(
        (progress) => samplePathFrame(boundKey, progress),
        boundMeta.value.progress,
        values,
      )
    },
    [boundKey, boundMeta],
  )
  const pathInfluenceEnabled = useObjPropScalar(
    cameraObjRef,
    'pathInfluence',
    true,
    isPathInfluenceEnabled,
  )
  const camDriveLocked =
    boundKey !== null && boundHasPoints && pathInfluenceEnabled

  // 帧驱动的机位镜像:useFrame 每次把相机驱动到路径点时就同步一份到
  // 这里。看护/解绑的"定格当前机位"读它,而不是去读 THREE 相机本体
  const drivenPosRef = useRef(new Vector3())
  const drivenPosValidRef = useRef(false)
  // 换绑到另一条路径后,旧路径攒下的镜像作废,等下一次帧驱动写入——
  // 不然换绑瞬间路径被对端删掉,定格会拿上一条路径的旧机位(复审 minor)。
  // 只在换绑/绑定时作废:失效(boundKey→null)时看护紧接着就要读它定格
  useEffect(() => {
    if (boundKey !== null) drivenPosValidRef.current = false
  }, [boundKey])

  // 解绑/失效统一看护:boundKey 由有变无(下拉选「手动」、绑定路径被删)
  // → 过期 position 属性马上会被包装器重应用,相机跳回绑定前位置——
  // 先把当前驱动机位定格进 position(对齐 Blender:约束解除,物体保持
  // 当前变换),同时清掉 pathKey(失效时可能留着已删路径的死 key)。
  // 本地路径删除已在 removePathFromRegistry 的同一个 scrub 里定格+清
  // 绑定(App 的 removePath),这里检测到无需再写就直接跳过,不产生
  // 多余撤销步。空路径(没控制点)不算失效,维持绑定。
  // 定格取 drivenPosRef(帧驱动每帧镜像的驱动机位),不读 cam.position:
  // 解绑引发的 theatre 值变化可能已让包装器重应用过期属性、或组件
  // 重挂载出了新相机,此刻 cam.position 不一定是画面机位(实测竞态:
  // 同一删除两次运行一次定格一次跳变)
  const prevBoundKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const prev = prevBoundKeyRef.current
    prevBoundKeyRef.current = boundKey
    if (prev === null || boundKey !== null || userEditing.readOnly) return
    const obj = cameraObjRef.current
    const studio = getStudioSync()
    if (!obj || !studio) return
    const influence = readFollowPathInfluence(obj.value.pathInfluence)
    const frozen =
      influence > 0
        ? drivenPosValidRef.current
          ? drivenPosRef.current
          : camRef.current?.position
        : undefined
    const cur = val(obj.props.position) as
      | {x: number; y: number; z: number}
      | undefined
    const pathKey = (val(obj.props.pathKey) as string | undefined) ?? ''
    const alreadyFrozen =
      !!frozen &&
      !!cur &&
      cur.x === frozen.x &&
      cur.y === frozen.y &&
      cur.z === frozen.z
    if ((!frozen || alreadyFrozen) && pathKey === '') return
    const scrub = studio.scrub()
    scrub.capture(({set}) => {
      if (frozen && !alreadyFrozen)
        set(obj.props.position, {x: frozen.x, y: frozen.y, z: frozen.z})
      if (pathKey !== '') set(obj.props.pathKey, '')
    })
    scrub.commit()
  }, [boundKey, cameraObjRef, userEditing])

  // 朝向绑定:aimTarget 下拉选目标(对齐 Blender Track To 的目标槽)。
  // tracking = 目标存在且可解析;目标被删/选「无」→ 定格当前朝向进
  // rotation 属性,画面不跳(对齐 Blender 约束失效)
  const aimTargetId = useObjPropScalar<string>(cameraObjRef, 'aimTarget', '')
  const aimObj = aimTargetId ? resolveAimTarget(aimTargetId) : null
  const tracking = aimObj !== null
  const canvas = useThree((state) => state.gl.domElement)
  const invalidateView = useThree((state) => state.invalidate)
  const frameHeight = frame?.height
  useLayoutEffect(() => {
    if (isActive) onDrivenCameraChange(camDriveLocked ? cameraKey : null)
  }, [isActive, onDrivenCameraChange, camDriveLocked, cameraKey])
  useLayoutEffect(() => {
    const object = cameraObjRef.current
    if (!isActive || !lockToView || camDriveLocked || !object || !frameHeight)
      return
    const {navigate, dispose} = bindCameraViewNavigation({
      canvas,
      camera: camRef.current,
      object,
      sheet,
      editing: userEditing,
      target: orbitTarget,
      aim: aimObj,
      frameHeight,
      invalidate: invalidateView,
    })
    navigationRef.current = {cameraKey, navigate}
    return () => {
      if (navigationRef.current?.navigate === navigate)
        navigationRef.current = null
      dispose()
    }
  }, [
    cameraKey,
    navigationRef,
    isActive,
    lockToView,
    camDriveLocked,
    cameraObjRef,
    canvas,
    sheet,
    userEditing,
    orbitTarget,
    aimObj,
    frameHeight,
    invalidateView,
  ])
  // 目标登记表变更订阅:四条登记路径——独立锚点(registerAnchorObject)、
  // 拍摄相机(registerShotCameraObject)、骨骼锚点(registerBoneAnchors/
  // unregisterBoneAnchors)、放置实例(registerPlacedInstance/
  // unregisterPlacedInstance)——写表后都经 notifyTargetRegistryChange
  // 广播:持久态 aimTarget 指向的目标在目标挂载登记/注销的瞬间,tracking
  // (渲染期解析)立即翻正,不等到无关重渲染;目标被删同理即时触发下面
  // 的定格看护(规格§4 回退自由朝向)
  const [, bumpTargetRegistry] = useState(0)
  useEffect(
    () => subscribeTargetRegistry(() => bumpTargetRegistry((n) => n + 1)),
    [],
  )
  const prevTrackingRef = useRef<boolean | null>(null)
  useEffect(() => {
    const prev = prevTrackingRef.current
    prevTrackingRef.current = tracking
    // prev=null 是挂载首次跑(持久态恢复):rotation 本来就是对的,跳过
    if (prev !== true || tracking || userEditing.readOnly) return
    const cam = camRef.current
    const obj = cameraObjRef.current
    const studio = getStudioSync()
    if (!cam || !obj || !studio) return
    const from = readPathSample(obj.value)?.position ?? cam.position
    const m = new Matrix4().lookAt(from, aimPositionRef.current, cam.up)
    const e = new Euler().setFromRotationMatrix(m, 'XYZ')
    // 同值守卫(与解绑定格的 alreadyFrozen 同款):cameras.setAimTarget
    // 命令解除瞄准时已把朝向定格折进写 aimTarget 的同一事务,持久值==
    // 此处换算结果,原样重写会多出一个同值撤销步骤(撤销陷阱)——跳过提交
    const persisted = val(obj.props.rotation) as
      | {x: number; y: number; z: number}
      | undefined
    const sameRotation =
      !!persisted &&
      Math.abs(persisted.x - e.x) < 1e-6 &&
      Math.abs(persisted.y - e.y) < 1e-6 &&
      Math.abs(persisted.z - e.z) < 1e-6
    if (sameRotation) return
    const scrub = studio.scrub()
    scrub.capture(({set}) => set(obj.props.rotation, {x: e.x, y: e.y, z: e.z}))
    scrub.commit()
  }, [tracking, cameraObjRef, readPathSample, userEditing])

  // 选中后挂三轴移动箭头:摄像机本体可拖(机位被路径接管时
  // 相机除外,见上)。视锥有自己的选中高亮(整套变橙),不再画包围盒
  useSelectionGizmoTarget(cameraObjRef, camRef, true, {
    boxHighlight: false,
    transformable: !camDriveLocked,
  })

  const pathSampleRef = useRef<ReturnType<typeof sampleShotCameraPath>>(null)
  useFrame(() => {
    const cam = camRef.current
    const camObj = cameraObjRef.current
    if (!cam || !camObj) return
    const previous = pathSampleRef.current
    const values = camObj.value as ShotCameraPathValues
    const sample = readPathSample(values)
    pathSampleRef.current = sample
    if (sample) {
      cam.position.copy(sample.position)
      drivenPosRef.current.copy(sample.position)
      drivenPosValidRef.current = true
    } else {
      if (values.pathKey === boundKey) {
        drivenPosValidRef.current = false
      }
      if (previous && values.position) {
        const {x, y, z} = values.position
        cam.position.set(x, y, z)
      }
    }
  }, -1)

  const orientationAppliedRef = useRef(false)
  const updateOrientation = useCallback(
    (cam: PerspectiveCameraImpl) => {
      const values = cameraObjRef.current?.value
      if (!values) return false
      const aim = values.aimTarget ? resolveAimTarget(values.aimTarget) : null
      const aimPosition = aim?.getWorldPosition(aimPositionRef.current) ?? null
      const orientation = resolveShotCameraPathOrientation(
        values,
        pathSampleRef.current,
        cam.position,
        cam.up,
        aimPosition,
      )
      const previouslyApplied = orientationAppliedRef.current
      orientationAppliedRef.current = orientation !== null
      if (orientation) {
        cam.quaternion.copy(orientation)
      } else if (previouslyApplied && values.rotation) {
        const {x, y, z} = values.rotation
        cam.rotation.set(x, y, z)
      } else {
        return false
      }
      return true
    },
    [cameraObjRef],
  )

  useLayoutEffect(() => registerEditorOnly(frustumRoot.current), [])

  // 选中高亮:视锥和圆点整套换橙色,对齐锚点色与 Blender 选中惯例。
  // studio 选中变化驱动(值不变 setState 自动跳过,无关切换不重渲染);
  // demand 帧模式下换色不重画,手动 invalidate 补一帧
  const [selected, setSelected] = useState(false)
  useEffect(() => {
    const studio = getStudioSync()
    if (!studio) return
    const sync = () =>
      setSelected(
        (studio.selection as unknown[]).includes(cameraObjRef.current),
      )
    sync()
    return studio.onSelectionChange(sync)
  }, [cameraObjRef])
  const color = selected ? FRUSTUM_HIGHLIGHT : FRUSTUM_COLOR
  useEffect(() => {
    ;(frustum.material as LineBasicMaterial).color.set(color)
    ;(upTriangle.material as MeshBasicMaterial).color.set(color)
    invalidate()
  }, [color, frustum, upTriangle])

  useFrame(() => {
    const camera = camRef.current
    if (!camera) return
    camera.aspect = CAMERA_FRAME_ASPECT
    updateCameraLens(camera)
    if (!shotView) updateFrustum(frustum, frustumPickPlane, upTriangle, camera)
  })

  // 调试/自动化验证挂钩:浏览器里直接读 three 相机本体(只写活动相机的)
  useEffect(() => {
    if (isActive) (window as any).__shotCam3 = camRef.current
  }, [isActive])

  // 点视锥线 = 选中摄像机
  const select =
    (objRef: MutableRefObject<ISheetObject<any> | undefined>) =>
    (event: ThreeEvent<MouseEvent>) => {
      event.stopPropagation()
      const studio = getStudioSync()
      if (studio && objRef.current) {
        studio.setSelection([objRef.current])
      }
    }

  // 右键相机 = 选中 + 弹出相机菜单
  const contextMenu =
    (objRef: MutableRefObject<ISheetObject<any> | undefined>) =>
    (event: ThreeEvent<MouseEvent>) => {
      if (!onCameraContextMenu) return
      event.stopPropagation()
      event.nativeEvent.preventDefault()
      const studio = getStudioSync()
      if (studio && objRef.current) {
        studio.setSelection([objRef.current])
      }
      onCameraContextMenu(event.nativeEvent.clientX, event.nativeEvent.clientY)
    }

  return (
    <>
      <PerspectiveCamera
        theatreKey={cameraKey}
        objRef={setCameraObjRef}
        ref={camRef}
        manual
        position={[8, 3, 8]}
        fov={50}
        near={0.1}
        far={60}
        lookAt={updateOrientation}
        additionalProps={shotCameraAdditionalProps}
      >
        <group
          name="shot-camera-frustum"
          ref={frustumRoot}
          visible={!shotView}
          onClick={shotView ? undefined : select(cameraObjRef)}
          onContextMenu={shotView ? undefined : contextMenu(cameraObjRef)}
        >
          <primitive object={frustum} />
          <primitive object={frustumPickPlane} />
          <primitive object={upTriangle} />
          <Billboard name="shot-camera-origin">
            <mesh>
              <circleGeometry args={[FRUSTUM_ORIGIN_RADIUS, 24]} />
              <meshBasicMaterial color={color} toneMapped={false} />
            </mesh>
            <mesh>
              <ringGeometry
                args={[FRUSTUM_ORIGIN_RADIUS, FRUSTUM_ORIGIN_RIM, 24]}
              />
              <meshBasicMaterial color={0x16181c} toneMapped={false} />
            </mesh>
          </Billboard>
        </group>
      </PerspectiveCamera>
      {isActive && shotView && (
        <ShotCameraRenderer
          camRef={camRef}
          frame={frame}
          renderMode={renderMode}
          mangaOptions={mangaOptions}
        />
      )}
    </>
  )
}

function ShotCameraRenderer({
  camRef,
  frame,
  renderMode,
  mangaOptions,
}: {
  camRef: MutableRefObject<PerspectiveCameraImpl>
  frame: CameraFrame | null
  renderMode: ViewportRenderMode
  mangaOptions?: MangaViewportOptions
}) {
  const manga = useMangaViewport(renderMode, mangaOptions)
  const viewRef = useRef<PerspectiveCameraImpl>(null!)
  const invalidate = useThree((s) => s.invalidate)
  useLayoutEffect(() => {
    invalidate()
    return () => invalidate()
  }, [frame, invalidate])

  useFrame(({gl, scene, size}) => {
    const shot = camRef.current
    const view = viewRef.current
    if (!shot || !view || !size.width || !size.height) return
    const {left, top, width, height} = frame ?? {
      left: 0,
      top: 0,
      width: size.width,
      height: size.height,
    }
    // 取景框外的扩展视野只用于编辑器，避免改变导出相机的投影。
    shot.getWorldPosition(view.position)
    shot.getWorldQuaternion(view.quaternion)
    view.fov = shot.fov
    view.near = shot.near
    view.far = shot.far
    view.zoom = shot.zoom
    view.setViewOffset(width, height, -left, -top, size.width, size.height)
    if (manga.current) {
      manga.current.render(
        gl,
        scene,
        view,
        size,
        renderMode,
        mangaOptions,
        true,
      )
    } else {
      gl.render(scene, view)
    }
  }, 1)
  return <ViewCamera ref={viewRef} manual makeDefault />
}
