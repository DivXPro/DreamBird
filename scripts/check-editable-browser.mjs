// Run against the source Playground Vite origin, with actual browser Workers.
import {chromium} from 'playwright'
import {resolve} from 'node:path'
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e))
  await page.route('**/editable-check', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Editable mesh verification</title>',
    }),
  )
  await page.goto(
    new URL('/editable-check', process.argv[2] ?? 'http://localhost:5198').href,
  )
  const path = '/@fs/' + resolve('packages/workbench/src/scene/modeling') + '/'
  console.log(
    await page.evaluate(async (root) => {
      const {
        editTopology: edit,
        emptyTopology,
        topologyShape,
        topologyFromPacket,
      } = await import(root + 'editable.ts')
      const {bindKernel, bindTopology} = await import(root + 'kernel.ts')
      const {encode, decode, box, initialSize} = await import(
        root + 'document.ts'
      )
      const {
        bindMesh,
        createSolidGroup,
        faceSelection,
        Scene,
        PerspectiveCamera,
        WebGLRenderer,
      } = await import('/src/testFixtures/editableCheck.ts')
      const wasm = await (await fetch(root + 'kernel.wasm')).arrayBuffer()
      const {instance} = await WebAssembly.instantiate(wasm)
      const render = bindKernel(instance)
      const run = bindTopology(instance)
      const check = (x, s) => {
        if (!x) throw Error(s)
      }
      const reject = async (callback, s) => {
        try {
          await callback()
        } catch {
          return
        }
        throw Error(s)
      }
      const points = [
        [0, 0, 0],
        [2, 0, 0],
        [2, 1, 0],
        [0, 1, 0],
      ]
      const create = (position) => ({op: 'createVertex', position})
      const connect = (a, b) => ({op: 'connect', vertices: [a, b]})
      const setup = [
        ...points.map(create),
        ...points.map((_, i) => connect(i + 1, ((i + 1) % 4) + 1)),
        {op: 'fill', vertices: [1, 2, 3, 4]},
      ]
      const start = performance.now()
      const flat = await edit(emptyTopology(), setup)
      const cold = performance.now() - start
      const prism = await edit(flat.mesh, [
        {op: 'extrude', face: 9, delta: [0, 0, 0.2]},
      ])
      const packet = render(initialSize, topologyShape(prism.mesh))
      const {positions: p, indices} = packet
      let volume = 0
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = Array.from(indices.slice(t, t + 3), (i) => i * 3)
        volume +=
          (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) +
            p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) +
            p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) /
          6
      }
      check(
        prism.diagnostics.solid &&
          Math.abs(volume - 0.4) < 1e-6 &&
          packet.edgeIds.length === 12,
        'E01 prism',
      )
      const saved = encode(topologyShape(prism.mesh))
      const restored = decode(saved).editable
      const open = await edit(restored, [
        {op: 'delete', mode: 'onlyFaces', selection: {faces: [9]}},
      ])
      check(
        open.mesh.edges.length === 12 &&
          open.mesh.vertices.length === 8 &&
          open.mesh.faces.length === 5,
        'E02 delete',
      )
      const repair = await edit(open.mesh, [
        {op: 'fill', vertices: restored.faces.find((f) => f.id === 9).vertices},
      ])
      check(repair.diagnostics.solid, 'E02 fill')
      const mixed = await edit(flat.mesh, [create([0, 0, 2]), connect(1, 10)])
      const move = (selection) => ({
        op: 'transform',
        selection,
        matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1],
      })
      const shift = await edit(mixed.mesh, [
        move({vertices: [1], edges: [11], faces: [9]}),
      ])
      check(
        shift.mesh.vertices.find((v) => v.id === 1).position[0] === 1 &&
          shift.mesh.edges.some(
            (e) => e.vertices.includes(1) && e.vertices.includes(10),
          ),
        'E03/05/06 shared transform',
      )
      const clone = await edit(mixed.mesh, [
        {op: 'duplicate', selection: {vertices: [1]}},
      ])
      const copy = clone.mesh.vertices.find((v) => v.id >= mixed.mesh.nextId).id
      const separate = await edit(clone.mesh, [move({vertices: [copy]})])
      check(
        separate.mesh.vertices.find((v) => v.id === 1).position[0] === 0 &&
          separate.mesh.vertices.find((v) => v.id === copy).position[0] === 1,
        'E04 independent',
      )
      const weld = await edit(clone.mesh, [{op: 'merge', vertices: [1, copy]}])
      check(weld.mesh.vertices.length === 5, 'E04 weld')
      const fan = await edit(emptyTopology(), [
        ...[
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
          [0, -1, 0],
          [0, 0, 1],
        ].map(create),
        ...[
          [1, 2, 3],
          [2, 1, 4],
          [1, 2, 5],
        ].map((vertices) => ({op: 'fill', vertices})),
      ])
      check(
        !fan.diagnostics.solid && fan.diagnostics.nonManifold.length === 1,
        'E07 radial fan',
      )
      const fanDoc = encode(topologyShape(fan.mesh))
      await reject(
        () => render(initialSize, decode(fanDoc), {format: 'stl'}),
        'E07 export',
      )
      const original = encode(box)
      const legacy = topologyFromPacket(render(initialSize, decode(original)))
      check(
        legacy.faces.length === 6 &&
          legacy.vertices.length === 8 &&
          legacy.edges.length === 12 &&
          encode(box) === original,
        'E10 migration',
      )
      const cancel = new AbortController()
      const cancelStart = performance.now()
      const pending = edit(restored, [{op: 'validate'}], restored.generation, {
        signal: cancel.signal,
      })
      cancel.abort()
      await reject(() => pending, 'E12 abort')
      const abortMs = performance.now() - cancelStart
      await reject(
        () => edit(restored, [create([2, 3, 4]), connect(1, 9999)]),
        'E12 atomic',
      )
      await reject(() => edit(restored, [{op: 'validate'}], 0), 'E11 stale')
      await reject(
        () =>
          edit(restored, [{op: 'inspect'}], restored.generation, {
            wasmUrl: '/missing-kernel',
          }),
        'E12 bad WASM',
      )
      check(
        (await edit(restored, [{op: 'validate'}])).diagnostics.solid &&
          saved === encode(topologyShape(restored)),
        'E12 recover',
      )
      const mesh = createSolidGroup().children[0]
      bindMesh(mesh, packet)
      const position = mesh.geometry.getAttribute('position')
      const times = [],
        memory = [],
        binding = []
      let state = restored
      for (let i = 0; i < 1020; i++) {
        const command = move({vertices: state.vertices.map((v) => v.id)})
        command.matrix[12] = i % 2 ? -0.5 : 0.5
        const t = performance.now()
        state = run({
          mesh: state,
          commands: [command],
          expectedGeneration: state.generation,
        }).mesh
        const after = performance.now()
        bindMesh(mesh, packet)
        if (i >= 20) {
          times.push(after - t)
          binding.push(performance.now() - after)
        }
        if ((i - 19) % 250 === 0)
          memory.push(instance.exports.memory.buffer.byteLength)
      }
      check(mesh.geometry.getAttribute('position') === position, 'buffer reuse')
      const p95 = (values) =>
        values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
      const roundTrips = []
      for (let i = 0; i < 55; i++) {
        const t = performance.now()
        await edit(restored, [{op: 'inspect'}])
        if (i >= 5) roundTrips.push(performance.now() - t)
      }
      // Exercise the renderer separately from archive and WASM input budgets.
      // 100 x 50 quads in XY, one shared vertex ID per grid intersection.
      const {projectTopology} = await import(root + 'editablePacket.ts')
      const grid = emptyTopology(),
        triangles = []
      const vertex = (x, y) => 1 + y * 101 + x
      for (let y = 0; y <= 50; y++)
        for (let x = 0; x <= 100; x++) {
          grid.vertices.push({id: grid.nextId++, position: [x / 50, y / 50, 0]})
        }
      for (let y = 0; y <= 50; y++)
        for (let x = 0; x <= 100; x++) {
          const a = vertex(x, y)
          if (x < 100)
            grid.edges.push({id: grid.nextId++, vertices: [a, a + 1]})
          if (y < 50)
            grid.edges.push({id: grid.nextId++, vertices: [a, a + 101]})
          if (x < 100 && y < 50) {
            const id = grid.nextId++
            grid.faces.push({id, vertices: [a, a + 1, a + 102, a + 101]})
            triangles.push([id, 0, 1, 2], [id, 0, 2, 3])
          }
        }
      const gridPacket = projectTopology({mesh: grid, triangles})
      check(
        gridPacket.indices.length === 30000 &&
          gridPacket.edgeIds.length === 10150,
        'grid',
      )
      bindMesh(mesh, gridPacket)
      const gridBind = []
      for (let i = 0; i < 55; i++) {
        const t = performance.now()
        bindMesh(mesh, gridPacket)
        if (i >= 5) gridBind.push(performance.now() - t)
      }
      const scene = new Scene()
      scene.add(mesh)
      mesh.visible = true
      const camera = new PerspectiveCamera(45, 1, 0.01, 10)
      camera.position.set(1.01, 0.51, 4)
      const gl = new WebGLRenderer()
      gl.setSize(400, 400)
      document.body.style.margin = '0'
      document.body.appendChild(gl.domElement)
      gl.render(scene, camera)
      const faces = faceSelection(mesh, () => {})
      faces.toggle('face')
      const picks = [],
        frames = []
      let last = performance.now()
      for (let i = 0; i < 65; i++) {
        await new Promise(requestAnimationFrame)
        const t = performance.now()
        faces.pick(
          gl,
          scene,
          camera,
          {left: 199, top: 199, width: 2, height: 2},
          'replace',
          6,
        )
        const picked = performance.now()
        if (i >= 5) {
          picks.push(picked - t)
          frames.push(t - last)
        }
        last = t
        gl.render(scene, camera)
      }
      check(faces.read()?.count === 1, 'pick')
      faces.stop()
      camera.position.set(1, 0.5, 4)
      // Ordinary camera motion does not synchronously read a pick buffer.
      const orbit = []
      for (let i = 0; i < 130; i++) {
        await new Promise(requestAnimationFrame)
        const t = performance.now()
        if (i >= 10) orbit.push(t - last)
        last = t
        const angle = 0.45 * Math.sin(i / 30)
        camera.position.set(1 + 4 * Math.sin(angle), 0.5, 4 * Math.cos(angle))
        camera.lookAt(1, 0.5, 0)
        gl.render(scene, camera)
      }
      camera.position.set(1, 0.5, 4)
      camera.lookAt(1, 0.5, 0)
      const doubles = await edit(emptyTopology(), [
        create([1, 0.5, 0]),
        create([1, 0.5, 0]),
        create([1.5, 0.5, 0]),
        connect(2, 3),
      ])
      bindMesh(mesh, render(initialSize, topologyShape(doubles.mesh)))
      faces.toggle('vertex')
      const hit = () => {
        faces.pick(
          gl,
          scene,
          camera,
          {left: 192, top: 192, width: 16, height: 16},
          'replace',
          8,
        )
        return faces.selectedElementIds()[0]
      }
      check([hit(), hit()].sort().join() === '1,2', 'E04 coincident GPU picks')
      faces.stop()
      gl.dispose()
      return {
        orbitFps: 120000 / orbit.reduce((a, b) => a + b),
        orbitP95: p95(orbit),
        abortMs,
        inspectWorkerP95: p95(roundTrips),
        gridBindP95: p95(gridBind),
        pickP95: p95(picks),
        frameP95: p95(frames),
        fps: 60000 / frames.reduce((a, b) => a + b),
        chromium: navigator.userAgent,
        volume,
        coldWorkerMs: cold,
        modelBytes: new TextEncoder().encode(saved).length,
        wasmBytes: memory,
        editP95: p95(times),
        bindP95: p95(binding),
      }
    }, path),
  )
} finally {
  await browser.close()
}
