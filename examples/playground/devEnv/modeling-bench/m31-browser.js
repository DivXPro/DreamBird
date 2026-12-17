import {ModelingRuntime} from '../../../../packages/workbench/src/scene/modeling/runtime'
import {gridTopology} from './m31-grid.mjs'
import {bindTopology} from '../../../../packages/workbench/src/scene/modeling/kernel'
import {
  editTopology,
  topologyShape,
} from '../../../../packages/workbench/src/scene/modeling/editable'
import {projectTopology} from '../../../../packages/workbench/src/scene/modeling/editablePacket'
import {
  encode,
  decode,
} from '../../../../packages/workbench/src/scene/modeling/document'
import {
  bindMesh,
  createSolidGroup,
  faceSelection,
  Scene,
  PerspectiveCamera,
  WebGLRenderer,
} from '../../src/testFixtures/editableCheck'

const now = () => performance.now()
const bytes = (object) =>
  new TextEncoder().encode(JSON.stringify(object)).length
const frame = () => new Promise(requestAnimationFrame)
function check(condition, message) {
  if (!condition) throw Error(message)
}

export async function measure({documentText, warm, count}) {
  const synthetic = !documentText
  const mesh = synthetic ? gridTopology() : decode(documentText).editable
  if (synthetic) {
    // Size the candidate in memory, without overriding the archive gate.
    documentText = encode({kind: 'mesh', editable: mesh, data: [[], [], []]})
    check(
      documentText.length > 262144 && !decode(documentText),
      'document budget',
    )
    try {
      topologyShape(mesh)
      throw Error('oversized topology accepted')
    } catch (e) {
      if (!e.message.includes('document size limit')) throw e
    }
  }
  const wasm = await (
    await fetch(
      new URL(
        '../../../../packages/workbench/src/scene/modeling/kernel.wasm',
        import.meta.url,
      ),
    )
  ).arrayBuffer()
  const {instance} = await WebAssembly.instantiate(wasm)
  const direct = bindTopology(instance)
  const dx = synthetic ? -0.01 : 0.5
  const commands = [
    {
      op: 'transform',
      selection: {vertices: synthetic ? [1] : mesh.vertices.map((v) => v.id)},
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, dx, 0, 0, 1],
    },
  ]
  const request = {mesh, commands, expectedGeneration: mesh.generation}
  const rows = []
  let packet, result
  let peakHeapBytes = 0
  const sampleHeap = () => {
    peakHeapBytes = Math.max(peakHeapBytes, performance.memory.usedJSHeapSize)
  }
  for (let i = -warm; i < count; i++) {
    const t = now()
    const a = direct(request)
    const wasmMs = now() - t
    sampleHeap()
    const u = now()
    result = await editTopology(mesh, commands)
    const workerMs = now() - u
    sampleHeap()
    for (const value of [a, result]) {
      check(
        value.mesh.generation === mesh.generation + 1 &&
          Math.abs(value.mesh.vertices[0].position[0] - dx) < 1e-6 &&
          value.triangles.length === (synthetic ? 10000 : 12),
        'edited result',
      )
    }
    const v = now()
    packet = projectTopology(result)
    const projectMs = now() - v
    sampleHeap()
    if (i >= 0) rows.push({wasmMs, workerMs, projectMs})
  }
  const item = createSolidGroup().children[0]
  bindMesh(item, packet)
  const scene = new Scene()
  scene.add(item)
  item.visible = true
  const camera = new PerspectiveCamera(45, 1, 0.01, 10)
  camera.position.set(1.01 + (synthetic ? 0 : dx), 0.51, 4)
  const renderer = new WebGLRenderer()
  renderer.setSize(400, 400)
  document.body.style.margin = '0'
  document.body.appendChild(renderer.domElement)
  renderer.render(scene, camera)
  const gl = renderer.getContext()
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
  const faces = faceSelection(item, () => {})
  faces.toggle('face')
  await frame()
  for (let i = -warm; i < count; i++) {
    const t = now()
    faces.pick(
      renderer,
      scene,
      camera,
      {left: 199, top: 199, width: 2, height: 2},
      'replace',
      6,
    )
    const pickMs = now() - t
    check(faces.read()?.count === 1, 'GPU pick')
    const u = now()
    renderer.render(scene, camera)
    const drawSubmitMs = now() - u
    await frame()
    const frameMs = now() - t
    sampleHeap()
    if (i >= 0) Object.assign(rows[i], {pickMs, drawSubmitMs, frameMs})
  }
  faces.stop()
  renderer.dispose()
  return {
    rows,
    gpu,
    peakHeapBytes,
    wasmCapacityBytes: instance.exports.memory.buffer.byteLength,
    abi: instance.exports.abi_version(),
    wasmBytes: wasm.byteLength,
    documentUnits: documentText.length,
    documentBytes: new TextEncoder().encode(documentText).length,
    requestBytes: bytes(request),
    resultBytes: bytes(result),
    packetBytes: Object.values(packet).reduce(
      (n, v) => n + (ArrayBuffer.isView(v) ? v.byteLength : 0),
      0,
    ),
  }
}

// Separate the warm archive path from a cold editor + Vite startup.
export async function measureArchive({warm, count, state}) {
  const rows = []
  const runtime = new ModelingRuntime()
  let peakHeapBytes = 0
  try {
    for (let i = -warm; i < count; i++) {
      const start = now()
      const saved = JSON.stringify(window.takeoverHost.getCommittedSceneState())
      sessionStorage.setItem('takeover-modeling', saved)
      const next = now()
      const restored = JSON.parse(sessionStorage.getItem('takeover-modeling'))
      const {modelingDocument, modelingParams} =
        restored.sheetsById.Scene.staticOverrides.byObject['Editable mesh']
      const shape = decode(modelingDocument)
      check(shape, 'archive decode')
      const packet = await runtime.evaluate({}, modelingParams, false, shape)
      const end = now()
      check(
        saved === state &&
          packet.indices.length === 36 &&
          JSON.stringify(packet.editable.mesh) ===
            JSON.stringify(shape.editable) &&
          packet.editable.diagnostics.solid,
        'reopen',
      )
      peakHeapBytes = Math.max(peakHeapBytes, performance.memory.usedJSHeapSize)
      if (i >= 0) rows.push({saveMs: next - start, reopenMs: end - next})
    }
    return {rows, peakHeapBytes}
  } finally {
    runtime.dispose()
  }
}
