import {transformShortcut} from '../viewportKeymap'
import {
  beginInteraction,
  registerShortcuts,
  setInteractionContext,
} from '../interaction'
import {grabInProgress, useModalGrab} from '../modalGrab'
import {legacyModalTarget} from './legacyModal'
// packages/workbench/src/scene/poseMode/PoseModeRig.tsx
/**
 * 姿势模式运行时:IK 控制点的生命周期、每帧求解、按手势提交。
 * 会话命中时由 PlacedModelCore 挂载;卸载(模型删除/会话切换)即 dispose 干净。
 */
import {useEffect, useMemo, useRef} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import {onChange, val} from '@dreamerbird/core'
import type {ISheet, ISheetObject} from '@dreamerbird/core'
import {Quaternion, Raycaster, Scene, Vector2, Vector3} from 'three'
import type {Group} from 'three'
import {SkeletonRig} from '@dreamerbird/threeik'
import {createSkeletonControls} from '@dreamerbird/threeik/controls'
import type {
  LimbControlHandle,
  LimbControlSpec,
} from '@dreamerbird/threeik/controls'
import {
  deriveHumanoidFacing,
  measureSkeletonScale,
  resolveControlSpec,
  findRootBone,
} from './controlSpec'
import {
  createFullbodyControls,
  MARKER_COLOR,
  type SharedPoseControl,
} from './fullbodyControls'
import {hasBakedPoseAt} from '../animationStrips/model'
import {resolveFullbodyRig} from './fullbodyPoints'
import {
  poseKeyEdit,
  getPoseKeyframeValue,
  getPoseKeyframeCount,
  commitPoseSession,
  preparePoseSession,
  writeLivePose,
} from './poseTrack'
import {parsePoseValue, serializeCustomPose} from './poseValue'
import {composePose, type SharedRig} from '../collaboration/domainIK'
import type {PreparePose} from './poseTrack'
import {
  supportedModesForSelection,
  resolvePoseModeSwitch,
} from './selectionModes'
import {
  clearPoseSession,
  getPoseManipulatorMode,
  getPoseEditMode,
  getJointLimits,
  setJointLimits,
  setPoseEditMode,
  setPoseTools,
  getPoseSession,
  isPoseDirty,
  markPoseDirty,
  onPoseExitRequested,
  onPoseEditModeChange,
  onPoseManipulatorModeChange,
  setPoseHitTester,
  setFullbodyAvailable,
  setPoseManipulatorMode,
  setPoseSelectionModes,
  setPoseSessionFrame,
  usePoseSession,
} from './poseSession'
import type {PoseManipulatorMode} from './poseSession'
import {registerPoseSessionRig} from '../agent/runtime/poseSessionRuntime'
import {getExportAnimationTime} from '../videoExport/exportAnimationClock'
import {applyPose, capturePose} from '../assetLibrary/pose'
import {useProjectUserEditing} from '../projectUserEditing'
import {useSharedUiEditing} from '../collaboration/sharedUiEditing'

const emptyScrub = () => ({
  capture() {},
  reset() {},
  commit() {},
  discard() {},
})

export function PoseModeRig({
  instance,
  sheetObject,
  placementKey,
  sheet,
  preparePose,
}: {
  instance: Group
  sheetObject: ISheetObject<any>
  placementKey: string
  sheet: ISheet
  preparePose?: PreparePose
}): null {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const scene = useThree((s) => s.scene)
  // drei makeDefault 的轨道控制器:拖控制球期间锁住,防视角跟转
  const orbitControls = useThree((s) => s.controls) as unknown as {
    enabled: boolean
  } | null
  const invalidate = useThree((s) => s.invalidate)
  const userEditing = useProjectUserEditing(sheet.address?.projectId)
  const session = usePoseSession()
  const sharedObject = session?.target === 'scene' ? sheetObject : undefined
  const sharedFk = useSharedUiEditing(sharedObject, 'fk')
  const sharedIk = useSharedUiEditing(sharedObject, 'ik')
  const sharedKey = useSharedUiEditing(sharedObject, 'pose_key')
  const shared = sharedFk ?? sharedIk ?? sharedKey
  const draftGuard =
    session?.target === 'draft' ? session.draft.canEditSharedAction : undefined
  const sharedDraft = useSharedUiEditing(
    draftGuard ? sheetObject : undefined,
    'action_key',
  )
  const editing = useMemo(() => {
    const api = shared ?? sharedDraft
    if (!api) return userEditing
    const canEdit =
      draftGuard ??
      (() => api.accepts('fk') || api.accepts('ik') || api.accepts('pose_key'))
    return {
      get readOnly() {
        return !canEdit()
      },
      subscribe: api.subscribe,
      guard: () => canEdit,
      onCancel: (cancel: () => void) =>
        api.subscribe(() => {
          if (!canEdit()) cancel()
        }),
    }
  }, [shared, sharedDraft, draftGuard, userEditing])
  const modal = useModalGrab(editing, 'pose')
  const ctlRef = useRef<
    | ReturnType<typeof createFullbodyControls>
    | ReturnType<typeof createLegacyControls>
    | null
  >(null)
  const solverRef = useRef<'fullbody' | 'legacy'>('fullbody')
  const pressingRef = useRef(false)
  const lastSelectedRef = useRef<string | null>(null)
  const preparePoseRef = useRef(preparePose)
  preparePoseRef.current = preparePose

  useEffect(() => {
    if (!session || session.key !== placementKey) return
    // 播放中进会话:先暂停(spec §8.1.1)——否则播放头锁与播放钟打架,
    // Rig 的 useFrame 播放时早退 IK 永不求解;脏 Esc 还会把 mixer 帧
    // 烤进姿势关键帧。必须在 determinePoseFrameMode 读 position 之前,
    // 保证读到的播放头稳定
    if (val(sheet.sequence.pointer.playing)) sheet.sequence.pause()
    const rootBone = findRootBone(instance)
    if (!rootBone) {
      clearPoseSession()
      return
    }
    const baseline = capturePose(instance)
    const frame = preparePoseSession(
      session,
      instance,
      sheetObject,
      preparePoseRef.current,
    )
    instance.updateMatrixWorld(true)
    if (frame) setPoseSessionFrame(placementKey, frame)
    let orbitWasEnabled: boolean | undefined
    const inputCanvas = editing.readOnly
      ? document.createElement('canvas')
      : gl.domElement
    const controlsScene = inputCanvas === gl.domElement ? scene : new Scene()
    // Explicit scene/static targets are interactive workbench edits. The
    // targetless Agent API and action drafts have their own commit boundary.
    const live = session.target === 'scene' || session.target === 'static'
    const poseState = () => {
      const {pose, poseAdjustments, defaultPose} = sheetObject.value
      return {pose, poseAdjustments, defaultPose}
    }
    let applied = live ? poseState() : undefined
    let sharedOperation: 'fk' | 'ik' | 'pose_key' | undefined
    let rigRevision: number | undefined
    let rig: SharedRig | undefined
    let rawPose: string | undefined
    let bones: ReturnType<typeof composePose>
    const committedBones = () => {
      const raw = sheetObject.value.pose
      const revision = shared?.revision()
      if (raw !== rawPose || revision !== rigRevision) {
        rawPose = raw
        rigRevision = revision
        rig = shared?.rig()
        bones = composePose(raw, rig)
      }
      return bones
    }
    const sharedControls: SharedPoseControl | undefined = shared && {
      allows(mode, point) {
        if (mode === 'fk') {
          if (!shared.accepts('fk') && shared.accepts('pose_key')) return true
          const bones = committedBones()
          return (
            !!bones &&
            shared.accepts('fk') &&
            Object.hasOwn(bones, point.bone.name)
          )
        }
        if (point.offset) return false
        if (
          !shared.accepts('ik') &&
          !(shared.accepts('pose_key') && getPoseKeyframeCount(sheetObject))
        )
          return false
        committedBones()
        const registered = rig?.points[point.id]
        return (
          registered?.bone === point.bone.name &&
          registered.root === point.localRoot.name
        )
      },
      begin(mode, point) {
        if (!shared.ready() || !sharedControls?.allows(mode, point)) return
        const base = shared.revision()
        const direct = mode === 'fk' ? 'fk' : 'ik'
        const operation = shared.accepts(direct) ? direct : 'pose_key'
        const sequence = sheetObject.sheet.sequence
        const at = sequence.position
        const covered = () =>
          operation === 'pose_key' &&
          hasBakedPoseAt(sheetObject.value.animationTracks, at)
        if (covered()) return
        sharedOperation = operation
        const before = point.bone.quaternion.clone().normalize()
        const origin = point.bone.getWorldPosition(new Vector3())
        return (position, additional = []) => {
          sharedOperation = undefined
          if (!shared.accepts(operation) || covered()) return
          const {quaternion, name} = point.bone
          const changed =
            mode === 'fk'
              ? before.angleTo(quaternion.clone().normalize()) >= 1e-5
              : origin.distanceToSquared(position) >= 1e-12
          if (!changed && !additional.length) return
          if (operation === 'pose_key') {
            if (sequence.position !== at) return
            const pose = parsePoseValue(
              getPoseKeyframeValue(sheetObject, at) ?? sheetObject.value.pose,
            )
            const bones = pose?.kind === 'custom' ? pose.bones : undefined
            const next =
              mode === 'fk' && bones && Object.hasOwn(bones, name)
                ? {
                    ...bones,
                    [name]: {
                      ...bones[name],
                      rotation: quaternion.toArray() as [
                        number,
                        number,
                        number,
                        number,
                      ],
                    },
                  }
                : capturePose(instance)
            void shared.submit(
              [poseKeyEdit(sheetObject, serializeCustomPose(next), at)],
              base,
            )
            return
          }
          if (operation === 'fk') {
            void shared.submit(
              [
                {
                  object: sheetObject,
                  operation,
                  args: [name, quaternion.toArray()],
                },
              ],
              base,
            )
            return
          }
          const targets = additional.map(({point, position}) => [
            point.id,
            position.toArray(),
          ])
          if (changed) targets.unshift([point.id, position.toArray()])
          const [args, ...rest] = targets
          const options =
            mode === 'fullbody'
              ? {
                  mode,
                  ...(rest.length ? {targets: JSON.stringify(rest)} : {}),
                }
              : undefined
          void shared.submit(
            [{object: sheetObject, operation, args, options}],
            base,
          )
        }
      },
    }
    const finishEdit = () => {
      if (
        shared ||
        getPoseSession() !== session ||
        (editing.readOnly && session.target !== undefined)
      )
        return
      if (!live) return markPoseDirty()
      ctlRef.current?.flush()
      if (session.target === 'scene') {
        writeLivePose(sheetObject, serializeCustomPose(capturePose(instance)))
      } else commitPoseSession(session, instance, sheetObject, frame)
      applied = poseState()
    }

    let legacyGesture: ReturnType<typeof beginInteraction>
    let moved = false
    const dragControl = {
      lock() {
        if (
          solverRef.current === 'legacy' &&
          !legacyGesture &&
          !editing.readOnly
        ) {
          const before = capturePose(instance)
          moved = false
          legacyGesture = beginInteraction({
            tool: 'pose-ik',
            mode: 'pose',
            region: 'viewport',
            element: inputCanvas,
            cancel() {
              legacyGesture?.end()
              legacyGesture = undefined
              dragControl.unlock()
              applyPose(instance, before)
              mountControls(ctlRef.current?.getSelected() ?? undefined)
              applyPose(instance, before)
              instance.updateMatrixWorld(true)
              invalidate()
            },
            confirm() {
              legacyGesture?.end()
              legacyGesture = undefined
              if (moved) finishEdit()
            },
          })
        }
        if (!orbitControls || orbitWasEnabled !== undefined) return
        orbitWasEnabled = orbitControls.enabled
        orbitControls.enabled = false
      },
      unlock() {
        if (!orbitControls || orbitWasEnabled === undefined) return
        orbitControls.enabled = orbitWasEnabled
        orbitWasEnabled = undefined
      },
    }
    const mountControls = (selection?: string) => {
      // Never flush the previous solver here: its targets still hold the
      // canceled preview and would overwrite the restored bone snapshot.
      ctlRef.current?.dispose()
      pressingRef.current = false
      instance.updateMatrixWorld(true)
      const facing = deriveHumanoidFacing(instance) ?? new Vector3(0, 0, -1)
      const scale = measureSkeletonScale(instance)
      const fullbody = resolveFullbodyRig(instance, facing)
      setFullbodyAvailable(!!fullbody)
      const context = {
        scene: controlsScene,
        camera,
        dom: inputCanvas,
        scale,
        dragControl,
      }
      const fullbodyControls = fullbody
        ? createFullbodyControls({
            ...context,
            rig: fullbody,
            poseRoot: instance,
            invalidate,
            onEdit: finishEdit,
            shared: sharedControls,
            onSettingsChange: ({mode, limits}) => {
              if (getPoseSession() !== session) return
              setJointLimits(limits)
              setPoseEditMode(mode)
              if (mode === 'fk') setPoseManipulatorMode('rotate')
              const current = ctlRef.current
              if (current) setPoseSelectionModes(current.getSelectionModes())
            },
          })
        : undefined
      const ctl =
        fullbodyControls ??
        (shared
          ? null
          : createLegacyControls(instance, rootBone, facing, context))
      ctlRef.current = ctl
      if (fullbodyControls) {
        const mode = getPoseEditMode()
        const defaultToFk =
          sharedControls &&
          mode === 'local' &&
          (shared?.accepts('fk') || shared?.accepts('pose_key')) &&
          !fullbody!.points.some((point) => sharedControls.allows(mode, point))
        fullbodyControls.setPoseSettings({
          mode: defaultToFk ? 'fk' : mode,
          limits: getJointLimits(),
        })
        if (!editing.readOnly && !shared)
          setPoseTools(session, fullbodyControls)
      }
      solverRef.current = fullbody ? 'fullbody' : 'legacy'
      lastSelectedRef.current = null
      setPoseSelectionModes({move: getPoseEditMode() !== 'fk', rotate: true})
      ctl?.setManipulatorMode(getPoseManipulatorMode())
      if (selection) ctl?.select(selection)
      ;(window as any).__poseDebug = {
        ctl,
        camera,
        engine: solverRef.current,
        instance,
      }
      invalidate()
    }
    mountControls()
    if (!ctlRef.current) {
      delete (window as any).__poseDebug
      clearPoseSession()
      return
    }

    // The placement renderer yields bone ownership to the rig. Replay
    // undo/redo and remote changes here without re-solving our own writes.
    const offValues = live
      ? sheetObject.onValuesChange(() => {
          if (getPoseSession() !== session || !applied) return
          const next = poseState()
          if (
            next.pose === applied.pose &&
            next.poseAdjustments === applied.poseAdjustments &&
            next.defaultPose === applied.defaultPose
          )
            return
          applied = next
          modal.cancel()
          legacyGesture?.cancel()
          const selected = ctlRef.current?.getSelected()
          ctlRef.current?.dispose()
          ctlRef.current = null
          preparePoseRef.current?.(session.target!, sheet.sequence.position)
          mountControls(selected ?? undefined)
        })
      : undefined

    const down = () => {
      if (editing.readOnly) return
      pressingRef.current = true
      invalidate()
    }
    const move = () => {
      if (legacyGesture?.active()) moved = true
    }
    const up = () => {
      pressingRef.current = false
      legacyGesture?.confirm()
      invalidate()
    }
    const cancel = () => {
      pressingRef.current = false
      legacyGesture?.cancel()
      invalidate()
    }
    inputCanvas.addEventListener('pointerdown', down)
    inputCanvas.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)

    const onKey = (ev: KeyboardEvent) => {
      if (
        editing.readOnly ||
        pressingRef.current ||
        grabInProgress() ||
        getPoseSession() !== session
      )
        return
      const action = transformShortcut(ev, 'pose')
      if (action !== 'translate' && action !== 'rotate') return
      const ctl = ctlRef.current
      const selected = ctl?.getSelected()
      const support = ctl?.getSelectionModes()
      if (
        !ctl ||
        !selected ||
        !support ||
        (action === 'translate' ? !support.move : !support.rotate)
      )
        return
      const fullbodyTarget =
        'setIkTarget' in ctl ? ctl.getModalTarget(selected, action) : undefined
      const target = fullbodyTarget ?? ctl.getModalTarget(selected, action)
      if (!target) return
      const submit =
        sharedControls && fullbodyTarget
          ? sharedControls.begin(getPoseEditMode(), fullbodyTarget.spec)
          : undefined
      if (shared && !submit) return
      const before = capturePose(instance)
      const restore = () => {
        applyPose(instance, before)
        instance.updateMatrixWorld(true)
      }
      let previewed = false
      let changed = false
      let position = target.startPos
      const started = modal.start({
        ...(shared || sharedDraft ? {openScrub: emptyScrub} : {}),
        startPos: target.startPos,
        dragging: false,
        mode: action,
        // The modal resolves global/local itself (including repeated X/Y/Z).
        orientation: target.orientation,
        exclude: [instance],
        capture: (_scrub, worldPos, delta) => {
          restore()
          position = worldPos.clone()
          changed = target.apply(worldPos, delta.rotation)
          previewed = true
          invalidate()
        },
        onEnd: (commit) => {
          if (!previewed) return
          target.end()
          if (commit && changed && !submit) finishEdit()
          else {
            if (commit && changed) submit?.(position)
            restore()
            if (getPoseSession() === session && ctlRef.current === ctl) {
              mountControls(selected)
              // A legacy rig's initial solve can introduce tiny offsets.
              restore()
            }
          }
          invalidate()
        },
      })
      if (started) {
        setPoseManipulatorMode(action === 'translate' ? 'move' : 'rotate')
        ev.preventDefault()
        ev.stopPropagation()
      }
    }
    const offShortcuts = registerShortcuts('pose', onKey)
    const offContext = setInteractionContext(
      {mode: 'pose', region: 'viewport'},
      10,
    )

    // 共享状态 → threeIK:顶部按钮切换时转发;进会话用记住的偏好初始化
    const offMode = onPoseManipulatorModeChange((m) => {
      ctlRef.current?.setManipulatorMode(m)
      invalidate()
    })
    const offEditMode = onPoseEditModeChange((mode) => {
      const ctl = ctlRef.current
      if (ctl && 'setEditMode' in ctl && ctl.getPoseSettings().mode !== mode)
        ctl.setEditMode(mode)
      invalidate()
    })
    const offShared = shared?.subscribe(() => {
      if (!sharedOperation || shared.accepts(sharedOperation)) return
      sharedOperation = undefined
      modal.cancel()
      const ctl = ctlRef.current
      if (ctl && 'cancelGesture' in ctl) ctl.cancelGesture()
    })

    // 双击空白退出的命中测试:点在被摆模型或控制球上不算空白
    const raycaster = new Raycaster()
    const ndc = new Vector2()
    setPoseHitTester(({clientX, clientY}) => {
      const rect = gl.domElement.getBoundingClientRect()
      ndc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -(((clientY - rect.top) / rect.height) * 2 - 1),
      )
      raycaster.setFromCamera(ndc, camera)
      const balls =
        ctlRef.current?.targets
          .map((t) => t.ball)
          .filter((ball) => ball.visible) ?? []
      return raycaster.intersectObjects([instance, ...balls], true).length > 0
    })

    const lockedPosition = sheet.sequence.position
    const offPosition =
      session.target === 'draft'
        ? undefined
        : onChange(sheet.sequence.pointer.position, (position) => {
            if (
              getPoseSession() === session &&
              Math.abs(position - lockedPosition) > 1e-6
            ) {
              sheet.sequence.position = lockedPosition
            }
          })

    const commitSession = (force = false) => {
      if (getPoseSession() !== session) return
      try {
        modal.cancel()
        if (!shared && !live && (force || isPoseDirty())) {
          ctlRef.current?.flush()
          commitPoseSession(session, instance, sheetObject, frame)
        }
      } finally {
        if (getPoseSession() === session) clearPoseSession()
      }
    }
    const cancelSession = () => {
      if (getPoseSession() !== session) return
      modal.cancel()
      if (editing.readOnly) {
        pressingRef.current = false
        ctlRef.current?.dispose()
        ctlRef.current = null
        dragControl.unlock()
        if (!live) applyPose(instance, baseline)
        instance.updateMatrixWorld(true)
        invalidate()
      }
      clearPoseSession()
      if (session.target === 'draft') session.draft.onCancel?.()
    }
    const offExit = onPoseExitRequested((key, action) => {
      if (key !== placementKey || getPoseSession() !== session) return
      if (
        editing.readOnly ||
        action === 'cancel' ||
        (session.target === 'draft' && action !== 'save')
      )
        cancelSession()
      else commitSession(action === 'save')
    })
    const offCancel = editing.onCancel(cancelSession)

    // Agent 姿势会话句柄(poses.session.commit/cancel):commit 与 UI 退出
    // 同一提交路径;cancel 不写回,会话清除后姿势应用 effect 把当前值
    // 补刷回骨骼(poseModeActive 翻转触发,见 PlacementManager)
    const unregisterSessionRig = registerPoseSessionRig(placementKey, {
      get fullbody() {
        const controls = ctlRef.current
        return !shared && controls && 'setIkTarget' in controls
          ? controls
          : undefined
      },
      commit: commitSession,
      cancel: cancelSession,
    })

    invalidate() // 进姿势模式首帧:控制球立刻可见
    return () => {
      modal.cancel()
      offShared?.()
      offValues?.()
      legacyGesture?.end()
      dragControl.unlock()
      pressingRef.current = false
      inputCanvas.removeEventListener('pointerdown', down)
      inputCanvas.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      unregisterSessionRig()
      offCancel()
      offExit()
      offMode()
      offEditMode()
      offPosition?.()
      setPoseHitTester(null)
      offShortcuts()
      offContext()
      ctlRef.current?.dispose()
      ctlRef.current = null
      lastSelectedRef.current = null
      delete (window as any).__poseDebug
      // 会话外因素卸载(模型被删等):实例已毁,跳过提交只清会话态。
      // 按键清:A→B 直接切换时 session 已是 B,不能把它抹掉(切换坍塌)
      if (getPoseSession() === session) clearPoseSession()
      invalidate()
    }
  }, [
    instance,
    sheetObject,
    placementKey,
    session,
    sheet,
    scene,
    camera,
    gl,
    orbitControls,
    invalidate,
    sharedDraft,
    editing,
    shared,
    modal.start,
    modal.cancel,
  ])

  useFrame((_, delta) => {
    const ctl = ctlRef.current
    if (!ctl) return
    // 离线导出由导出核心逐帧写姿势;绝不能用导出帧的毫秒 delta 推 IK。
    if (getExportAnimationTime() !== null) return
    if (val(sheet.sequence.pointer.playing)) return // 播放时 mixer 写骨骼,不抢
    ctl.update(delta)
    // 选中态轮询:threeIK 无选中事件,getSelected() 是便宜字段读。
    // 变化时刷新支持集(顶栏禁用)并自动切到可用模式(单模式点)
    const sel = ctl.getSelected()
    if (sel !== lastSelectedRef.current) {
      lastSelectedRef.current = sel
      const support = ctl.getSelectionModes()
      setPoseSelectionModes(support)
      const next = resolvePoseModeSwitch(support, getPoseManipulatorMode())
      if (next) setPoseManipulatorMode(next)
    }
    if (pressingRef.current) invalidate()
  })

  return null
}

function createLegacyControls(
  instance: Group,
  rootBone: NonNullable<ReturnType<typeof findRootBone>>,
  facing: Vector3,
  {
    scene,
    camera,
    dom,
    scale,
    dragControl,
  }: {
    scene: Parameters<typeof createSkeletonControls>[0]['scene']
    camera: Parameters<typeof createSkeletonControls>[0]['camera']
    dom: HTMLCanvasElement
    scale: number
    dragControl: NonNullable<
      Parameters<typeof createSkeletonControls>[0]['dragControl']
    >
  },
) {
  const spec = resolveControlSpec(instance, facing)
  if (!spec) return null
  const rig = new SkeletonRig(rootBone)
  rig.on('warning', (payload) =>
    console.warn('[poseMode]', (payload as {message?: string})?.message),
  )
  rig.captureBasePose()
  const ctl = createSkeletonControls({
    rig,
    scene,
    camera,
    dom,
    controls: spec.map((point) =>
      point.kind === 'limb'
        ? {
            ...point,
            color: MARKER_COLOR,
            pole: {...(point as LimbControlSpec).pole, color: MARKER_COLOR},
          }
        : {...point, color: MARKER_COLOR},
    ),
    facing,
    defaults: {
      rootRadius: 0.4 * scale,
      lookAtRadius: 0.35 * scale,
      joystickRadius: 0.16 * scale,
    },
    dragControl,
    hotkeys: false,
  })
  const names = spec.map((point) => point.name)
  const handles = names.map((name) => ctl.get(name))
  for (const handle of handles) handle?.setActive(false)
  rig.update(0)
  for (const handle of handles) handle?.setActive(true)
  instance.updateMatrixWorld(true)
  for (const point of spec) {
    if (point.kind !== 'limb') continue
    const limb = point as LimbControlSpec
    const handle = ctl.get<LimbControlHandle>(limb.name)
    if (!handle) continue
    const root = instance.getObjectByName(limb.rootBone)
    const middle = instance.getObjectByName(limb.middleBone)
    const end = instance.getObjectByName(limb.endBone)
    if (!root || !middle || !end) continue
    const rootPos = root.getWorldPosition(new Vector3())
    const axis = end.getWorldPosition(new Vector3()).sub(rootPos)
    if (axis.lengthSq() < 1e-12) continue
    axis.normalize()
    const bend = middle.getWorldPosition(new Vector3()).sub(rootPos)
    bend.addScaledVector(axis, -bend.dot(axis))
    if (bend.lengthSq() < 1e-10) continue
    handle.pole.setDirection(bend)
    const poleDir = handle.pole.ball
      .getWorldPosition(new Vector3())
      .sub(rootPos)
    poleDir.addScaledVector(axis, -poleDir.dot(axis))
    if (poleDir.lengthSq() < 1e-10) continue
    poleDir
      .normalize()
      .applyQuaternion(middle.getWorldQuaternion(new Quaternion()).invert())
    handle.modifier.updateConfig(0, {
      poleDirection: 'custom',
      poleDirectionVector: poleDir,
    })
  }
  ctl.update()
  for (const target of ctl.targets) target.ball.scale.multiplyScalar(scale)
  for (const point of spec) {
    if (point.kind === 'limb')
      ctl
        .get<LimbControlHandle>(point.name)
        ?.pole.ball.scale.multiplyScalar(scale)
  }
  return {
    targets: ctl.targets,
    getSelected: () => ctl.getSelected(),
    select: (name: string) => ctl.select(name),
    getModalTarget(selected: string, mode: 'translate' | 'rotate') {
      const target = legacyModalTarget(ctl, selected, mode)
      if (!target) return
      return {
        ...target,
        apply(position: Vector3, rotation: Quaternion) {
          const changed = target.apply(position, rotation)
          rig.update(0)
          ctl.update()
          return changed
        },
      }
    },
    setManipulatorMode: (mode: PoseManipulatorMode) =>
      ctl.setManipulatorMode(mode),
    dispose: () => ctl.dispose(),
    getSelectionModes: () =>
      supportedModesForSelection(spec, ctl.getSelected()),
    update(delta: number) {
      rig.update(delta)
      ctl.update()
    },
    flush() {
      rig.update(0)
      ctl.update()
    },
  }
}
