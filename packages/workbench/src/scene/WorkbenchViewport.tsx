import type {EditableCommand} from './modeling/editable'
import {registerSharedEditors} from './collaboration/SharedInspectorContents'
import {hasBoneMapping, mappedPose} from './collaboration/boneMapping'
import {mappingProject} from './collaboration/mappingProject'
import {poseCommand} from './collaboration/projectModels'
import {getRestCoordinates} from './poseMode/poseCoordinates'
import {guardedMenu} from './interaction'
import {submitAnimationClip} from './animationStrips/sharedClip'
import {presetDocument, editPathPoints} from './collaboration/nativePath'
import {useNativePlacement} from './collaboration/nativePlacement'
import {catalogModel} from './collaboration/modelCatalog'
import {SharedPathDrawRig} from './collaboration/SharedPathDrawRig'
import {HiddenObjects, useTreeVisibility} from './outlineVisibility'
import {
  SharedPanel,
  SharedMarkers,
  SharedLabels,
} from './collaboration/sharedUiPanel'
import {
  sharedUiEditing,
  useSharedUiEditing,
} from './collaboration/sharedUiEditing'
import {LockSimple, LockSimpleOpen} from '@phosphor-icons/react'
import {flushSync} from 'react-dom'
import {isMouseWheel, type CameraNavigation} from './cameraViewNavigation'
import {installStudioStyles} from './styles/theme'
import {editable as e, SheetProvider} from '@dreamerbird/r3f'
import {
  Grid,
  Line,
  OrbitControls,
  GizmoHelper,
  GizmoViewport,
  PerspectiveCamera,
} from '@react-three/drei'
import {getWorkbenchSync, onChange, val} from '@dreamerbird/core'
import {readSceneOutline} from './sceneOutline'
import {
  getProjectUserEditing,
  revealAdditionalSequenceRows,
  pruneObjectFromOutlineCollections,
} from '../runtime'
import {privateAPI} from '@dreamerbird/core'
import getDeep from './getDeep'
import {usePrism, useVal} from '@dreamerbird/react'
import type {IProject, ISheet, ISheetObject} from '@dreamerbird/core'
import React, {
  Suspense,
  use,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type {MutableRefObject} from 'react'
import {registerBoneMaskView} from './animationStrips/BoneMaskOverlay'
import {Canvas, events, useStore, useThree, useFrame} from '@react-three/fiber'
import {viewportHits, visibleInViewport} from './viewportPicking'
import {readSettings, patchSettings} from './viewportSettings'
import {getPathStroke} from './pathStroke'
import {
  getLanguage,
  I18nContext,
  I18nProvider,
  onLanguageChange,
  useT,
} from '@dreamerbird/workbench/i18n'
import {setWorkbenchLocale} from './i18n'
import type {ThreeEvent} from '@react-three/fiber'
import {useGLTF} from '@react-three/drei'
import {
  addAnimationTrack,
  createId,
  appendAnimationStrip,
} from './animationStrips/storage'
import {resolveAnimationDuration} from './animationStrips/assetDuration'
import {selectAnimationStrip} from './animationStrips/stripSelection'
import {animationStripErrorMessage} from './animationStrips/AnimationStripProperties'
import {parseAnimationTracks} from './animationStrips/model'
import {registerCharacterPathEditor} from './characterPaths/CharacterPathEditor'
import {registerCameraLensPropEditors} from './CameraLensPropEditor'
import {
  Box3,
  Color,
  LinearSRGBColorSpace,
  MOUSE,
  MathUtils,
  Matrix4,
  PMREMGenerator,
  Raycaster,
  Spherical,
  Vector2,
  Vector3,
} from 'three'
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js'
import type {Group, Mesh, Object3D} from 'three'
import {
  PlacementRig,
  PlacedModels,
  SelectionGizmo,
  deletePlacement,
  getGizmoTargets,
  getPlacementEntryForObject,
  getPlacementInstanceForObject,
  isSelectSuppressed,
  readPlacementEntries,
  useGizmoMode,
  usePlacementController,
  getPlacementSurfaces,
  usePlacementSurface,
  useSelectionGizmoTarget,
} from './PlacementManager'
import {
  bindBoxSelect,
  clickObjectSelection,
  mergeObjectSelection,
  type BoxSelectMode,
  type BoxSelectRect,
} from './boxSelect'
import {featurePickBox, selectObjectsInBox} from './boxSelectPicking'
import {CanvasContextMenu} from './contextMenu'
import {registerEditorOnly} from './editorOnly'
import {
  buildAnchorMenuItems,
  buildCameraMenuItems,
  buildObjectMenuItems,
  buildPathMenuItems,
} from './menuModel'
import {GestureDialog} from './modeling/GestureDialog'
import {ModelingRuntime} from './modeling/runtime'
import {
  useSolidTools,
  solidShortcut,
  type SolidTools,
} from './modeling/useSolidTools'
import {
  modelingService,
  type ModelingServiceOptions,
} from './modeling/agentService'
import {ModelingContext} from './modeling/placement'
import {box, initialSize, type Solid} from './modeling/document'
import {FreeModel} from './modeling/FreeModel'
import {Sketch} from './modeling/Sketch'
import {ViewportOperators} from './modeling/ViewportOperators'
import {PrimitiveCreation} from './modeling/PrimitiveCreation'
import type {PrimitiveKind as ModelingPrimitiveKind} from './modeling/primitiveModel'
import {ViewportCursor, CursorMarker} from './ViewportCursor'
import {grabInProgress} from './modalGrab'
import {useCanvasMenus} from './useCanvasMenus'
import {
  beginInteraction,
  registerOperator,
  registerShortcuts,
  setInteractionContext,
  getInteractionSnapshot,
} from './interaction'
import {
  FREE_ROAM_DEFAULT_SPEED,
  requestFreeRoamPointerLock,
  startDirectorFreeRoam,
  type DirectorFreeRoamSession,
} from './directorFreeRoam'
import {viewportChord} from './viewportKeymap'
import type {PlacementOrigin} from './modeling/ground'
import {TopToolbar} from './TopToolbar'
import {ModelDialog} from './ui/dialog'
import {Button, Input} from './ui/controls'
import {Select, SelectItem} from './ui/select'
import {MangaViewportFrame} from './MangaViewportFrame'
import {mangaViewportDefaults} from './mangaViewport'
import {Anchors} from './Anchors'
import {collectAnchorChildResets, setAimOptionsSheet} from './aimTargets'
import {
  addAnchorToRegistry,
  nextAnchorKey,
  removeAnchor,
  useAnchorsList,
} from './anchorsRegistry'
import type {AnchorSeed} from './anchorsRegistry'
import {useViewportLayout, type GizmoLayout} from './viewportLayout'
import {bindUndoShortcuts, isInsideStudioUi} from './undoShortcuts'
import {AssetLibraryPanel} from './assetLibrary/AssetLibraryPanel'
import {ModelPickerSlot} from './assetLibrary/ModelPickerSlot'
import {getLibrary, useLibraryEntries} from './assetLibrary/library'
import {ShotCamera} from './ShotCamera'
import {
  addCameraToRegistry,
  cameraDisplayName,
  getCamerasRegistry,
  getShotCameraObjects,
  nextCameraEntry,
  readCameraEntries,
  removeCamera,
  resolveActiveCamera,
  useCamerasList,
} from './cameraRegistry'
import type {CameraEntry, CameraSeed} from './cameraRegistry'
import type {PathMenuRequest} from './CameraPath'
import {PATH_COLOR} from './pathStyle'
import type {GizmoMode} from './PlacementManager'
import type {PrimitiveKind} from './primitives'
import {
  CameraPath,
  deletePathPoint,
  getPathMeta,
  pathExists,
  POS_PATH_KEY,
  readPathPoints,
  readPathTransform,
  usePathExists,
} from './CameraPath'
import {
  readPathEntries,
  getPathsRegistry,
  removePathFromRegistry,
  usePathsList,
} from './pathRegistry'
import type {BoundCameraReset} from './pathRegistry'
import {resolveBoundPathKey} from './pathBinding'
import {
  addPathPointDomain,
  insertPathPointDomain,
  setPathClosedDomain,
  createPath,
  createPresetPath,
  deletePathDomain,
  sampleCameraPositionOnPath,
} from './agent/pathCommands'
import {formatSceneObjectId} from './agent/objectIds'
import {AgentApiError} from './agent/errors'
import {getSceneSheetObject} from './agent/runtime/objectRuntime'
import type {SceneObjectKind} from './agent/types'
import {bindStudioSceneHandlers} from './agent/api'
import type {ViewRenderingState} from './agent/commands/viewRendering'
import type {AgentSceneRuntimeHandlers} from './agent/runtime'
import {registerDirectorView} from './agent/runtime/directorView'
import type {DirectorViewController} from './agent/runtime/directorView'
import {PathInspector} from './PathInspector'
import {PathDrawRig} from './PathDrawRig'
import {composePathMatrix} from './pathModel'
import type {PathPreset} from './pathPresets'
import {PathPresetDropRig} from './PathPresetDropRig'
import {downloadExportBlob} from './videoExport/sinks'
import type {PrevisExportHandle} from './videoExport/previsExporter'
import {
  registerExportRenderContext,
  type FrameloopMode,
} from './videoExport/exportRenderContext'
import type {PerspectiveCamera as PerspectiveCameraImpl} from 'three'
import {
  createSceneExportController,
  registerSceneExportController,
} from './agent/runtime/exportRuntime'
import type {AnimationEntry, ModelEntry, PoseEntry} from './assetLibrary/types'
import {rigIdOf, collectBoneNames} from './assetLibrary/rig'
import {
  cameraOutlineMenuExtensionId,
  cameraOutlineObjectMenu,
  setCameraOutlineMenuCtx,
} from './outlineObjectMenu'
import {
  createHostFlows,
  setDropPointContext,
  setHostFlowsHandle,
  setPlacingSnapshot,
} from './hostFlows'
import type {WorkbenchFlows, HostFlowDeps} from './hostFlows'
import {importModelFile} from './assetLibrary/importModelFile'
import {resolveControlSpec} from './poseMode/controlSpec'
import type {WorkbenchViewportProps} from './config'
import {getUiConfig} from './uiConfig'
import {
  createFirstScreenGate,
  getFirstScreenGate,
  installFirstScreenGate,
  resetFirstScreenGate,
} from './firstScreenGate'
import {
  enterPoseSession,
  getPoseSession,
  getPoseTools,
  useFullbodyAvailable,
  isModelDoubleClick,
  poseHitTest,
  requestPoseCancel,
  requestPoseExit,
  usePoseSessionKey,
} from './poseMode/poseSession'
import {
  getPoseKeyframeCount,
  poseKeyEdit,
  readPoseAdjustment,
  setPoseValue,
  writePoseKeyframe,
  clearPoseValue,
} from './poseMode/poseTrack'
import {capturePose} from './assetLibrary/pose'
import {savePoseFromInstance} from './poseMode/savePose'
import {resolvePlacementPreset} from './placementPoseProps'
import {
  parsePoseValue,
  serializeCustomPose,
  serializeLibPose,
} from './poseMode/poseValue'
import {isPoseExitGuardedTarget} from './poseMode/poseExitGuard'
import {poseStatusText} from './poseStatusText'

/** 首屏闸门里场景内置模型(scene.glb)的登记 key */
const SCENE_MODEL_GATE_KEY = 'scene-glb'

/**
 * 加载探针:Suspense 未解决时子树不挂载,mount effect 触发即
 * 「这个资源落定了」,上报首屏闸门(firstScreenGate 机制)
 */
function InitialLoadProbe({
  gateKey,
  children,
}: {
  gateKey: string
  children: React.ReactNode
}) {
  useEffect(() => {
    getFirstScreenGate().settle(gateKey)
  }, [gateKey])
  return <>{children}</>
}

function SceneSheet({
  sheet,
  hidden,
  children,
}: {
  sheet: ISheet
  hidden: ReadonlySet<string>
  children: React.ReactNode
}) {
  return (
    <SheetProvider sheet={sheet}>
      <HiddenObjects.Provider value={hidden}>{children}</HiddenObjects.Provider>
    </SheetProvider>
  )
}

let demoModelUrl: Promise<string> | undefined

function Model({
  selectLocked,
  dracoDecoderPath,
}: {
  selectLocked?: boolean
  dracoDecoderPath?: string
}) {
  const hidden = useContext(HiddenObjects)
  demoModelUrl ??= import('./demoModelUrl').then((module) => module.default)
  const url = use(demoModelUrl)
  const {nodes} = useGLTF(url, dracoDecoderPath) as any
  const thingyObjRef = useRef<ISheetObject<any> | undefined>(undefined)
  // 登记为放置落点表面:放置 FBX 时射线检测只打这里和已放置的模型
  const surfaceRef = useRef<Object3D>(null!)
  usePlacementSurface(surfaceRef)
  // 登记为选中 gizmo 的附着目标:选中 Thingy 后挂三轴移动箭头
  const thingyGroupRef = useRef<Object3D>(null!)
  useSelectionGizmoTarget(thingyObjRef, thingyGroupRef)
  // 两个碎片子网格同样登记:大纲里单独选中它们时也有箭头、可按 G
  // (视口点碎片会冒泡选中整个 Thingy,单独选只能走大纲,和 Blender 一致)
  const debris1ObjRef = useRef<ISheetObject<any> | undefined>(undefined)
  const debris1Ref = useRef<Mesh>(null!)
  useSelectionGizmoTarget(debris1ObjRef, debris1Ref)
  const debris2ObjRef = useRef<ISheetObject<any> | undefined>(undefined)
  const debris2Ref = useRef<Mesh>(null!)
  useSelectionGizmoTarget(debris2ObjRef, debris2Ref)

  // 主画面点选:r3f 对网格做射线检测,点击任意子网格会冒泡到分组。
  // 拖拽转视角后松手不算点击(r3f 的 delta 判定),两者不冲突。
  const selectThingy = (event: ThreeEvent<MouseEvent>) => {
    // 放置模式下点击是确认落点:不选中,也不拦截事件,让它落到
    // PlacementRig 的地面网格上完成确认;点 gizmo 箭头穿透过来的误点也吞掉
    if (selectLocked || isSelectSuppressed()) return
    // 姿势会话中点击其他对象不响应(规格:不抢选中)——被摆模型的选中不动
    if (getPoseSession()) return
    event.stopPropagation()
    const studio = getWorkbenchSync()
    if (studio && thingyObjRef.current) {
      studio.setSelection(
        clickObjectSelection(
          studio.selection,
          thingyObjRef.current,
          event.shiftKey,
        ),
      )
    }
  }

  // scene.glb 里 planet.001 是不带几何体的空分组节点,
  // 真正有几何体的是 planet.002 / planet.003 两个子节点。
  // 因此 Thingy 挂在分组上(e.group),拖动它即拖动整个模型。
  return (
    <group
      ref={surfaceRef}
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, -7, 0]}
      scale={7}
    >
      <e.group
        ref={thingyGroupRef}
        theatreKey="Thingy"
        visible={!hidden.has('Thingy')}
        objRef={thingyObjRef}
        onClick={selectThingy}
        rotation={[Math.PI / 13.5, -Math.PI / 5.8, Math.PI / 5.6]}
      >
        <e.mesh
          theatreKey="Thingy / Debris 2"
          visible={!hidden.has('Thingy / Debris 2')}
          objRef={debris2ObjRef}
          ref={debris2Ref}
          receiveShadow
          castShadow
          geometry={nodes.planet002.geometry}
          material={nodes.planet002.material}
        />
        <e.mesh
          theatreKey="Thingy / Debris 1"
          visible={!hidden.has('Thingy / Debris 1')}
          objRef={debris1ObjRef}
          ref={debris1Ref}
          geometry={nodes.planet003.geometry}
          material={nodes.planet003.material}
        />
      </e.group>
    </group>
  )
}

const DIRECTOR_HOME_CAMERA_POSITION: [number, number, number] = [0, 1.7, 4.5]
const DIRECTOR_HOME_TARGET_POSITION: [number, number, number] = [0, 0.9, 0]

function directorViewSeed(project: IProject) {
  const pointer = privateAPI(project)?.pointers.historic
  const historic = pointer ? val(pointer) : undefined
  const overrides = getDeep(historic, [
    'sheetsById',
    'Scene',
    'staticOverrides',
    'byObject',
  ])
  const readPosition = (
    key: string,
    fallback: [number, number, number],
  ): [number, number, number] => {
    const position = getDeep(overrides, [key, 'position'])
    return (['x', 'y', 'z'] as const).map((axis, index) => {
      const value = getDeep(position, [axis])
      return typeof value === 'number' && Number.isFinite(value)
        ? value
        : fallback[index]
    }) as [number, number, number]
  }
  return {
    position: readPosition('Camera / Camera', DIRECTOR_HOME_CAMERA_POSITION),
    target: new Vector3(
      ...readPosition('Camera / Target', DIRECTOR_HOME_TARGET_POSITION),
    ),
  }
}

export function MainOrbitControls({
  camera,
  target,
  enabled,
  selectionBounds,
  roamActive,
  roamSpeed,
  onRoamSpeedChange,
  onRoamExit,
}: {
  camera: PerspectiveCameraImpl
  target: Vector3
  enabled: boolean
  selectionBounds?: () => Box3 | undefined
  roamActive: boolean
  roamSpeed: number
  onRoamSpeedChange: (speed: number) => void
  onRoamExit: () => void
}) {
  const [controls, setControls] = useState<React.ComponentRef<
    typeof OrbitControls
  > | null>(null)
  const orbitEnabled = enabled && !roamActive
  const roamSessionRef = useRef<DirectorFreeRoamSession | null>(null)
  const roamSpeedRef = useRef(roamSpeed)
  roamSpeedRef.current = roamSpeed

  // Ctrl/Cmd 按住期间把中键从"旋转"临时切换为"缩放"(Blender 的 Ctrl+中键);
  // OrbitControls 只内置了"旋转+修饰键→平移",不支持修饰键切缩放,所以自己换
  useLayoutEffect(() => {
    if (!controls || !orbitEnabled) return
    const toDolly = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') {
        controls.mouseButtons.MIDDLE = MOUSE.DOLLY
      }
    }
    const toRotate = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') {
        controls.mouseButtons.MIDDLE = MOUSE.ROTATE
      }
    }
    // 窗口失焦时复位,避免 Ctrl 在窗外松开导致中键一直停在缩放
    const reset = () => {
      controls.mouseButtons.MIDDLE = MOUSE.ROTATE
    }
    const offDolly = registerShortcuts('viewport', toDolly)
    window.addEventListener('keyup', toRotate)
    window.addEventListener('blur', reset)
    return () => {
      offDolly()
      window.removeEventListener('keyup', toRotate)
      window.removeEventListener('blur', reset)
    }
  }, [controls, orbitEnabled])

  // 触控板手势对齐 Blender:双指滑动=旋转视角,捏合=缩放,鼠标滚轮保持缩放。
  // 浏览器里三者都是 wheel 事件,区分方式:
  //   捏合     —— 事件带 ctrlKey(macOS 的 Chrome/Safari 都这么报),放行给 OrbitControls 缩放
  //   鼠标滚轮 —— delta 是大的整数值(Chrome 约 ±100 的倍数,Firefox 用行距模式),放行缩放
  //   双指滑动 —— 小而密的像素 delta(常带小数),拦下来自己转成旋转。
  // 启发式不是 100% 可靠:触控板快速甩动偶尔会被当成滚轮(变成缩放),可接受。
  useLayoutEffect(() => {
    const element = controls?.domElement
    if (!controls || !orbitEnabled || !element) return
    const spherical = new Spherical()
    const offset = new Vector3()
    const panOffset = new Vector3()
    const EPS = 0.000001

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || isMouseWheel(e)) return
      e.preventDefault()
      e.stopImmediatePropagation()

      // Shift+双指滑动 = 平移(Blender 的 Shift+中键):相机和瞄准点一起移,
      // 换算与 OrbitControls 内部的 panLeft/panUp 一致,但方向取反——
      // Blender 是"视角跟着鼠标方向走",OrbitControls 默认是"内容跟着鼠标走"
      if (e.shiftKey) {
        if (controls.enablePan === false) return
        offset.copy(camera.position).sub(controls.target)
        const targetDistance =
          offset.length() * Math.tan(((camera.fov / 2) * Math.PI) / 180)
        const panX = (2 * e.deltaX * targetDistance) / element.clientHeight
        const panY = (2 * e.deltaY * targetDistance) / element.clientHeight
        panOffset
          .setFromMatrixColumn(camera.matrix, 0)
          .multiplyScalar(panX)
          .add(
            offset.setFromMatrixColumn(camera.matrix, 1).multiplyScalar(-panY),
          )
        if (panOffset.lengthSq() < EPS) return

        camera.position.add(panOffset)
        controls.target.add(panOffset)
        controls.update()
        return
      }

      if (controls.enableRotate === false) return

      // 与 OrbitControls 内部 rotateLeft/rotateUp 相同的换算(都除以高度)
      const rotateSpeed = controls.rotateSpeed ?? 1
      const theta =
        ((2 * Math.PI * e.deltaX) / element.clientHeight) * rotateSpeed
      const phi =
        ((2 * Math.PI * e.deltaY) / element.clientHeight) * rotateSpeed

      offset.copy(controls.object.position).sub(controls.target)
      spherical.setFromVector3(offset)
      spherical.theta -= theta
      spherical.phi -= phi
      spherical.phi = Math.max(
        controls.minPolarAngle + EPS,
        Math.min(controls.maxPolarAngle - EPS, spherical.phi),
      )
      offset.setFromSpherical(spherical).add(controls.target)

      if (offset.distanceToSquared(controls.object.position) < EPS) return

      controls.object.position.copy(offset)
      controls.update()
    }

    // capture + stopImmediatePropagation:抢在 OrbitControls 自己的 wheel 监听之前拦下
    element.addEventListener('wheel', onWheel, {passive: false, capture: true})
    return () => element.removeEventListener('wheel', onWheel, {capture: true})
  }, [camera, controls, orbitEnabled])

  const invalidate = useThree((state) => state.invalidate)
  const canvas = useThree((state) => state.gl.domElement)
  useEffect(() => {
    if (!controls || !orbitEnabled || !selectionBounds) return
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || grabInProgress()) return
      const chord = viewportChord(event)
      if (chord !== 'Period' && chord !== 'NumpadDecimal') return
      const bounds = selectionBounds()
      if (!bounds || bounds.isEmpty()) return
      const center = bounds.getCenter(new Vector3())
      const radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 0.1)
      const angle = Math.min(
        (camera.fov * Math.PI) / 180,
        2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect),
      )
      const distance = Math.max(
        controls.minDistance,
        (radius / Math.sin(angle / 2)) * 1.2,
      )
      const direction = camera.position.clone().sub(controls.target)
      if (direction.lengthSq() < 1e-10) direction.set(0, 0, 1)
      camera.position.copy(center).add(direction.setLength(distance))
      controls.target.copy(center)
      controls.update()
      invalidate()
      event.preventDefault()
    }
    return registerShortcuts('viewport', onKey)
  }, [controls, orbitEnabled, selectionBounds, camera, invalidate])

  useLayoutEffect(() => {
    if (!controls || !enabled || !roamActive || !canvas) return
    const session = startDirectorFreeRoam({
      camera,
      canvas,
      controls,
      getSpeed: () => roamSpeedRef.current,
      onSpeedChange: onRoamSpeedChange,
      onExit: onRoamExit,
      invalidate,
    })
    roamSessionRef.current = session
    invalidate()
    return () => {
      session.stop()
      if (roamSessionRef.current === session) roamSessionRef.current = null
    }
  }, [
    camera,
    canvas,
    controls,
    enabled,
    invalidate,
    onRoamExit,
    onRoamSpeedChange,
    roamActive,
  ])

  useFrame((_, delta) => {
    if (!roamSessionRef.current?.step(delta)) return
    invalidate()
  })

  useLayoutEffect(() => {
    if (!controls) return
    const spherical = new Spherical()
    const offset = new Vector3()
    const panOffset = new Vector3()
    const homeCamera = new Vector3()
    const EPS = 0.000001

    const controller: DirectorViewController = {
      orbit({deltaTheta, deltaPhi}) {
        offset.copy(controls.object.position).sub(controls.target)
        spherical.setFromVector3(offset)
        spherical.theta += deltaTheta
        spherical.phi += deltaPhi
        spherical.phi = Math.max(
          controls.minPolarAngle + EPS,
          Math.min(controls.maxPolarAngle - EPS, spherical.phi),
        )
        offset.setFromSpherical(spherical).add(controls.target)
        if (offset.distanceToSquared(controls.object.position) < EPS) return
        controls.object.position.copy(offset)
        controls.update()
        invalidate()
      },
      pan({deltaX, deltaY}) {
        const camera = controls.object
        panOffset
          .setFromMatrixColumn(camera.matrix, 0)
          .multiplyScalar(deltaX)
          .add(
            offset.setFromMatrixColumn(camera.matrix, 1).multiplyScalar(deltaY),
          )
        if (panOffset.lengthSq() < EPS) return
        camera.position.add(panOffset)
        controls.target.add(panOffset)
        controls.update()
        invalidate()
      },
      dolly({delta}) {
        offset.copy(controls.object.position).sub(controls.target)
        const length = offset.length()
        // 正值 = 靠近瞄准点;不小于轨道最小距离(兜底 0.01 防与瞄准点重合)
        const next = Math.max(controls.minDistance || 0.01, length - delta)
        if (Math.abs(next - length) < EPS) return
        controls.object.position.copy(
          offset.setLength(next).add(controls.target),
        )
        controls.update()
        invalidate()
      },
      reset() {
        const camera = controls.object
        const atRest =
          camera.position.distanceToSquared(
            homeCamera.set(...DIRECTOR_HOME_CAMERA_POSITION),
          ) < EPS &&
          controls.target.distanceToSquared(
            offset.set(...DIRECTOR_HOME_TARGET_POSITION),
          ) < EPS
        if (atRest) return
        camera.position.set(...DIRECTOR_HOME_CAMERA_POSITION)
        controls.target.set(...DIRECTOR_HOME_TARGET_POSITION)
        controls.update()
        invalidate()
      },
    }
    return registerDirectorView(controller)
  }, [controls, invalidate])

  return (
    <OrbitControls
      ref={setControls}
      camera={camera}
      target={target}
      makeDefault // 让 GizmoHelper 能读到 controls.target 并在吸附动画后复位 camera.up
      enabled={orbitEnabled}
      enableDamping={false}
      minDistance={0.1}
      zoomSpeed={0.5} // 默认 1 每步缩放 5%,调低一档,滚轮/捏合/Ctrl+中键共用
      // 平移方向对齐 Blender("视角跟着鼠标走"),与 OrbitControls 默认相反;
      // panSpeed 取负即方向反转、速度不变,Shift+中键拖动走这里
      panSpeed={-1}
      // 旋转同理取反对齐 Blender;触控板 wheel 旋转的公式里直接引用
      // controls.rotateSpeed,两条路径一起翻
      rotateSpeed={-1}
      mouseButtons={{
        LEFT: -1 as MOUSE, // 左键留给点选,不驱动视角
        MIDDLE: MOUSE.ROTATE, // 中键旋转(Shift+中键平移由内置修饰键逻辑提供)
        RIGHT: -1 as MOUSE, // 右键不驱动视角
      }}
    />
  )
}

const viewportEvents: typeof events = (store) => ({
  ...events(store),
  filter: viewportHits,
})

type PickViewport = AgentSceneRuntimeHandlers['viewportHits']
function BoxSelectController({
  pickRef,
  enabled,
  solid,
  multi,
  onRectChange,
  onSelect,
}: {
  pickRef: MutableRefObject<PickViewport | null>
  enabled: boolean
  solid?: SolidTools['faces']
  multi?: boolean
  onRectChange: (rect: BoxSelectRect | null) => void
  onSelect: (hits: ISheetObject<any>[], mode: BoxSelectMode) => void
}) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  useLayoutEffect(() => {
    if (!enabled) return
    const canvas = gl.domElement
    let solidMode = solid?.read()?.mode
    const pointHits = (roots: Object3D[], x: number, y: number) => {
      const ray = new Raycaster()
      ray.layers.mask = camera.layers.mask
      ray.setFromCamera(new Vector2(2 * x - 1, 1 - 2 * y), camera)
      return viewportHits(ray.intersectObjects(roots, true)).filter(
        ({object, face}) => {
          const material = (object as Mesh).material
          const visible = Array.isArray(material)
            ? material[face?.materialIndex ?? 0]?.visible
            : material?.visible
          return visible !== false || !!getPathStroke(object)
        },
      )
    }
    pickRef.current = (area) => {
      if (solidMode || grabInProgress())
        throw new AgentApiError('INVALID_STATE', '请退出编辑或变换后拾取对象')
      const targets = getGizmoTargets()
      const {width, height} = canvas.getBoundingClientRect()
      if (!width || !height)
        throw new AgentApiError('INVALID_STATE', '视口尺寸无效')
      scene.updateMatrixWorld()
      camera.updateWorldMatrix(true, false)
      if ('width' in area)
        return selectObjectsInBox(targets, scene, camera, gl, {
          left: area.x * width,
          top: area.y * height,
          width: area.width * width,
          height: area.height * height,
        })
      const roots = new Map(targets.map(([obj, node]) => [node, obj]))
      const objects = new Set<ISheetObject<any>>()
      for (const {object} of pointHits([...roots.keys()], area.x, area.y)) {
        for (let p: Object3D | null = object; p; p = p.parent) {
          const owner = roots.get(p)
          if (owner) {
            objects.add(owner)
            break
          }
        }
      }
      return [...objects]
    }
    const click = (event: MouseEvent) => {
      const extend =
        event.altKey && solidMode === 'edge'
          ? event.ctrlKey
            ? 'ring'
            : 'loop'
          : undefined
      if (event.button !== 0 || !solid || !solidMode) return
      // Consume misses too. R3F would otherwise change the active object.
      event.stopImmediatePropagation()
      if (
        event.defaultPrevented ||
        (event.ctrlKey && !extend) ||
        event.metaKey ||
        (event.altKey && !extend) ||
        isSelectSuppressed()
      )
        return
      const bounds = canvas.getBoundingClientRect()
      const {rect, radius} = featurePickBox(
        event.clientX - bounds.left,
        event.clientY - bounds.top,
        solidMode === 'face',
      )
      if (
        solidMode !== 'face' &&
        solid.pick(
          gl,
          scene,
          camera,
          rect,
          event.shiftKey ? 'toggle' : 'replace',
          radius,
          extend,
        )
      )
        return
      // Preserve the exact surface hit for face tools and the nearest edge
      // or vertex fallback when the pointer is outside the pick radius.
      if (!bounds.width || !bounds.height) return
      const [hit] = pointHits(
        getGizmoTargets().map(([, node]) => node),
        (event.clientX - bounds.left) / bounds.width,
        (event.clientY - bounds.top) / bounds.height,
      )
      if (hit && (multi || hit.object === solid.mesh))
        solid.hit(hit, true, event.shiftKey)
      else if (!event.shiftKey) solid.select('none')
    }
    const bind = () =>
      bindBoxSelect(
        canvas,
        (rect, mode) => {
          if (solid && solidMode) {
            solid.pick(gl, scene, camera, rect, mode)
            return
          }
          const hits = selectObjectsInBox(
            getGizmoTargets(),
            scene,
            camera,
            gl,
            rect,
          )
          onSelect(hits, mode)
        },
        onRectChange,
        grabInProgress,
      )
    // The inspector and R3F render in separate roots. Switch synchronously
    // so a drag immediately following a toolbar click keeps its pointerdown.
    let off = bind()
    const unsubscribe = solid?.subscribe(() => {
      const next = solid.read()?.mode
      if (solidMode === next) return
      off()
      solidMode = next
      off = bind()
    })
    if (solid) canvas.addEventListener('click', click, true)
    return () => {
      pickRef.current = null
      unsubscribe?.()
      canvas.removeEventListener('click', click, true)
      off()
    }
  }, [
    enabled,
    gl,
    scene,
    camera,
    onSelect,
    onRectChange,
    solid,
    multi,
    pickRef,
  ])
  return null
}

/**
 * 视图右上角的方向轴部件(Blender 的导航 gizmo):点击轴头把视角吸附到
 * 对应的正/反轴向视图(前/后/左/右/顶/底),XYZ 对应红绿蓝。
 * 吸附是 GizmoHelper 内部逐帧的补间动画,onUpdate 每帧触发:首帧开 scrub、
 * 逐帧 capture、动画停 200ms 后 commit,整个吸附合成一步可撤销记录。
 * 相机的朝向不用写回——PerspectiveCamera 每帧 lookAt Target,位置对了朝向就对。
 */
function GizmoNav({
  renderPriority,
  layout,
}: {
  renderPriority: number
  layout: GizmoLayout | null
}) {
  const camera = useThree((s) => s.camera)

  if (!layout) return null
  return (
    // key=相机:默认相机切换(或热更新后状态老化)时强制 gizmo 重建,
    // 防止它内部缓存了旧相机导致朝向冻结
    <GizmoHelper
      key={camera.uuid}
      alignment="top-right"
      margin={[layout.right, layout.top]}
      renderPriority={renderPriority}
    >
      <GizmoViewport labelColor="white" />
    </GizmoHelper>
  )
}

// 每台相机一个 camera objRef(多相机:单对 ref 会被 map 里的实例互相覆盖)。
// 普通对象即可,不进 React 渲染——可放 Map 里按 key 取
type ShotObjRefs = {
  camera: MutableRefObject<ISheetObject<any> | undefined>
}

/**
 * 删除路径前收集绑定它的相机(连同机位定格),交给注册表折进清单移除的
 * 同一个 scrub 里回退——为什么不靠 ShotCamera 的失效看护做本地删除的回退,
 * 见 removePathFromRegistry 的注释(撤销陷阱)。
 * 机位采样行进进度处 = 相机画面里的当前位置(进度共享在路径对象上,
 * 一台采样全体通用);没点的路径没驱动过相机,不定格。
 * 清单现场重读,不用渲染期快照(对齐启动自检的教训:快照有瞬窗)。
 */
function collectBoundCameraResets(
  sheet: ISheet,
  shotRefs: Map<string, ShotObjRefs>,
  metaKey: string,
): BoundCameraReset[] {
  const registeredKeys = readPathEntries(getPathsRegistry(sheet)).map(
    (e) => e.pathKey,
  )
  const shared = pathExists(sheet, metaKey)
    ? (val(getPathMeta(sheet, metaKey).props.progress) as number)
    : 0
  const resets: BoundCameraReset[] = []
  for (const entry of readCameraEntries(getCamerasRegistry(sheet))) {
    const obj = shotRefs.get(entry.cameraKey)?.camera.current
    if (!obj) continue
    const pathKey = (val(obj.props.pathKey) as string | undefined) ?? ''
    if (resolveBoundPathKey(pathKey, registeredKeys) !== metaKey) continue
    const frozen = sampleCameraPositionOnPath(metaKey, shared, obj.value)
    const freeze = frozen ? {x: frozen.x, y: frozen.y, z: frozen.z} : null
    resets.push({obj, freeze})
  }
  return resets
}

/**
 * 中性环境光贴图(RoomEnvironment):GLB 模型是 PBR 材质,只靠点光源/平行光
 * 会发闷发暗,环境贴图才是 PBR 的主要亮度来源。内置程序生成的房间环境,
 * 不拉外部 HDR,离线可用;强度压低,只负责"打亮",明暗关系仍归 Key Light。
 */
function EnvLighting() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = env
    scene.environmentIntensity = 0.6
    return () => {
      scene.environment = null
      scene.environmentIntensity = 1
      env.dispose()
      pmrem.dispose()
    }
  }, [gl, scene])
  return null
}

/**
 * 背景色(Blender 4.x 默认视口色 #454545)。
 * 注意:Canvas 是 linear 模式,scene.background 的 Color 会被原样写进
 * gl.clearColor 不做 sRGB 编码,而 hex 构造时又已按 sRGB→linear 转换
 * 过一次,直接写 hex 会暗两个数量级(看上去纯黑)。这里按 linear 原值
 * 构造,让屏幕显示值 = 目标 sRGB 值。
 */
const BACKGROUND = new Color().setRGB(
  0x45 / 255,
  0x45 / 255,
  0x45 / 255,
  LinearSRGBColorSpace,
)

const PATH_LINE_COLOR = new Color().setStyle(PATH_COLOR, LinearSRGBColorSpace)

function GroundGrid({shotView}: {shotView: boolean}) {
  const ref = useRef<Group>(null!)
  useEffect(() => registerEditorOnly(ref.current), [])
  return (
    <group ref={ref} position={[0, 0.01, 0]}>
      <Grid
        args={[100, 100]}
        cellSize={1}
        cellColor={shotView ? '#a2a2a2' : '#9b9ba1'}
        cellThickness={shotView ? 1 : 0.5}
        sectionSize={5}
        sectionColor={shotView ? '#a7a7a7' : '#aeaeb6'}
        fadeDistance={80}
        fadeStrength={1}
        infiniteGrid
        raycast={() => null}
      />
      {shotView && (
        <>
          <Line
            points={[
              [-80, 0, 0],
              [80, 0, 0],
            ]}
            color="#f16b84"
            lineWidth={1.35}
            raycast={() => null}
          />
          <Line
            points={[
              [0, 0, -80],
              [0, 0, 80],
            ]}
            color="#a4cd5c"
            lineWidth={1.35}
            raycast={() => null}
          />
        </>
      )}
    </group>
  )
}

/**
 * 添加相机的默认取景种子(2026-10-17,Task 10 抽成纯函数):
 * 新机位/朝向都取当前导演视角(用户正看着的画面);无导演相机时无种子
 * (组件按 theatre 属性默认值落地)。UI 顶栏「添加相机」与 Agent
 * cameras.create(fromCurrentView) 的 Scene Runtime 绑定共用。
 */
function captureCameraSeed(
  mainCam: PerspectiveCameraImpl | null,
): CameraSeed | undefined {
  if (!mainCam) return undefined
  const {position, rotation} = mainCam
  return {
    position: {x: position.x, y: position.y, z: position.z},
    rotation: {x: rotation.x, y: rotation.y, z: rotation.z},
  }
}

/**
 * 添加锚点的默认落点(2026-10-17,Task 10 抽成纯函数):
 * 落在当前导演视角前方约 5 单位(导演相机 -Z 前方,three 相机朝向约定);
 * 无导演相机退场景中心上方。UI 顶栏「添加锚点」与 Agent
 * anchors.create(缺省 position)的 Scene Runtime 绑定共用。
 */
function captureAnchorSeed(mainCam: PerspectiveCameraImpl | null): AnchorSeed {
  if (!mainCam) return {position: {x: 0, y: 1, z: 0}}
  const p = mainCam.position
  const forward = mainCam.getWorldDirection(new Vector3())
  return {
    position: {
      x: p.x + forward.x * 5,
      y: p.y + forward.y * 5,
      z: p.z + forward.z * 5,
    },
  }
}

/**
 * 相机场景组件(spec §3 宿主唯一渲染面,2026-10-12 由 App 改名而来):
 * project 由宿主经 useWorkbench 的 sceneProps 注入(bootstrap 内解析,
 * 字符串/IProject 实例皆由配置侧处理),组件内不再 getProject。
 * UI 装配可配见 ./uiConfig:停靠框 portal 容器 / z-index 基准 / 语言
 * (宿主已包 I18nProvider 时语言以宿主为准,ui.locale 仅自包时生效)。
 */
export function WorkbenchViewport({
  collaboration,
  project,
  modeling,
  onFlows,
  onError,
  includeDemoModel = true,
  demoDracoDecoderPath,
  viewportRendering,
  captureOnly = false,
  headerActions,
  onCloseScene,
  onSaveExport,
  objectContextMenu,
}: WorkbenchViewportProps) {
  // WorkbenchViewport 本身在下面的 I18nProvider 外，单独订阅以更新直接渲染的文案。
  useSyncExternalStore(onLanguageChange, getLanguage, getLanguage)
  const t = useT()
  const director = useMemo(() => directorViewSeed(project), [project])
  const [directorCamera, setDirectorCamera] =
    useState<PerspectiveCameraImpl | null>(null)
  const directorCameraRef = useRef(directorCamera)
  directorCameraRef.current = directorCamera
  // 场景摄像机(镜头):独立于编辑主视角,取景用于镜头视角。
  // 每台相机一对 objRef,按 cameraKey 取(单对 ref 会被多实例互相覆盖)
  const shotRefsMapRef = useRef(new Map<string, ShotObjRefs>())
  const getShotRefs = (cameraKey: string): ShotObjRefs => {
    const map = shotRefsMapRef.current
    let refs = map.get(cameraKey)
    if (!refs) {
      refs = {camera: {current: undefined}}
      map.set(cameraKey, refs)
    }
    return refs
  }
  // 每个锚点一个 objRef(多锚点:单对 ref 会被 map 里的实例互相覆盖)。
  // WorkbenchViewport 持有而非组件自持:删除后的 ref slot 清理由下面的看护
  // effect 按注册表清单扫(真删本身走 anchorsRegistry.removeAnchor,
  // forgetObject 按地址清持久数据,不再依赖这里的对象句柄)
  const anchorRefsMapRef = useRef(
    new Map<string, MutableRefObject<ISheetObject<any> | undefined>>(),
  )
  const getAnchorRef = (
    anchorKey: string,
  ): MutableRefObject<ISheetObject<any> | undefined> => {
    const map = anchorRefsMapRef.current
    let ref = map.get(anchorKey)
    if (!ref) {
      ref = {current: undefined}
      map.set(anchorKey, ref)
    }
    return ref
  }
  // true = 全屏镜头视角(导演视角让位,轨道控制器/导航块停用)
  const [shotView, setShotView] = useState(false)
  const [rendering, setRendering] = useState<ViewRenderingState>(() => ({
    mode: viewportRendering?.initialMode ?? 'original',
    castShadow: viewportRendering?.castShadow ?? false,
    shadingPreset:
      viewportRendering?.shadingPreset ?? mangaViewportDefaults.shadingPreset,
    characterNamesVisible: false,
  }))
  const renderingRef = useRef(rendering)
  const updateRendering = useCallback((patch: Partial<ViewRenderingState>) => {
    const next = {...renderingRef.current, ...patch}
    renderingRef.current = next
    setRendering(next)
    return next
  }, [])
  const {
    mode: renderMode,
    castShadow: mangaShadows,
    shadingPreset: mangaShadingPreset,
    characterNamesVisible,
  } = rendering
  const mangaOptions = useMemo(
    () => ({
      ...viewportRendering,
      castShadow: mangaShadows,
      shadingPreset: mangaShadingPreset,
    }),
    [viewportRendering, mangaShadows, mangaShadingPreset],
  )
  const isManga = renderMode !== 'original'
  const boxSelectOverlayRef = useRef<HTMLDivElement>(null)
  const showBoxSelectRect = useCallback((rect: BoxSelectRect | null) => {
    const overlay = boxSelectOverlayRef.current
    if (!overlay) return
    overlay.hidden = rect === null
    if (!rect) return
    overlay.style.left = `${rect.left}px`
    overlay.style.top = `${rect.top}px`
    overlay.style.width = `${rect.width}px`
    overlay.style.height = `${rect.height}px`
  }, [])
  const sceneRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const head = sceneRef.current?.ownerDocument.head
    if (head) installStudioStyles(head)
  }, [])
  // 视频导出:进行中的导出句柄由场景导出控制器(agent/runtime/exportRuntime)
  // 同步进来(Esc 取消/相机被删中止/停止按钮共用);导出前的视角由控制器恢复
  const [exporting, setExporting] = useState(false)
  const exportHandleRef = useRef<PrevisExportHandle<unknown> | null>(null)

  // project 来自 props(T9):宿主经 sceneProps 注入,bootstrap 已解析
  const sheet = project.sheet('Scene')
  const hiddenObjects = useTreeVisibility(sheet)
  const userEditing = getProjectUserEditing(sheet.address.projectId)
  const userCanEdit = useCallback(
    () => !captureOnly && !userEditing.readOnly,
    [captureOnly, userEditing],
  )
  const readOnly = useSyncExternalStore(
    userEditing.subscribe,
    () => !userCanEdit(),
    () => captureOnly,
  )
  const insertMask = useSyncExternalStore(
    collaboration?.subscribe ?? userEditing.subscribe,
    () =>
      !collaboration || captureOnly
        ? ''
        : [
            collaboration.acceptsTarget('path:Pos Path new', 'path_create')
              ? 'add.path'
              : '',
            collaboration.acceptsTarget(
              'camera:Shot Camera new',
              'camera_create',
            )
              ? 'add.camera'
              : '',
            collaboration.acceptsTarget('anchor:Anchor new', 'anchor_create')
              ? 'add.anchor'
              : '',
            collaboration.acceptsTarget('new-model', 'place_model')
              ? 'add.model'
              : '',
          ]
            .filter(Boolean)
            .join(','),
    () => '',
  )
  const sharedInsert = insertMask ? insertMask.split(',') : []
  const canPath = useCallback(
    (key: string) =>
      userCanEdit() ||
      (!captureOnly && !!collaboration?.acceptsTarget('path:' + key, 'path')),
    [userCanEdit, collaboration, captureOnly],
  )
  const sharedTransformAllowed = useSyncExternalStore(
    collaboration?.subscribe ?? userEditing.subscribe,
    collaboration?.canEdit ?? userCanEdit,
    () => false,
  )
  const applyBoxSelection = useCallback(
    (hits: ISheetObject<any>[], mode: BoxSelectMode) => {
      if (hits.length === 0 && mode !== 'replace') return
      const studio = getWorkbenchSync()
      if (!studio) return
      const current = studio.selection
      const next = mergeObjectSelection(current, hits, mode)
      if (
        next.length !== current.length ||
        next.some((item, index) => item !== current[index])
      ) {
        studio.setSelection(next)
      }
    },
    [],
  )
  useLayoutEffect(registerCharacterPathEditor, [])
  useLayoutEffect(registerCameraLensPropEditors, [])
  useLayoutEffect(() => {
    if (!collaboration || captureOnly) return
    return registerSharedEditors(sheet.address.projectId, collaboration)
  }, [collaboration, captureOnly, sheet.address.projectId])
  // 「瞄准目标」下拉的动态选项(aimTargetOptions)在 studio 面板渲染时
  // 调用,不在 React 上下文里——把当前 sheet 喂给模块级 optionsSheet,
  // 选项函数经它读 Anchors 注册表
  useEffect(() => setAimOptionsSheet(sheet), [sheet])

  const cameras = useCamerasList(sheet)
  const anchors = useAnchorsList(sheet)
  // 活动相机:镜头视角/导出只对它生效(右键「查看此镜头」= 设活动)。
  // 持久化没必要(session 态);key 失效(被删)时顺位回退清单第一台
  // (resolveActiveCamera,Task 14 抽纯函数,Agent 侧共用同一规则)
  const [activeCameraKey, setActiveCameraKey] = useState<string | null>(null)
  const activeCamera = resolveActiveCamera(cameras, activeCameraKey)

  const navigationRef = useRef<CameraNavigation | null>(null)
  const [cameraLock, setCameraLock] = useState<{
    key: string
    readOnly: boolean
  } | null>(null)
  const [drivenCameraKey, setDrivenCameraKey] = useState<string | null>(null)
  const pathDriven = drivenCameraKey === activeCamera?.cameraKey
  const cameraLocked =
    shotView &&
    cameraLock?.readOnly === readOnly &&
    !pathDriven &&
    cameraLock.key === activeCamera?.cameraKey
  useEffect(() => {
    if (!cameraLocked) setCameraLock(null)
  }, [cameraLocked])
  const {frame, gizmo} = useViewportLayout(
    sceneRef,
    shotView && !cameraLocked && !exporting && !captureOnly,
  )

  // 相机被删(含对端同步):清掉它的 ref slot,不留失效引用
  useEffect(() => {
    const map = shotRefsMapRef.current
    for (const key of [...map.keys()]) {
      if (!cameras.some((e) => e.cameraKey === key)) map.delete(key)
    }
  }, [cameras])

  // 锚点被删(含对端同步):清掉它的 ref slot,不留失效引用
  useEffect(() => {
    const map = anchorRefsMapRef.current
    for (const key of [...map.keys()]) {
      if (!anchors.includes(key)) map.delete(key)
    }
  }, [anchors])

  const activeShotRefs = activeCamera
    ? getShotRefs(activeCamera.cameraKey)
    : undefined

  // 添加相机:取景种子由 captureCameraSeed 从当前导演视角捕获
  const addCamera = useCallback(() => {
    const seed = captureCameraSeed(directorCameraRef.current)
    if (collaboration) {
      const key = 'Shot Camera ' + crypto.randomUUID().slice(0, 8)
      const uid = 'camera:' + key
      if (!captureOnly && collaboration.acceptsTarget(uid, 'camera_create'))
        void collaboration
          .submitTarget(
            {
              uid,
              operation: 'camera_create',
              args: seed
                ? [seed.position, seed.rotation].map(({x, y, z}) => [x, y, z])
                : [],
            },
            collaboration.view().revision,
          )
          .then((ok) => {
            if (ok) setActiveCameraKey(key)
          })
      return
    }
    if (!userCanEdit()) return
    const entry = nextCameraEntry(sheet, cameras)
    addCameraToRegistry(sheet, entry, seed)
    // 新相机落地即活动(用户刚加的就是他想看的)
    setActiveCameraKey(entry.cameraKey)
  }, [cameras, sheet, userCanEdit, collaboration, captureOnly])

  // 添加锚点:落点由 captureAnchorSeed 计算(导演视角前方约 5 单位)
  const addAnchor = useCallback(() => {
    if (collaboration) {
      const uid =
        'anchor:' +
        nextAnchorKey([
          ...anchors,
          ...collaboration.view().targets.map((t) => t.key),
        ])
      if (!captureOnly && collaboration.acceptsTarget(uid, 'anchor_create')) {
        const {x, y, z} = captureAnchorSeed(directorCameraRef.current).position
        void collaboration.submitTarget(
          {uid, operation: 'anchor_create', args: [[x, y, z]]},
          collaboration.view().revision,
        )
      }
      return
    }
    if (!userCanEdit()) return
    const key = nextAnchorKey(anchors)
    addAnchorToRegistry(
      sheet,
      key,
      captureAnchorSeed(directorCameraRef.current),
    )
  }, [anchors, sheet, userCanEdit, collaboration, captureOnly])

  const getObjectMenuItems = (kind: SceneObjectKind, key: string) =>
    objectContextMenu?.({
      objectId: formatSceneObjectId(kind, key),
      label: readSceneOutline(sheet).names[key] ?? key,
    })

  // 大纲右键删除走宿主注册表删除流程(与画布右键同一套真删);
  // extend 按 id 幂等覆盖,重复执行安全
  useEffect(() => {
    getWorkbenchSync()?.extend({
      id: cameraOutlineMenuExtensionId,
      outlineObjectMenu: cameraOutlineObjectMenu,
    })
  }, [])

  // 每渲染刷新菜单上下文:注册表清单 + 删除处理器(领域删除 + 会话
  // 清理都走 afterSceneObjectDeleted 抽出的共用实现,与画布右键一致)。
  // WorkbenchViewport 不卸载;卸载时清 ctx,防止悬空 sheet 引用
  useEffect(() => {
    setCameraOutlineMenuCtx({
      sheet,
      cameras,
      anchors,
      placements: readPlacementEntries(sheet),
      paths,
      getObjectMenuItems,
      handlers: {
        removeCamera: (entry) => {
          deleteCamera(entry)
        },
        removeAnchor: (key) => {
          if (!userCanEdit()) return
          removeAnchor(sheet, key, collectAnchorChildResets(sheet, key))
          afterSceneObjectDeleted('anchor', key)
        },
        removePlacement: (key) => {
          if (!userCanEdit()) return
          deletePlacement(sheet, key)
          afterSceneObjectDeleted('model', key)
        },
        removePath: (pathKey) => {
          removePath(pathKey)
        },
      },
    })
    return () => setCameraOutlineMenuCtx(undefined)
  })

  // 无相机:镜头视角强制退出(没有镜头可看)
  useEffect(() => {
    if (!activeCamera && shotView && !exporting) setShotView(false)
  }, [activeCamera, shotView, exporting])

  // 导出锁定开录时的相机;它中途被删(本地/对端)就中止录制(丢弃)
  const exportCameraKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (
      exporting &&
      !cameras.some((e) => e.cameraKey === exportCameraKeyRef.current)
    ) {
      exportHandleRef.current?.abort()
    }
  }, [exporting, cameras])

  // 场景导出控制器(Task 13):活动相机校验、ShotView 切换/恢复、canvas
  // 获取、录制与异常恢复的共享核心在 agent/runtime/exportRuntime,UI 导出
  // 菜单与 Agent exports.startVideo 经它走同一流程。getter 经 ref 读最新
  // 会话态,控制器本身随 sheet 重建
  const camerasForExportRef = useRef(cameras)
  camerasForExportRef.current = cameras
  const activeCameraForExportRef = useRef(activeCamera)
  activeCameraForExportRef.current = activeCamera
  const shotViewForExportRef = useRef(shotView)
  shotViewForExportRef.current = shotView
  const exportingRef = useRef(exporting)
  exportingRef.current = exporting
  const exportController = useMemo(
    () =>
      createSceneExportController({
        sheet,
        isReadOnly: () => !userCanEdit(),
        getActiveCameraKey: () =>
          activeCameraForExportRef.current?.cameraKey ?? null,
        hasCamera: (cameraKey) =>
          camerasForExportRef.current.some((e) => e.cameraKey === cameraKey),
        setActiveCamera: (cameraKey) => setActiveCameraKey(cameraKey),
        isExporting: () => exportingRef.current,
        getShotView: () => shotViewForExportRef.current,
        setShotView,
        setExporting,
        setActiveHandle: (handle) => {
          exportHandleRef.current = handle
        },
        lockExportCamera: (cameraKey) => {
          exportCameraKeyRef.current = cameraKey
        },
      }),
    [sheet, userCanEdit],
  )
  // 登记给 Agent exports.startVideo(getSceneExportController);卸载先
  // dispose(abort 在录任务 → 恢复视图 → 拒绝未完成任务)再解绑,
  // 防过期 cleanup 抹掉新代次登记由 register 的同一引用校验兜底
  useEffect(() => {
    const unregister = registerSceneExportController(exportController)
    return () => {
      exportController.dispose()
      unregister()
    }
  }, [exportController])

  // 运镜路径编辑模式:正在编辑的路径 metaKey(同一时刻只编辑一条,
  // 对齐 Blender 的对象/编辑模式);右键路径线或选中路径后按 Tab 进出
  const [editingPath, setEditingPath] = useState<string | null>(null)
  const editingPathRef = useRef<string | null>(null)
  editingPathRef.current = editingPath
  // 选中的控制点(内部选中,和 studio 选区无关;控制点不是 theatre 对象)
  const [selectedPathPoint, setSelectedPathPoint] = useState<{
    metaKey: string
    key: string
  } | null>(null)
  const {
    menu,
    open: openMenu,
    close: closeMenu,
    remove: removeMenu,
  } = useCanvasMenus()
  // Freeze the target identity when the menu opens. If a peer deletes and
  // replaces that object before the click, never delete its replacement.
  const menuDraft = useMemo(() => {
    if (!menu || !collaboration || captureOnly) return
    const key =
      menu.kind === 'path'
        ? menu.target.metaKey
        : menu.kind === 'camera'
          ? menu.target.cameraKey
          : menu.target.key
    const view = collaboration.view()
    const target = view.targets.find((t) => t.key === key)
    if (!target) return
    const operation =
      menu.kind === 'object'
        ? ('delete' as const)
        : menu.kind === 'path'
          ? ('path_delete' as const)
          : menu.kind === 'anchor'
            ? ('anchor_delete' as const)
            : ('camera_delete' as const)
    return {
      owner: collaboration,
      uid: target.uid,
      operation,
      key,
      base: view.revision,
    }
  }, [menu, collaboration, captureOnly])
  useLayoutEffect(() => closeMenu(), [collaboration, closeMenu])
  const canvasExtensions = (kind: SceneObjectKind, key: string) => {
    if (!readOnly) return getObjectMenuItems(kind, key)
    if (!menuDraft || menuDraft.key !== key) return
    const {owner, base, uid} = menuDraft
    return guardedMenu(getObjectMenuItems(kind, key), () => {
      const view = owner.view()
      return (
        owner.canEdit() &&
        view.revision === base &&
        view.targets.some((t) => t.uid === uid && t.key === key)
      )
    })
  }
  const canDeleteMenu = !!(
    menuDraft &&
    menuDraft.owner.acceptsTarget(menuDraft.uid, menuDraft.operation)
  )
  const deleteSharedMenu = () => {
    if (
      !menuDraft ||
      !canDeleteMenu ||
      menuDraft.owner.view().revision !== menuDraft.base
    )
      return
    const {uid, operation, key, base, owner} = menuDraft
    void owner.submitTarget({uid, operation, args: []}, base).then((ok) => {
      if (ok)
        afterSceneObjectDeleted(
          operation === 'delete'
            ? 'model'
            : operation === 'path_delete'
              ? 'path'
              : operation === 'anchor_delete'
                ? 'anchor'
                : 'camera',
          key,
        )
    })
  }
  const pathMenu = menu?.kind === 'path' ? menu.target : null
  const objectMenu = menu?.kind === 'object' ? menu.target : null
  const anchorMenu = menu?.kind === 'anchor' ? menu.target : null
  const cameraMenu = menu?.kind === 'camera' ? menu.target : null
  const closeObjectMenu = useCallback(() => closeMenu('object'), [closeMenu])
  const closePathMenu = useCallback(() => closeMenu('path'), [closeMenu])
  const closeCameraMenu = useCallback(() => closeMenu('camera'), [closeMenu])
  const closeAnchorMenu = useCallback(() => closeMenu('anchor'), [closeMenu])
  useEffect(() => {
    const handler = (e: Event) => {
      const {key, x, y} = (e as CustomEvent).detail
      openMenu({kind: 'anchor', target: {key, x, y}})
    }
    window.addEventListener('pg:anchor-context-menu', handler)
    return () => window.removeEventListener('pg:anchor-context-menu', handler)
  }, [openMenu])
  const {
    placing: placementPreview,
    getPlacing,
    pendingEntries,
    startPlacingFromLibrary,
    placeLibraryEntryAt,
    placePrimitiveAt,
    placeSolid,
    cancelPlacing,
    confirmPlacing,
    clearPending,
  } = usePlacementController(project, sheet)
  const solids = useMemo(
    () => new ModelingRuntime(modeling),
    [project, modeling?.enabled, modeling?.wasmUrl, modeling?.workerFactory],
  )
  const [fallbackError, setFallbackError] = useState<string>()
  const [boxBusy, setBoxBusy] = useState(false)
  useEffect(() => () => solids.dispose(), [solids])
  const pickRef = useRef<PickViewport | null>(null)
  const searchRef = useRef<() => void>(null)
  const modelingCanvas = useRef<HTMLCanvasElement>(null)
  const [viewportCanvas, setViewportCanvas] =
    useState<HTMLCanvasElement | null>(null)
  const bindCanvas = useCallback((canvas: HTMLCanvasElement | null) => {
    modelingCanvas.current = canvas
    setViewportCanvas(canvas)
  }, [])
  const [freeRoam, setFreeRoam] = useState(false)
  const [freeRoamSpeed, setFreeRoamSpeed] = useState(FREE_ROAM_DEFAULT_SPEED)
  const freeRoamDesired = useRef(false)
  const exitFreeRoam = useCallback(() => {
    freeRoamDesired.current = false
    setFreeRoam(false)
    if (
      viewportCanvas &&
      document.pointerLockElement === viewportCanvas &&
      typeof document.exitPointerLock === 'function'
    ) {
      document.exitPointerLock()
    }
  }, [viewportCanvas])
  const toggleFreeRoam = useCallback(() => {
    if (freeRoam) {
      exitFreeRoam()
      return
    }
    if (
      !viewportCanvas ||
      captureOnly ||
      shotView ||
      getInteractionSnapshot().busy ||
      exporting
    )
      return
    setFreeRoam(true)
    freeRoamDesired.current = true
    requestFreeRoamPointerLock(viewportCanvas, () => freeRoamDesired.current)
  }, [captureOnly, exitFreeRoam, exporting, freeRoam, shotView, viewportCanvas])
  useEffect(
    () => () => {
      freeRoamDesired.current = false
      if (
        viewportCanvas &&
        document.pointerLockElement === viewportCanvas &&
        typeof document.exitPointerLock === 'function'
      )
        document.exitPointerLock()
    },
    [viewportCanvas],
  )
  const cursorMarker = useRef<SVGSVGElement>(null)
  const [sketch, setSketch] = useState<boolean | 'free'>(false)
  const pendingMesh = useRef<{key: string; mode: 'face' | 'vertex'} | null>(
    null,
  )
  const [primitiveCreation, setPrimitiveCreation] = useState<
    boolean | ModelingPrimitiveKind
  >(false)
  useEffect(
    () => userEditing.onCancel(() => setPrimitiveCreation(false)),
    [userEditing],
  )
  useEffect(() => userEditing.onCancel(() => setSketch(false)), [userEditing])
  const [meshUid, setMeshUid] = useState(() => MathUtils.generateUUID())
  const [emptyMesh, setEmptyMesh] = useState<{name: string; base: number}>()
  const canCreateMesh = useSyncExternalStore(
    collaboration?.subscribe ?? userEditing.subscribe,
    () => !captureOnly && !!collaboration?.acceptsTarget(meshUid, 'mesh'),
    () => false,
  )
  const sharedCreation = canCreateMesh && !!modeling?.enabled
  const meshReady = useSyncExternalStore(
    collaboration?.subscribe ?? userEditing.subscribe,
    () => !!collaboration?.ready(),
    () => false,
  )
  const validMeshName =
    !!emptyMesh &&
    !!emptyMesh.name.trim() &&
    emptyMesh.name.trim() === emptyMesh.name &&
    !collaboration?.view().targets.some(({key}) => key === emptyMesh.name)
  async function createSolid(
    {shape, size}: Solid,
    origin?: PlacementOrigin,
    active: () => boolean = () => true,
    mode?: 'face' | 'vertex',
    commands?: EditableCommand[],
  ) {
    if (collaboration) {
      if (!sharedCreation || boxBusy || !active()) return false
      const {targets, revision} = collaboration.view()
      let name = 'Mesh'
      for (let i = 1; targets.some((t) => t.key === name); i++)
        name = 'Mesh ' + i
      const options = commands
        ? {name, draw: JSON.stringify(commands)}
        : {
            name,
            profile: JSON.stringify({
              size,
              origin,
              points: shape.kind === 'profile' ? shape.points : undefined,
              operation: shape.effects?.[0],
            }),
          }
      setBoxBusy(true)
      try {
        const ok = await collaboration.submitTarget(
          {uid: meshUid, operation: 'mesh', args: [], options},
          revision,
        )
        if (ok) {
          // Consuming the creation UID can unmount the tool before its
          // submit callback resumes. Close the committed draft here too.
          setSketch(false)
          setPrimitiveCreation(false)
          setMeshUid(MathUtils.generateUUID())
          if (mode && active()) pendingMesh.current = {key: name, mode}
          collaboration.select(meshUid)
        }
        return ok
      } finally {
        setBoxBusy(false)
      }
    }
    if (!userCanEdit() || boxBusy) return false
    const editingGuard = userEditing.guard()
    const canCommit = () => active() && editingGuard()
    setBoxBusy(true)
    try {
      const mesh = await solids.evaluate(solids, size, false, shape)
      if (!mesh || !canCommit()) return false
      const ticket = placeSolid(
        {shape, size, mesh, authored: true},
        canCommit,
        includeDemoModel,
        origin,
      )
      await ticket.persisted
      if (mode && active()) pendingMesh.current = {key: ticket.key, mode}
      return true
    } finally {
      setBoxBusy(false)
    }
  }
  async function addBox() {
    try {
      await createSolid({shape: box, size: initialSize})
    } catch (cause) {
      if (!userCanEdit()) return
      const message = t('pg.modeling.failed')
      if (onError) onError({source: 'state', code: 'unknown', message, cause})
      else setFallbackError(message)
    }
  }
  function addEditableMesh() {
    if (!userCanEdit() && !sharedCreation) return
    exitPathEdit()
    setSketch('free')
  }
  const nativePlacement = useNativePlacement(
    captureOnly ? undefined : collaboration,
  )
  const placing = readOnly ? nativePlacement.preview : placementPreview
  const cancelPlacement = readOnly ? nativePlacement.cancel : cancelPlacing
  // 正在摆姿势的 placementKey(无会话为 null):Esc/双击空白/播放自动退出都靠它
  const poseSessionKey = usePoseSessionKey()
  const fullbodyAvailable = useFullbodyAvailable()
  // 资产库拆成四个独立框体,按使用需要弹出:模型/路径走顶栏按钮,
  // 姿势/动作走右键模型的菜单;框体不自动收起,各关各的
  type LibraryFrameKind = 'model' | 'pose' | 'animation' | 'path'
  const [frameOpen, setFrameOpen] = useState<Record<LibraryFrameKind, boolean>>(
    {model: false, pose: false, animation: false, path: false},
  )
  const openFrame = useCallback(
    (kind: LibraryFrameKind) => setFrameOpen((f) => ({...f, [kind]: true})),
    [],
  )
  const toggleFrame = useCallback(
    (kind: LibraryFrameKind) => setFrameOpen((f) => ({...f, [kind]: !f[kind]})),
    [],
  )
  const closeFrame = useCallback(
    (kind: LibraryFrameKind) =>
      setFrameOpen((f) => (f[kind] ? {...f, [kind]: false} : f)),
    [],
  )

  const [drawing, setDrawing] = useState(false)
  const [presetDrag, setPresetDrag] = useState<{
    preset: PathPreset
    owner: typeof collaboration
    base?: number
  } | null>(null)
  useEffect(() => {
    if (
      presetDrag &&
      (presetDrag.owner !== collaboration ||
        (collaboration && !insertMask.includes('add.path')))
    )
      setPresetDrag(null)
  }, [collaboration, presetDrag, insertMask])
  useLayoutEffect(() => {
    if (captureOnly || (!placing && !presetDrag)) return
    const cancel = presetDrag ? () => setPresetDrag(null) : cancelPlacement
    const owner = beginInteraction({
      mode: presetDrag ? 'path' : 'object',
      tool: presetDrag ? 'path.preset' : 'object.place',
      region: 'viewport',
      cancel,
    })
    if (!owner) cancel()
    return owner?.end
  }, [captureOnly, !!placing, presetDrag, cancelPlacement])
  const modelPlacement = placing && 'mode' in placing ? placing : null
  const startModelPlacement = useCallback(
    (entry: ModelEntry, mode: 'click' | 'drag') => {
      if (!userCanEdit()) return
      startPlacingFromLibrary(entry, mode).catch((err) => {
        console.warn('[placement] 库模型加载失败', err)
      })
    },
    [startPlacingFromLibrary, userCanEdit],
  )
  useLayoutEffect(
    () =>
      userEditing.onCancel(() => {
        exportController.cancel()
        requestPoseCancel()
        setPresetDrag(null)
        setDrawing(false)
        setEditingPath(null)
        setSelectedPathPoint(null)
        closeMenu()
      }),
    [userEditing, exportController, closeMenu],
  )

  // 对象删除后的会话清理(2026-10-19,Task 14 从各删除流程抽出共用;
  // Agent objects.delete 经 runtime handler 调同一实现):项目数据已由
  // 领域删除函数在单个事务里清完,这里只收会话态——
  // - 路径编辑态/控制点选择随被删路径清掉(失焦式退出:不回头重选,
  //   对象已经没了,重选会把它又建出来);
  // - 还指着被删对象的右键菜单关掉;
  // - 大纲伪集合(收藏/分组名单)里摘掉该对象;
  // - studio 选区里摘除被删对象(仅当它还在选区里,其余选择保留——
  //   注册表行已删但组件尚未卸载的窗口里,选区不得留着已失效对象)。
  // 活动相机回退/镜头视角强制退出/导出中止由推导与看护 effect 自动完成。
  const afterSceneObjectDeleted = useCallback(
    (kind: SceneObjectKind, key: string) => {
      const studio = getWorkbenchSync()
      const mounted = getSceneSheetObject(formatSceneObjectId(kind, key))
      if (
        studio &&
        mounted &&
        (studio.selection as unknown[]).includes(mounted)
      ) {
        studio.setSelection(studio.selection.filter((item) => item !== mounted))
      }
      if (kind === 'path') {
        if (editingPathRef.current === key) {
          setDrawing(false)
          setEditingPath(null)
          setSelectedPathPoint(null)
        }
        setSelectedPathPoint((sel) => (sel?.metaKey === key ? null : sel))
      }
      removeMenu(kind === 'model' ? 'object' : kind, key)
      // deletePlacement already removed model membership in its transaction.
      if (kind === 'model' || !userCanEdit()) return
      const {projectId, sheetId, sheetInstanceId} = sheet.address
      pruneObjectFromOutlineCollections(
        projectId,
        sheetId,
        sheetInstanceId,
        key,
      )
    },
    [sheet, userCanEdit],
  )

  // 删除相机(右键菜单):真删——持久数据清掉、大纲行消失;
  // 活动相机被删时 activeCamera 推导自动顺位给清单第一台
  const deleteCamera = useCallback(
    (entry: CameraEntry) => {
      if (!userCanEdit()) return
      removeCamera(sheet, entry)
      afterSceneObjectDeleted('camera', entry.cameraKey)
    },
    [sheet, afterSceneObjectDeleted, userCanEdit, collaboration, captureOnly],
  )

  const [outputBusy, setOutputBusy] = useState(false)
  // 宿主未提供 onError 时，用 Workbench 错误弹窗。
  const reportExportError = useCallback(
    (cause: unknown) => {
      if (
        cause instanceof AgentApiError &&
        (cause.code === 'JOB_CANCELLED' || cause.code === 'API_DISPOSED')
      )
        return
      const message = cause instanceof Error ? cause.message : String(cause)
      if (onError) {
        onError({source: 'export', code: 'unknown', message, cause})
      } else {
        setFallbackError(message)
      }
    },
    [onError],
  )
  const handleExportImage = useCallback(async () => {
    if (!userCanEdit()) return
    setOutputBusy(true)
    try {
      const result = await exportController.captureStill({aspectRatio: '16:9'})
      if (onSaveExport) await onSaveExport({kind: 'image', ...result})
      else downloadExportBlob(result.blob, result.fileName)
    } catch (error) {
      reportExportError(error)
    } finally {
      setOutputBusy(false)
    }
  }, [exportController, onSaveExport, reportExportError, userCanEdit])
  const handleExportVideo = useCallback(async () => {
    if (!userCanEdit()) return
    try {
      const result = await exportController.startVideo({aspectRatio: '16:9'})
      if (!result) return
      setOutputBusy(true)
      try {
        if (onSaveExport) await onSaveExport({kind: 'video', ...result})
        else downloadExportBlob(result.blob, result.fileName)
      } finally {
        setOutputBusy(false)
      }
    } catch (error) {
      reportExportError(error)
    }
  }, [exportController, onSaveExport, reportExportError, userCanEdit])
  const handleStopExport = useCallback(
    () => exportHandleRef.current?.finishEarly(),
    [],
  )

  // 跟踪 studio 选中状态,用于动作 tab 的套用与过滤
  const [selectedPlacement, setSelectedPlacement] =
    useState<ISheetObject<any> | null>(null)
  const sharedPoseObject = captureOnly
    ? undefined
    : selectedPlacement ?? undefined
  const sharedKeyPose = useSharedUiEditing(sharedPoseObject, 'pose_key')
  const sharedClearPose = useSharedUiEditing(sharedPoseObject, 'pose_clear')
  const sharedBoneTrack = useSharedUiEditing(sharedPoseObject, 'add_bone_track')
  const sharedPreset = useSharedUiEditing(sharedPoseObject, 'pose_preset')
  const sharedPoseFk = useSharedUiEditing(sharedPoseObject, 'fk')
  const sharedPoseIk = useSharedUiEditing(sharedPoseObject, 'ik')
  const poseRevision = sharedKeyPose?.revision()
  const keyedIk = useMemo(
    () =>
      Boolean(
        !sharedPoseIk &&
          sharedKeyPose &&
          sharedPoseObject &&
          getPoseKeyframeCount(sharedPoseObject) &&
          sharedKeyPose.rig(),
      ),
    [sharedPoseIk, sharedKeyPose, sharedPoseObject, poseRevision],
  )
  const canEditPose = useCallback(
    () =>
      userCanEdit() ||
      !!sharedPoseFk?.accepts('fk') ||
      !!sharedPoseIk?.accepts('ik') ||
      !!sharedKeyPose?.accepts('pose_key'),
    [userCanEdit, sharedPoseFk, sharedPoseIk, sharedKeyPose],
  )
  const [selectedPathKey, setSelectedPathKey] = useState<string>()
  const resolvePath = useCallback(
    (item: unknown) =>
      readPathEntries(getPathsRegistry(sheet)).find(
        ({pathKey}) =>
          pathExists(sheet, pathKey) && item === getPathMeta(sheet, pathKey),
      )?.pathKey,
    [sheet],
  )
  const [selectionCount, setSelectionCount] = useState(0)
  const [selectedSolids, setSelectedSolids] = useState<ISheetObject<any>[]>([])
  const [selectedRig, setSelectedRig] = useState<string | undefined>(undefined)
  const [rigLoading, setRigLoading] = useState(false)

  useEffect(() => {
    const studio = getWorkbenchSync()
    if (!studio) return
    const sync = () => {
      const selected = studio.selection
      const objects = selected.filter((item) =>
        getPlacementEntryForObject(item as ISheetObject<any>),
      ) as ISheetObject<any>[]
      setSelectedPlacement(objects[0] ?? null)
      setSelectionCount(selected.length)
      setSelectedPathKey(
        selected.length === 1 && !objects.length
          ? resolvePath(selected[0])
          : undefined,
      )
      const next = objects.length === selected.length ? objects : []
      setSelectedSolids((prev) =>
        prev.length === next.length && prev.every((obj, i) => obj === next[i])
          ? prev
          : next,
      )
      // 选中了 theatre 对象 → 控制点取消选中(两套手柄不同时出现)
      if (studio.selection.length > 0) setSelectedPathPoint(null)
      // 编辑中的路径失焦(选中切到了别的对象)→ 退出编辑模式,对齐
      // Blender(编辑模式跟着活动物体走);尊重用户的新选中,不回头
      // 重选路径。空选中不退:进入编辑和点选控制点时选中本就是空的
      const editing = editingPathRef.current
      if (
        editing &&
        studio.selection.length > 0 &&
        !(studio.selection as unknown[]).includes(getPathMeta(sheet, editing))
      ) {
        setDrawing(false)
        setEditingPath(null)
      }
    }
    sync()
    return studio.onSelectionChange(sync)
  }, [sheet, resolvePath])

  const toolsVisible =
    !captureOnly &&
    !exporting &&
    !placing &&
    !sketch &&
    !primitiveCreation &&
    !drawing &&
    !presetDrag
  const showViewportTools = toolsVisible && !readOnly
  const sharedModelingAllowed = useSyncExternalStore(
    collaboration?.subscribe ?? userEditing.subscribe,
    () =>
      !!collaboration &&
      selectedSolids.length > 0 &&
      selectedSolids.every((solid) => {
        const shared = sharedUiEditing(solid)
        return shared?.accepts('modeling') || shared?.accepts('meshEdit')
      }),
    () => false,
  )
  const workspaceVisible = showViewportTools && !shotView
  const showModelingTools =
    toolsVisible &&
    (!readOnly || sharedModelingAllowed || sharedCreation) &&
    !poseSessionKey &&
    !editingPath
  const canUseModeling = showModelingTools && !shotView
  const toolbarTools = useSolidTools(
    solids,
    selectedSolids,
    canUseModeling,
    directorCamera,
    modelingCanvas,
  )
  const solidTools = canUseModeling ? toolbarTools : undefined
  const solidPicker = solidTools?.faces
  useLayoutEffect(() => {
    const pending = pendingMesh.current
    if (!pending || sketch || !selectedPlacement || placing) return
    if (
      !canUseModeling ||
      getPlacementEntryForObject(selectedPlacement)?.key !== pending.key
    ) {
      pendingMesh.current = null
      return
    }
    if (!solidPicker) return
    pendingMesh.current = null
    solidPicker.toggle(pending.mode)
    solidPicker.select('all')
  }, [solidPicker, selectedPlacement, sketch, placing, canUseModeling])
  const editingSolid = !!solidTools?.mode
  useEffect(() => {
    if (!freeRoam) return
    const editingActive =
      captureOnly ||
      exporting ||
      shotView ||
      editingSolid ||
      !!editingPath ||
      drawing ||
      !!sketch ||
      !!primitiveCreation ||
      !!placing ||
      !!presetDrag ||
      !!poseSessionKey
    if (editingActive) exitFreeRoam()
  }, [
    captureOnly,
    drawing,
    editingPath,
    editingSolid,
    exitFreeRoam,
    exporting,
    freeRoam,
    placing,
    poseSessionKey,
    presetDrag,
    primitiveCreation,
    shotView,
    sketch,
  ])
  const selectionBounds = useCallback(() => {
    if (solidTools?.gesture) return
    const bounds = new Box3()
    if (editingSolid && solidTools) {
      const members = solidTools.members ?? [solidTools]
      for (const member of members) {
        const pick = member.faces.read()
        if (!pick?.pinned || !pick.anchors) continue
        const mesh = member.faces.mesh
        mesh.updateWorldMatrix(true, false)
        for (let i = 0; i + 2 < pick.anchors.length; i += 3) {
          bounds.expandByPoint(
            new Vector3()
              .fromArray(pick.anchors, i)
              .applyMatrix4(mesh.matrixWorld),
          )
        }
      }
    } else {
      for (const object of getWorkbenchSync()?.selection ?? []) {
        const instance = getPlacementInstanceForObject(
          object as ISheetObject<any>,
        )?.instance
        if (instance) bounds.expandByObject(instance)
      }
    }
    return bounds.isEmpty() ? undefined : bounds
  }, [editingSolid, solidTools])
  const canTransformObject = useCallback(
    () =>
      !editingSolid &&
      workspaceVisible &&
      !poseSessionKey &&
      sharedTransformAllowed,
    [editingSolid, workspaceVisible, poseSessionKey, sharedTransformAllowed],
  )
  const [gizmoMode, setGizmoMode] = useGizmoMode(
    canTransformObject,
    collaboration ? 'translate' : 'select',
  )

  // 路径注册表清单:每条已注册路径一个 CameraPath + 一套面板动作
  const paths = usePathsList(sheet)

  // 进入/退出路径编辑模式(右键菜单和 Tab 共用)
  const enterPathEdit = useCallback((metaKey: string) => {
    closePathMenu()
    setEditingPath(metaKey)
    setSelectedPathPoint(null)
    // 编辑路径时清掉对象选中:对象 gizmo 和控制点 gizmo 不同时出现
    getWorkbenchSync()?.setSelection([])
  }, [])
  const exitPathEdit = useCallback(() => {
    closePathMenu()
    const editing = editingPathRef.current
    setEditingPath(null)
    setSelectedPathPoint(null)
    // 退出编辑后重新选中路径本体(对齐 Blender:Tab 出编辑模式物体保持
    // 选中),整体移动箭头随之出现
    if (editing) getWorkbenchSync()?.setSelection([getPathMeta(sheet, editing)])
  }, [sheet])
  // 失焦式退出(点空白/选中切走):尊重现场,不回头重选路径
  const exitPathEditOnBlur = useCallback(() => {
    closePathMenu()
    setDrawing(false)
    setEditingPath(null)
    setSelectedPathPoint(null)
  }, [])
  const isPathEditing = useCallback(() => editingPathRef.current !== null, [])

  // Tab 进出编辑模式(Blender 同款);输入框里不抢 Tab(留给焦点跳转)
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (!userCanEdit() && !sharedModelingAllowed && !collaboration) ||
        grabInProgress() ||
        !viewportChord(e)
      )
        return
      if (
        (userCanEdit() || !!collaboration) &&
        e.key === 'Tab' &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.repeat
      ) {
        if (editingPathRef.current) {
          e.preventDefault()
          exitPathEdit()
          return
        }
        // Selection can change between two renders without changing its size.
        // Resolve Tab against the live path registry before using a mesh picker
        // captured by the previous render.
        const studio = getWorkbenchSync()
        if (studio && !shotView && studio.selection.length === 1) {
          const key = resolvePath(studio.selection[0])
          if (key && canPath(key)) {
            e.preventDefault()
            enterPathEdit(key)
            return
          }
        }
      }
      if (solidPicker && (userCanEdit() || sharedModelingAllowed)) {
        if (solidTools?.inspecting && e.key === 'Escape') return
        solidShortcut(e, solidPicker, modelingCanvas.current)
      }
    }
    return registerShortcuts('selection', onKey)
  }, [
    resolvePath,
    canPath,
    collaboration,
    shotView,
    enterPathEdit,
    exitPathEdit,
    userCanEdit,
    sharedModelingAllowed,
    solidPicker,
    solidTools?.inspecting,
  ])

  // 切镜头视角自动退出编辑模式(路径在镜头视角本就全部隐藏)
  useEffect(() => {
    if (shotView) {
      setDrawing(false)
      exitPathEdit()
    }
  }, [shotView, exitPathEdit])

  // 路径预设放置:点击 = 场景中心(高度跟活动相机当前 Y,无相机跟主视角,
  // 再退回 5);拖拽 = 指针落点的完整三维(视平面/表面吸附算出,见
  // PathPresetDropRig)。先播种再登记(没点就不出现),落地即进编辑模式。
  // 每一步都是既有可撤销事务,撤销 = 清单行消失 + 点数据回滚
  const pathPresetHeight = useCallback(() => {
    const camObj = activeCamera
      ? shotRefsMapRef.current.get(activeCamera.cameraKey)?.camera.current
      : undefined
    return (
      (camObj ? (val(camObj.props.position) as {y: number}).y : undefined) ??
      directorCameraRef.current?.position.y ??
      5
    )
  }, [activeCamera])
  const placePresetPath = useCallback(
    (
      preset: PathPreset,
      at?: {x: number; y: number; z: number},
      base?: number,
    ) => {
      if (!userCanEdit() && (!collaboration || captureOnly)) return
      // 落点三维都进来:拖拽放置的高度由视平面/表面吸附决定(所见即所得),
      // 点击放置没有落点,高度退回活动相机当前 Y
      const center = {
        x: at?.x ?? 0,
        y: at?.y ?? pathPresetHeight(),
        z: at?.z ?? 0,
      }
      if (collaboration) {
        const key = 'Pos Path ' + crypto.randomUUID().slice(0, 8)
        const uid = 'path:' + key
        if (collaboration.acceptsTarget(uid, 'path_create'))
          void collaboration
            .submitTarget(
              {
                uid,
                operation: 'path_create',
                args: [crypto.randomUUID(), presetDocument(preset, center)],
              },
              base ?? collaboration.view().revision,
            )
            .then((ok) => {
              if (ok && canPath(key)) {
                setShotView(false)
                enterPathEdit(key)
              }
            })
        return
      }
      const {pathKey} = createPresetPath(sheet, preset, center)
      setDrawing(false)
      setShotView(false)
      enterPathEdit(pathKey)
    },
    [
      sheet,
      pathPresetHeight,
      enterPathEdit,
      userCanEdit,
      collaboration,
      captureOnly,
      canPath,
    ],
  )

  const finishDrawing = useCallback(() => setDrawing(false), [])
  const drawPoint = useCallback(
    (point: Vector3) => {
      if (!userCanEdit()) return
      const key = editingPathRef.current
      if (!key) {
        const {pathKey, pointKeys} = createPath(
          sheet,
          [{x: 0, y: 0, z: 0}],
          point,
          false,
        )
        enterPathEdit(pathKey)
        setSelectedPathPoint({metaKey: pathKey, key: pointKeys[0]!})
        return
      }
      const matrix = composePathMatrix(
        readPathTransform(getPathMeta(sheet, key)),
        new Matrix4(),
      )
      if (matrix.determinant() === 0) return
      const {x, y, z} = point.applyMatrix4(matrix.invert())
      const {pointKey} = addPathPointDomain(sheet, key, {x, y, z})
      setSelectedPathPoint({metaKey: key, key: pointKey})
    },
    [sheet, userCanEdit, enterPathEdit],
  )

  // 删除整条路径:领域函数在 agent/pathCommands(deletePathDomain,
  // 最后一点删除与 objects.delete 共用同一清理);UI 侧传入自己按 refs
  // 收集的绑定相机回退(既有行为逐行保留)。会话清理(编辑态/选中点/
  // 菜单/大纲集合/选区)走 afterSceneObjectDeleted 的共用实现
  const removePath = useCallback(
    (metaKey: string) => {
      if (collaboration) {
        const uid = 'path:' + metaKey
        if (!captureOnly && collaboration.acceptsTarget(uid, 'path_delete'))
          void collaboration
            .submitTarget(
              {uid, operation: 'path_delete', args: []},
              collaboration.view().revision,
            )
            .then((ok) => {
              if (ok) afterSceneObjectDeleted('path', metaKey)
            })
        return
      }
      if (!userCanEdit()) return
      deletePathDomain(sheet, metaKey, {
        boundCameras: collectBoundCameraResets(
          sheet,
          shotRefsMapRef.current,
          metaKey,
        ),
      })
      afterSceneObjectDeleted('path', metaKey)
    },
    [sheet, afterSceneObjectDeleted, userCanEdit, collaboration, captureOnly],
  )

  const changeSharedPoints = useCallback(
    (metaKey: string, action: 'append' | 'insert' | 'delete', key?: string) => {
      if (!collaboration || !canPath(metaKey)) return
      const next = editPathPoints(readPathPoints(sheet, metaKey), action, key)
      if (next)
        void collaboration
          .submitTarget(
            {
              uid: 'path:' + metaKey,
              operation: 'path',
              args: ['points', next.json],
            },
            collaboration.view().revision,
          )
          .then((ok) => {
            if (ok && editingPathRef.current === metaKey)
              setSelectedPathPoint(
                next.selected ? {metaKey, key: next.selected} : null,
              )
          })
    },
    [collaboration, canPath, sheet],
  )
  const appendPathPoint = (metaKey: string) => {
    if (collaboration) return changeSharedPoints(metaKey, 'append')
    if (!userCanEdit()) return
    const seed = readPathPoints(sheet, metaKey).length
      ? undefined
      : {x: 0, y: 0, z: 0}
    const {pointKey} = addPathPointDomain(sheet, metaKey, seed)
    setSelectedPathPoint({metaKey, key: pointKey})
  }

  const segmentActions = (
    menu: Extract<PathMenuRequest, {target: 'segment'}>,
  ) => {
    const {metaKey, closed, afterKey} = menu
    return {
      closed,
      onAppend: () => appendPathPoint(metaKey),
      onToggleClosed: () => {
        if (collaboration && canPath(metaKey))
          void collaboration.submitTarget(
            {
              uid: 'path:' + metaKey,
              operation: 'path',
              args: ['closed', !closed],
            },
            collaboration.view().revision,
          )
        else if (userCanEdit()) setPathClosedDomain(sheet, metaKey, !closed)
      },
      onInsert: () => {
        if (collaboration)
          return changeSharedPoints(metaKey, 'insert', afterKey)
        if (!userCanEdit()) return
        const {pointKey} = insertPathPointDomain(sheet, metaKey, afterKey)
        setSelectedPathPoint({metaKey, key: pointKey})
      },
    }
  }

  const deleteSelectedPathPoint = useCallback(() => {
    if (!selectedPathPoint || !canPath(selectedPathPoint.metaKey)) return
    // 删掉最后一个点 = 删除整条路径("没点就不出现")
    if (readPathPoints(sheet, selectedPathPoint.metaKey).length <= 1) {
      removePath(selectedPathPoint.metaKey)
      return
    }
    if (collaboration)
      return changeSharedPoints(
        selectedPathPoint.metaKey,
        'delete',
        selectedPathPoint.key,
      )
    if (
      deletePathPoint(sheet, selectedPathPoint.metaKey, selectedPathPoint.key)
    ) {
      setSelectedPathPoint(null)
    }
  }, [
    sheet,
    selectedPathPoint,
    removePath,
    canPath,
    collaboration,
    changeSharedPoints,
  ])

  // 启动自检(只在挂载时跑一次):对象在但注册表没有 = 孤儿(老结构
  // 残留的空路径对象),真删——"没点就不出现"。legacy 只查 Pos Path 一个
  // key。用非创建式探测 pathExists + 现场重读注册表,不用渲染期快照:
  // 响应式写法会在"添加路径后对象先于注册表行出现"的瞬间误判刚加的
  // 路径为孤儿并把它删掉
  useEffect(() => {
    if (
      pathExists(sheet, POS_PATH_KEY) &&
      !readPathEntries(getPathsRegistry(sheet)).some(
        (e) => e.pathKey === POS_PATH_KEY,
      )
    ) {
      removePathFromRegistry(sheet, {pathKey: POS_PATH_KEY})
    }
  }, [sheet])
  // 路径被移除(含对端同步删除)时,它的编辑态/选中点一并清掉。
  // 注册表的订阅可能滞后一帧，创建刚提交时重读一次。
  useEffect(() => {
    if (
      editingPath &&
      !paths.some((e) => e.pathKey === editingPath) &&
      !readPathEntries(getPathsRegistry(sheet)).some(
        (e) => e.pathKey === editingPath,
      )
    ) {
      exitPathEditOnBlur()
    }
  }, [sheet, editingPath, paths, exitPathEditOnBlur])

  // 正在编辑的路径对象(钉帧/关键帧列表都按它算;对象不存在为 null)
  const editingPathExists = usePathExists(sheet, editingPath ?? '')
  const editingPathMeta = useMemo(
    () =>
      editingPath && editingPathExists ? getPathMeta(sheet, editingPath) : null,
    [sheet, editingPath, editingPathExists],
  )

  // 每条路径的进度读取(进度标记用):按 key 读对应路径对象,
  // 标记显示路径共享进度，独立进度由各相机读取。
  const pathProgressOf = useCallback(
    (pathKey: string) => () =>
      pathExists(sheet, pathKey)
        ? (val(getPathMeta(sheet, pathKey).props.progress) as number)
        : 0,
    [sheet],
  )

  // 绑定到活动相机:只写 pathKey(绑定的单一直径,见 pathBinding.ts);
  // 这里是无相机面板时的入口(路径右键菜单)
  const bindPathToActiveCamera = useCallback(
    (pathKey: string) => {
      const studio = getWorkbenchSync()
      const cam = activeCamera
        ? shotRefsMapRef.current.get(activeCamera.cameraKey)?.camera.current
        : undefined
      if (!studio || !cam) return
      const api = sharedUiEditing(cam)
      if (api?.ready() && api.accepts('camera')) {
        void api.submit(
          [{object: cam, operation: 'camera', args: ['pathKey', pathKey]}],
          api.revision(),
        )
        return
      }
      if (!userCanEdit()) return
      const scrub = studio.scrub()
      scrub.capture(({set}) => {
        set(cam.props.pathKey, pathKey)
      })
      scrub.commit()
    },
    [activeCamera, userCanEdit],
  )

  // 钉到播放头:把控制点的抵达时间变成时间轴上的标准关键帧。
  // 首钉先把路径的行进进度转成序列轨道(之后 set 写的就是播放头处的
  // 关键帧,属性面板的菱形和 theatre 默认行为一致),再在当前播放头打
  // 值=锚点的关键帧;拖关键帧 = 改抵达时间,删关键帧 = 解钉,撤销照常
  const pinPathPointAtPlayhead = useCallback(
    (u: number) => {
      if (collaboration && editingPathMeta) {
        const api = sharedUiEditing(editingPathMeta)
        if (!api?.accepts('path') || !api.ready()) return
        const sequence = privateAPI(editingPathMeta).sheet.getSequence()
        const time = sequence.closestGridPosition(sequence.position)
        const keys = sequence.publicApi.getKeyframes(
          editingPathMeta.props.progress,
        )
        const existing =
          keys.find((k) => k.position === sequence.position) ??
          keys.find((k) => k.position === time)
        const args = existing
          ? ['key', 'progress', existing.id, u]
          : ['add_key', 'progress', crypto.randomUUID(), time, u]
        void api.submit(
          [{object: editingPathMeta, operation: 'path', args}],
          api.revision(),
        )
        return
      }
      if (!userCanEdit()) return
      const studio = getWorkbenchSync()
      if (!studio || !editingPathMeta) return
      const hasTrack =
        typeof getDeep(
          privateAPI(editingPathMeta)
            .template.getMapOfValidSequenceTracks_forStudio()
            .getValue(),
          ['progress'],
        ) === 'string'
      if (!hasTrack) {
        studio.transaction(({sequenceProp}) =>
          sequenceProp(editingPathMeta.props.progress),
        )
      }
      const scrub = studio.scrub()
      scrub.capture(({set}) => set(editingPathMeta.props.progress, u))
      scrub.commit()
    },
    [editingPathMeta, userCanEdit, collaboration],
  )

  // 行进进度轨道的关键帧(响应式:打帧/拖帧/删帧/撤销都反映),
  // 路径浮条用它列出选中控制点钉在了哪些时间
  const progressKeyframes = usePrism(
    () =>
      editingPathMeta
        ? privateAPI(editingPathMeta)
            .sheet.getSequence()
            .getKeyframesOfSimpleProp(editingPathMeta.props.progress)
            .map((k) => ({position: k.position, value: k.value as number}))
        : [],
    [editingPathMeta],
  )
  // 调试挂钩读最新值用(上面 __cameraPathEdit 的 effect 声明在前,直引会 TDZ)

  // 导出开录时机:先切到镜头视角(录 canvas 当前内容),ShotView/活动
  // 相机切换生效(本副作用)后通知场景导出控制器开录;无挂起导出请求时
  // 静默 no-op。流程主体(校验/canvas/录制/恢复)在 exportRuntime
  useEffect(() => {
    if (!shotView) return
    exportController.notifySceneReady()
  }, [shotView, activeCamera, exportController])

  // 导出中按 Esc = 取消(丢弃已录内容)
  useEffect(() => {
    if (!exporting) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exportHandleRef.current?.abort()
    }
    return registerShortcuts('global', onKey)
  }, [exporting])

  const toggleShotView = useCallback(() => setShotView((on) => !on), [])
  useEffect(() => {
    if (captureOnly || exporting || !activeCamera) return
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || grabInProgress()) return
      const chord = viewportChord(event)
      if (chord === 'Numpad0') {
        event.preventDefault()
        toggleShotView()
      } else if (shotView && chord === 'Escape') {
        event.preventDefault()
        setShotView(false)
      }
    }
    return registerShortcuts('viewport', onKey)
  }, [captureOnly, exporting, activeCamera, shotView, toggleShotView])

  // Base viewport context. A panel or tool temporarily takes priority without
  // mutating the selected objects or the persistent scene.
  useLayoutEffect(() => {
    if (captureOnly) return
    const mode = shotView
      ? 'camera'
      : poseSessionKey
        ? 'pose'
        : editingPath
          ? 'path'
          : editingSolid
            ? 'mesh'
            : 'object'
    const actions: Record<string, () => void> = {}
    if (!readOnly && !exporting) {
      if ((mode === 'object' || mode === 'path') && workspaceVisible) {
        actions['transform.move'] = () => setGizmoMode('translate')
        actions['transform.rotate'] = () => setGizmoMode('rotate')
        actions['transform.scale'] = () => setGizmoMode('scale')
      }
      if (mode === 'path' && workspaceVisible) {
        actions['path.draw'] = () => setDrawing(true)
        actions['path.exit'] = exitPathEdit
      }
      if (mode === 'pose') actions['pose.exit'] = requestPoseExit
      if (activeCamera && (workspaceVisible || shotView))
        actions['camera.toggleView'] = toggleShotView
    }
    const sharedPath = !!(
      readOnly &&
      collaboration &&
      editingPath &&
      mode === 'path' &&
      !exporting &&
      canPath(editingPath)
    )
    if (sharedPath && collaboration) {
      actions['path.exit'] = exitPathEdit
      actions['path.draw'] = () => collaboration.drawPath('path:' + editingPath)
    }
    const dispose = Object.entries(actions).map(([id, run]) =>
      registerOperator({
        id,
        run,
        enabled: sharedPath
          ? () => !!editingPath && canPath(editingPath)
          : userCanEdit,
      }),
    )
    const clear = setInteractionContext({
      mode,
      region: 'viewport',
      selectionCount,
      operators: Object.keys(actions),
    })
    return () => {
      dispose.forEach((fn) => fn())
      clear()
    }
  }, [
    captureOnly,
    collaboration,
    canPath,
    readOnly,
    exporting,
    shotView,
    poseSessionKey,
    editingPath,
    editingSolid,
    workspaceVisible,
    selectionCount,
    setGizmoMode,
    exitPathEdit,
    activeCamera?.cameraKey,
    toggleShotView,
    userCanEdit,
  ])

  useLayoutEffect(() => {
    if (!freeRoam || captureOnly) return
    const owner = beginInteraction({
      mode: 'object',
      region: 'viewport',
      tool: 'free-roam',
      operators: [],
      cancel: exitFreeRoam,
    })
    if (!owner) {
      exitFreeRoam()
      return
    }
    return () => owner.end()
  }, [captureOnly, exitFreeRoam, freeRoam])

  useLayoutEffect(() => {
    if (!drawing || captureOnly) return
    const owner = beginInteraction({
      mode: 'path',
      region: 'viewport',
      tool: 'path.draw',
      operators: ['path.finish'],
      cancel: finishDrawing,
      confirm: finishDrawing,
    })
    if (!owner) {
      finishDrawing()
      return
    }
    const off = registerOperator({id: 'path.finish', run: owner.confirm})
    return () => {
      off()
      owner.end()
    }
  }, [drawing, captureOnly, finishDrawing])

  // 窗口级撤销/重做(spec §8.3):画布焦点下 Ctrl+Z 也能撤,直达 studio 历史
  useEffect(() => {
    const studio = getWorkbenchSync()
    if (!studio) return
    return bindUndoShortcuts(
      () => {
        if (userCanEdit()) studio.undo()
      },
      () => {
        if (userCanEdit()) studio.redo()
      },
    )
  }, [userCanEdit])

  // 没有手势时 Esc/Enter 退出姿势模式，已完成的调整保留。
  useEffect(() => {
    if (!poseSessionKey || shotView || exporting) return
    const onKey = (e: KeyboardEvent) => {
      if (
        grabInProgress() ||
        e.defaultPrevented ||
        !canEditPose() ||
        (e.key !== 'Escape' && e.key !== 'Enter')
      )
        return
      // Enter 在交互元素(输入框/按钮/链接等)里是控件自身语义——按钮
      // Enter=click,会在保存帧之后误触按钮处理器(打帧/清除把刚存的帧
      // 覆盖或删轨);studio UI 内的事件也不触发(shadow DOM retarget,
      // e.target 失真,交给 studio 自己处理)。Esc 无文本副作用,不用守
      // (spec §8.1 终审 F3)
      if (e.key === 'Enter') {
        if (isPoseExitGuardedTarget(e.target)) return
        if (isInsideStudioUi(e)) return
      }
      requestPoseExit()
    }
    return registerShortcuts('pose', onKey)
  }, [poseSessionKey, shotView, exporting, canEditPose])

  // 双击空白退出姿势模式:落在模型上的双击由模型自己处理(进入/切换);
  // 落在控制球/被摆模型上不算空白(poseHitTest);只认画布,UI 面板里的
  // 双击不退出
  useEffect(() => {
    if (!poseSessionKey) return
    const onDblClick = (e: MouseEvent) => {
      if (!canEditPose()) return
      if (!(e.target instanceof HTMLCanvasElement)) return
      if (isModelDoubleClick(e.timeStamp)) return
      if (poseHitTest(e)) return
      requestPoseExit()
    }
    window.addEventListener('dblclick', onDblClick)
    return () => window.removeEventListener('dblclick', onDblClick)
  }, [poseSessionKey, canEditPose])

  // 序列开始播放 = mixer 接管骨骼,姿势模式自动提交退出
  useEffect(() => {
    return onChange(sheet.sequence.pointer.playing, (playing) => {
      if (playing && userCanEdit() && getPoseSession()) requestPoseExit()
    })
  }, [sheet, userCanEdit])

  // 选中单个库来源模型时,异步查其 rig 给面板过滤动画
  useEffect(() => {
    let cancelled = false
    const entry = selectedPlacement
      ? getPlacementEntryForObject(selectedPlacement)
      : undefined
    if (!entry?.libraryEntryId) {
      setSelectedRig(undefined)
      setRigLoading(false)
      return
    }
    setRigLoading(true)
    const load = async () => {
      try {
        const libEntry = await getLibrary().getEntry(entry.libraryEntryId!)
        if (cancelled) return
        setSelectedRig(libEntry?.rig)
      } finally {
        if (!cancelled) setRigLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [selectedPlacement])

  const sharedAnimation = useSharedUiEditing(sharedPoseObject, 'insert_strip')
  const addLibraryAnimationClip = useCallback(
    async (animEntry: AnimationEntry) => {
      if (
        !selectedPlacement ||
        (sharedAnimation ? !sharedAnimation.ready() : !userCanEdit())
      )
        return
      const base = sharedAnimation?.revision()
      const studio = getWorkbenchSync()
      if (!studio) return
      const canCommit = sharedAnimation
        ? () => sharedAnimation.ready() && sharedAnimation.revision() === base
        : userEditing.guard()
      const sequence = selectedPlacement.sheet.sequence
      const startMs = sequence.closestGridPosition(sequence.position) * 1000
      const reportError = (message: string, cause?: unknown) => {
        if (onError) onError({source: 'state', code: 'unknown', message, cause})
        else setFallbackError(message)
      }
      const duration = await resolveAnimationDuration(animEntry).catch(() => 0)
      if (
        !canCommit() ||
        studio.selection.length !== 1 ||
        studio.selection[0] !== selectedPlacement
      )
        return
      if (!Number.isFinite(duration) || duration <= 0) {
        reportError(t('pg.strips.assetError'))
        return
      }
      try {
        const stripId = sharedAnimation
          ? await submitAnimationClip(
              sharedAnimation,
              base!,
              selectedPlacement,
              animEntry.id,
              {startMs, sourceInMs: 0, sourceOutMs: duration * 1000},
            )
          : appendAnimationStrip(
              selectedPlacement,
              animEntry.id,
              duration * 1000,
              startMs,
            )
        if (!stripId) return reportError(t('pg.strips.assetError'))
        if (studio.selection[0] !== selectedPlacement) return
        selectAnimationStrip(selectedPlacement.address, stripId)
      } catch (error) {
        reportError(animationStripErrorMessage(t, error), error)
        return
      }
      revealAdditionalSequenceRows(selectedPlacement)
    },
    [onError, selectedPlacement, t, userCanEdit, userEditing, sharedAnimation],
  )

  const applyPose = useCallback(
    (poseEntry: PoseEntry, mirrored: boolean) => {
      if (!selectedPlacement) return
      const session = getPoseSession()
      const target =
        getPlacementEntryForObject(selectedPlacement)?.libraryEntryId
      const project = mappingProject(getLibrary())
      const mapped = target && hasBoneMapping(project, target, poseEntry.id)
      if (target && mapped)
        poseEntry = mappedPose(project, target, poseEntry.id)
      const shared = sharedPreset ?? sharedKeyPose
      if (shared) {
        if (
          session ||
          !shared.ready() ||
          !shared.accepts(sharedPreset ? 'pose_preset' : 'pose_key') ||
          selectionCount !== 1 ||
          rigLoading ||
          poseEntry.rig !== selectedRig
        )
          return
        const placement = getPlacementInstanceForObject(selectedPlacement)
        const bones =
          placement &&
          resolvePlacementPreset(placement.instance, poseEntry, mirrored)
        if (!bones) {
          setFallbackError(t('pg.menu.poseModeUnsupported'))
          return
        }
        void shared.submit(
          sharedPreset
            ? [
                {
                  object: selectedPlacement,
                  operation: 'pose_preset',
                  args: [JSON.stringify(bones)],
                },
              ]
            : [poseKeyEdit(selectedPlacement, serializeCustomPose(bones))],
          shared.revision(),
        )
        return
      }
      if (!userCanEdit()) return
      if (session || mirrored || mapped) {
        const placement = getPlacementInstanceForObject(selectedPlacement)
        if (!placement || (session && session.key !== placement.entry.key))
          return
        const bones = resolvePlacementPreset(
          placement.instance,
          poseEntry,
          mirrored,
        )
        if (!bones) {
          setFallbackError(t('pg.menu.poseModeUnsupported'))
          return
        }
        // The rig rebases handles and records a preset as one gesture.
        if (session) getPoseTools(session.key)?.applyPreset(bones)
        else setPoseValue(selectedPlacement, serializeCustomPose(bones))
        return
      }
      // 库姿势应用(spec §6.2/§7.3):写 lib 引用。有轨道时在播放头写
      // 关键帧(引用入帧);无轨道时写静态值,不建轨道——固定姿势不
      // 意外多出轨道。旧「顺手清 poseOverride」随两字段合并消失。
      setPoseValue(selectedPlacement, serializeLibPose(poseEntry.id))
    },
    [
      selectedPlacement,
      userCanEdit,
      t,
      sharedPreset,
      sharedKeyPose,
      selectionCount,
      selectedRig,
      rigLoading,
    ],
  )

  // 抽帧存姿势:从当前选中的已放置模型实例捕获骨骼状态入库。
  // 入库流程(rig 解析/capturePose/putEntry/缩略图)与 Agent
  // poses.saveCurrent 共用 poseMode/savePose.savePoseFromInstance;
  const [posePrompt, setPosePrompt] = useState<{
    name: string
    save: (name: string) => Promise<void>
  }>()
  useEffect(() => setPosePrompt(undefined), [selectedPlacement, readOnly])
  const onSavePose = useCallback(async () => {
    if (collaboration) {
      const instance =
        selectedPlacement &&
        getPlacementInstanceForObject(selectedPlacement)?.instance
      if (
        !instance ||
        !selectedRig ||
        !collaboration.acceptsTarget('asset', 'import_asset')
      )
        return
      const base = collaboration.view().revision
      const pose = {
        rig: selectedRig,
        bones: capturePose(instance),
        coordinateSystem: getRestCoordinates(instance),
      }
      setPosePrompt({
        name: t('pg.props.pose'),
        async save(name) {
          await collaboration.submitTarget(poseCommand(name, pose), base)
        },
      })
      return
    }
    if (!userCanEdit()) return
    const canFinish = userEditing.guard()
    try {
      const placement = selectedPlacement
        ? getPlacementInstanceForObject(selectedPlacement)
        : undefined
      const instance = placement?.instance
      const entry = placement?.entry
      if (!instance) return
      const poseEntries = (await getLibrary().listEntries(
        'pose',
      )) as PoseEntry[]
      if (!canFinish()) return
      setPosePrompt({
        name: t('pg.props.pose') + '-' + (poseEntries.length + 1),
        save: async (name) => {
          if (!canFinish()) return
          try {
            await savePoseFromInstance({
              library: getLibrary(),
              instance,
              libraryEntryId: entry?.libraryEntryId,
              name,
            })
          } catch (err) {
            console.warn('[assetLibrary] 存姿势失败', err)
          }
        },
      })
    } catch (err) {
      console.warn('[assetLibrary] 存姿势失败', err)
    }
  }, [
    selectedPlacement,
    userCanEdit,
    userEditing,
    t,
    collaboration,
    selectedRig,
  ])

  const canApplyAnimation =
    selectedPlacement !== null &&
    selectionCount === 1 &&
    getPlacementEntryForObject(selectedPlacement)?.libraryEntryId !== undefined

  const canSharedAnimation = !!(
    canApplyAnimation &&
    sharedAnimation &&
    selectedRig &&
    !rigLoading
  )
  const canApplyPose = canApplyAnimation
  const canSharedPose = !!(
    canApplyPose &&
    (sharedPreset || sharedKeyPose) &&
    !poseSessionKey
  )

  const selectedPlacementInstance = selectedPlacement
    ? getPlacementInstanceForObject(selectedPlacement)?.instance
    : undefined
  const selectedPoseKey = useMemo(() => {
    if (
      selectionCount !== 1 ||
      !selectedPlacement ||
      !selectedPlacementInstance ||
      !resolveControlSpec(selectedPlacementInstance)
    )
      return
    return getPlacementEntryForObject(selectedPlacement)?.key
  }, [selectionCount, selectedPlacement, selectedPlacementInstance])
  const canSavePose =
    selectedPlacement !== null &&
    selectionCount === 1 &&
    selectedPlacementInstance !== undefined &&
    rigIdOf(selectedPlacementInstance) !== 'static'

  // 姿势状态行(spec §6.2):来源文案 + 帧数 + 打帧/清除姿势。
  // poseKeyframeCount 是命令式读取(非响应式),WorkbenchViewport 已随 selectedPoseJson
  // (useVal)与选中变化重渲,覆盖写帧/撤销/切换对象的刷新路径;轨道刚建立
  // 的那一瞬由随后的写帧值变化带动,一个渲染周期内跟上。
  const poseEntries = useLibraryEntries('pose') as PoseEntry[]
  const selectedPose = useVal(selectedPlacement?.props.pose) as
    | string
    | undefined
  const selectedAdjustment = usePrism(() => {
    if (!selectedPlacement) return ''
    const json = val(selectedPlacement.props.poseAdjustments) as string
    const sequence = selectedPlacement.sheet.sequence
    if (!json || val(sequence.pointer.playing)) return ''
    return readPoseAdjustment(
      json,
      sequence.closestGridPosition(val(sequence.pointer.position)),
    )
  }, [selectedPlacement])
  const selectedPoseJson = selectedAdjustment || selectedPose || ''
  const poseKeyframeCount = selectedPlacement
    ? getPoseKeyframeCount(selectedPlacement)
    : 0
  // libName 反查:状态行显示库条目名,条目缺失回退 id(告警与回退由
  // resolve 层负责,这里只做文案)
  const parsedPose = parsePoseValue(selectedPoseJson)
  const poseLibName =
    parsedPose?.kind === 'lib'
      ? poseEntries.find((e) => e.id === parsedPose.id)?.name ?? null
      : null
  const poseStatus = poseStatusText(selectedPoseJson, poseLibName, t)
  const onWritePoseKeyframe = useCallback(() => {
    if (
      !selectedPlacement ||
      (!sharedKeyPose && !userCanEdit()) ||
      getInteractionSnapshot().busy
    )
      return
    const session = getPoseSession()
    if (
      session &&
      (session.target !== 'scene' || session.key !== selectedPoseKey)
    )
      return
    const current =
      selectedPlacementInstance && (session || !selectedPoseJson)
        ? serializeCustomPose(capturePose(selectedPlacementInstance))
        : selectedPoseJson
    if (sharedKeyPose) {
      if (!sharedKeyPose.ready() || !sharedKeyPose.accepts('pose_key')) return
      const value =
        parsePoseValue(current)?.kind === 'custom'
          ? current
          : selectedPlacementInstance &&
            serializeCustomPose(capturePose(selectedPlacementInstance))
      if (value)
        void sharedKeyPose.submit(
          [poseKeyEdit(selectedPlacement, value)],
          sharedKeyPose.revision(),
        )
    } else writePoseKeyframe(selectedPlacement, current)
  }, [
    selectedPlacement,
    selectedPlacementInstance,
    selectedPoseJson,
    selectedPoseKey,
    sharedKeyPose,
    userCanEdit,
  ])
  const onClearPose = useCallback(() => {
    if (!selectedPlacement) return
    if (sharedClearPose) {
      if (sharedClearPose.ready() && sharedClearPose.accepts('pose_clear'))
        void sharedClearPose.submit(
          [{object: selectedPlacement, operation: 'pose_clear', args: []}],
          sharedClearPose.revision(),
        )
      return
    }
    if (!userCanEdit()) return
    // 单事务删轨 + 清静态(一个撤销步骤),与 Agent poses.clear 共用
    // poseTrack.clearPoseValue;空姿势是明确 no-op,不产生空撤销步
    clearPoseValue(selectedPlacement)
  }, [selectedPlacement, sharedClearPose, userCanEdit])

  // ── 宿主能力句柄(规格:host-picker-integration)────────────
  // 纯转发既有函数;宿主注入自己的选择框后,经 onFlows 拿到句柄,
  // 在选择框里调 startPlacingModel(点选)/ placeModelAt + dropPointFromClient(拖拽)。
  // 必须放在 return 之前:placePresetPath 等在组件体内更靠前定义,
  // 放解构处会触发暂时性死区。
  // latest-ref:规格要求句柄整个场景生命周期稳定、一次性交付。deps 直接
  // 进 useMemo 依赖链时,activeCamera 切换会经 pathPresetHeight →
  // placePresetPath 级联重建 flows、重发 onFlows;改成 ref 每次渲染刷新、
  // 句柄方法调用时才取最新 deps,useMemo([]) 只组装一次,无陈旧闭包。
  const hostFlowDepsRef = useRef<HostFlowDeps | null>(null)
  hostFlowDepsRef.current = {
    async startPlacingFromLibrary(entry) {
      if (collaboration) nativePlacement.start(entry, 'click')
      else if (userCanEdit()) await startPlacingFromLibrary(entry)
    },
    placeLibraryEntryAt(entry, point) {
      if (collaboration) {
        if (nativePlacement.start(entry, 'click'))
          nativePlacement.confirm(point)
      } else if (userCanEdit()) placeLibraryEntryAt(entry, point)
    },
    placePresetPath,
    addCamera,
    addAnchor,
    cancelPlacing() {
      if (collaboration) nativePlacement.cancel()
      else if (userCanEdit()) cancelPlacing()
    },
    async importModel(file) {
      if (captureOnly)
        throw new AgentApiError('INVALID_STATE', 'Workbench is read-only')
      if (collaboration) return (await collaboration.importModels([file]))[0]
      const canWrite = userEditing.guard()
      const checkPermission = () => {
        if (!userCanEdit() || !canWrite())
          throw new AgentApiError('INVALID_STATE', 'Workbench is read-only')
      }
      checkPermission()
      return importModelFile(file, undefined, undefined, checkPermission)
    },
  }
  const flows = useMemo(
    () => createHostFlows(() => hostFlowDepsRef.current!),
    [],
  )

  // ── Agent Scene Runtime 绑定(2026-10-19,Task 15)──────────────
  // 与 HostFlowsWiring 同一 effect 生命周期:挂载即把完整 handler 集绑进
  // 当前执行代次并 markReady(api.ready 随之兑现);卸载解绑并使该代次
  // 就绪失效(API_NOT_READY 换代,重挂由绑定层产出新代次;会话拆解才
  // API_DISPOSED)。无会话(直连宿主未走 bootstrap)时绑定层静默降级。
  // deps 走 latest-ref(同 hostFlowDepsRef:绑定一次、永远读最新实现,
  // activeCamera 切换等重渲染不重建绑定,无陈旧闭包)。
  const agentDepsRef = useRef<{
    canPick: boolean
    modeling: ModelingServiceOptions
    cameras: CameraEntry[]
    anchors: string[]
    activeCameraKey: string | null
    shotView: boolean
    cameraLocked: boolean
    readOnly: boolean
    canLock: boolean
    gizmoMode: GizmoMode
    selectedPathPoint: {metaKey: string; key: string} | null
    placeLibraryEntryAt: (
      entry: ModelEntry,
      point: {x: number; y: number; z: number},
      name?: string,
    ) => {key: string; persisted: Promise<void>}
    placePrimitiveAt: (
      kind: PrimitiveKind,
      point: {x: number; y: number; z: number},
      name?: string,
    ) => {key: string; persisted: Promise<void>}
    enterPathEdit: (metaKey: string) => void
    exitPathEditOnBlur: () => void
    afterSceneObjectDeleted: (kind: SceneObjectKind, key: string) => void
  } | null>(null)
  agentDepsRef.current = {
    canPick: canUseModeling && !editingSolid && !solidTools?.gesture,
    modeling: {
      runtime: solids,
      editing: userEditing,
      canEdit: userCanEdit,
      lease: () =>
        captureOnly ? undefined : modeling?.agentEditLease?.(project),
      place: placeSolid,
      includeDemoModel,
    },
    cameras,
    anchors,
    activeCameraKey: activeCamera?.cameraKey ?? null,
    shotView,
    cameraLocked,
    readOnly,
    canLock:
      shotView && !pathDriven && !exporting && !captureOnly && !outputBusy,
    gizmoMode,
    selectedPathPoint,
    placeLibraryEntryAt,
    placePrimitiveAt,
    enterPathEdit,
    exitPathEditOnBlur,
    afterSceneObjectDeleted,
  }
  const [captureRendererReady, setCaptureRendererReady] = useState(false)
  useEffect(() => {
    if (captureOnly && !captureRendererReady) return
    const deps = () => agentDepsRef.current!
    const handlers: AgentSceneRuntimeHandlers = {
      workspace(patch) {
        const canvas = modelingCanvas.current
        if (!canvas || captureOnly)
          throw new AgentApiError('SCENE_UNAVAILABLE', '交互视口未挂载')
        if (patch) patchSettings(canvas, patch)
        return {
          ...readSettings(canvas),
          width: canvas.clientWidth,
          height: canvas.clientHeight,
          canPick: deps().canPick && !!pickRef.current && !grabInProgress(),
        }
      },
      viewportHits(area) {
        if (!pickRef.current || !deps().canPick)
          throw new AgentApiError(
            'INVALID_STATE',
            '请在导演视图的物体模式中拾取',
          )
        return pickRef.current(area)
      },
      modeling: modelingService(() => deps().modeling),
      // 模型:转发 placeLibraryEntryAt(Task 8 已返回 {key, persisted},
      // 与 UI 点击放置同一条落地管线)
      createModel: ({entry, position, name}) =>
        deps().placeLibraryEntryAt(entry, position, name),
      createPrimitive: ({kind, position, name}) =>
        deps().placePrimitiveAt(kind, position, name),
      // 相机:Task 15 决策——生产绑定不自动 setActiveCameraKey。
      // create/setActive 是 spec §9 的两条显式命令,Agent 调用
      // cameras.create 不得隐性改变会话态;自动激活是 UI 顶栏
      // addCamera 面向人类点击的 UX 糖,保留在 UI 包装层
      createCamera: ({seed}) => {
        const entry = nextCameraEntry(sheet, deps().cameras)
        addCameraToRegistry(
          sheet,
          entry,
          seed ?? captureCameraSeed(directorCameraRef.current),
        )
        return {key: entry.cameraKey}
      },
      setActiveCamera: ({cameraKey}) =>
        flushSync(() => setActiveCameraKey(cameraKey)),
      navigateCamera: async (cameraKey, motion) => {
        const state = deps()
        const controller = navigationRef.current
        if (
          !state.cameraLocked ||
          !state.canLock ||
          state.activeCameraKey !== cameraKey ||
          controller?.cameraKey !== cameraKey ||
          !(await controller.navigate(motion))
        ) {
          throw new AgentApiError(
            'INVALID_STATE',
            '请锁定指定的活动相机并结束当前手势后再运镜',
          )
        }
      },
      createAnchor: ({position}) => {
        const key = nextAnchorKey(deps().anchors)
        addAnchorToRegistry(
          sheet,
          key,
          position ? {position} : captureAnchorSeed(directorCameraRef.current),
        )
        return {key}
      },
      // 按 key 取已挂载模型的运行时实例(poses.saveCurrent /
      // poses.session.start / animations.apply 共用)
      getModelPlacement: ({key}) => {
        const obj = getSceneSheetObject(formatSceneObjectId('model', key))
        return obj ? getPlacementInstanceForObject(obj) : undefined
      },
      openPanel: ({panel}) => openFrame(panel),
      closePanel: ({panel}) => closeFrame(panel),
      setGizmoMode: ({mode}) => setGizmoMode(mode),
      getViewState: () => ({
        activeCameraKey: deps().activeCameraKey,
        shotView: deps().shotView,
        cameraLocked: deps().cameraLocked,
        pipVisible: deps().shotView,
        editingPath: editingPathRef.current,
        gizmoMode: deps().gizmoMode,
      }),
      getRendering: () => ({...renderingRef.current}),
      setRendering: (patch) => ({...updateRendering(patch)}),
      setShotView: ({on}) => flushSync(() => setShotView(on)),
      setPipVisible: ({visible}) => flushSync(() => setShotView(visible)),
      setCameraLock: async ({on}) => {
        const {canLock, activeCameraKey} = deps()
        if (on && (!canLock || !activeCameraKey)) {
          throw new AgentApiError(
            'INVALID_STATE',
            '锁定需要进入交互式相机视图，且活动相机未受路径驱动',
          )
        }
        flushSync(() =>
          setCameraLock(
            on && activeCameraKey
              ? {key: activeCameraKey, readOnly: deps().readOnly}
              : null,
          ),
        )
        if (!on) return
        // Canvas 使用独立的 React 根，等待相机控制器挂载后再允许连续调用运镜命令。
        const deadline = performance.now() + 1000
        while (navigationRef.current?.cameraKey !== activeCameraKey) {
          if (
            !deps().cameraLocked ||
            deps().activeCameraKey !== activeCameraKey
          ) {
            throw new AgentApiError('INVALID_STATE', '相机锁定已解除')
          }
          if (performance.now() >= deadline) {
            flushSync(() => setCameraLock(null))
            throw new AgentApiError('API_NOT_READY', '相机控制器尚未挂载', {
              retryable: true,
            })
          }
          await new Promise((resolve) => setTimeout(resolve, 16))
        }
      },
      startPathEditing: ({pathKey}) => deps().enterPathEdit(pathKey),
      // 失焦式退出:清编辑态,不回头重选路径本体(与 handler 声明一致)
      exitPathEditing: () => deps().exitPathEditOnBlur(),
      selectPathPoint: ({pathKey, pointKey}) =>
        setSelectedPathPoint({metaKey: pathKey, key: pointKey}),
      getPathEditingState: () => {
        const pathKey = editingPathRef.current
        const selection = deps().selectedPathPoint
        return {
          pathKey,
          pointKey:
            pathKey && selection?.metaKey === pathKey ? selection.key : null,
        }
      },
      clearPathPointSelection: () => setSelectedPathPoint(null),
      afterSceneObjectDeleted: ({kind, key}) =>
        deps().afterSceneObjectDeleted(kind, key),
    }
    return bindStudioSceneHandlers(handlers)
    // sheet 随 project 固定(组件实例不换 project);deps 全部走 ref
  }, [sheet, updateRendering, captureOnly, captureRendererReady])

  useEffect(() => {
    setPlacingSnapshot(placing)
  }, [placing])
  // 顶栏库按钮:打开内置框体。宿主换框体走 pickerRegistry 注册
  // (picker-frames-registry 机制),不再经组件 props 覆盖(T9 随
  // WorkbenchViewport props 收紧为 {project, onFlows} 移除)
  const handleToggleModel = useMemo(
    () => () => {
      if (userCanEdit() || insertMask.includes('add.model'))
        toggleFrame('model')
    },
    [toggleFrame, userCanEdit, insertMask],
  )
  const handleTogglePath = useMemo(
    () => () => {
      if (userCanEdit() || insertMask.includes('add.path')) toggleFrame('path')
    },
    [toggleFrame, userCanEdit, insertMask],
  )

  // 首屏闸门(firstScreenGate 机制):创建即安装——子树 effect 先于父 effect
  // 运行,useState 初始化器(渲染期)是子树 effect 能拿到闸门的最早时机;
  // 卸载时若单值仍是本闸门则复位(重挂载由新实例重装)
  const [firstScreenReady, setFirstScreenReady] = useState(false)
  const [coverGone, setCoverGone] = useState(false)
  const [firstScreenGate] = useState(() => {
    const gate = createFirstScreenGate(() => setFirstScreenReady(true))
    if (includeDemoModel) gate.expect(SCENE_MODEL_GATE_KEY)
    installFirstScreenGate(gate)
    return gate
  })
  useEffect(() => {
    return () => {
      if (getFirstScreenGate() === firstScreenGate) resetFirstScreenGate()
    }
  }, [firstScreenGate])
  // 遮罩淡出(0.3s)+ 余量后卸载,不依赖 transitionend 单一路径
  useEffect(() => {
    if (!firstScreenReady) return
    const t = setTimeout(() => setCoverGone(true), 600)
    return () => clearTimeout(t)
  }, [firstScreenReady])

  const startSketch = () => {
    exitPathEdit()
    setSketch(true)
  }
  const startPrimitive = (initialKind?: ModelingPrimitiveKind) => {
    exitPathEdit()
    setPrimitiveCreation(initialKind ?? true)
  }
  return (
    <SceneI18nRoot>
      <div
        ref={sceneRef}
        className="cs-editor"
        data-free-roam={freeRoam || undefined}
      >
        {collaboration && !captureOnly && (
          <SharedLabels shared={collaboration} />
        )}
        {emptyMesh && collaboration && (
          <ModelDialog
            className="cs-operator-menu cs-pose-name"
            focusInput
            aria-label={t('shared.structure.mesh')}
            onDismiss={() => setEmptyMesh(undefined)}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault()
                if (!validMeshName || !canCreateMesh || !collaboration.ready())
                  return
                void collaboration
                  .submitTarget(
                    {
                      uid: meshUid,
                      operation: 'mesh',
                      args: [],
                      options: {name: emptyMesh.name},
                    },
                    emptyMesh.base,
                  )
                  .then((ok) => {
                    if (!ok) return
                    setEmptyMesh(undefined)
                    setMeshUid(MathUtils.generateUUID())
                  })
              }}
            >
              <label>
                {t('shared.structureObjectName')}
                <Input
                  data-testid="shared-structure-value"
                  value={emptyMesh.name}
                  onChange={(e) =>
                    setEmptyMesh({...emptyMesh, name: e.target.value})
                  }
                />
              </label>
              <Button onClick={() => setEmptyMesh(undefined)}>
                {t('shared.structureCancel')}
              </Button>
              <Button
                data-testid="shared-structure-confirm"
                type="submit"
                disabled={!meshReady || !canCreateMesh || !validMeshName}
              >
                {t('shared.structureConfirm')}
              </Button>
            </form>
          </ModelDialog>
        )}
        {posePrompt && (
          <ModelDialog
            className="cs-operator-menu cs-pose-name"
            focusInput
            aria-label={t('pg.lib.savePose')}
            onDismiss={() => setPosePrompt(undefined)}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault()
                const name = posePrompt.name.trim()
                if (!name) return
                setPosePrompt(undefined)
                void posePrompt.save(name)
              }}
            >
              <label>
                {t('pg.modeling.recipeField.name')}
                <Input
                  value={posePrompt.name}
                  onChange={(e) =>
                    setPosePrompt({...posePrompt, name: e.target.value})
                  }
                />
              </label>
              <Button onClick={() => setPosePrompt(undefined)}>
                {t('pg.pose.cancelEdit')}
              </Button>
              <Button type="submit" disabled={!posePrompt.name.trim()}>
                {t('pg.lib.savePose')}
              </Button>
            </form>
          </ModelDialog>
        )}
        {fallbackError && (
          <ModelDialog
            className="cs-operator-menu cs-ui-error"
            role="alertdialog"
            aria-label={fallbackError}
            onDismiss={() => setFallbackError(undefined)}
          >
            <p>{fallbackError}</p>
            <Button onClick={() => setFallbackError(undefined)}>
              {t('pg.lib.close')}
            </Button>
          </ModelDialog>
        )}
        {!captureOnly && (
          <>
            {workspaceVisible && <CursorMarker marker={cursorMarker} />}
            <HostFlowsWiring flows={flows} onFlows={onFlows} />
            {sketch === 'free' &&
              (!readOnly || sharedCreation) &&
              directorCamera &&
              viewportCanvas && (
                <FreeModel
                  camera={directorCamera}
                  canvas={viewportCanvas}
                  config={modeling}
                  submit={createSolid}
                  close={() => setSketch(false)}
                />
              )}
            {sketch === true && (!readOnly || sharedCreation) && (
              <Sketch
                camera={directorCamera}
                canvas={modelingCanvas.current}
                surfaces={getPlacementSurfaces}
                submit={createSolid}
                close={() => setSketch(false)}
              />
            )}
            {primitiveCreation && (!readOnly || sharedCreation) && (
              <PrimitiveCreation
                initialKind={
                  primitiveCreation === true ? undefined : primitiveCreation
                }
                camera={directorCamera}
                canvas={modelingCanvas.current}
                runtime={solids}
                surfaces={getPlacementSurfaces}
                submit={createSolid}
                close={() => setPrimitiveCreation(false)}
              />
            )}
            {modeling?.enabled && canUseModeling && !boxBusy && (
              <ViewportOperators
                searchRef={searchRef}
                key={selectedPlacement?.address.objectKey ?? ''}
                tools={solidTools}
                canvas={modelingCanvas}
                create={
                  readOnly && !sharedCreation
                    ? undefined
                    : (kind, initialKind) => {
                        if (!userCanEdit() && !sharedCreation) return
                        if (kind === 'box') void addBox()
                        else if (kind === 'sketch') startSketch()
                        else startPrimitive(initialKind)
                      }
                }
              />
            )}
            {solidTools?.gesture && (
              <GestureDialog
                gesture={solidTools.gesture}
                close={solidTools.close}
              />
            )}
            <TopToolbar
              onSearch={
                modeling?.enabled && showModelingTools
                  ? () => searchRef.current?.()
                  : undefined
              }
              viewport={
                showViewportTools || showModelingTools
                  ? {
                      canvas: viewportCanvas,
                      freeRoam: {
                        active: freeRoam,
                        disabled:
                          captureOnly ||
                          exporting ||
                          editingSolid ||
                          !!editingPath ||
                          !!poseSessionKey,
                        onToggle: toggleFreeRoam,
                      },
                    }
                  : undefined
              }
              solidTools={showModelingTools ? toolbarTools : undefined}
              onEnterPath={
                toolsVisible &&
                !shotView &&
                selectedPathKey &&
                canPath(selectedPathKey) &&
                !editingPath &&
                !poseSessionKey
                  ? () => {
                      if (canPath(selectedPathKey))
                        enterPathEdit(selectedPathKey)
                    }
                  : undefined
              }
              sharedKeyPose={!!sharedKeyPose}
              sharedPoseLibrary={canSharedPose}
              unkeyedPose={!!selectedPoseKey && !!selectedAdjustment}
              onKeyPose={
                selectedPoseKey &&
                (!poseSessionKey || selectedPoseKey === poseSessionKey)
                  ? onWritePoseKeyframe
                  : undefined
              }
              onTogglePoseLibrary={
                selectedPoseKey &&
                (!poseSessionKey ||
                  (poseSessionKey === selectedPoseKey && fullbodyAvailable))
                  ? () => toggleFrame('pose')
                  : undefined
              }
              onEnterPose={
                (showViewportTools ||
                  (toolsVisible &&
                    (sharedPoseFk || sharedPoseIk || sharedKeyPose))) &&
                selectedPoseKey &&
                !editingPath &&
                !poseSessionKey
                  ? () => {
                      if (canEditPose())
                        enterPoseSession(selectedPoseKey, 'scene')
                    }
                  : undefined
              }
              sharedPose={
                sharedPoseFk || sharedPoseIk || sharedKeyPose
                  ? {
                      fk: !!sharedPoseFk || !!sharedKeyPose,
                      ik: !!sharedPoseIk || keyedIk,
                    }
                  : undefined
              }
              readOnly={readOnly}
              gizmoMode={gizmoMode}
              headerActions={headerActions}
              sharedTools={
                collaboration && (
                  <SharedPanel shared={collaboration} onLeave={onCloseScene} />
                )
              }
              sharedModeEnabled={
                collaboration
                  ? (mode) => collaboration.supportsMode(selectedSolids, mode)
                  : undefined
              }
              onSelectGizmoMode={(mode) => {
                if (sharedTransformAllowed && !getInteractionSnapshot().busy)
                  setGizmoMode(mode)
              }}
              renderMode={renderMode}
              onSelectRenderMode={(mode) => updateRendering({mode})}
              characterNamesVisible={characterNamesVisible}
              onToggleCharacterNames={() =>
                updateRendering({
                  characterNamesVisible:
                    !renderingRef.current.characterNamesVisible,
                })
              }
              sharedCreation={sharedCreation}
              onAddEmptyMesh={
                collaboration && canCreateMesh
                  ? () =>
                      setEmptyMesh({
                        name: '',
                        base: collaboration.view().revision,
                      })
                  : undefined
              }
              sharedInsert={sharedInsert}
              onSketch={modeling?.enabled ? startSketch : undefined}
              onAddBox={modeling?.enabled ? addBox : undefined}
              onAddEditableMesh={
                modeling?.enabled ? addEditableMesh : undefined
              }
              onCreatePrimitive={modeling?.enabled ? startPrimitive : undefined}
              boxBusy={boxBusy}
              onToggleModelLibrary={handleToggleModel}
              onTogglePathLibrary={handleTogglePath}
              onAddCamera={addCamera}
              onAddAnchor={addAnchor}
              exporting={exporting && !outputBusy}
              onExportImage={handleExportImage}
              onExportVideo={handleExportVideo}
              onStopExport={handleStopExport}
              exportDisabled={readOnly || !activeCamera || outputBusy}
              onCloseScene={collaboration ? undefined : onCloseScene}
              shotView={shotView}
              onToggleShotView={toggleShotView}
              hasCamera={!!activeCamera}
              viewLocked={exporting}
              libraryDisabled={drawing || !!placing || presetDrag !== null}
            />
            {shotView && activeCamera && frame && !exporting && (
              <div className="cs-camera-view">
                <div
                  className="cs-camera-frame"
                  data-locked={cameraLocked}
                  style={frame}
                />
                <div className="cs-camera-controls">
                  <span>{t('pg.camera.perspective')}</span>
                  <div className="cs-camera-actions">
                    <Select
                      aria-label={t('pg.camera.active')}
                      value={activeCamera.cameraKey}
                      onValueChange={setActiveCameraKey}
                    >
                      {cameras.map(({cameraKey}) => (
                        <SelectItem key={cameraKey} value={cameraKey}>
                          {cameraDisplayName(cameraKey)}
                        </SelectItem>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      className="cs-camera-lock"
                      disabled={
                        pathDriven ||
                        (readOnly &&
                          (captureOnly ||
                            !collaboration?.acceptsTarget(
                              'camera:' + activeCamera.cameraKey,
                              'camera',
                            )))
                      }
                      aria-label={t('pg.camera.lock')}
                      aria-pressed={cameraLocked}
                      title={
                        pathDriven
                          ? t('pg.camera.pathDriven')
                          : cameraLocked
                            ? t('pg.camera.unlock')
                            : t('pg.camera.lock')
                      }
                      onClick={() =>
                        setCameraLock(
                          cameraLocked
                            ? null
                            : {key: activeCamera.cameraKey, readOnly},
                        )
                      }
                    >
                      {cameraLocked ? (
                        <LockSimple size={16} weight="fill" />
                      ) : (
                        <LockSimpleOpen size={16} />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            )}
            {(modelPlacement || presetDrag) && (
              <div role="status" className="cs-placement-status">
                {modelPlacement?.point
                  ? t('pg.placement.loading', {name: modelPlacement.label})
                  : modelPlacement?.mode === 'click'
                    ? t('pg.placement.click', {name: modelPlacement.label})
                    : t('pg.placement.drag')}
              </div>
            )}
            {readOnly &&
              sharedInsert.includes('add.model') &&
              frameOpen.model && (
                <AssetLibraryPanel
                  projectId={sheet.address.projectId}
                  kind="model"
                  healthEditor={collaboration}
                  sharedPlacement
                  allowModel={catalogModel}
                  assetEditor={
                    collaboration?.acceptsTarget('model', 'import_asset')
                      ? collaboration
                      : undefined
                  }
                  onPlaceModel={(entry) =>
                    nativePlacement.start(entry, 'click')
                  }
                  onDragStartModel={(entry) =>
                    nativePlacement.start(entry, 'drag')
                  }
                  activeModelId={modelPlacement?.source.entryId}
                  onClose={() => closeFrame('model')}
                />
              )}
            {!readOnly && frameOpen.model && (
              <ModelPickerSlot
                projectId={sheet.address.projectId}
                healthEditor={collaboration}
                onPlaceModel={(entry) => startModelPlacement(entry, 'click')}
                onDragStartModel={(entry) => startModelPlacement(entry, 'drag')}
                onImport={flows.importModel}
                activeModelId={modelPlacement?.source.entryId}
                disabled={rigLoading || !!modelPlacement?.point}
                onClose={() => closeFrame('model')}
              />
            )}
            {(!readOnly || sharedInsert.includes('add.path')) &&
              frameOpen.path && (
                <AssetLibraryPanel
                  projectId={sheet.address.projectId}
                  kind="path"
                  sharedPlacement={readOnly}
                  onNewPath={() => {
                    if (collaboration) {
                      closeFrame('path')
                      setShotView(false)
                      exitPathEditOnBlur()
                      collaboration.drawPath(
                        'path:Pos Path ' + crypto.randomUUID().slice(0, 8),
                        true,
                      )
                      return
                    }
                    if (!userCanEdit()) return
                    closeFrame('path')
                    setShotView(false)
                    exitPathEditOnBlur()
                    getWorkbenchSync()?.setSelection([])
                    setDrawing(true)
                  }}
                  onPlacePreset={(preset: PathPreset) =>
                    placePresetPath(preset)
                  }
                  onDragStartPreset={(preset: PathPreset) => {
                    if (userCanEdit() || sharedInsert.includes('add.path'))
                      setPresetDrag({
                        preset,
                        owner: collaboration,
                        base: collaboration?.view().revision,
                      })
                  }}
                  onClose={() => closeFrame('path')}
                />
              )}
            {(!readOnly || canSharedPose) && frameOpen.pose && (
              <AssetLibraryPanel
                projectId={sheet.address.projectId}
                kind="pose"
                assetEditor={
                  collaboration?.acceptsTarget('asset', 'import_asset')
                    ? collaboration
                    : undefined
                }
                sharedPose={canSharedPose}
                onApplyPose={applyPose}
                onSavePose={onSavePose}
                canSavePose={canSavePose}
                canMirrorPose={
                  !!selectedPoseKey && (!poseSessionKey || fullbodyAvailable)
                }
                applyDisabled={
                  !canApplyPose ||
                  (readOnly &&
                    (!selectedRig ||
                      !(sharedPreset ?? sharedKeyPose)?.ready())) ||
                  (!!poseSessionKey &&
                    (poseSessionKey !== selectedPoseKey || !fullbodyAvailable))
                }
                disabled={rigLoading}
                filterRig={selectedRig}
                targetModelId={
                  selectedPlacement
                    ? getPlacementEntryForObject(selectedPlacement)
                        ?.libraryEntryId
                    : undefined
                }
                targetBoneNames={
                  selectedPlacementInstance
                    ? collectBoneNames(selectedPlacementInstance)
                    : undefined
                }
                poseStatus={poseSessionKey ? undefined : poseStatus}
                poseKeyframeCount={poseKeyframeCount}
                onWritePoseKeyframe={
                  readOnly && !sharedKeyPose ? undefined : onWritePoseKeyframe
                }
                onClearPose={
                  readOnly && !sharedClearPose ? undefined : onClearPose
                }
                onClose={() => closeFrame('pose')}
              />
            )}
            {(!readOnly || canSharedAnimation) && frameOpen.animation && (
              <AssetLibraryPanel
                projectId={sheet.address.projectId}
                kind="animation"
                assetEditor={
                  collaboration?.acceptsTarget('asset', 'import_asset')
                    ? collaboration
                    : undefined
                }
                sharedAnimation={canSharedAnimation}
                onApplyAnimation={addLibraryAnimationClip}
                applyDisabled={!canApplyAnimation}
                disabled={rigLoading}
                filterRig={selectedRig}
                targetModelId={
                  selectedPlacement
                    ? getPlacementEntryForObject(selectedPlacement)
                        ?.libraryEntryId
                    : undefined
                }
                onClose={() => closeFrame('animation')}
              />
            )}
            {objectMenu && (!readOnly || menuDraft) && (
              <CanvasContextMenu
                position={{x: objectMenu.x, y: objectMenu.y}}
                extensionItems={canvasExtensions('model', objectMenu.key)}
                items={buildObjectMenuItems(
                  {
                    mode: gizmoMode,
                    onSelectMode: setGizmoMode,
                    canDelete: !readOnly || canDeleteMenu,
                    canSelectMode: readOnly
                      ? (mode) =>
                          mode === 'select' ||
                          !!menuDraft?.owner.acceptsTarget(
                            menuDraft.uid,
                            mode === 'translate' ? 'position' : mode,
                          )
                      : undefined,
                    onExportModel:
                      solidTools &&
                      !solidTools.multi &&
                      !solidTools.inspecting &&
                      !solidTools.request &&
                      !solidTools.gesture &&
                      !boxBusy &&
                      getPlacementEntryForObject(solidTools.controller.object)
                        ?.key === objectMenu.key
                        ? () => solidTools.open({group: 'exportModel'})
                        : undefined,
                    onDelete: () => {
                      if (readOnly) return deleteSharedMenu()
                      if (!userCanEdit()) return
                      deletePlacement(sheet, objectMenu.key)
                      afterSceneObjectDeleted('model', objectMenu.key)
                    },
                    // 库来源模型才有姿势/动作可套(本地遗留放置体没有库 id);
                    // 骨架不匹配的置灰由框体自己兜
                    ...(readOnly
                      ? selectedPlacement &&
                        getPlacementEntryForObject(selectedPlacement)?.key ===
                          objectMenu.key
                        ? {
                            onChangePose: canSharedPose
                              ? () => openFrame('pose')
                              : undefined,
                            onAddAnimationClip: canSharedAnimation
                              ? () => openFrame('animation')
                              : undefined,
                          }
                        : {}
                      : readPlacementEntries(sheet).find(
                            (e) => e.key === objectMenu.key,
                          )?.libraryEntryId !== undefined
                        ? {
                            onChangePose: () => openFrame('pose'),
                            onAddAnimationClip: () => openFrame('animation'),
                          }
                        : {}),
                    // 摆姿势:有骨骼就显示;映射不出人形关键骨的置灰带原因
                    // (独立于 libraryEntryId:本地人形模型也能摆)
                    ...(() => {
                      const inst = selectedPlacement
                        ? getPlacementInstanceForObject(selectedPlacement)
                        : undefined
                      const entry = selectedPlacement
                        ? getPlacementEntryForObject(selectedPlacement)
                        : undefined
                      if (
                        !selectedPlacement ||
                        !inst ||
                        !entry ||
                        entry.key !== objectMenu.key
                      )
                        return {}
                      if (collectBoneNames(inst.instance).length === 0)
                        return {}
                      const supported =
                        resolveControlSpec(inst.instance) !== null
                      return {
                        onAddAnimationTrack:
                          parseAnimationTracks(
                            val(
                              selectedPlacement.props.animationTracks,
                            ) as string,
                          ).kind === 'legacy' &&
                          (!readOnly || sharedBoneTrack)
                            ? () => {
                                if (sharedBoneTrack) {
                                  if (
                                    !sharedBoneTrack.ready() ||
                                    !sharedBoneTrack.accepts(
                                      'add_bone_track',
                                    ) ||
                                    menuDraft?.base !==
                                      sharedBoneTrack.revision()
                                  )
                                    return
                                  void sharedBoneTrack
                                    .submit(
                                      [
                                        {
                                          object: selectedPlacement,
                                          operation: 'add_bone_track',
                                          args: [createId()],
                                        },
                                      ],
                                      menuDraft.base,
                                    )
                                    .then((ok) => {
                                      if (ok)
                                        revealAdditionalSequenceRows(
                                          selectedPlacement,
                                        )
                                    })
                                  return
                                }
                                if (!userCanEdit()) return
                                addAnimationTrack(selectedPlacement)
                                revealAdditionalSequenceRows(selectedPlacement)
                              }
                            : undefined,
                        onPoseMode:
                          readOnly &&
                          !sharedPoseFk &&
                          !sharedPoseIk &&
                          !sharedKeyPose
                            ? undefined
                            : () => {
                                if (canEditPose())
                                  enterPoseSession(objectMenu.key, 'scene')
                              },
                        poseModeEnabled: supported,
                        poseModeHint: t('pg.menu.poseModeUnsupported'),
                        // 清除姿势(删轨道+回 T 姿势):有骨骼的模型都可能有
                        // 姿势值/轨道;对无姿势者点击=空事务,saaz 不入栈
                        onClearPose: readOnly
                          ? sharedClearPose &&
                            (() => {
                              if (
                                menuDraft?.base === sharedClearPose.revision()
                              )
                                onClearPose()
                            })
                          : onClearPose,
                      }
                    })(),
                  },
                  t,
                )}
                onClose={closeObjectMenu}
              />
            )}
            {!drawing &&
              pathMenu &&
              canPath(pathMenu.metaKey) &&
              pathMenu.target !== 'point' && (
                <CanvasContextMenu
                  position={{x: pathMenu.x, y: pathMenu.y}}
                  extensionItems={canvasExtensions('path', pathMenu.metaKey)}
                  items={buildPathMenuItems(
                    {
                      metaKey: pathMenu.metaKey,
                      editing: editingPath === pathMenu.metaKey,
                      canDelete: !readOnly || canDeleteMenu,
                      segment:
                        pathMenu.target === 'segment'
                          ? segmentActions(pathMenu)
                          : undefined,
                      onToggleEdit: () => {
                        if (!canPath(pathMenu.metaKey)) return
                        if (editingPath === pathMenu.metaKey) {
                          exitPathEdit()
                        } else {
                          enterPathEdit(pathMenu.metaKey)
                        }
                      },
                      // 有活动相机且它没绑这条时才出「绑定到活动相机」
                      onBindToActiveCamera: (() => {
                        const cam = activeCamera
                          ? shotRefsMapRef.current.get(activeCamera.cameraKey)
                              ?.camera.current
                          : undefined
                        if (
                          !cam ||
                          (readOnly && !sharedUiEditing(cam)?.accepts('camera'))
                        )
                          return undefined
                        if (val(cam.props.pathKey) === pathMenu.metaKey)
                          return undefined
                        return () => bindPathToActiveCamera(pathMenu.metaKey)
                      })(),
                      onDelete: readOnly
                        ? deleteSharedMenu
                        : () => removePath(pathMenu.metaKey),
                    },
                    t,
                  )}
                  onClose={closePathMenu}
                />
              )}
            {cameraMenu && (
              <CanvasContextMenu
                position={cameraMenu}
                extensionItems={canvasExtensions(
                  'camera',
                  cameraMenu.cameraKey,
                )}
                items={buildCameraMenuItems(
                  {
                    // 查看此镜头 = 设为活动 + 进镜头视角
                    onViewShot: () => {
                      setActiveCameraKey(cameraMenu.cameraKey)
                      setShotView(true)
                    },
                    onDeleteCamera: readOnly
                      ? canDeleteMenu
                        ? deleteSharedMenu
                        : undefined
                      : () => {
                          const entry = cameras.find(
                            (e) => e.cameraKey === cameraMenu.cameraKey,
                          )
                          if (entry) deleteCamera(entry)
                        },
                  },
                  t,
                )}
                onClose={closeCameraMenu}
              />
            )}
            {(!readOnly || menuDraft) && anchorMenu && (
              <CanvasContextMenu
                position={{x: anchorMenu.x, y: anchorMenu.y}}
                extensionItems={canvasExtensions('anchor', anchorMenu.key)}
                items={buildAnchorMenuItems({
                  onDeleteAnchor: () => {
                    if (readOnly) return deleteSharedMenu()
                    if (!userCanEdit()) return
                    // 真删:forgetObject 按地址清持久数据(静态覆盖/时间轴
                    // 轨道,不要求挂载句柄)+ 子锚点解绑定格折进同一事务;
                    // 会话清理走共用实现
                    removeAnchor(
                      sheet,
                      anchorMenu.key,
                      collectAnchorChildResets(sheet, anchorMenu.key),
                    )
                    afterSceneObjectDeleted('anchor', anchorMenu.key)
                  },
                })}
                onClose={closeAnchorMenu}
              />
            )}
            {!shotView && (drawing || editingPathMeta) && (
              <PathInspector
                key={editingPath ?? 'drawing'}
                sheet={sheet}
                path={editingPathMeta}
                drawing={drawing}
                onDraw={() => {
                  if (collaboration && editingPath)
                    collaboration.drawPath('path:' + editingPath)
                  else if (userCanEdit()) setDrawing(true)
                }}
                onFinish={drawing ? finishDrawing : exitPathEdit}
                onAddPoint={() => editingPath && appendPathPoint(editingPath)}
                onDeleteSelected={deleteSelectedPathPoint}
                pointKey={
                  selectedPathPoint?.metaKey === editingPath
                    ? selectedPathPoint.key
                    : null
                }
                onSelectPoint={(key) => {
                  if (editingPath)
                    setSelectedPathPoint({metaKey: editingPath, key})
                }}
                menu={
                  pathMenu?.target === 'point' &&
                  pathMenu.metaKey === editingPath
                    ? {...pathMenu, onClose: closePathMenu}
                    : undefined
                }
                onPinAtPlayhead={pinPathPointAtPlayhead}
                progressKeyframes={progressKeyframes}
              />
            )}
          </>
        )}
        <Canvas
          events={viewportEvents}
          ref={bindCanvas}
          dpr={captureOnly ? 1 : [1.5, 2]}
          linear
          shadows="percentage"
          gl={{preserveDrawingBuffer: true}}
          frameloop="demand"
          // 点到空处取消选中,gizmo 随之消失;放置模式下点空处是确认落点,不动选中
          onPointerMissed={(event) => {
            if (captureOnly || event.shiftKey) return
            if (!placing && !getPoseSession())
              getWorkbenchSync()?.setSelection([])
            // 控制点也取消选中,但路径编辑模式保持(编辑态是"粘"的)
            setSelectedPathPoint(null)
          }}
        >
          <SceneSheet sheet={sheet} hidden={hiddenObjects}>
            <ExportRenderContextBridge
              isolated={captureOnly}
              ready={!captureOnly || firstScreenReady}
              onReady={captureOnly ? setCaptureRendererReady : undefined}
            />
            {!captureOnly && <HostFlowsDropPointCapture />}
            {workspaceVisible && <BoneMaskView sheet={sheet} />}
            {workspaceVisible && <ViewportCursor marker={cursorMarker} />}
            {!captureOnly && (
              <BoxSelectController
                pickRef={pickRef}
                solid={solidPicker}
                multi={solidTools?.multi}
                enabled={!solidTools?.gesture && canUseModeling && !freeRoam}
                onRectChange={showBoxSelectRect}
                onSelect={applyBoxSelection}
              />
            )}
            {!captureOnly && directorCamera && (
              <MainOrbitControls
                camera={directorCamera}
                target={director.target}
                selectionBounds={selectionBounds}
                enabled={!shotView && !drawing && !sketch}
                roamActive={freeRoam}
                roamSpeed={freeRoamSpeed}
                onRoamSpeedChange={setFreeRoamSpeed}
                onRoamExit={exitFreeRoam}
              />
            )}
            {!captureOnly && !shotView && isManga && (
              <MangaViewportFrame mode={renderMode} options={mangaOptions} />
            )}
            {!captureOnly && !shotView && (
              <GizmoNav renderPriority={isManga ? 1.25 : 1} layout={gizmo} />
            )}
            {drawing && !readOnly && !shotView ? (
              <PathDrawRig onPoint={drawPoint} onFinish={finishDrawing} />
            ) : (
              <ExitPathEditOnEmptyClick
                isEditing={isPathEditing}
                onExit={exitPathEditOnBlur}
              />
            )}
            {cameras.map((entry) => (
              <ShotCamera
                key={entry.cameraKey}
                cameraKey={entry.cameraKey}
                isActive={
                  !captureOnly && entry.cameraKey === activeCamera?.cameraKey
                }
                shotView={shotView}
                navigationRef={navigationRef}
                lockToView={cameraLocked && !exporting && !outputBusy}
                onDrivenCameraChange={setDrivenCameraKey}
                orbitTarget={director.target}
                frame={frame}
                renderMode={renderMode}
                mangaOptions={mangaOptions}
                cameraObjRef={getShotRefs(entry.cameraKey).camera}
                onCameraContextMenu={(x, y) =>
                  openMenu({
                    kind: 'camera',
                    target: {cameraKey: entry.cameraKey, x, y},
                  })
                }
              />
            ))}
            <Anchors
              sheet={sheet}
              shotView={shotView}
              getAnchorRef={getAnchorRef}
            />
            {paths.map((entry) => (
              <CameraPath
                key={entry.pathKey}
                metaKey={entry.pathKey}
                color={PATH_LINE_COLOR}
                hidden={shotView || hiddenObjects.has(entry.pathKey)}
                editing={editingPath === entry.pathKey}
                gizmoMode={gizmoMode}
                selectedKey={
                  !drawing && selectedPathPoint?.metaKey === entry.pathKey
                    ? selectedPathPoint.key
                    : null
                }
                onSelectPoint={(key) =>
                  setSelectedPathPoint(
                    key ? {metaKey: entry.pathKey, key} : null,
                  )
                }
                onContextMenu={(menu) => {
                  if (!drawing) openMenu({kind: 'path', target: menu})
                }}
                progressOf={pathProgressOf(entry.pathKey)}
              />
            ))}
            {/* 背景:Blender 4.x 默认视口背景色(linear 原值构造,见 BACKGROUND) */}
            <primitive object={BACKGROUND} attach="background" />
            {/* 布光定位=布局演示:半球光兜底(任何机位不死黑)+ 一盏主光给
              明暗面和投影(形态可读);灯固定在世界坐标、不跟相机走,
              编辑预览和录制成片一致。主光可编辑,角度在 studio 里调 */}
            <ambientLight intensity={0.3} />
            <hemisphereLight args={['#ffffff', '#444444', 1.1]} />
            <EnvLighting />
            <e.directionalLight
              theatreKey="Key Light"
              visible={!hiddenObjects.has('Key Light')}
              castShadow
              intensity={1.4}
              position={[10, 20, 10]}
              shadow-mapSize={[2048, 2048]}
              shadow-bias={-0.0001}
              shadow-camera-left={-30}
              shadow-camera-right={30}
              shadow-camera-top={30}
              shadow-camera-bottom={-30}
              shadow-camera-far={80}
            />
            {!captureOnly && (
              <PerspectiveCamera
                ref={setDirectorCamera}
                makeDefault={!shotView}
                position={director.position}
                fov={75}
              />
            )}
            {includeDemoModel && (
              <Suspense fallback={null}>
                <InitialLoadProbe gateKey={SCENE_MODEL_GATE_KEY}>
                  <Model
                    selectLocked={!!placing}
                    dracoDecoderPath={demoDracoDecoderPath}
                  />
                </InitialLoadProbe>
              </Suspense>
            )}
            <PlacementRig
              placing={placing}
              getPlacing={readOnly ? () => nativePlacement.preview : getPlacing}
              onConfirm={readOnly ? nativePlacement.confirm : confirmPlacing}
              onCancel={cancelPlacement}
            />
            <ModelingContext.Provider value={solids}>
              <PlacedModels
                sheet={sheet}
                project={project}
                pendingEntries={pendingEntries}
                characterNameStyle={
                  characterNamesVisible && !shotView
                    ? isManga
                      ? 'manga'
                      : 'original'
                    : undefined
                }
                onPersisted={clearPending}
                selectLocked={!!placing}
                onObjectMenu={(key, x, y) =>
                  openMenu({kind: 'object', target: {key, x, y}})
                }
              />
            </ModelingContext.Provider>
            {collaboration && !captureOnly && (
              <>
                <SharedMarkers shared={collaboration} />
                {!shotView && <SharedPathDrawRig shared={collaboration} />}
              </>
            )}
            <SelectionGizmo
              collaboration={collaboration}
              hidden={
                !sharedTransformAllowed ||
                !!placing ||
                exporting ||
                editingSolid ||
                !!primitiveCreation ||
                !!sketch ||
                !!editingPath ||
                drawing ||
                !!presetDrag ||
                !!poseSessionKey ||
                freeRoam
              }
              outlineOnly={shotView}
              mode={gizmoMode}
            />
            {presetDrag && presetDrag.owner === collaboration && (
              <PathPresetDropRig
                sharedGuard={
                  collaboration ? () => collaboration.canEdit() : undefined
                }
                heightY={pathPresetHeight()}
                onConfirm={(p) => {
                  placePresetPath(presetDrag.preset, p, presetDrag.base)
                  setPresetDrag(null)
                }}
                onCancel={() => setPresetDrag(null)}
              />
            )}
            {!captureOnly && <GroundGrid shotView={shotView} />}
          </SceneSheet>
        </Canvas>
        {!captureOnly && (
          <div
            aria-hidden
            className="cs-box-select"
            hidden
            ref={boxSelectOverlayRef}
          />
        )}
        {freeRoam && !captureOnly && (
          <div
            className="cs-free-roam-hud"
            role="region"
            aria-label={t('pg.freeRoam.active')}
          >
            <div className="cs-free-roam-keys">
              <span>
                <kbd>W A S D</kbd> {t('pg.freeRoam.move')}
              </span>
              <span>
                <kbd>Q E</kbd> {t('pg.freeRoam.vertical')}
              </span>
              <span>
                <kbd>{t('pg.freeRoam.mouse')}</kbd> {t('pg.freeRoam.look')}
              </span>
              <span>
                <kbd>Shift</kbd> {t('pg.freeRoam.faster')}
              </span>
              <span>
                <kbd>{t('pg.freeRoam.wheel')}</kbd>{' '}
                {t('pg.freeRoam.speedControl')}
              </span>
            </div>
            <output className="cs-free-roam-speed" aria-live="polite">
              {t('pg.freeRoam.speed', {speed: freeRoamSpeed.toFixed(1)})}
            </output>
            <Button
              type="button"
              className="cs-free-roam-exit"
              onClick={exitFreeRoam}
            >
              <kbd>Esc</kbd> {t('pg.freeRoam.exit')}
            </Button>
          </div>
        )}
        {/* 首屏遮罩(firstScreenGate 机制):工程就绪 + 首批模型落定前盖住
          全场,避免顶栏/轴向控制器等同步部件先蹦出来的参差开场;落定后
          淡出卸载,之后不再遮盖(后续放置走各自的加载态) */}
        {!captureOnly && !coverGone && (
          <div
            aria-hidden
            className="cs-first-screen"
            data-ready={firstScreenReady ? '' : undefined}
            style={{zIndex: getUiConfig().zIndexBase + 100}}
          >
            <div className="cs-first-screen-spinner" />
          </div>
        )}
      </div>
    </SceneI18nRoot>
  )
}

/**
 * i18n 嵌套判定(spec §7):宿主树已包 studio 的 I18nProvider →
 * 原样渲染,语言以宿主为准(ui.locale 不生效);否则自包一层,
 * ui.locale 仅在这个自包分支生效(经 setLanguage 应用到 studio
 * i18n 单例——t/translate 读本单例,子树级隔离无从谈起,自包场景
 * = 无宿主 i18n 的独立挂载,全局应用即预期行为)。
 * 抽出成组件便于脱离整树做单测(HostFlowsWiring 先例)。
 */
export function SceneI18nRoot({children}: {children: React.ReactNode}) {
  const hostI18n = useContext(I18nContext)
  if (hostI18n) return <>{children}</>
  return <SceneI18n>{children}</SceneI18n>
}

/** 自包分支:I18nProvider 订阅 studio 单例语言变化;locale 一次性应用 */
function SceneI18n({children}: {children: React.ReactNode}) {
  const locale = getUiConfig().locale
  useEffect(() => {
    if (!locale) return
    setWorkbenchLocale(locale)
  }, [locale])
  return <I18nProvider>{children}</I18nProvider>
}

/**
 * 路径编辑模式下点到真空 = 路径失焦,退出编辑模式(和"选中切到别的
 * 对象"同一条失焦规则,对齐 Blender 编辑模式跟活动物体走)。
 * 不挂在 Canvas 的 onPointerMissed 上:r3f 的"未命中"判定在递归命中
 * 和交互集合上和我们想要的不完全是一回事,自己监听画布 click、自己做
 * 一次射线检查,命中对象沿父链找得到事件处理器就不算空点。
 * 拖过的点击(转视角/gizmo/拖手柄)不算;gizmo 点按有屏蔽窗口兜底。
 */
function ExitPathEditOnEmptyClick({
  isEditing,
  onExit,
}: {
  isEditing: () => boolean
  onExit: () => void
}) {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const scene = useThree((s) => s.scene)
  useEffect(() => {
    const raycaster = new Raycaster()
    const ndc = new Vector2()
    let downAt: [number, number] | null = null
    const onDown = (e: PointerEvent) => {
      downAt = [e.clientX, e.clientY]
    }
    const onClick = (e: MouseEvent) => {
      if (!isEditing()) return
      if (isSelectSuppressed()) return
      // 按下和抬起位置差太多 = 拖拽收尾,不是点
      if (
        downAt &&
        Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4
      )
        return
      const rect = gl.domElement.getBoundingClientRect()
      ndc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -(((e.clientY - rect.top) / rect.height) * 2 - 1),
      )
      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObjects(scene.children, true)
      for (const h of hits) {
        if (!visibleInViewport(h.object)) continue
        let o: Object3D | null = h.object
        while (o) {
          const handlers = (o as any).__r3f?.handlers
          if (handlers && Object.keys(handlers).length > 0) return
          o = o.parent
        }
      }
      onExit()
    }
    window.addEventListener('pointerdown', onDown, true)
    gl.domElement.addEventListener('click', onClick)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      gl.domElement.removeEventListener('click', onClick)
    }
  }, [gl, camera, scene, isEditing, onExit])
  return null
}

/**
 * 宿主拖拽落点的上下文捕获:把 gl/camera 塞进 hostFlows 模块,
 * 宿主 dropPointFromClient 闭包读取。挂 Canvas 子树,卸载即清。
 */
function HostFlowsDropPointCapture() {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    setDropPointContext({gl, camera})
    return () => setDropPointContext(null)
  }, [gl, camera])
  return null
}

/**
 * 把 R3F 的 renderer/scene/camera 暴露给 Previs 导出核心。
 * 导出核心只拿 Three 对象与手动推进函数,不查询 DOM canvas。
 */
function ExportRenderContextBridge({
  isolated,
  ready,
  onReady,
}: {
  isolated: boolean
  ready: boolean
  onReady?: (ready: boolean) => void
}) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const setFrameloop = useThree((s) => s.setFrameloop)
  const advance = useThree((s) => s.advance)
  const invalidate = useThree((s) => s.invalidate)
  // 同步读 store,不能捕获渲染时的 frameloop:导出内部会把 frameloop
  // 切到 never 再恢复,渲染闭包里的旧值会让下一次导出漏切循环。
  const store = useStore()

  useEffect(() => {
    if (!ready) return
    const unregister = registerExportRenderContext({
      isolated,
      renderer: gl,
      scene,
      getCamera: (cameraKey) =>
        (getShotCameraObjects().get(cameraKey) as
          | PerspectiveCameraImpl
          | undefined) ?? null,
      getCanvasSize: () => {
        const size = gl.getDrawingBufferSize(new Vector2())
        return {width: size.x, height: size.y}
      },
      getFrameloop: () => store.getState().frameloop as FrameloopMode,
      setFrameloop,
      advance: (timestampMs) => advance(timestampMs, false),
      invalidate,
    })
    onReady?.(true)
    return unregister
  }, [
    advance,
    gl,
    invalidate,
    isolated,
    onReady,
    ready,
    scene,
    setFrameloop,
    store,
  ])
  return null
}

/** 句柄交付/清理独立成组件,便于脱离整树做单测。 */
export function HostFlowsWiring({
  flows,
  onFlows,
}: {
  flows: WorkbenchFlows
  onFlows?: (f: WorkbenchFlows) => void
}) {
  useEffect(() => {
    setHostFlowsHandle(flows)
    onFlows?.(flows)
    return () => setHostFlowsHandle(null)
  }, [flows, onFlows])
  return null
}

function BoneMaskView({sheet}: {sheet: ISheet}) {
  const view = useRef<Parameters<typeof registerBoneMaskView>[1] | undefined>(
    undefined,
  )
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  useLayoutEffect(() => {
    const host = gl.domElement?.parentElement
    if (!host) return
    view.current = {host, invalidate}
    const dispose = registerBoneMaskView(sheet, view.current)
    return () => {
      dispose()
      view.current = undefined
    }
  }, [sheet, gl, invalidate])
  useFrame(({camera}) => view.current?.project?.(camera))
  return null
}
