import {anchorsAt, type Mode} from './topology'
import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  Line,
  LineBasicMaterial,
  Points,
  PointsMaterial,
  MeshBasicMaterial,
  type Intersection,
} from 'three'
import {registerEditorOnly} from '../editorOnly'
import {topologyOf} from './mesh'

// A pick is valid only on this mesh and this topology epoch. Draw all triangles
// of the picked face, including disjoint patches around an opening.
export function faceSelection(mesh: Mesh, invalidate: () => void) {
  let state: {
    mode: Mode
    anchors?: number[]
    epoch: number
    role?: number
    pinned: boolean
    point?: [number, number, number]
    normal?: [number, number, number]
    localX?: number
  } | null = null
  let clear: (() => void) | undefined
  const subscribers = new Set<() => void>()
  function set(next: typeof state) {
    state = next
    subscribers.forEach((notify) => notify())
  }
  function stop() {
    clear?.()
    clear = undefined
    if (state) set(null)
  }
  function hit(event?: Intersection, pin = false) {
    if (!state || (!pin && state.pinned)) return
    const geometry = mesh.geometry,
      topology = topologyOf(geometry)
    if (!topology || topology.epoch !== state.epoch) {
      stop()
      return
    }
    const role =
      event?.object === mesh && event.faceIndex != null
        ? topology.triangleToFace[event.faceIndex]
        : undefined
    const mode = state.mode
    const local =
      event && role !== undefined
        ? mesh.worldToLocal(event.point.clone())
        : undefined
    const point = pin ? local?.toArray() : undefined
    const anchors =
      local && role !== undefined && (pin || mode !== 'face')
        ? anchorsAt(mesh, role, local, mode)
        : undefined
    const localX = point?.[0]
    if (
      state.role === role &&
      state.pinned === pin &&
      !pin &&
      state.anchors?.join() === anchors?.join()
    )
      return
    clear?.()
    clear = undefined
    set({
      epoch: state.epoch,
      mode,
      anchors,
      role,
      localX,
      point,
      normal: event?.face?.normal.toArray(),
      pinned: pin && role !== undefined,
    })
    const index = geometry.index
    if (role === undefined || !index) return
    if (mode !== 'face' && !anchors) return
    const positions: number[] = []
    const attribute = geometry.getAttribute('position')
    if (mode === 'face')
      topology.triangleToFace.forEach((id, i) => {
        if (id !== role) return
        for (let j = 0; j < 3; j++) {
          const v = index.getX(i * 3 + j)
          positions.push(
            attribute.getX(v),
            attribute.getY(v),
            attribute.getZ(v),
          )
        }
      })
    const overlay = new BufferGeometry().setAttribute(
      'position',
      new Float32BufferAttribute(mode === 'face' ? positions : anchors!, 3),
    )
    const color = pin ? 0xffb85f : 0x56e4ca
    const highlight =
      mode === 'vertex'
        ? new Points(
            overlay,
            new PointsMaterial({
              color,
              size: 12,
              sizeAttenuation: false,
              depthTest: false,
              depthWrite: false,
              toneMapped: false,
            }),
          )
        : mode === 'edge'
          ? new Line(
              overlay,
              new LineBasicMaterial({
                color,
                depthTest: false,
                depthWrite: false,
                toneMapped: false,
              }),
            )
          : new Mesh(
              overlay,
              new MeshBasicMaterial({
                color,
                transparent: true,
                opacity: 0.44,
                polygonOffset: true,
                polygonOffsetFactor: -2,
                polygonOffsetUnits: -1,
                depthWrite: false,
                toneMapped: false,
              }),
            )
    highlight.raycast = () => {}
    const remove = registerEditorOnly(highlight)
    mesh.add(highlight)
    invalidate()
    clear = () => {
      mesh.remove(highlight)
      remove()
      highlight.geometry.dispose()
      highlight.material.dispose()
      invalidate()
    }
  }
  return {
    hit,
    stop,
    toggle(mode: Mode = 'face') {
      const active = state?.mode
      stop()
      if (active === mode) return
      const current = topologyOf(mesh.geometry)
      if (current) set({mode, epoch: current.epoch, pinned: false})
    },
    subscribe(listener: () => void) {
      subscribers.add(listener)
      return () => {
        subscribers.delete(listener)
      }
    },
    read: () => state,
  }
}
export type FaceSelection = ReturnType<typeof faceSelection>
