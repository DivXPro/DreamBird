import {
  AmbientLight,
  Mesh,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three'
import {ModelingRuntime} from '../../../../packages/workbench/src/scene/modeling/runtime'
import {
  bindMesh,
  createSolidGroup,
} from '../../../../packages/workbench/src/scene/modeling/mesh'

const now = () => performance.now()
const scene = new Scene()
const camera = new PerspectiveCamera(47, innerWidth / innerHeight, 0.1, 20)
camera.position.set(0, 1.5, 5)
scene.add(new AmbientLight(0xffffff, 2))
const renderer = new WebGLRenderer()
renderer.setSize(innerWidth, innerHeight)
document.body.appendChild(renderer.domElement)
const gl = renderer.getContext()
const debug = gl.getExtension('WEBGL_debug_renderer_info')
const frame = () => new Promise(requestAnimationFrame)
const render = () => renderer.render(scene, camera)
let live = 0
function runtimeFor(trace) {
  return new ModelingRuntime({
    enabled: true,
    workerFactory() {
      const worker = new Worker(new URL('./timed.worker.js', import.meta.url), {
        type: 'module',
      })
      live++
      const terminate = worker.terminate.bind(worker)
      worker.terminate = () => {
        live--
        terminate()
      }
      worker.addEventListener('message', ({data}) => {
        if (trace)
          trace({
            id: data.id,
            started: data.started - performance.timeOrigin,
            finished: data.finished - performance.timeOrigin,
            received: now(),
          })
      })
      return worker
    },
  })
}
const body = () => {
  const group = createSolidGroup()
  const mesh = group.children[0]
  if (!(mesh instanceof Mesh)) throw Error('Missing solid body')
  scene.add(group)
  mesh.visible = true
  return mesh
}
function release(mesh) {
  mesh.parent.removeFromParent()
  mesh.geometry.dispose()
  mesh.material.dispose()
}
const wall = {width: 4, height: 3, depth: 0.25}
function openings(n) {
  return {
    kind: 'box',
    openings: Array.from({length: n}, (_, i) => ({
      id: 'opening' + String(i).padStart(2, '0'),
      enabled: true,
      centerX: n === 1 ? 0 : ((i % 8) - 3.5) * 0.42,
      bottom: n === 1 ? 0 : Math.floor(i / 8) * 0.34 + 0.05,
      width: n === 1 ? 1 : 0.22,
      height: n === 1 ? 2.25 : 0.23,
    })),
  }
}
const hole = new Raycaster(new Vector3(0, 1, 4), new Vector3(0, 0, -1))
const edge = new Raycaster(new Vector3(1.9, 1, 4), new Vector3(0, 0, -1))
function pick(mesh, door) {
  if (
    !edge.intersectObject(mesh).length ||
    (door && hole.intersectObject(mesh).length)
  )
    throw Error('Raycast mismatch')
}
// Controlled pointer dispatch excludes OS scheduling and React. onAfterRender
// marks actual Three draw submission; it cannot measure panel scanout.
async function sample(runtime, mesh, row, shape, i, busy, preview) {
  await frame()
  const size = {...wall, height: 3 + (i % 9) / 20}
  let pending
  const canvas = renderer.domElement
  canvas.addEventListener(
    'pointermove',
    () => {
      row.queued = now()
      pending = runtime.evaluate(mesh, size, preview, shape)
      row.sent = now()
    },
    {once: true},
  )
  row.pointer = now()
  canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: 500 + i}))
  if (busy) {
    const until = now() + 6
    while (now() < until) {
      /* simulate unrelated browser work */
    }
  }
  const packet = await pending
  if (!packet) throw Error('Dropped reply')
  row.binding = now()
  bindMesh(mesh, packet)
  row.bound = now()
  pick(mesh, shape.openings?.length === 1)
  row.pickable = now()
  if (Math.abs(mesh.geometry.boundingBox.max.y - size.height) > 1e-5)
    throw Error('Stale mesh')
  row.triangles = packet.indices.length / 3
  mesh.onAfterRender = () => {
    row.drawn = now()
  }
  render()
  if (row.drawn === undefined) throw Error('No draw')
  row.drawMs = row.drawn - row.pointer
  row.pickMs = row.pickable - row.pointer
  row.mainMs = row.sent - row.pointer + row.pickable - row.received
  row.workerMs = row.finished - row.started
}
async function run(kind, count, warm, busy = false) {
  const rows = []
  let row
  const runtime = runtimeFor((timing) => Object.assign(row, timing))
  const mesh = kind === 'empty' ? null : body()
  const shape = openings(kind === 'stress' ? 64 : kind === 'door' ? 1 : 0)
  try {
    if (kind === 'static') {
      row = {}
      bindMesh(mesh, await runtime.evaluate(mesh, wall, false, shape))
      runtime.dispose()
    }
    for (let i = -warm; i < count; i++) {
      row = {i}
      try {
        if (kind === 'static' || kind === 'empty') {
          await frame()
          const start = now()
          render()
          await frame()
          row.frameMs = now() - start
        } else {
          await sample(
            runtime,
            mesh,
            row,
            shape,
            i + warm,
            busy,
            kind === 'drag',
          )
        }
      } catch (error) {
        row.failure = String(error)
      }
      if (i >= 0) rows.push(row)
    }
  } finally {
    runtime.dispose()
    if (mesh) release(mesh)
    render()
  }
  return rows
}
async function memory() {
  const samples = []
  for (let cycle = 0; cycle < 5; cycle++) {
    const runtime = runtimeFor()
    const meshes = []
    try {
      for (let i = 0; i < 100; i++) {
        const mesh = body()
        mesh.parent.scale.setScalar(0.09)
        mesh.parent.position.set(
          ((i % 10) - 4.5) * 0.47,
          Math.floor(i / 10) * 0.35,
          0,
        )
        meshes.push(mesh)
        bindMesh(mesh, await runtime.evaluate(mesh, wall))
      }
      render()
    } finally {
      runtime.dispose()
      for (const mesh of meshes) release(mesh)
      render()
    }
    await frame()
    window.gc?.()
    await frame()
    samples.push({
      cycle,
      workers: live,
      geometries: renderer.info.memory.geometries,
      heap: performance.memory?.usedJSHeapSize,
    })
  }
  return samples
}
window.bench = {
  run,
  memory,
  device: {
    gpu: debug
      ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER),
    dpr: devicePixelRatio,
    viewport: [innerWidth, innerHeight],
    gc: !!window.gc,
  },
}
