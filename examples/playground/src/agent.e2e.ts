/**
 * Agent HTTP 桥接真实浏览器端到端验收(2026-10-19,Task 8,spec §13.4)。
 *
 * 外部 Agent 视角:全部场景操作只经 Node fetch 打桥接 HTTP
 * (/v1/health、/v1/schema、/v1/commands、/v1/files、/v1/jobs/:id),
 * 浏览器页面唯一的职责是按 VITE_STUDIO_AGENT_* 配置连上桥接——
 * 不点任何 DOM、不读页面全局对象。
 *
 * 鉴权/去重也在本文件过真实 HTTP 验证(无凭据 401;同 requestId 重放
 * 返回首次结果且不重复创建对象)。桥接地址与 token 由
 * devEnv/playwright.config.ts 经环境变量注入;token 是测试常量,
 * 绝不打印。
 */
import {expect, test} from '@playwright/test'
import type {Page} from '@playwright/test'
import {mkdir, readFile, writeFile} from 'fs/promises'
import path from 'path'

const BRIDGE_HTTP = process.env.STUDIO_E2E_BRIDGE_HTTP
const TOKEN = process.env.STUDIO_E2E_TOKEN
if (!BRIDGE_HTTP || !TOKEN) {
  throw new Error(
    '缺少 STUDIO_E2E_* 环境变量:本测试必须由 devEnv/playwright.config.ts 启动',
  )
}

/** 内置模型文件(随包资产;上传走 POST /v1/files 原始字节) */
const MODEL_PATH = path.resolve(
  __dirname,
  '../../../packages/workbench/assets/models/Y Bot.glb',
)
const MODEL_NAME = 'Y Bot.glb'
const MODEL_MIME = 'model/gltf-binary'

const AUTH_HEADERS = {Authorization: `Bearer ${TOKEN}`}
const TERMINAL_JOB_STATES = new Set(['succeeded', 'failed', 'cancelled'])

/** 动画剪辑名:注入 Y Bot GLB 的测试剪辑,导入后以该名入库 */
const ANIM_CLIP_NAME = 'agent-e2e-bob'
const ANIM_MODEL_NAME = 'Y Bot (e2e animated).glb'
/** 手指骨命名规则(与 gestureProps.isFingerBoneName 同):挑身体姿势时排除手势条目 */
const FINGER_BONE = /Hand(?:Thumb|Index|Middle|Ring|Pinky)\d+$/

/**
 * 内置资产目录只有模型与姿势,没有动画;纯 HTTP 路径下唯一的动画来源是
 * 导入管线从 GLB 提取动作剪辑。这里给 Y Bot.glb 注入一条
 * mixamorigHips 平移剪辑(骨骼集合不变 → 骨架族不变),得到
 * 含动作的合法 GLB,上传导入后即产出同族动画条目。
 */
function buildAnimatedGlb(source: Buffer): Buffer {
  const jsonLength = source.readUInt32LE(12)
  const json = JSON.parse(
    source.subarray(20, 20 + jsonLength).toString('utf8'),
  ) as any
  const binLengthOffset = 20 + jsonLength
  const binLength = source.readUInt32LE(binLengthOffset)
  const bin = source.subarray(
    binLengthOffset + 8,
    binLengthOffset + 8 + binLength,
  )

  const pad4 = (n: number) => (n + 3) & ~3
  const timesOffset = pad4(bin.length)
  const times = new Float32Array([0, 0.5])
  const outputOffset = timesOffset + pad4(times.byteLength)
  const output = new Float32Array([0, 0, 0, 0, 0.25, 0])

  const hipsIndex = json.nodes.findIndex(
    (node: {name?: string}) => node.name === 'mixamorigHips',
  )
  if (hipsIndex < 0) throw new Error('Y Bot.glb 缺少 mixamorigHips 节点')

  const timeView = json.bufferViews.length
  json.bufferViews.push({
    buffer: 0,
    byteOffset: timesOffset,
    byteLength: times.byteLength,
  })
  json.bufferViews.push({
    buffer: 0,
    byteOffset: outputOffset,
    byteLength: output.byteLength,
  })
  const timeAccessor = json.accessors.length
  json.accessors.push({
    bufferView: timeView,
    componentType: 5126,
    count: 2,
    type: 'SCALAR',
    min: [0],
    max: [0.5],
  })
  json.accessors.push({
    bufferView: timeView + 1,
    componentType: 5126,
    count: 2,
    type: 'VEC3',
  })
  json.animations = [
    {
      name: ANIM_CLIP_NAME,
      channels: [{sampler: 0, target: {node: hipsIndex, path: 'translation'}}],
      samplers: [
        {
          input: timeAccessor,
          interpolation: 'LINEAR',
          output: timeAccessor + 1,
        },
      ],
    },
  ]
  // 标记节点:场景与首个导入的 Y Bot 完全一致时,导出模型字节相同 →
  // 内容哈希去重命中,模型条目被跳过,importModel 任务以「未找到新建条目」
  // 失败。加一个空节点让导出字节不同(不影响骨骼/顶点/骨架族)
  const markerIndex = json.nodes.length
  json.nodes.push({name: 'agent-e2e-marker'})
  json.scenes[0].nodes.push(markerIndex)
  json.buffers[0].byteLength = outputOffset + output.byteLength

  const newBin = new Uint8Array(pad4(json.buffers[0].byteLength))
  newBin.set(bin)
  newBin.set(new Uint8Array(times.buffer), timesOffset)
  newBin.set(new Uint8Array(output.buffer), outputOffset)

  let jsonText = JSON.stringify(json)
  while (Buffer.byteLength(jsonText) % 4 !== 0) jsonText += ' '
  const jsonBuf = Buffer.from(jsonText, 'utf8')

  const header = Buffer.alloc(12)
  header.write('glTF', 0, 'ascii')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + newBin.length, 8)
  const jsonHeader = Buffer.alloc(8)
  jsonHeader.writeUInt32LE(jsonBuf.length, 0)
  jsonHeader.writeUInt32LE(0x4e4f534a, 4) // 'JSON'
  const binHeader = Buffer.alloc(8)
  binHeader.writeUInt32LE(newBin.length, 0)
  binHeader.writeUInt32LE(0x004e4942, 4) // 'BIN\0'
  const headers = [header, jsonHeader, jsonBuf, binHeader].map(
    (part) => new Uint8Array(part.buffer, part.byteOffset, part.byteLength),
  )
  return Buffer.concat([...headers, newBin])
}

let requestCounter = 0
/** requestId:测试内自增,显式可复用(去重断言用同一 id 重放) */
function nextRequestId(label: string): string {
  requestCounter += 1
  return `e2e-${process.pid}-${requestCounter}-${label}`
}

async function apiGet(pathname: string): Promise<{status: number; body: any}> {
  const res = await fetch(`${BRIDGE_HTTP}${pathname}`, {
    headers: AUTH_HEADERS,
  })
  return {status: res.status, body: await res.json()}
}

async function callCommand(
  name: string,
  args: unknown,
  requestId = nextRequestId(name),
): Promise<{status: number; body: any}> {
  const res = await fetch(`${BRIDGE_HTTP}/v1/commands`, {
    method: 'POST',
    headers: {...AUTH_HEADERS, 'Content-Type': 'application/json'},
    body: JSON.stringify({requestId, name, args}),
  })
  return {status: res.status, body: await res.json()}
}

/** 命令必须成功;失败时抛出结构化错误码与信息(不含任何凭据) */
async function mustCommand(
  name: string,
  args: unknown,
  requestId?: string,
): Promise<any> {
  const {status, body} = await callCommand(name, args, requestId)
  if (!body?.ok) {
    const code = body?.error?.code ?? 'NO_ERROR_FIELD'
    const message = body?.error?.message ?? '(无 message)'
    throw new Error(`${name} 失败(HTTP ${status}): ${code} — ${message}`)
  }
  return body
}

/** job 命令:202 + accepted 快照;返回 jobId */
async function startJob(name: string, args: unknown): Promise<string> {
  const {status, body} = await callCommand(name, args)
  if (status !== 202 || !body?.ok || typeof body.result?.jobId !== 'string') {
    const code = body?.error?.code ?? 'NO_ERROR_FIELD'
    const message = body?.error?.message ?? '(无 message)'
    throw new Error(
      `${name} 未按 job 应答(HTTP ${status}): ${code} — ${message}`,
    )
  }
  return body.result.jobId
}

/** 轮询任务到终态(succeeded/failed/cancelled) */
async function waitJob(jobId: string, timeoutMs = 120_000): Promise<any> {
  const deadline = Date.now() + timeoutMs
  let lastState = '(未取到)'
  for (;;) {
    const {status, body} = await apiGet(`/v1/jobs/${jobId}`)
    if (status === 200 && body?.ok) {
      lastState = body.result.state
      if (TERMINAL_JOB_STATES.has(body.result.state)) return body.result
    }
    if (Date.now() > deadline) {
      throw new Error(`任务 ${jobId} 轮询超时,最后状态: ${lastState}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

/** 等浏览器场景连上桥接(health 的 scene === 'connected') */
async function waitSceneConnected(timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const {status, body} = await apiGet('/v1/health')
      if (status === 200 && body?.result?.scene === 'connected') return
    } catch {
      /* 桥接尚未就绪,继续轮询 */
    }
    if (Date.now() > deadline) {
      throw new Error(
        '浏览器场景未在时限内连接桥接——demo 是否注入了 ' +
          'VITE_STUDIO_AGENT_WS/HTTP/TOKEN 三个环境变量?',
      )
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/** 打开 demo 页面并等到桥接侧看到场景连接;之后纯 HTTP 驱动 */
async function bootScene(page: Page): Promise<void> {
  await page.goto('/')
  await waitSceneConnected()
}

test.describe('agent http bridge e2e', () => {
  test.describe.configure({mode: 'serial'})

  test('HTTP context.inspect exposes session state and Pipe rejects an unmet precondition without editing', async ({
    page,
  }) => {
    await bootScene(page)
    const context = (await mustCommand('context.inspect', {})).result
    expect(context).toMatchObject({
      region: expect.any(String),
      mode: expect.any(String),
      selectionCount: expect.any(Number),
      operators: expect.any(Array),
      tool: null,
      busy: false,
    })
    for (const name of ['pipe.validate', 'pipe.execute']) {
      const plan = await mustCommand(name, {script: 'inspect_context()'})
      expect(plan.result.context).toEqual(context)
    }
    const snapshot = (await mustCommand('scene.getSnapshot', {})).result
    const script = `require_context(selectionCount=${
      context.selectionCount + 1
    }); shot = camera()`
    const response = await callCommand('pipe.execute', {
      script,
      expectedRevision: snapshot.revision,
    })
    expect(response).toMatchObject({
      status: 409,
      body: {
        error: {
          code: 'INVALID_STATE',
          details: {
            completed: 0,
            command: 'require_context',
            line: 1,
            cause: {actual: context},
          },
        },
      },
    })
    expect((await mustCommand('scene.getSnapshot', {})).result).toEqual(
      snapshot,
    )
  })

  test('A7-A12 HTTP and Pipe share motion keys and reject stale writes', async ({
    page,
  }) => {
    await bootScene(page)
    const {objects, revision} = (
      await mustCommand('pipe.execute', {
        script:
          'actor=model("Male") | keyframe("position.x",0,1) | keyframe("position.x",1,2)',
      })
    ).result
    const objectId = objects.actor
    const state = (await mustCommand('motion.status', {objectId})).result
    expect(state.data.positions).toEqual([])
    const {result} = await mustCommand('motion.movePoint', {
      objectId,
      expectedRevision: revision,
      position: 1,
      value: {x: 3},
    })
    expect(result.revision).toBeGreaterThan(revision)
    const stale = await callCommand('motion.movePoint', {
      objectId,
      expectedRevision: revision,
      position: 1,
      value: {x: 9},
    })
    expect(stale.body.error.code).toBe('REVISION_CONFLICT')
    const script =
      'actor=object(' + JSON.stringify(objectId) + ') | motion_path()'
    const check = (await mustCommand('pipe.execute', {script})).result
    expect(check.motion[0].data.keys[1].value.x).toBe(3)
  })

  test('agent saves generated meshes and places the model after reopening the scene', async ({
    page,
  }) => {
    await bootScene(page)
    const position = {x: 0, y: 0, z: 0}
    const jobId = await startJob('assets.saveModel', {
      name: 'Generated prop',
      meshes: [
        {
          name: 'Body',
          positions: [0, 0, 0, 0, 0, 1, 1, 0, 0],
          color: '#cc0000',
        },
        {
          name: 'Roof',
          positions: [0, 0, 0, 1, 0, 0, 0, 0, 1],
          indices: [0, 2, 1],
          position: {x: 0, y: 1, z: 0},
          color: '#336699',
        },
      ],
    })
    const saved = await waitJob(jobId)
    expect(saved, JSON.stringify(saved.error)).toMatchObject({
      state: 'succeeded',
      result: {kind: 'model', name: 'Generated prop', vertexCount: 6},
    })
    const assetId = saved.result.id
    const first = await mustCommand('models.create', {assetId, position})
    const slots = await mustCommand('materials.list', {
      objectId: first.result.objectId,
    })
    expect(slots.result).toHaveLength(2)

    await page.reload()
    await waitSceneConnected()
    const reopened = await mustCommand('assets.get', {assetId})
    expect(reopened.result).toEqual(saved.result)
    const second = await mustCommand('models.create', {assetId, position})
    const model = await mustCommand('objects.get', {
      objectId: second.result.objectId,
    })
    expect(model.result.mounted).toBe(true)
  })

  test('camera lens parameters control the rendered view', async ({page}) => {
    await bootScene(page)
    const camera = (
      await mustCommand('cameras.create', {fromCurrentView: true})
    ).result
    // Creation preserves the existing active camera. Check the lens on
    // the new shot, not the fixture's initially active 42 mm camera.
    await mustCommand('cameras.setActive', {objectId: camera.objectId})
    await mustCommand('objects.update', {
      objectId: camera.objectId,
      props: {
        sensorFit: 'HORIZONTAL',
        focalLength: 35,
        sensorWidth: 36,
        sensorHeight: 24,
      },
    })
    const saved = (
      await mustCommand('objects.get', {objectId: camera.objectId})
    ).result
    expect(saved.props).toMatchObject({
      sensorFit: 'HORIZONTAL',
      focalLength: 35,
      sensorWidth: 36,
      sensorHeight: 24,
    })
    await expect
      .poll(() =>
        page.evaluate(() => {
          const camera = (window as any).__shotCam3
          return camera && {fov: camera.fov, aspect: camera.aspect}
        }),
      )
      .toEqual(
        expect.objectContaining({
          fov: expect.any(Number),
          aspect: expect.any(Number),
        }),
      )
    await expect
      .poll(() =>
        page.evaluate(() => {
          const camera = (window as any).__shotCam3
          return Math.abs(
            camera.fov -
              (2 * Math.atan(36 / (70 * camera.aspect)) * 180) / Math.PI,
          )
        }),
      )
      .toBeLessThan(0.01)
    await page
      .locator('.cs-studio-outline')
      .getByText(camera.objectId.slice('camera:'.length), {exact: true})
      .click()
    await expect(page.getByText('摄像机', {exact: true})).toBeVisible()
    await expect(page.getByText('约束', {exact: true})).toBeVisible()
    await expect(page.getByRole('textbox', {name: '视野'})).toHaveCount(0)
    const width = page.getByRole('textbox', {name: '传感器宽度'})
    const height = page.getByRole('textbox', {name: '传感器高度'})
    await expect(width).toHaveValue('36 mm')
    await expect(height).toHaveValue('24 mm')
    await expect(width).toBeEnabled()
    await expect(height).toBeDisabled()
    await mustCommand('objects.update', {
      objectId: camera.objectId,
      props: {sensorFit: 'VERTICAL'},
    })
    await expect(width).toBeDisabled()
    await expect(height).toBeEnabled()
    await height.fill('30')
    await height.press('Enter')
    await expect(height).toHaveValue('30 mm')
    const updated = (
      await mustCommand('objects.get', {objectId: camera.objectId})
    ).result
    expect(updated.props).toMatchObject({sensorWidth: 36, sensorHeight: 30})
    await mustCommand('objects.update', {
      objectId: camera.objectId,
      props: {sensorFit: 'FOV'},
    })
    await expect(page.getByRole('textbox', {name: '视野'})).toBeVisible()
    await expect(page.getByRole('textbox', {name: '焦距'})).toBeDisabled()
  })

  test('agent api: 纯 HTTP 完整场景工作流', async ({page}, testInfo) => {
    await bootScene(page)

    // ── 鉴权:无凭据一律 401 ─────────────────────────────
    const noAuth = await fetch(`${BRIDGE_HTTP}/v1/health`)
    expect(noAuth.status).toBe(401)

    // ── 1. health / schema ──────────────────────────────
    const health = await apiGet('/v1/health')
    expect(health.status).toBe(200)
    expect(health.body.result.bridge).toBe('running')
    expect(health.body.result.scene).toBe('connected')

    const schema = await apiGet('/v1/schema')
    expect(schema.status).toBe(200)
    const schemaFile = testInfo.outputPath('agent-schema.json')
    await mkdir(path.dirname(schemaFile), {recursive: true})
    await writeFile(schemaFile, JSON.stringify(schema.body, null, 2))

    const commandNames = schema.body.result.commands.map(
      (command: {name: string}) => command.name,
    )
    for (const expected of [
      'scene.getSnapshot',
      'assets.importModel',
      'assets.list',
      'models.create',
      'objects.update',
      'poses.apply',
      'poses.clear',
      'animations.apply',
      'animations.clear',
      'animations.getStatus',
      'animationStrips.setTrackBlend',
      'animationStrips.setStripBlend',
      'actions.moveKeyframes',
      'actions.duplicateKeyframes',
      'actions.scaleKeyframes',
      'actions.copyKeyframes',
      'actions.deleteKeyframes',
      'actions.setKeyComponent',
      'actions.setComponentCurve',
      'actions.duplicateKeyframe',
      'actions.setInterpolation',
      'poses.session.getSettings',
      'poses.session.setSettings',
      'poses.session.listFkJoints',
      'poses.session.setFkRotation',
      'poses.session.mirror',
      'animationStrips.setRootMotion',
      'animationStrips.inspectRootMotion',
      'sequence.setLength',
      'keyframes.set',
      'sequence.seek',
      'sequence.seekFrame',
      'characterPathClips.list',
      'characterPathClips.insert',
      'characterPathClips.update',
      'characterPathClips.remove',
      'cameras.create',
      'paths.createPreset',
      'cameras.bindPath',
      'project.exportState',
      'objects.delete',
      'exports.startVideo',
    ]) {
      expect(commandNames).toContain(expected)
    }

    // ── 2. 上传模型文件 → fileId ────────────────────────
    const glb = await readFile(MODEL_PATH)
    const upload = await fetch(`${BRIDGE_HTTP}/v1/files`, {
      method: 'POST',
      headers: {
        ...AUTH_HEADERS,
        'Content-Type': MODEL_MIME,
        'X-File-Name': encodeURIComponent(MODEL_NAME),
      },
      body: glb,
    })
    expect(upload.status).toBe(201)
    const uploaded = (await upload.json()).result
    expect(uploaded.fileId).toBeTruthy()
    expect(uploaded.size).toBe(glb.byteLength)

    // ── 3. assets.importModel(任务)→ 轮询到终态 ────────
    const importJobId = await startJob('assets.importModel', {
      file: {
        fileId: uploaded.fileId,
        fileName: MODEL_NAME,
        mimeType: MODEL_MIME,
      },
    })
    const importFinal = await waitJob(importJobId)
    expect(importFinal.state).toBe('succeeded')
    const assetId = importFinal.result.id
    expect(importFinal.result.kind).toBe('model')
    const modelRig = importFinal.result.rig as string
    expect(modelRig.startsWith('rig-')).toBe(true)

    // ── 4. models.create ────────────────────────────────
    const createRequestId = nextRequestId('models.create')
    const created = await mustCommand(
      'models.create',
      {assetId, position: {x: 0, y: 0, z: 0}},
      createRequestId,
    )
    const modelId = created.result.objectId as string
    expect(modelId.startsWith('model:')).toBe(true)
    expect(typeof created.result.revision).toBe('number')

    // ── 去重:同 requestId 重放返回首次结果,不重复创建 ──
    const replay = await callCommand(
      'models.create',
      {assetId, position: {x: 0, y: 0, z: 0}},
      createRequestId,
    )
    expect(replay.body.ok).toBe(true)
    expect(replay.body.result.objectId).toBe(modelId)

    // ── 5. scene.getSnapshot 验证模型已挂载(且只有一份)─
    const snapshot1 = (await mustCommand('scene.getSnapshot', {})).result
    const placed = snapshot1.objects.filter(
      (object: {id: string}) => object.id === modelId,
    )
    expect(placed).toHaveLength(1)
    expect(placed[0].kind).toBe('model')
    expect(placed[0].mounted).toBe(true)

    // ── 6. objects.update 移动模型并读回验证 ────────────
    await mustCommand('objects.update', {
      objectId: modelId,
      props: {position: {x: 2, y: 0, z: -1}},
    })
    const moved = (await mustCommand('objects.get', {objectId: modelId})).result
    expect(moved.props.position).toMatchObject({x: 2, y: 0, z: -1})

    // ── 6b. 姿势:运行时列出 → 应用 → 读回 → 清除(spec §13.4)─
    // 不硬编码姿势 id:assets.list 实时列出内置目录,挑身体姿势(手势条目
    // 只含手指骨,与全身姿势按同一规则区分)。骨架族优先精确匹配——但
    // GLB 运行时的 rigIdOf 与内置目录的 FBX 判定基准不同(seedAssetsManifest
    // 头注:勿用 GLB joints 重算),GLB 导入的 Y Bot 与内置姿势 rig 哈希
    // 不字面相等;poses.apply 不校验 rig(骨骼按名对齐),故无同族命中时
    // 回退到任一身体姿势,断言仍落在 props.pose 的可观测值上
    const poseEntries = (await mustCommand('assets.list', {kind: 'pose'}))
      .result as Array<{
      id: string
      kind: string
      rig?: string
      bones?: Record<string, unknown>
    }>
    const isBodyPose = (entry: {bones?: Record<string, unknown>}) => {
      const boneNames = Object.keys(entry.bones ?? {})
      return (
        boneNames.length > 0 &&
        !boneNames.every((name) => FINGER_BONE.test(name))
      )
    }
    const bodyPose =
      poseEntries.find(
        (entry) => entry.rig === modelRig && isBodyPose(entry),
      ) ?? poseEntries.find(isBodyPose)
    expect(
      bodyPose,
      `内置目录应含身体姿势(共 ${poseEntries.length} 条姿势,` +
        `rig 集合: ${[...new Set(poseEntries.map((entry) => entry.rig))].join(
          ', ',
        )},` +
        `模型 rig: ${modelRig})`,
    ).toBeTruthy()
    const poseApplied = (
      await mustCommand('poses.apply', {
        objectId: modelId,
        assetId: bodyPose!.id,
      })
    ).result
    expect(typeof poseApplied.revision).toBe('number')
    const withPose = (await mustCommand('objects.get', {objectId: modelId}))
      .result
    expect(JSON.parse(withPose.props.pose)).toEqual({
      kind: 'lib',
      id: bodyPose!.id,
    })
    const poseCleared = (await mustCommand('poses.clear', {objectId: modelId}))
      .result
    expect(poseCleared.cleared).toBe(true)
    const afterPoseClear = (
      await mustCommand('objects.get', {objectId: modelId})
    ).result
    expect(afterPoseClear.props.pose ?? '').toBe('')

    // ── 6c. 动画:上传带剪辑的同骨架 GLB → 导入提取 → 应用 → 状态 → 清除 ──
    // 内置目录无动画资产;给 Y Bot.glb 注入一条剪辑(buildAnimatedGlb)
    // 后经同一 importModel 任务入库,管线自动提取动画条目
    const animatedGlb = buildAnimatedGlb(glb)
    const animUpload = await fetch(`${BRIDGE_HTTP}/v1/files`, {
      method: 'POST',
      headers: {
        ...AUTH_HEADERS,
        'Content-Type': MODEL_MIME,
        'X-File-Name': encodeURIComponent(ANIM_MODEL_NAME),
      },
      body: animatedGlb,
    })
    expect(animUpload.status).toBe(201)
    const animFileId = (await animUpload.json()).result.fileId as string
    const animImportJobId = await startJob('assets.importModel', {
      file: {
        fileId: animFileId,
        fileName: ANIM_MODEL_NAME,
        mimeType: MODEL_MIME,
      },
    })
    const animImportFinal = await waitJob(animImportJobId)
    expect(
      animImportFinal.state,
      `动画 GLB 导入任务失败: ${JSON.stringify(
        animImportFinal.error ?? animImportFinal,
      ).slice(0, 500)}`,
    ).toBe('succeeded')

    const animationEntries = (
      await mustCommand('assets.list', {kind: 'animation'})
    ).result as Array<{id: string; name: string; rig?: string}>
    const clipEntry = animationEntries.find(
      (entry) => entry.rig === modelRig && entry.name === ANIM_CLIP_NAME,
    )
    expect(clipEntry, '导入管线应从注入剪辑的 GLB 提取出动画条目').toBeTruthy()

    expect(clipEntry).toMatchObject({
      duration: 0.5,
      motionSummary: {version: 2, duration: 0.5},
    })
    const assetInfo = (
      await mustCommand('assets.get', {assetId: clipEntry!.id})
    ).result
    expect(assetInfo.duration).toBe(0.5)
    expect(clipEntry).toMatchObject({motionSummary: assetInfo.motionSummary})

    const animApplied = (
      await mustCommand('animations.apply', {
        objectId: modelId,
        assetId: clipEntry!.id,
      })
    ).result
    expect(typeof animApplied.revision).toBe('number')
    const withAnimation = (
      await mustCommand('objects.get', {objectId: modelId})
    ).result
    expect(withAnimation.props.animation).toBe(clipEntry!.id)

    // 运行时状态:apply 后加载登记异步完成,轮询到 loaded === true
    // (props 有值但无登记 = 加载中,如实报,绝不伪造)
    await expect
      .poll(
        async () => {
          const status = (
            await mustCommand('animations.getStatus', {objectId: modelId})
          ).result
          return {assetId: status.assetId, loaded: status.loaded}
        },
        {timeout: 30_000, intervals: [250, 500, 1_000]},
      )
      .toEqual({assetId: clipEntry!.id, loaded: true})

    await mustCommand('animations.clear', {objectId: modelId})
    const afterAnimClear = (
      await mustCommand('animations.getStatus', {objectId: modelId})
    ).result
    expect(afterAnimClear.loaded).toBe(false)
    expect(afterAnimClear.assetId).toBeUndefined()
    const animClearedProps = (
      await mustCommand('objects.get', {objectId: modelId})
    ).result
    expect(animClearedProps.props.animation ?? '').toBe('')

    await test.step('edit animation tracks and clips through HTTP', async () => {
      const objectId = modelId
      await mustCommand('sequence.setLength', {length: 4})
      const listed = async () =>
        (await mustCommand('animationStrips.list', {objectId})).result.tracks
      expect(await listed()).toEqual([])
      const misspelled = await callCommand('animationStrips.insert', {
        objectId,
        assetId: clipEntry!.id,
        startMs: 0,
        sourceOutMS: 100,
      })
      expect(misspelled.body.error.code).toBe('INVALID_ARGUMENT')
      expect(await listed()).toEqual([])
      const automatic = (
        await mustCommand('animationStrips.insert', {
          objectId,
          assetId: clipEntry!.id,
          startMs: 0,
          repeat: 2,
        })
      ).result
      expect(automatic).toEqual({
        revision: expect.any(Number),
        trackId: expect.any(String),
        stripId: expect.any(String),
        startMs: 0,
        endMs: 1000,
      })
      const beforeConflict = await listed()
      await mustCommand('history.undo', {})
      expect(await listed()).toEqual([])
      await mustCommand('history.redo', {})
      expect(await listed()).toEqual(beforeConflict)
      await mustCommand('animationStrips.setRootMotion', {
        objectId,
        stripId: automatic.stripId,
        rootMotion: {mode: 'inPlace'},
      })
      const settings = (await listed())[0].strips[0].rootMotion
      expect(settings).toEqual({mode: 'inPlace'})
      const inspectName = 'animationStrips.inspectRootMotion'
      const sample = {objectId, stripId: automatic.stripId, timeMs: 750}
      const beforeInspection = (await mustCommand('sequence.getState', {}))
        .result.position
      await expect
        .poll(
          async () => (await mustCommand(inspectName, sample)).result.status,
          {timeout: 30_000, intervals: [250, 500, 1_000]},
        )
        .toBe('ready')
      const inspection = (await mustCommand(inspectName, sample)).result
      expect(inspection).toMatchObject({
        ...sample,
        active: true,
        settings,
        synchronization: 'manual',
        analysis: {boneName: 'mixamorigHips'},
        controls: {x: expect.any(Array), yaw: expect.any(Array)},
        diagnostics: expect.any(Array),
      })
      expect(
        (await mustCommand('sequence.getState', {})).result.position,
      ).toEqual(beforeInspection)
      const invalidTime = await callCommand(inspectName, {
        ...sample,
        timeMs: -1,
      })
      expect(invalidTime.body.error.code).toBe('INVALID_ARGUMENT')
      await mustCommand('history.undo', {})
      expect(await listed()).toEqual(beforeConflict)
      const boneChannel = {kind: 'bone', boneName: 'mixamorigHips'}
      const boneAction = (
        await mustCommand('actions.get', {
          objectId,
          stripId: automatic.stripId,
          channel: boneChannel,
        })
      ).result
      expect(boneAction).toMatchObject({
        stripId: automatic.stripId,
        durationMs: 500,
        availableChannels: expect.arrayContaining([boneChannel]),
        channels: [
          expect.objectContaining({
            ...boneChannel,
            keys: [
              expect.objectContaining({timeMs: 0}),
              expect.objectContaining({timeMs: 500}),
            ],
          }),
        ],
      })
      const missingBone = await callCommand('actions.get', {
        objectId,
        stripId: automatic.stripId,
        channel: {kind: 'bone', boneName: 'unknown-bone'},
      })
      expect(missingBone.body.error.code).toBe('INVALID_ARGUMENT')
      const boneKeys = boneAction.channels[0].keys
      expect(boneKeys[0].value.position.y).toBeCloseTo(0)
      expect(boneKeys[1].value.position.y).toBeCloseTo(0.25)
      const boneEdit = (
        await mustCommand('actions.setKeyframe', {
          objectId,
          stripId: automatic.stripId,
          channel: boneChannel,
          timeMs: 250,
          value: boneKeys[0].value,
        })
      ).result
      expect(boneEdit).toMatchObject({
        revision: expect.any(Number),
        actionId: expect.any(String),
        stripId: automatic.stripId,
      })
      const editedBone = (
        await mustCommand('actions.get', {
          objectId,
          stripId: automatic.stripId,
          channel: boneChannel,
        })
      ).result
      expect(
        editedBone.channels[0].keys.map((key: {timeMs: number}) => key.timeMs),
      ).toEqual([0, 250, 500])
      expect(editedBone.channels[0].keys[0]).toEqual(boneKeys[0])
      expect(editedBone.channels[0].keys[2]).toEqual(boneKeys[1])
      await mustCommand('history.undo', {})
      expect(
        (
          await mustCommand('actions.get', {
            objectId,
            stripId: automatic.stripId,
            channel: boneChannel,
          })
        ).result.channels[0].keys,
      ).toEqual(boneKeys)
      const layer = (
        await mustCommand('animationStrips.insert', {
          objectId,
          assetId: clipEntry!.id,
          startMs: 500,
          trackBlend: {blend: 'additive', influence: 0.7},
          stripBlend: {blendInMs: 80, mask: 'upper_body', autoCrossfade: true},
        })
      ).result
      expect(layer.trackId).not.toBe(automatic.trackId)
      expect((await listed())[1].strips[0].mask).toBe('upper_body')
      const customMask = {weights: {mixamorigHips: 0.25}}
      const invalidMask = await callCommand('animationStrips.setStripBlend', {
        objectId,
        stripId: layer.stripId,
        mask: {weights: {mixamorigHips: 1.1}},
      })
      expect(invalidMask.body.error.code).toBe('INVALID_ARGUMENT')
      await mustCommand('animationStrips.setTrackBlend', {
        objectId,
        trackId: layer.trackId,
        solo: true,
      })
      await mustCommand('animationStrips.setStripBlend', {
        objectId,
        stripId: layer.stripId,
        influence: 0.6,
        blendOutMs: 90,
        mask: customMask,
      })
      expect((await listed())[1]).toMatchObject({
        id: layer.trackId,
        solo: true,
        blend: 'additive',
        influence: 0.7,
        strips: [
          {
            id: layer.stripId,
            influence: 0.6,
            blendInMs: 80,
            blendOutMs: 90,
            mask: customMask,
            autoCrossfade: true,
          },
        ],
      })
      for (let edit = 0; edit < 3; edit++) await mustCommand('history.undo', {})
      expect(await listed()).toEqual(beforeConflict)
      const reused = (
        await mustCommand('animationStrips.insert', {
          objectId,
          assetId: clipEntry!.id,
          startMs: 1000,
        })
      ).result
      expect(reused).toMatchObject({
        trackId: automatic.trackId,
        startMs: 1000,
        endMs: 1500,
      })
      await mustCommand('animationStrips.updateTiming', {
        objectId,
        stripId: automatic.stripId,
        startMs: 0,
        sourceInMs: 0,
        sourceOutMs: 400,
      })
      expect((await listed())[0].strips[0]).toMatchObject({
        id: automatic.stripId,
        sourceInMs: 0,
        sourceOutMs: 400,
        repeat: 2,
      })
      await mustCommand('animationStrips.removeTrack', {
        objectId,
        trackId: automatic.trackId,
      })
      expect(await listed()).toEqual([])
      const first = (
        await mustCommand('animationStrips.createTrack', {
          objectId,
          kind: 'bone',
        })
      ).result
      const second = (
        await mustCommand('animationStrips.createTrack', {
          objectId,
          kind: 'bone',
        })
      ).result
      const timing = {startMs: 100, sourceInMs: 0, sourceOutMs: 300}
      const clip = (
        await mustCommand('animationStrips.insert', {
          objectId,
          trackId: first.trackId,
          assetId: clipEntry!.id,
          ...timing,
          expectedRevision: second.revision,
        })
      ).result
      const stale = await callCommand('animationStrips.remove', {
        objectId,
        stripId: clip.stripId,
        expectedRevision: second.revision,
      })
      expect(stale.body.error.code).toBe('REVISION_CONFLICT')
      const overlap = await callCommand('animationStrips.insert', {
        objectId,
        trackId: first.trackId,
        assetId: clipEntry!.id,
        ...timing,
      })
      expect(overlap.body.error.code).toBe('INVALID_STATE')
      await mustCommand('animationStrips.updateTiming', {
        objectId,
        stripId: clip.stripId,
        startMs: 400,
        sourceInMs: 20,
        sourceOutMs: 150,
        repeat: 2,
      })
      await mustCommand('animationStrips.moveToTrack', {
        objectId,
        stripId: clip.stripId,
        trackId: second.trackId,
        startMs: 550,
      })
      expect(await listed()).toEqual([
        {id: first.trackId, kind: 'bone', strips: []},
        {
          id: second.trackId,
          kind: 'bone',
          strips: [
            expect.objectContaining({
              id: clip.stripId,
              startMs: 550,
              sourceInMs: 20,
              sourceOutMs: 150,
              repeat: 2,
            }),
          ],
        },
      ])
      await mustCommand('history.undo', {})
      expect((await listed())[0].strips[0]).toMatchObject({
        id: clip.stripId,
        startMs: 400,
      })
      await mustCommand('history.redo', {})
      await mustCommand('animationStrips.remove', {
        objectId,
        stripId: clip.stripId,
      })
      const deleted = await callCommand(inspectName, {
        ...sample,
        stripId: clip.stripId,
      })
      expect(deleted.body.error.code).toBe('INVALID_ARGUMENT')
      await mustCommand('animationStrips.removeTrack', {
        objectId,
        trackId: first.trackId,
      })
      await mustCommand('animationStrips.removeTrack', {
        objectId,
        trackId: second.trackId,
      })

      const {trackId} = (
        await mustCommand('animationStrips.createTrack', {
          objectId,
          kind: 'object',
        })
      ).result
      const objectStrip = (
        await mustCommand('animationStrips.insert', {
          objectId,
          trackId,
          objectChannels: ['position', 'quaternion'],
          ...timing,
        })
      ).result
      expect((await listed())[0].strips[0]).toMatchObject({
        id: objectStrip.stripId,
        objectChannels: ['position', 'quaternion'],
      })
      const rotationKey = {
        objectId,
        stripId: objectStrip.stripId,
        channel: {kind: 'quaternion'},
        timeMs: 100,
      }
      const badRotation = await callCommand('actions.setKeyframe', {
        ...rotationKey,
        value: {x: 0, y: 0, z: 0, w: 0},
      })
      expect(badRotation.body.error.code).toBe('INVALID_ARGUMENT')
      await mustCommand('actions.setKeyframe', {
        ...rotationKey,
        value: {x: 0, y: 0, z: 0, w: 2},
      })
      expect(
        (await mustCommand('actions.get', rotationKey)).result.sample,
      ).toEqual({x: 0, y: 0, z: 0, w: 1})
      await mustCommand('actions.setKeyframe', {
        ...rotationKey,
        channel: {kind: 'position'},
        value: {x: 2, y: 0, z: 1},
      })
      const saved = await mustCommand('actions.get', {
        objectId,
        stripId: objectStrip.stripId,
      })
      expect(saved.result.channels).toEqual(
        expect.arrayContaining([
          {
            kind: 'quaternion',
            keys: [{timeMs: 100, value: {x: 0, y: 0, z: 0, w: 1}}],
          },
          {kind: 'position', keys: [{timeMs: 100, value: {x: 2, y: 0, z: 1}}]},
        ]),
      )
      await mustCommand('animationStrips.removeTrack', {objectId, trackId})
      const transform = {objectId, objectChannels: ['scale'], startMs: 250}
      const missingEnd = await callCommand('animationStrips.insert', transform)
      expect(missingEnd.body.error.code).toBe('INVALID_ARGUMENT')
      expect(await listed()).toEqual([])
      const autoTransform = (
        await mustCommand('animationStrips.insert', {
          ...transform,
          sourceOutMs: 500,
        })
      ).result
      expect(autoTransform).toMatchObject({startMs: 250, endMs: 750})
      expect(await listed()).toMatchObject([
        {
          kind: 'object',
          id: autoTransform.trackId,
          strips: [
            {
              id: autoTransform.stripId,
              sourceInMs: 0,
              sourceOutMs: 500,
              objectChannels: ['scale'],
            },
          ],
        },
      ])
      const scaleChannel = {kind: 'scale'}
      const actionArgs = {
        objectId,
        stripId: autoTransform.stripId,
        channel: scaleChannel,
      }
      const readScale = async (timeMs?: number) =>
        (
          await mustCommand('actions.get', {
            ...actionArgs,
            ...(timeMs === undefined ? {} : {timeMs}),
          })
        ).result
      expect(await readScale()).toMatchObject({
        actionId: null,
        referenceCount: 1,
        canApplyToAll: false,
        channels: [{kind: 'scale', keys: []}],
      })
      const firstScale = {x: 1, y: 1, z: 1}
      const lastScale = {x: 3, y: 5, z: 7}
      const firstEdit = (
        await mustCommand('actions.setKeyframe', {
          ...actionArgs,
          timeMs: 0,
          value: firstScale,
        })
      ).result
      expect(firstEdit).toMatchObject({
        revision: expect.any(Number),
        actionId: expect.any(String),
        stripId: autoTransform.stripId,
      })
      await mustCommand('actions.setKeyframe', {
        ...actionArgs,
        timeMs: 500,
        value: lastScale,
      })
      expect((await readScale()).channels[0].keys).toEqual([
        {timeMs: 0, value: firstScale},
        {timeMs: 500, value: lastScale},
      ])
      expect((await readScale(250)).sample).toEqual({x: 2, y: 3, z: 4})
      const base = {objectId, stripId: autoTransform.stripId}
      const keysAt = (...times: number[]) =>
        times.map((timeMs) => ({channel: scaleChannel, timeMs}))
      const times = async () =>
        (await readScale()).channels[0].keys.map(
          (key: {timeMs: number}) => key.timeMs,
        )
      await mustCommand('actions.duplicateKeyframes', {
        ...base,
        keys: keysAt(0),
        deltaMs: 100,
      })
      await mustCommand('actions.copyKeyframes', {
        ...base,
        keys: keysAt(0, 100),
        toTimeMs: 200,
      })
      expect(await times()).toEqual([0, 100, 200, 300, 500])
      await mustCommand('actions.moveKeyframes', {
        ...base,
        keys: keysAt(100, 200),
        deltaMs: 25,
      })
      await mustCommand('actions.scaleKeyframes', {
        ...base,
        keys: keysAt(125, 225),
        factor: 0.5,
        pivotMs: 125,
      })
      expect(await times()).toEqual([0, 125, 175, 300, 500])
      await mustCommand('actions.deleteKeyframes', {
        ...base,
        keys: keysAt(125, 175, 300),
      })
      expect(await times()).toEqual([0, 500])
      await mustCommand('actions.setKeyComponent', {
        ...actionArgs,
        timeMs: 0,
        component: 'scale.x',
        value: 5,
      })
      expect((await readScale(0)).sample.x).toBeCloseTo(5)
      await mustCommand('actions.setComponentCurve', {
        ...actionArgs,
        timeMs: 0,
        component: 'scale.x',
        curve: {interpolation: 'hold'},
      })
      expect((await readScale(250)).sample).toEqual({x: 5, y: 3, z: 4})
      for (let i = 0; i < 7; i++) await mustCommand('history.undo', {})
      expect(await times()).toEqual([0, 500])
      expect((await readScale(250)).sample).toEqual({x: 2, y: 3, z: 4})
      const firstKey = {...actionArgs, timeMs: 0}
      await mustCommand('actions.setInterpolation', {
        ...firstKey,
        interpolation: 'hold',
      })
      expect((await readScale(250)).sample).toEqual(firstScale)
      await mustCommand('actions.duplicateKeyframe', {
        ...firstKey,
        toTimeMs: 125,
      })
      expect((await readScale()).channels[0].keys[1]).toEqual({
        timeMs: 125,
        value: firstScale,
        interpolation: 'hold',
      })
      await mustCommand('history.undo', {})
      await mustCommand('history.undo', {})
      expect((await readScale(250)).sample).toEqual({x: 2, y: 3, z: 4})
      const conflict = await callCommand('actions.setKeyframe', {
        ...actionArgs,
        timeMs: 250,
        value: firstScale,
        expectedRevision: firstEdit.revision,
      })
      expect(conflict.body.error.code).toBe('REVISION_CONFLICT')
      const invalid = await callCommand('actions.setKeyframe', {
        ...actionArgs,
        timeMs: -1,
        value: firstScale,
      })
      expect(invalid.body.error.code).toBe('INVALID_ARGUMENT')
      const changedScale = {x: 2, y: 2, z: 2}
      await mustCommand('actions.setKeyframe', {
        ...actionArgs,
        timeMs: 0,
        value: changedScale,
      })
      expect((await readScale()).channels[0].keys[0].value).toEqual(
        changedScale,
      )
      await mustCommand('history.undo', {})
      expect((await readScale()).channels[0].keys[0].value).toEqual(firstScale)
      await mustCommand('actions.moveKeyframe', {
        ...actionArgs,
        timeMs: 500,
        toTimeMs: 400,
      })
      expect((await readScale()).channels[0].keys[1]).toEqual({
        timeMs: 400,
        value: lastScale,
      })
      const occupied = await callCommand('actions.moveKeyframe', {
        ...actionArgs,
        timeMs: 400,
        toTimeMs: 0,
      })
      expect(occupied.body.error.code).toBe('INVALID_STATE')
      await mustCommand('actions.deleteKeyframe', {...actionArgs, timeMs: 400})
      for (const [timeMs, code] of [
        [400, 'KEYFRAME_NOT_FOUND'],
        [0, 'INVALID_STATE'],
      ]) {
        const failure = await callCommand('actions.deleteKeyframe', {
          ...actionArgs,
          timeMs,
        })
        expect(failure.body.error.code).toBe(code)
      }
      for (const overrides of [
        {scope: 'all'},
        {timeMs: 501},
        {channel: {kind: 'position'}},
        {value: {...firstScale, w: 1}},
      ]) {
        const failure = await callCommand('actions.setKeyframe', {
          ...actionArgs,
          timeMs: 50,
          value: lastScale,
          ...overrides,
        })
        expect(failure.body.error.code).toBe(
          'scope' in overrides ? 'INVALID_STATE' : 'INVALID_ARGUMENT',
        )
      }
      expect((await readScale()).channels[0].keys).toEqual([
        {timeMs: 0, value: firstScale},
      ])
      await mustCommand('animationStrips.removeTrack', {
        objectId,
        trackId: autoTransform.trackId,
      })
      expect(await listed()).toEqual([])
    })

    await test.step('discover, preview, cancel and commit Fullbody IK through HTTP', async () => {
      const objectId = modelId
      const getObject = async () =>
        (await mustCommand('objects.get', {objectId})).result
      const before = (await getObject()).props.pose ?? ''
      const outside = await callCommand('poses.session.listIkPoints', {})
      expect(outside.body.error.code).toBe('INVALID_STATE')
      await mustCommand('poses.session.start', {objectId})
      await mustCommand('poses.session.setSettings', {mode: 'fk', limits: true})
      expect(
        (await mustCommand('poses.session.getSettings', {})).result.settings,
      ).toEqual({mode: 'fk', limits: true})
      const {joints} = (await mustCommand('poses.session.listFkJoints', {}))
        .result
      expect(joints.length).toBeGreaterThan(0)
      const {jointId} = joints[0]
      const rotated = (
        await mustCommand('poses.session.setFkRotation', {
          jointId,
          quaternion: {x: 0.05, y: 0, z: 0, w: 1},
        })
      ).result
      expect(rotated.joint).toMatchObject({
        jointId,
        maxAngle: expect.any(Number),
      })
      await mustCommand('poses.session.mirror', {direction: 'swap'})
      await mustCommand('poses.session.cancel', {})
      expect((await getObject()).props.pose ?? '').toBe(before)
      const editHand = async () => {
        await mustCommand('poses.session.start', {objectId})
        const state = (await mustCommand('poses.session.listIkPoints', {}))
          .result
        expect(state.objectId).toBe(objectId)
        const hand = state.points.find(
          (point: {pointId: string}) => point.pointId === 'armL',
        )
        expect(hand).toBeTruthy()
        const invalid = await callCommand('poses.session.setIkTarget', {
          pointId: hand.pointId,
          quaternion: {x: 0, y: 0, z: 0, w: 0},
        })
        expect(invalid.body.error.code).toBe('INVALID_ARGUMENT')
        const response = await mustCommand('poses.session.setIkTarget', {
          pointId: hand.pointId,
          position: {...hand.position, y: hand.position.y + 0.15},
        })
        expect(response.result.point.position.y).toBeGreaterThan(
          hand.position.y + 0.01,
        )
        expect(
          await page.evaluate(() => (window as any).__poseDebug.ctl.backend),
        ).toBe('wasm')
        expect((await getObject()).props.pose ?? '').toBe(before)
      }
      await editHand()
      await mustCommand('poses.session.cancel', {})
      expect((await getObject()).props.pose ?? '').toBe(before)
      await editHand()
      await mustCommand('poses.session.commit', {})
      const poseFrames = (
        await mustCommand('keyframes.list', {objectId, propPath: ['pose']})
      ).result
      expect(poseFrames).toHaveLength(1)
      expect(JSON.parse(poseFrames[0].value)).toMatchObject({
        kind: 'custom',
        bones: expect.any(Object),
      })
      await mustCommand('poses.clear', {objectId})
    })

    // ── 7. sequence.setLength / keyframes.set / sequence.seek ──
    await mustCommand('sequence.setLength', {length: 4})
    await mustCommand('keyframes.set', {
      objectId: modelId,
      propPath: ['position', 'x'],
      at: 2,
      value: 4,
    })
    const keyframes = (
      await mustCommand('keyframes.list', {
        objectId: modelId,
        propPath: ['position', 'x'],
      })
    ).result
    expect(
      keyframes.some(
        (keyframe: {position: number; value: number}) =>
          Math.abs(keyframe.position - 2) < 1e-6 && keyframe.value === 4,
      ),
    ).toBe(true)
    const seeked = (await mustCommand('sequence.seek', {position: 1})).result
    expect(seeked.length).toBe(4)
    expect(seeked.position).toBeCloseTo(1, 6)
    expect(seeked.playing).toBe(false)
    const sequence = (await mustCommand('sequence.getState', {})).result
    expect(sequence.fps).toBeGreaterThan(0)
    expect(sequence.currentFrame).toBe(
      Math.round(sequence.position * sequence.fps),
    )
    expect(sequence.totalFrames).toBe(
      Math.round(sequence.length * sequence.fps),
    )
    const frameZero = (await mustCommand('sequence.seekFrame', {frame: 0}))
      .result
    expect(frameZero.currentFrame).toBe(0)
    expect(frameZero.position).toBe(0)
    const firstFrame = (await mustCommand('sequence.seekFrame', {frame: 1}))
      .result
    expect(firstFrame.currentFrame).toBe(1)
    expect(firstFrame.position * 1000).toBeCloseTo(1000 / sequence.fps, 9)
    const frameEnd = (
      await mustCommand('sequence.seekFrame', {
        frame: sequence.totalFrames + 100,
      })
    ).result
    expect(frameEnd.currentFrame).toBe(sequence.totalFrames)
    expect(frameEnd.position).toBeCloseTo(sequence.length, 6)
    for (const frame of [-1, 1.5]) {
      const invalid = await callCommand('sequence.seekFrame', {frame})
      expect(invalid.body.error.code).toBe('INVALID_ARGUMENT')
    }
    await mustCommand('sequence.seek', {position: 1})

    // ── 8. cameras.create / paths.createPreset / cameras.bindPath ──
    const camera = (
      await mustCommand('cameras.create', {fromCurrentView: true})
    ).result
    expect(camera.objectId.startsWith('camera:')).toBe(true)
    const pathResult = (
      await mustCommand('paths.createPreset', {preset: 'circle'})
    ).result
    expect(pathResult.pathId.startsWith('path:')).toBe(true)
    expect(pathResult.pointKeys.length).toBeGreaterThan(1)
    await mustCommand('cameras.bindPath', {
      objectId: camera.objectId,
      pathId: pathResult.pathId,
    })
    const bound = (
      await mustCommand('objects.get', {objectId: camera.objectId})
    ).result
    expect(bound.props.pathKey).toBe(pathResult.pathId.slice('path:'.length))

    await test.step('bind and animate character path progress through HTTP', async () => {
      const objectId = modelId
      const pathId = pathResult.pathId
      const getBinding = async () =>
        (await mustCommand('characterPaths.get', {objectId})).result
      expect((await getBinding()).status).toBe('unbound')
      await mustCommand('characterPaths.bind', {
        objectId,
        pathId,
        orient: false,
      })
      expect(await getBinding()).toMatchObject({
        pathId,
        status: 'active',
        orient: false,
      })
      const [single] = (
        await mustCommand('characterPathClips.list', {objectId})
      ).result.clips
      await mustCommand('characterPathClips.update', {
        objectId,
        clipId: single.clipId,
        progressCurve: [
          {time: 0, value: 35, interpolation: 'hold'},
          {time: 1, value: 35, interpolation: 'linear'},
        ],
      })
      const blocked = await callCommand('keyframes.set', {
        objectId,
        propPath: ['characterPathProgress'],
        at: 1,
        value: 90,
      })
      expect(blocked.body.error.code).toBe('INVALID_ARGUMENT')
      expect((await getBinding()).progress).toBe(35)
      await mustCommand('characterPaths.unbind', {objectId})
      expect((await getBinding()).status).toBe('unbound')
      await mustCommand('history.undo', {})
      expect(await getBinding()).toMatchObject({
        pathId,
        status: 'active',
        progress: 35,
      })
      await mustCommand('characterPaths.unbind', {objectId})
    })

    await test.step('edit character path clips through HTTP', async () => {
      const objectId = modelId
      const pathId = pathResult.pathId
      const line = (await mustCommand('paths.createPreset', {preset: 'line'}))
        .result
      const listClips = async () =>
        (await mustCommand('characterPathClips.list', {objectId})).result.clips
      expect(await listClips()).toEqual([])
      const first = (
        await mustCommand('characterPathClips.insert', {
          objectId,
          pathId,
          startMs: 0,
          durationMs: 1000,
          orient: false,
        })
      ).result
      expect(first).toEqual({
        revision: expect.any(Number),
        clipId: expect.any(String),
      })
      const second = (
        await mustCommand('characterPathClips.insert', {
          objectId,
          pathId,
          startMs: 1000,
          durationMs: 1000,
          expectedRevision: first.revision,
        })
      ).result
      expect(second).toEqual({
        revision: expect.any(Number),
        clipId: expect.any(String),
      })
      const progressCurve = [
        {time: 0, value: 0, interpolation: 'linear'},
        {time: 1, value: 100, interpolation: 'linear'},
      ]
      const clips = [
        {
          progressCurve,
          clipId: first.clipId,
          pathId,
          startMs: 0,
          durationMs: 1000,
          orient: false,
        },
        {
          progressCurve,
          clipId: second.clipId,
          pathId,
          startMs: 1000,
          durationMs: 1000,
          orient: null,
        },
      ]
      expect(await listClips()).toEqual(clips)
      const typo = await callCommand('characterPathClips.update', {
        objectId,
        clipId: first.clipId,
        orientation: true,
      })
      expect(typo.body.error.code).toBe('INVALID_ARGUMENT')
      const overlap = await callCommand('characterPathClips.insert', {
        objectId,
        pathId,
        startMs: 999,
        durationMs: 2,
      })
      expect(overlap.body.error.code).toBe('INVALID_STATE')
      for (const timing of [
        {startMs: -1, durationMs: 100},
        {startMs: 2000, durationMs: 0},
        {startMs: 3900, durationMs: 200},
      ]) {
        const invalid = await callCommand('characterPathClips.insert', {
          objectId,
          pathId,
          ...timing,
        })
        expect(invalid.body.error.code).toBe('INVALID_ARGUMENT')
      }
      for (const [name, args] of [
        ['insert', {objectId, pathId, startMs: 2000, durationMs: 100}],
        ['update', {objectId, clipId: first.clipId, orient: true}],
        ['remove', {objectId, clipId: first.clipId}],
      ] as const) {
        const stale = await callCommand(`characterPathClips.${name}`, {
          ...args,
          expectedRevision: first.revision,
        })
        expect(stale.body.error.code).toBe('REVISION_CONFLICT')
      }
      expect(await listClips()).toEqual(clips)
      const updated = (
        await mustCommand('characterPathClips.update', {
          objectId,
          clipId: second.clipId,
          startMs: 2000,
          durationMs: 2000,
          pathId: line.pathId,
          orient: true,
          expectedRevision: second.revision,
        })
      ).result
      expect(updated).toEqual({revision: expect.any(Number)})
      expect(await listClips()).toEqual([
        clips[0],
        {
          ...clips[1],
          pathId: line.pathId,
          startMs: 2000,
          durationMs: 2000,
          orient: true,
        },
      ])
      const inherited = (
        await mustCommand('characterPathClips.update', {
          objectId,
          clipId: second.clipId,
          orient: null,
          expectedRevision: updated.revision,
        })
      ).result
      const changed = [
        clips[0],
        {...clips[1], pathId: line.pathId, startMs: 2000, durationMs: 2000},
      ]
      expect(await listClips()).toEqual(changed)
      const collision = await callCommand('characterPathClips.update', {
        objectId,
        clipId: second.clipId,
        startMs: 500,
      })
      expect(collision.body.error.code).toBe('INVALID_STATE')
      expect(await listClips()).toEqual(changed)
      const removed = (
        await mustCommand('characterPathClips.remove', {
          objectId,
          clipId: second.clipId,
          expectedRevision: inherited.revision,
        })
      ).result
      expect(removed).toEqual({revision: expect.any(Number)})
      await mustCommand('history.undo', {})
      expect(await listClips()).toEqual(changed)
      await mustCommand('history.redo', {})
      expect(await listClips()).toEqual([clips[0]])
      const target = {objectId, clipId: first.clipId}
      await mustCommand('characterPathClips.update', {
        ...target,
        pathId: line.pathId,
      })
      await mustCommand('objects.delete', {objectId: line.pathId})
      const replacement = (
        await mustCommand('paths.createPreset', {preset: 'line'})
      ).result
      expect(replacement.pathId).toBe(line.pathId)
      expect(await listClips()).toEqual([{...clips[0], pathId: null}])
      const orphan = await callCommand('characterPathClips.update', {
        ...target,
        orient: null,
      })
      expect(orphan.body.error.code).toBe('INVALID_STATE')
      await mustCommand('characterPathClips.update', {
        ...target,
        pathId: replacement.pathId,
      })
      expect(await listClips()).toEqual([
        {...clips[0], pathId: replacement.pathId},
      ])
      await mustCommand('characterPathClips.remove', {
        objectId,
        clipId: first.clipId,
      })
      expect(await listClips()).toEqual([])
    })

    await test.step('change manga viewport settings through HTTP', async () => {
      const before = (await mustCommand('view.getRendering', {})).result
      const changed = {
        mode: 'line',
        castShadow: true,
        shadingPreset: 'dark',
        characterNamesVisible: true,
      }
      expect((await mustCommand('view.setRendering', changed)).result).toEqual(
        changed,
      )
      expect((await mustCommand('view.getRendering', {})).result).toEqual(
        changed,
      )
      const invalid = await callCommand('view.setRendering', {
        shadingPreset: 'invalid',
        mode: 'original',
      })
      expect(invalid.body.error.code).toBe('INVALID_ARGUMENT')
      expect((await mustCommand('view.getRendering', {})).result).toEqual(
        changed,
      )
      expect(
        (await mustCommand('view.setRendering', {castShadow: false})).result,
      ).toEqual({...changed, castShadow: false})
      await mustCommand('view.setRendering', before)
    })

    // ── 9. project.exportState ──────────────────────────
    const exported = (await mustCommand('project.exportState', {})).result
    expect(exported.projectId).toBe('Space')
    expect(typeof exported.content).toBe('object')

    // ── 10. objects.delete 并验证清理 ───────────────────
    const deleted = (await mustCommand('objects.delete', {objectId: modelId}))
      .result
    expect(deleted.deleted).toBe(modelId)
    const snapshot2 = (await mustCommand('scene.getSnapshot', {})).result
    expect(
      snapshot2.objects.some((object: {id: string}) => object.id === modelId),
    ).toBe(false)
  })

  test('agent api: 视频导出(任务 + 文件下载)', async ({page}, testInfo) => {
    await bootScene(page)

    // 能力探测与 exportRuntime 的 pickMimeType 同一候选集;环境无可用
    // 格式时明确 skip——视频路径不算验证过(验收汇报须单列)
    const recorderAvailable = await page.evaluate(() => {
      const candidates = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/mp4',
      ]
      return (
        typeof MediaRecorder !== 'undefined' &&
        candidates.some((mimeType) => MediaRecorder.isTypeSupported(mimeType))
      )
    })
    test.skip(
      !recorderAvailable,
      '运行环境无 MediaRecorder 可用格式:视频导出路径未验证',
    )

    // Exercise the same asset snapshot and motion extraction as interactive playback.
    const asset = async (kind: string, name: string) => {
      const entries = (await mustCommand('assets.list', {kind}))
        .result as Array<{name: string; id: string}>
      return entries.find((item) => item.name === name)!.id
    }
    // The bridge can accept queries before the first scene has hydrated.
    await expect
      .poll(
        async () => {
          const result = await callCommand('project.exportState', {})
          return !!result.body.result?.content?.sheetsById
        },
        {timeout: 30000},
      )
      .toBe(true)
    const {objectId} = (
      await mustCommand('models.create', {
        assetId: await asset('model', 'Male'),
        position: {x: 0, y: 0, z: 0},
      })
    ).result
    await mustCommand('animationStrips.insert', {
      objectId,
      assetId: await asset('animation', 'Mixamo Locomotion - Walking'),
      startMs: 0,
      sourceOutMs: 200,
      rootMotion: {
        mode: 'apply',
        footPlacement: {mode: 'lock', surface: 'scene', lockSpace: 'surface'},
      },
    })
    const platform = (
      await mustCommand('primitives.create', {
        kind: 'box',
        position: {x: 0, y: -0.9, z: 0},
      })
    ).result
    for (const [at, value] of [
      [0, 0],
      [0.2, 0.05],
    ] as const) {
      await mustCommand('keyframes.set', {
        objectId: platform.objectId,
        propPath: ['position', 'x'],
        at,
        value,
      })
    }

    const camera = (
      await mustCommand('cameras.create', {fromCurrentView: true})
    ).result
    await mustCommand('sequence.setLength', {length: 0.2})

    // 录制发生在 sequence 播放期间(frameloop=demand,只有画面变化才出帧)。
    // 静止场景 0.2s 内可能一帧不出 → MediaRecorder 产出 0 字节(实测偶发)。
    // 给相机位置打两帧动画,播放期画面持续变化;再完整播放一遍热身
    // (冷页面首帧渲染管线就绪慢,热身前实测输出在 0~2KB 间漂移),
    // 热身后的录制输出稳定在数十 KB
    const cameraId = camera.objectId as string
    const baseX = (
      (await mustCommand('objects.get', {objectId: cameraId})).result.props
        .position as {x: number}
    ).x
    await mustCommand('keyframes.set', {
      objectId: cameraId,
      propPath: ['position', 'x'],
      at: 0,
      value: baseX,
    })
    await mustCommand('keyframes.set', {
      objectId: cameraId,
      propPath: ['position', 'x'],
      at: 0.2,
      value: baseX + 1.5,
    })
    await mustCommand('sequence.seek', {position: 0})
    await mustCommand('sequence.play', {})
    await mustCommand('sequence.seek', {position: 0})

    const exportJobId = await startJob('exports.startVideo', {
      cameraId,
    })
    const exportFinal = await waitJob(exportJobId, 120_000)
    expect(
      exportFinal.state,
      JSON.stringify(exportFinal.error ?? exportFinal),
    ).toBe('succeeded')
    const file = exportFinal.result
    expect(typeof file.fileId).toBe('string')
    expect(
      file.size,
      `导出文件应非空(任务快照: ${JSON.stringify(exportFinal).slice(0, 400)})`,
    ).toBeGreaterThan(0)

    const download = await fetch(`${BRIDGE_HTTP}/v1/files/${file.fileId}`, {
      headers: AUTH_HEADERS,
    })
    expect(download.status).toBe(200)
    const bytes = await download.arrayBuffer()
    expect(bytes.byteLength).toBeGreaterThan(0)
    expect(bytes.byteLength).toBe(file.size)
    expect(file).toMatchObject({durationMs: 200, fps: 30})
    await writeFile(testInfo.outputPath(file.fileName), new Uint8Array(bytes))
  })
})
