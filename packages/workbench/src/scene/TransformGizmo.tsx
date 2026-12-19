import {beginInteraction, registerShortcuts} from './interaction'
import {TransformControls} from '@react-three/drei'
import {useFrame, useThree} from '@react-three/fiber'
import React, {useEffect, useLayoutEffect, useMemo, useRef} from 'react'
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  type Quaternion,
  Vector2,
  Vector3,
} from 'three'
import type {Object3D} from 'three'
import {registerEditorOnly} from './editorOnly'
import {claimGizmoDrag} from './boxSelect'
import type {ModalGrabStart} from './modalGrab'
import {identityDelta, roundStep, type TransformMode} from './modalTransform'
import type {useTransformScrub} from './useTransformScrub'
import {setTransformStatus, useViewportSettings} from './viewportSettings'
import {snapPoint} from './viewportSnap'
import {alignUniformScalePlane} from './uniformScalePlane'

/**
 * 给 three-stdlib 版缩放手柄补一个居中的等比缩放块。drei 封装的这个
 * 旧版手柄只有单轴/双轴和轴尖白块(XYZX/Y/Z,太小发现不了);它的拾取
 * (axis = 拾取块 name)和拖动(axis 含 'XYZ' 即三轴同系数)逻辑原生支持
 * 等比,所以往 gizmo/picker 的 scale 分组各加一个 name='XYZ' 的块即可,
 * 拖动写回/撤销仍走 SelectionGizmo 现有链路。ref 回调每次渲染重挂,
 * 这里按 name 查重保证幂等。依赖 three-stdlib 内部分组结构,升级
 * drei/three-stdlib 时需复核。
 */
function ensureUniformScaleHandle(controls: any) {
  // controls.gizmo 是 TransformControlsGizmo,可视/拾取分组挂在它下面
  const gizmoScale = controls?.gizmo?.gizmo?.scale as Object3D | undefined
  const pickerScale = controls?.gizmo?.picker?.scale as Object3D | undefined
  if (!gizmoScale || !pickerScale) return
  controls.addEventListener('axis-changed', alignUniformScalePlane)
  if (gizmoScale.children.some((child) => child.name === 'XYZ')) return
  const visual = new Mesh(
    new BoxGeometry(0.16, 0.16, 0.16),
    new MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.35,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  visual.name = 'XYZ'
  visual.renderOrder = Infinity
  const hit = new Mesh(
    new BoxGeometry(0.26, 0.26, 0.26),
    new MeshBasicMaterial({visible: false}),
  )
  hit.name = 'XYZ'
  gizmoScale.add(visual)
  pickerScale.add(hit)
}

export function useLastPointer(enabled: boolean) {
  const pointer = useRef<
    {x: number; y: number; fine: boolean; ctrl: boolean} | undefined
  >(undefined)
  useEffect(() => {
    if (!enabled) return
    const remember = (event: PointerEvent) => {
      pointer.current = {
        x: event.clientX,
        y: event.clientY,
        fine: event.shiftKey,
        ctrl: event.ctrlKey,
      }
    }
    window.addEventListener('pointermove', remember, true)
    window.addEventListener('pointerdown', remember, true)
    return () => {
      window.removeEventListener('pointermove', remember, true)
      window.removeEventListener('pointerdown', remember, true)
    }
  }, [enabled])
  return pointer
}

/** A temporary pivot keeps gizmo changes out of the real scene nodes until
 * Workbench applies the scrub. This also avoids rotating billboard markers. */
export function TransformGizmo({
  mode,
  interactionMode = 'object',
  transform,
  pointer,
  prepare,
  align,
  suppress,
}: {
  mode: TransformMode
  interactionMode?: 'object' | 'path'
  transform: ReturnType<typeof useTransformScrub>
  pointer: ReturnType<typeof useLastPointer>
  prepare: () => ModalGrabStart | undefined
  align: (pivot: Group) => void
  suppress: () => void
}) {
  const camera = useThree((s) => s.camera)
  const canvas = useThree((s) => s.gl.domElement)
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const settings = useViewportSettings(canvas)
  const pivot = useMemo(() => new Group(), [])
  const {controlsRef, scrubRef, cancel} = transform
  const interaction = useRef<ReturnType<typeof beginInteraction>>(undefined)
  const drag = useRef<{
    start: ModalGrabStart
    basis: Quaternion
    screen: Vector2
    direction: Vector2
  } | null>(null)
  const sync = () => {
    if (scrubRef.current) return
    align(pivot)
    if (settings.orientation === 'global') pivot.quaternion.identity()
    pivot.scale.setScalar(1)
  }
  useFrame(sync)
  useLayoutEffect(() => {
    sync()
    invalidate()
  })
  useLayoutEffect(
    () => () => {
      cancel()
      interaction.current?.end()
      interaction.current = undefined
      if (drag.current) {
        drag.current = null
        setTransformStatus(canvas, null)
      }
    },
    [cancel, canvas, mode],
  )
  useEffect(() => {
    const abort = (event: KeyboardEvent | PointerEvent) => {
      if (!scrubRef.current) return
      if ('code' in event ? event.code !== 'Escape' : event.button !== 2) return
      event.preventDefault()
      event.stopImmediatePropagation()
      cancel()
      interaction.current?.end()
      interaction.current = undefined
    }
    const cancelDrag = () => {
      cancel()
      interaction.current?.end()
      interaction.current = undefined
      drag.current = null
      setTransformStatus(canvas, null)
    }
    const offKey = registerShortcuts('capture', abort)
    window.addEventListener('pointerdown', abort, true)
    window.addEventListener('pointercancel', cancelDrag)
    window.addEventListener('blur', cancelDrag)
    return () => {
      offKey()
      window.removeEventListener('pointerdown', abort, true)
      window.removeEventListener('pointercancel', cancelDrag)
      window.removeEventListener('blur', cancelDrag)
    }
  }, [cancel, canvas, scrubRef])

  const begin = () => {
    const start = prepare()
    if (!start) return
    const cancelCurrent = () => {
      cancel()
      interaction.current?.end()
      interaction.current = undefined
      drag.current = null
      setTransformStatus(canvas, null)
    }
    const session = beginInteraction({
      tool: mode,
      mode: interactionMode,
      element: canvas,
      cancel: cancelCurrent,
    })
    if (!session) return
    if (!transform.start(start.openScrub, cancelCurrent)) {
      session.end()
      return
    }
    interaction.current = session
    claimGizmoDrag(canvas)
    suppress()
    const p = pointer.current
    const screen = new Vector2(p?.x, p?.y)
    const ndc = pivot.position.clone().project(camera)
    const rect = canvas.getBoundingClientRect()
    const direction = screen
      .clone()
      .sub(
        new Vector2(
          rect.left + ((ndc.x + 1) * rect.width) / 2,
          rect.top + ((1 - ndc.y) * rect.height) / 2,
        ),
      )
    if (direction.length() < 4) direction.set(0, 1)
    drag.current = {
      start,
      basis: pivot.quaternion.clone(),
      screen,
      direction: direction.normalize(),
    }
  }
  const change = () => {
    const current = scrubRef.current
    if (!current?.canEdit() || !drag.current) return
    suppress()
    const {start, basis, screen, direction} = drag.current
    const delta = identityDelta(basis)
    const p = pointer.current
    const fine = p?.fine ? 0.1 : 1
    const snap = settings.snap !== !!p?.ctrl
    const axis = controlsRef.current?.axis ?? undefined
    const format = (v: number) => String(Number(v.toFixed(3)))
    let value: string
    if (mode === 'translate') {
      const target =
        snap && p && settings.snapTarget !== 'increment'
          ? snapPoint(
              scene,
              camera,
              canvas,
              p.x,
              p.y,
              settings.snapTarget,
              start.exclude,
            )
          : undefined
      const v = delta.translation
        .copy(target ?? pivot.position)
        .sub(start.startPos)
        .applyQuaternion(basis.clone().invert())
      if (!target) v.multiplyScalar(fine)
      if (snap && settings.snapTarget === 'increment') {
        const step = settings.step * fine
        v.divideScalar(step).round().multiplyScalar(step)
      }
      if (axis) {
        if (!axis.includes('X')) v.x = 0
        if (!axis.includes('Y')) v.y = 0
        if (!axis.includes('Z')) v.z = 0
      }
      value = v.toArray().map(format).join(', ') + ' m'
      v.applyQuaternion(basis)
      // TransformControls recomputes each move from the drag start.
      // Show the same constrained world displacement as the selection.
      pivot.position.copy(start.startPos).add(v)
    } else if (mode === 'rotate') {
      const q = delta.rotation
        .copy(pivot.quaternion)
        .multiply(basis.clone().invert())
      const normal = new Vector3(q.x, q.y, q.z)
      const angle = 2 * Math.atan2(normal.length(), q.w) * fine
      const actual = snap ? roundStep(angle, (Math.PI / 36) * fine) : angle
      if (normal.lengthSq()) q.setFromAxisAngle(normal.normalize(), actual)
      value = format((actual * 180) / Math.PI) + '°'
    } else {
      delta.scale.copy(pivot.scale)
      // At the center cube, a tiny radius would otherwise magnify a few
      // pixels of motion by hundreds of times. Use a linear drag instead.
      if (p && axis === 'XYZ') {
        const along = new Vector2(p.x, p.y).sub(screen).dot(direction)
        delta.scale.setScalar(Math.max(0.01, 1 + along / 250))
      }
      delta.scale.subScalar(1).multiplyScalar(fine)
      if (snap)
        delta.scale
          .divideScalar(0.1 * fine)
          .round()
          .multiplyScalar(0.1 * fine)
      delta.scale.addScalar(1)
      value = delta.scale.toArray().map(format).join(', ') + '×'
    }
    setTransformStatus(canvas, {mode, axis, value, fine: !!p?.fine, snap})
    start.capture(
      current.scrub,
      start.startPos.clone().add(delta.translation),
      delta,
    )
    invalidate()
  }
  return (
    <>
      <primitive object={pivot} />
      <TransformControls
        ref={(controls: any) => {
          controlsRef.current = controls
          if (!controls) return
          ensureUniformScaleHandle(controls)
          return registerEditorOnly(controls.getHelper?.() ?? controls)
        }}
        object={pivot}
        mode={mode}
        space={settings.orientation === 'local' ? 'local' : 'world'}
        onMouseDown={begin}
        onObjectChange={change}
        onMouseUp={() => {
          suppress()
          transform.finish()
          interaction.current?.end()
          interaction.current = undefined
          setTransformStatus(canvas, null)
          drag.current = null
        }}
      />
    </>
  )
}
