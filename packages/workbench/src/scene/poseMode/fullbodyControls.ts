import {
  DragTarget,
  TransformControlsDriver,
} from '@dreamerbird/threeik/controls'
import type {DragControl} from '@dreamerbird/threeik/controls'
import {
  BoxGeometry,
  Object3D,
  Plane,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
} from 'three'
import type {Camera} from 'three'
import {beginInteraction, getInteractionSnapshot} from '../interaction'
import {applyPose, capturePose} from '../assetLibrary/pose'
import {captureRestCoordinates} from './poseCoordinates'
import type {PoseBones} from './poseOverride'
import {
  limitJoint,
  maxJointAngle,
  mirrorPoseBones,
  type MirrorDirection,
} from './jointEditing'
import type {PoseEditMode, PoseManipulatorMode} from './poseSession'
import {FullbodySolver, type IKConstraint} from '@dreamerbird/threeik/fullbody'
import type {FullbodyPointSpec, resolveFullbodyRig} from './fullbodyPoints'

const MARKER_RADII = {primary: 0.029, joint: 0.017, detail: 0.011}
export const MARKER_COLOR = 0xff9f43
const SETTLE_FRAMES = 8

type Point = {
  spec: FullbodyPointSpec
  effector: Object3D
  target: DragTarget
  positionEnabled: boolean
  rotationEnabled: boolean
}

export type IkPoint = {
  pointId: string
  position: {x: number; y: number; z: number}
  quaternion: {x: number; y: number; z: number; w: number}
  canRotate: boolean
}

export type {MirrorDirection} from './jointEditing'
export type PoseSettings = {mode: PoseEditMode; limits: boolean}
export type SharedPoseControl = {
  allows(mode: PoseEditMode, point: FullbodyPointSpec): boolean
  begin(
    mode: PoseEditMode,
    point: FullbodyPointSpec,
  ):
    | ((position: Vector3, additional?: readonly PosePositionTarget[]) => void)
    | undefined
}
type PosePositionTarget = {point: FullbodyPointSpec; position: Vector3}
type TouchDrag = {point: Point; plane: Plane; offset: Vector3}

export type FkJoint = {
  jointId: string
  boneName: string
  quaternion: IkPoint['quaternion']
  maxAngle: number
}

export type IkTarget = {
  mode?: 'local' | 'fullbody'
  pointId: string
  position?: IkPoint['position']
  quaternion?: IkPoint['quaternion']
}

function describePoint({spec, effector}: Point): IkPoint {
  const {x, y, z} = effector.getWorldPosition(new Vector3())
  const rotation = effector.getWorldQuaternion(new Quaternion())
  return {
    pointId: spec.id,
    position: {x, y, z},
    quaternion: {x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w},
    canRotate: spec.rotation,
  }
}

export function createFullbodyControls({
  rig,
  poseRoot,
  scene,
  camera,
  dom,
  scale,
  dragControl,
  invalidate,
  onEdit,
  onSettingsChange,
  shared,
}: {
  rig: NonNullable<ReturnType<typeof resolveFullbodyRig>>
  poseRoot: Object3D
  scene: Object3D
  camera: Camera
  dom: HTMLCanvasElement
  scale: number
  dragControl: DragControl
  invalidate: () => void
  onEdit: () => void
  onSettingsChange?: (settings: PoseSettings) => void
  shared?: SharedPoseControl
}) {
  const rest = captureRestCoordinates(poseRoot).bones
  const solver = new FullbodySolver()
  const driver = new TransformControlsDriver(camera, scene, dom, dragControl)
  const points = rig.points.map((spec): Point => {
    const effector = spec.offset ? new Object3D() : spec.bone
    if (spec.offset) {
      effector.position.copy(spec.offset)
      spec.bone.add(effector)
    }
    const radius = MARKER_RADII[spec.tier] * scale
    const target = new DragTarget(
      camera,
      dom,
      effector.getWorldPosition(new Vector3()),
      MARKER_COLOR,
      dragControl,
      radius,
    )
    effector.getWorldQuaternion(target.quaternion)
    target.name = spec.id
    if (!spec.rotation) {
      target.ball.geometry.dispose()
      const size = 1.6 * radius
      target.ball.geometry = new BoxGeometry(size, size, size)
    }
    scene.add(target)
    return {
      spec,
      effector,
      target,
      positionEnabled: spec.positionEnabled,
      rotationEnabled: false,
    }
  })
  // One FK handle per joint. Auxiliary IK effectors (poles, palm, heel)
  // must not produce duplicate handles on a single bone.
  const joints = points.filter(({spec}) => spec.tier !== 'detail')
  const limits = joints.map(({spec}) => ({
    bone: spec.bone,
    bind: new Quaternion().fromArray(rest[spec.bone.name].rotation),
    degrees: maxJointAngle(spec.id),
    previous: new Quaternion(),
  }))
  function describeJoint({spec}: Point): FkJoint {
    const {x, y, z, w} = spec.bone.quaternion
    return {
      jointId: spec.id,
      boneName: spec.bone.name,
      quaternion: {x, y, z, w},
      maxAngle: maxJointAngle(spec.id),
    }
  }
  const support = points.filter(
    ({spec: {id}}) => id === 'legL' || id === 'legR' || id.endsWith(':toe'),
  )
  const anchors = [rig.hips, rig.chest].map((effector) => ({
    effector,
    root: rig.hips,
    target: effector.getWorldPosition(new Vector3()),
    targetRot: effector.getWorldQuaternion(new Quaternion()),
  }))
  const captureTorso = () => {
    for (const anchor of anchors) {
      anchor.effector.getWorldPosition(anchor.target)
      anchor.effector.getWorldQuaternion(anchor.targetRot)
    }
  }
  let selected: Point | null = null
  let activePoint: Point | null = null
  const rootOrigin = new Vector3()
  let editMode: PoseEditMode = 'local'
  let limitEnabled = false
  let mode: PoseManipulatorMode = 'move'
  let editingTorso = false
  let remainingFrames = 0
  let blankPress: Vector2 | null = null
  let restoreGizmo = false
  let gesture: ReturnType<typeof beginInteraction>
  let gestureChanged = false
  const touches = new Map<number, TouchDrag>()
  const touchOrigins = new Map<Point, Vector3>()
  const ignoredPointers = new Set<number>()
  const releaseTouch = (id: number) => {
    const drag = touches.get(id)
    if (!drag) return false
    touches.delete(id)
    drag.point.target.endExternalDrag()
    if (dom.hasPointerCapture?.(id)) dom.releasePointerCapture(id)
    return true
  }
  const endTouches = () => {
    for (const id of touches.keys()) {
      ignoredPointers.add(id)
      releaseTouch(id)
    }
    touchOrigins.clear()
  }
  const startGesture = (point: Point) => {
    if (gesture?.active()) return true
    if (getInteractionSnapshot().busy) return false
    const submit = shared?.begin(editMode, point.spec)
    if (shared && !submit) return false
    const before = capturePose(poseRoot)
    const constraints = points.map(
      ({positionEnabled, rotationEnabled, target}) => ({
        positionEnabled,
        rotationEnabled,
        position: target.position.clone(),
        rotation: target.quaternion.clone(),
      }),
    )
    gestureChanged = false
    const restore = () => {
      gesture?.end()
      gesture = undefined
      endTouches()
      applyPose(poseRoot, before)
      poseRoot.updateMatrixWorld(true)
      remainingFrames = 0
      activePoint = null
      selected?.target.endExternalDrag()
      if (driver.controls.dragging) driver.controls.pointerUp(null)
      dragControl.unlock()
      points.forEach((point, i) => {
        const prior = constraints[i]
        point.positionEnabled = prior.positionEnabled
        point.rotationEnabled = prior.rotationEnabled
        point.target.position.copy(prior.position)
        point.target.quaternion.copy(prior.rotation)
        point.target.setInteractive(true)
      })
      captureTorso()
      gestureChanged = false
      invalidate()
    }
    gesture = beginInteraction({
      tool: 'pose-ik',
      mode: 'pose',
      region: 'viewport',
      element: dom,
      cancel: restore,
      confirm: () => {
        const moved = [...touchOrigins].filter(
          ([point, origin]) =>
            origin.distanceToSquared(point.target.position) >= 1e-12,
        )
        const changed = touchOrigins.size ? moved.length > 0 : gestureChanged
        if (touchOrigins.size && !changed) {
          restore()
          return
        }
        if (submit) {
          if (changed) {
            const position = point.target.position.clone()
            const additional = moved
              .filter(([other]) => other !== point)
              .map(([{spec, target}]) => ({
                point: spec,
                position: target.position.clone(),
              }))
            // Recompute the final IK target from the committed pose, independent of pointer event frequency.
            if (editMode !== 'fk') {
              applyPose(poseRoot, before)
              poseRoot.updateMatrixWorld(true)
              activePoint = null
              captureTorso()
              recordEdit(point, false)
            }
            flush()
            submit(position, additional)
          }
          restore()
          return
        }
        gesture?.end()
        gesture = undefined
        endTouches()
        selected?.target.endExternalDrag()
        if (driver.controls.dragging) driver.controls.pointerUp(null)
        dragControl.unlock()
        for (const {target} of points) target.setInteractive(true)
        if (changed) onEdit()
        gestureChanged = false
      },
    })
    return !!gesture
  }
  const raycaster = new Raycaster()
  const ndc = new Vector2()
  const world = new Vector3()
  const cameraPosition = new Vector3()
  const controlMode = (point: Point | null) =>
    editMode === 'fk'
      ? 'rotate'
      : shared || point?.spec.rotation === false
        ? 'move'
        : mode

  const refresh = () => {
    const target = selected?.target ?? null
    if (driver.attachedTo !== target) driver.attach(target, {size: 0.7})
    driver.setMode(controlMode(selected))
    driver.controls.setSpace(editMode === 'fk' ? 'local' : 'world')
    for (const point of points) {
      point.target.setVisible(
        (!shared || shared.allows(editMode, point.spec)) &&
          (editMode === 'fk'
            ? joints.includes(point)
            : (editMode === 'local' &&
                !/^(arm[LR]:(elbow-direction|palm|side)|leg[LR]:knee-direction)$/.test(
                  point.spec.id,
                )) ||
              [
                'hips',
                'chest',
                'head',
                'armL',
                'armR',
                'legL',
                'legR',
                'armL:elbow',
                'armR:elbow',
                'legL:elbow',
                'legR:elbow',
              ].includes(point.spec.id)),
      )
      point.target.setMarkerMode(controlMode(point) === 'rotate')
      point.target.setExternalManipulator(point === selected)
      point.target.setSelected(point === selected)
    }
    invalidate()
  }
  const select = (point: Point | null) => {
    blankPress = null
    selected = point
    refresh()
  }
  const recordEdit = (point: Point, notify = true) => {
    if (activePoint !== point) point.effector.getWorldPosition(rootOrigin)
    activePoint = point
    const torso = rig.torso.has(point.spec.bone)
    if (editingTorso && !torso) captureTorso()
    editingTorso = torso
    remainingFrames = SETTLE_FRAMES
    if (notify) {
      if (gesture?.active()) gestureChanged = true
      else onEdit()
    }
    invalidate()
  }

  for (const point of points) {
    point.target.onPress = () => {
      if (!startGesture(point)) return
      point.effector.getWorldPosition(rootOrigin)
      select(point)
    }
    point.target.onMoved = () => {
      if (editMode === 'fk') return
      if (shared && !gesture?.active()) return
      if (getInteractionSnapshot().busy && !gesture?.active()) return
      point.positionEnabled = true
      recordEdit(point)
    }
  }

  driver.onDragStart = () => {
    if (!selected || !startGesture(selected)) return
    blankPress = null
    selected?.effector.getWorldPosition(rootOrigin)
    // DragTarget's own pointer listener projects onto its free-drag plane.
    // Only TransformControls owns pointer motion while a gizmo is active.
    for (const {target} of points) target.setInteractive(false)
  }
  driver.onDragChange = () => {
    if (!selected) return
    if (shared && !gesture?.active()) return
    if (controlMode(selected) === 'move') selected.target.reclamp()
    else {
      selected.rotationEnabled = true
      recordEdit(selected)
    }
  }
  driver.onDragEnd = () => selected?.target.endExternalDrag()

  const setPointerRay = ({clientX, clientY}: PointerEvent) => {
    const rect = dom.getBoundingClientRect()
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((clientY - rect.top) / rect.height) * 2,
    )
    raycaster.setFromCamera(ndc, camera)
  }
  const nearestPoint = (event: PointerEvent) => {
    let nearest: Point | null = null
    let distance = Infinity
    if (event.button !== 0) return {nearest, distance}
    setPointerRay(event)
    camera.getWorldPosition(cameraPosition)
    for (const point of points) {
      const {target} = point
      if (!target.ball.visible) continue
      target.getWorldPosition(world)
      const next = raycaster.ray.distanceToPoint(world)
      const tolerance =
        target.ballRadius + cameraPosition.distanceTo(world) * 0.011
      if (next <= tolerance && next < distance) {
        nearest = point
        distance = next
      }
    }
    return {nearest, distance}
  }
  const pickNearest = (event: PointerEvent) => {
    ignoredPointers.delete(event.pointerId)
    if (getInteractionSnapshot().busy && !gesture?.active()) {
      event.stopImmediatePropagation()
      return
    }
    const {nearest: point, distance} = nearestPoint(event)
    if (
      event.pointerType === 'touch' &&
      editMode === 'fullbody' &&
      point?.spec.positionEnabled &&
      controlMode(point) === 'move'
    ) {
      startTouch(event, point)
      return
    }
    if (touchOrigins.size) {
      ignoredPointers.add(event.pointerId)
      event.stopImmediatePropagation()
      return
    }
    blankPress =
      event.button === 0 ? new Vector2(event.clientX, event.clientY) : null
    const nearest = point?.target ?? null
    restoreGizmo =
      nearest !== null &&
      nearest !== driver.attachedTo &&
      distance <= nearest.ballRadius &&
      driver.controls.enabled
    if (restoreGizmo) driver.controls.enabled = false
    for (const {target} of points) target.setInteractive(target === nearest)
  }
  const startTouch = (event: PointerEvent, point: Point) => {
    event.stopImmediatePropagation()
    if (touches.has(event.pointerId)) return
    if (
      (gesture?.active() && !touchOrigins.size) ||
      [...touches.values()].some((drag) => drag.point === point)
    ) {
      ignoredPointers.add(event.pointerId)
      return
    }
    const origin = point.target.getWorldPosition(new Vector3())
    const plane = new Plane().setFromNormalAndCoplanarPoint(
      camera.getWorldDirection(new Vector3()),
      origin,
    )
    const hit = raycaster.ray.intersectPlane(plane, new Vector3())
    if (!hit || !startGesture(point)) {
      ignoredPointers.add(event.pointerId)
      return
    }
    if (!touchOrigins.has(point))
      touchOrigins.set(point, point.target.position.clone())
    touches.set(event.pointerId, {point, plane, offset: origin.sub(hit)})
    if (event.isTrusted) dom.setPointerCapture(event.pointerId)
    point.target.beginExternalDrag()
    dragControl.lock()
    select(point)
  }
  const isTouchGestureInput = (event: PointerEvent) =>
    ignoredPointers.has(event.pointerId) ||
    (touchOrigins.size > 0 && event.composedPath().includes(dom))
  const moveTouch = (event: PointerEvent) => {
    const drag = touches.get(event.pointerId)
    if (!drag && !isTouchGestureInput(event)) return
    event.stopImmediatePropagation()
    if (!drag) return
    setPointerRay(event)
    const hit = raycaster.ray.intersectPlane(drag.plane, world)
    if (hit) drag.point.target.moveTo(hit.add(drag.offset))
  }
  const finishTouch = (event: PointerEvent) => {
    const released = releaseTouch(event.pointerId)
    if (released || isTouchGestureInput(event)) event.stopImmediatePropagation()
    ignoredPointers.delete(event.pointerId)
    if (released && !touches.size) gesture?.confirm()
  }
  const cancelTouch = (event: PointerEvent) => {
    const active = touches.has(event.pointerId)
    if (active || isTouchGestureInput(event)) event.stopImmediatePropagation()
    if (event.type === 'pointercancel') {
      releaseTouch(event.pointerId)
      ignoredPointers.delete(event.pointerId)
    }
    if (active) gesture?.cancel()
  }
  const restorePicking = () => {
    if (restoreGizmo) driver.controls.enabled = true
    restoreGizmo = false
    for (const {target} of points) target.setInteractive(true)
  }
  const onPointerUp = (event: PointerEvent) => {
    if (touchOrigins.size) return
    gesture?.confirm()
    gesture = undefined
    const press = blankPress
    blankPress = null
    if (
      press &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5
    )
      select(null)
  }
  const onPointerCancel = () => {
    if (touchOrigins.size) return
    gesture?.cancel()
    gesture = undefined
    blankPress = null
    selected?.target.endExternalDrag()
    if (driver.controls.dragging) driver.controls.pointerUp(null)
    dragControl.unlock()
  }
  const finishGesture = () => {
    if (touchOrigins.size) return
    gesture?.confirm()
    gesture = undefined
  }
  const cancelGesture = () => {
    gesture?.cancel()
    gesture = undefined
  }
  const cancelPointerGesture = () => {
    if (!touchOrigins.size) cancelGesture()
  }
  window.addEventListener('pointermove', moveTouch, true)
  window.addEventListener('pointerup', finishTouch, true)
  window.addEventListener('pointercancel', cancelTouch, true)
  window.addEventListener('pointerup', finishGesture)
  window.addEventListener('pointercancel', cancelPointerGesture)
  dom.addEventListener('lostpointercapture', cancelTouch)
  window.addEventListener('blur', cancelGesture)
  dom.addEventListener('pointerdown', pickNearest, true)
  dom.addEventListener('pointerdown', restorePicking)
  dom.addEventListener('pointerup', onPointerUp)
  dom.addEventListener('pointercancel', onPointerCancel)
  refresh()

  const handleBone = (point: Point) =>
    editMode === 'fk' ? point.spec.bone : point.effector
  // A one-sided edit (including a mirror or a sparse preset) must not
  // clamp pre-existing rotations on an untouched limb.
  const rememberRotations = () => {
    if (limitEnabled)
      for (const {bone, previous} of limits) previous.copy(bone.quaternion)
  }
  const applyLimits = () => {
    if (!limitEnabled) return
    for (const {bone, bind, degrees, previous} of limits)
      if (!previous.equals(bone.quaternion)) limitJoint(bone, bind, degrees)
    poseRoot.updateMatrixWorld(true)
  }

  const update = () => {
    if (remainingFrames > 0) {
      remainingFrames--
      rememberRotations()
      if (editMode === 'fk' && activePoint) {
        // TransformControls writes a world orientation. FK edits exactly
        // one local channel, leaving the descendant transforms intact.
        const {bone} = activePoint.spec
        const parent = new Quaternion()
        bone.parent?.getWorldQuaternion(parent)
        bone.quaternion
          .copy(parent.invert().multiply(activePoint.target.quaternion))
          .normalize()
        remainingFrames = 0
        poseRoot.updateMatrixWorld(true)
      } else if (editMode === 'local' && activePoint) {
        solver.solveLocalPoint(
          activePoint.spec,
          activePoint.target.position,
          activePoint.rotationEnabled
            ? activePoint.target.quaternion
            : undefined,
          scale,
          activePoint.effector,
          rootOrigin,
        )
      } else {
        const constraints: IKConstraint[] = []
        for (const {
          effector,
          target,
          positionEnabled,
          rotationEnabled,
        } of points) {
          if (positionEnabled || rotationEnabled)
            constraints.push({
              effector,
              root: rig.hips,
              target: target.position,
              targetRot: target.quaternion,
              posWeight: Number(positionEnabled),
              rotWeight: Number(rotationEnabled),
            })
        }
        const stability = editingTorso ? 0 : 0.4
        if (stability > 0) {
          constraints.push(
            {
              ...anchors[0],
              posWeight: 2 * stability,
              rotWeight: 0.65 * stability,
            },
            {...anchors[1], posWeight: stability, rotWeight: 0.8 * stability},
          )
        }
        const supportPositions = support.map(
          ({spec, target, positionEnabled}) => {
            return !spec.offset && positionEnabled
              ? target.position
              : spec.bone.getWorldPosition(new Vector3())
          },
        )
        solver.solve(constraints, {
          iterations: 6,
          step: 0.12,
          scale,
          rootStep: 0.15 * (1 - 0.3 * stability),
          rootClamp: 0.06,
          comSupport: supportPositions,
          comGain: 0.03 * (1 - stability),
          rotGain: 0.5,
        })
      }
      applyLimits()
    }
    for (const point of points) {
      const {effector, target, positionEnabled, rotationEnabled} = point
      if (target.isDragging || (driver.controls.dragging && selected === point))
        continue
      if (editMode === 'fk') {
        point.spec.bone.getWorldPosition(target.position)
        point.spec.bone.getWorldQuaternion(target.quaternion)
        continue
      }
      if (
        !positionEnabled ||
        (editMode === 'local' &&
          (point !== activePoint || remainingFrames === 0))
      )
        effector.getWorldPosition(target.position)
      if (!rotationEnabled || (editMode === 'local' && point !== activePoint))
        effector.getWorldQuaternion(target.quaternion)
    }
    if (remainingFrames > 0) invalidate()
  }

  const busy = () =>
    getInteractionSnapshot().busy ||
    points.some(({target}) => target.isDragging)
  const rebase = (selection: Point | null) => {
    remainingFrames = 0
    activePoint = null
    editingTorso = false
    poseRoot.updateMatrixWorld(true)
    for (const point of points) {
      handleBone(point).getWorldPosition(point.target.position)
      handleBone(point).getWorldQuaternion(point.target.quaternion)
      point.positionEnabled = point.spec.positionEnabled
      point.rotationEnabled = false
    }
    captureTorso()
    select(selection)
  }
  const applyPreset = (bones: PoseBones) => {
    if (busy()) return false
    rememberRotations()
    if (!applyPose(poseRoot, bones).applied) return false
    applyLimits()
    rebase(selected)
    onEdit()
    return true
  }
  const getPoseSettings = (): PoseSettings => ({
    mode: editMode,
    limits: limitEnabled,
  })
  const setPoseSettings = (patch: Partial<PoseSettings>) => {
    if (busy()) return getPoseSettings()
    if (patch.limits !== undefined) limitEnabled = patch.limits
    if (patch.mode && patch.mode !== editMode) {
      editMode = patch.mode
      rebase(null)
    }
    const settings = getPoseSettings()
    onSettingsChange?.(settings)
    return settings
  }
  const flush = () => {
    while (remainingFrames > 0) update()
  }
  return {
    get backend() {
      return solver.backend
    },
    listIkPoints: () => points.map(describePoint),
    setIkTarget({
      mode: solverMode = 'fullbody',
      pointId,
      position,
      quaternion,
    }: IkTarget): IkPoint | undefined {
      const point = points.find(({spec}) => spec.id === pointId)
      if (!point || busy()) return undefined
      if (editMode !== solverMode) setPoseSettings({mode: solverMode})
      if (position) {
        point.target.position.copy(position)
        point.positionEnabled = true
      }
      if (quaternion) {
        const {x, y, z, w} = quaternion
        point.target.quaternion.set(x, y, z, w)
        point.rotationEnabled = true
      }
      recordEdit(point)
      // 立即运行与拖动相同的求解步数，下一条 HTTP 命令可直接提交。
      while (remainingFrames > 0) update()
      return describePoint(point)
    },
    targets: points.map(({target}) => target),
    select: (id: string) =>
      select(points.find(({spec}) => spec.id === id) ?? null),
    getModalTarget(pointId: string, mode: 'translate' | 'rotate') {
      const point = points.find(({spec}) => spec.id === pointId)
      if (!point || points.some(({target}) => target.isDragging)) return
      if (editMode === 'fk' && (mode !== 'rotate' || !joints.includes(point)))
        return
      const orientation = handleBone(point).getWorldQuaternion(new Quaternion())
      const startPos = handleBone(point).getWorldPosition(new Vector3())
      return {
        spec: point.spec,
        startPos,
        orientation,
        apply(position: Vector3, rotation: Quaternion) {
          // Use the same solver as a gizmo drag without marking previews dirty.
          if (mode === 'translate') {
            point.target.position.copy(position)
            point.positionEnabled = true
          } else {
            point.target.quaternion.multiplyQuaternions(rotation, orientation)
            point.rotationEnabled = true
          }
          rootOrigin.copy(startPos)
          recordEdit(point, false)
          while (remainingFrames > 0) update()
          return true
        },
        end() {},
      }
    },
    getSelected: () => selected?.spec.id ?? null,
    getSelectionModes: () => ({
      move: editMode !== 'fk',
      rotate:
        editMode === 'fk' || (!shared && (selected?.spec.rotation ?? true)),
    }),
    setManipulatorMode(next: PoseManipulatorMode) {
      mode = next
      refresh()
    },
    setEditMode: (mode: PoseEditMode) => setPoseSettings({mode}),
    getPoseSettings,
    setPoseSettings,
    listFkJoints: () => joints.map(describeJoint),
    setFkRotation({
      jointId,
      quaternion,
    }: Pick<FkJoint, 'jointId' | 'quaternion'>): FkJoint | undefined {
      const joint = joints.find(({spec}) => spec.id === jointId)
      if (!joint || busy()) return undefined
      const {x, y, z, w} = quaternion
      const q = new Quaternion(x, y, z, w)
      if (!Number.isFinite(q.lengthSq()) || q.lengthSq() < 1e-12)
        return undefined
      setPoseSettings({mode: 'fk'})
      rememberRotations()
      joint.spec.bone.quaternion.copy(q.normalize())
      applyLimits()
      rebase(joint)
      onEdit()
      return describeJoint(joint)
    },
    mirrorPose(direction: MirrorDirection) {
      if (busy()) return false
      const mirrored = mirrorPoseBones(capturePose(poseRoot), rest, direction)
      return !!mirrored && applyPreset(mirrored)
    },
    applyPreset,
    update,
    flush,
    cancelGesture,
    dispose() {
      gesture?.cancel()
      gesture = undefined
      window.removeEventListener('pointermove', moveTouch, true)
      window.removeEventListener('pointerup', finishTouch, true)
      window.removeEventListener('pointercancel', cancelTouch, true)
      window.removeEventListener('pointerup', finishGesture)
      window.removeEventListener('pointercancel', cancelPointerGesture)
      dom.removeEventListener('lostpointercapture', cancelTouch)
      window.removeEventListener('blur', cancelGesture)
      dom.removeEventListener('pointerdown', pickNearest, true)
      dom.removeEventListener('pointerdown', restorePicking)
      dom.removeEventListener('pointerup', onPointerUp)
      dom.removeEventListener('pointercancel', onPointerCancel)
      solver.dispose()
      driver.dispose()
      for (const {spec, effector, target} of points) {
        if (spec.offset) effector.removeFromParent()
        target.dispose()
        target.removeFromParent()
        target.ball.geometry.dispose()
        const materials = target.ball.material
        for (const material of Array.isArray(materials)
          ? materials
          : [materials]) {
          material.dispose()
        }
      }
    },
  }
}
