/**
 * Agent SKILL 端到端验收(2026-10-19,SKILL Task 4,spec §13.4 末条):
 * 真实 demo + 真实桥接,外部 Agent 的每一步都经随仓库 SKILL 客户端
 * (.claude/skills/studio-agent/scripts/scene-api.mjs)以 execFile
 * 子进程执行——与 Agent 实际使用路径一字不差,本文件不重写任何
 * HTTP helper(那是 agent.e2e.ts 的传输层验收,两者互补)。
 *
 * 参数纪律:每一步的参数只由前面步骤的 JSON 输出构造——不读
 * SheetObject、不访问页面内部状态来代替 API 验证。唯一例外:revision
 * 冲突验收里,「别人先改了」这一动作用页面内 window.__workbenchApi
 * (demo 在桥接模式下显式 exposeGlobal)扮演竞争写入者——它是冲突的
 * 制造者,不是被验收的 Agent 路径。
 *
 * 桥接地址与 token 由 devEnv/playwright.config.ts 经环境变量注入;
 * token 只作子进程环境变量传递(CLI 也只从环境变量读取),绝不打印。
 */
import {expect, test} from '@playwright/test'
import type {Page} from '@playwright/test'
import {execFile, execFileSync} from 'child_process'
import {readFile} from 'fs/promises'
import path from 'path'

const BRIDGE_HTTP = process.env.STUDIO_E2E_BRIDGE_HTTP
const TOKEN = process.env.STUDIO_E2E_TOKEN
if (!BRIDGE_HTTP || !TOKEN) {
  throw new Error(
    '缺少 STUDIO_E2E_* 环境变量:本测试必须由 devEnv/playwright.config.ts 启动',
  )
}

/** 被测物:随仓库 SKILL 客户端本身(Agent 照 SKILL.md 执行的就是它) */
const SKILL_SCRIPT = path.resolve(
  __dirname,
  '../../../.claude/skills/studio-agent/scripts/scene-api.mjs',
)
/** 内置模型文件(SKILL upload 子命令的输入;文件名含空格,走 CLI 参数) */
const MODEL_PATH = path.resolve(
  __dirname,
  '../../../packages/workbench/assets/models/Y Bot.glb',
)
const MODEL_MIME = 'model/gltf-binary'
/** SKILL 文档承诺「从仓库根调用」——子进程 cwd 就钉在仓库根 */
const REPO_ROOT = path.resolve(__dirname, '../../..')

/**
 * 以 Agent 的真实方式执行 SKILL CLI:execFile 子进程 +
 * STUDIO_API_URL / STUDIO_TOKEN 环境变量注入。
 * token 不出现在命令行参数里(进程列表不可见),失败时也不打印。
 */
function runSkill(args: string[]): Promise<{stdout: string; stderr: string}> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      // Node 的运行时警告也走 stderr，测试保留这里的 JSON 错误信封。
      ['--no-warnings', SKILL_SCRIPT, ...args],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          STUDIO_API_URL: BRIDGE_HTTP!,
          STUDIO_TOKEN: TOKEN!,
        },
        maxBuffer: 64 * 1024 * 1024,
        timeout: 180_000,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(Object.assign(error, {stdout, stderr}))
        } else {
          resolve({stdout, stderr})
        }
      },
    )
  })
}

/** 子命令必须成功;返回 stdout 解析出的 JSON(stdout 只出机器可读 JSON) */
async function skillJson(args: string[]): Promise<any> {
  const {stdout} = await runSkill(args)
  return JSON.parse(stdout)
}

/** 子命令必须失败:非零退出 + stderr 上的 `{ok:false,error}` 信封 */
async function skillError(args: string[]): Promise<{
  code: string
  message: string
  retryable: boolean
}> {
  let failure: (Error & {code?: unknown; stderr?: string}) | undefined
  try {
    await runSkill(args)
  } catch (error) {
    failure = error as typeof failure
  }
  expect(
    failure,
    `CLI 应以非零退出失败: scene-api.mjs ${args.join(' ')}`,
  ).toBeTruthy()
  expect(typeof failure!.code).toBe('number')
  expect(failure!.code as number).toBeGreaterThan(0)
  const envelope = JSON.parse(failure!.stderr ?? '')
  expect(envelope.ok).toBe(false)
  expect(typeof envelope.error?.code).toBe('string')
  return envelope.error
}

/** 等浏览器场景连上桥接——发现路径同样只走 SKILL health,不用裸 fetch */
async function waitSceneConnected(timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const health = await skillJson(['health'])
      if (health.bridge === 'running' && health.scene === 'connected') return
    } catch {
      /* 桥接/场景未就绪,继续轮询 */
    }
    if (Date.now() > deadline) {
      throw new Error('浏览器场景未在时限内连接桥接(SKILL health 轮询超时)')
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/** 打开 demo 页面并等到桥接侧看到场景连接;之后纯 SKILL CLI 驱动 */
async function bootScene(page: Page): Promise<void> {
  await page.goto('/')
  await waitSceneConnected()
}

test.describe('agent skill e2e', () => {
  test.describe.configure({mode: 'serial'})

  test('Skill context.inspect supplies the mode for guarded Scene Pipe commands', async ({
    page,
  }) => {
    await bootScene(page)
    const call = (name: string, args: Record<string, unknown>) =>
      skillJson(['call', name, JSON.stringify(args)])
    const {mode, busy} = await call('context.inspect', {})
    expect(busy).toBe(false)
    const script = `require_context(mode=${JSON.stringify(mode)}); pause()`
    const {revision} = await call('pipe.validate', {script})
    expect(
      await call('pipe.execute', {script, expectedRevision: revision}),
    ).toMatchObject({steps: 2, revision})
    expect(
      await skillError([
        'call',
        'pipe.validate',
        JSON.stringify({
          script: 'require_context(operator="missing.operator")',
        }),
      ]),
    ).toMatchObject({code: 'INVALID_STATE'})
  })

  test('agent skill 通过命令行编辑路径、设置相机跟随并检查时间轴视图', async ({
    page,
  }) => {
    await bootScene(page)
    const call = (name: string, input: Record<string, unknown>) =>
      skillJson(['call', name, JSON.stringify(input)])
    // paths.create finishes at commit. Wait for the viewport before reading
    // the path or editing points, without retrying any mutation.
    const waitForPath = (objectId: string) =>
      expect
        .poll(async () => (await call('objects.get', {objectId})).mounted)
        .toBe(true)
    const blank = await call('paths.create', {})
    await waitForPath(blank.pathId)
    expect(await call('paths.get', {pathId: blank.pathId})).toMatchObject({
      closed: false,
      points: [],
    })
    const first = await call('paths.addPoint', {
      pathId: blank.pathId,
      position: {x: 0, y: 0, z: 0},
    })
    expect(
      await call('paths.deletePoint', {
        pathId: blank.pathId,
        pointKey: first.pointKey,
      }),
    ).toMatchObject({pathDeleted: true})
    const snapshot = await call('scene.getSnapshot', {})
    const path = await call('paths.create', {
      at: {x: 10, y: 0, z: 0},
      points: [
        {x: 0, y: 0, z: 0},
        {x: 4, y: 0, z: 0},
      ],
      expectedRevision: snapshot.revision,
    })
    const {pathId} = path
    await waitForPath(pathId)
    const {pointKey} = await call('paths.insertPoint', {
      pathId,
      pointKey: path.pointKeys[0],
    })
    await call('paths.updatePoint', {
      pathId,
      pointKey,
      handleType: 'free',
      handles: {side: 'right', offset: {x: 0.5, y: 0, z: 0}},
      tilt: 15,
    })
    await call('paths.setClosed', {pathId, closed: true})
    await call('paths.setPointTiming', {pathId, pointKey, u: 0.4})
    const state = await call('paths.get', {pathId})
    expect(state.closed).toBe(true)
    expect(
      state.points.map((point: {pointKey: string}) => point.pointKey),
    ).toEqual([path.pointKeys[0], pointKey, path.pointKeys[1]])
    expect(state.points[1]).toMatchObject({
      handleType: 'free',
      handles: {right: {x: 0.5, y: 0, z: 0}},
      tilt: 15,
      timing: 'explicit',
      u: 0.4,
    })
    expect(
      (
        await skillError([
          'call',
          'paths.setClosed',
          JSON.stringify({
            pathId,
            closed: false,
            expectedRevision: snapshot.revision,
          }),
        ])
      ).code,
    ).toBe('REVISION_CONFLICT')
    await call('paths.session.startEditing', {pathId})
    await call('paths.session.selectPoint', {pathId, pointKey})
    await call('ui.setGizmoMode', {mode: 'translate'})
    expect(await call('view.getState', {})).toMatchObject({
      editingPath: pathId.slice('path:'.length),
      gizmoMode: 'translate',
    })
    await call('paths.session.exitEditing', {})
    const {position} = await call('paths.sample', {
      pathId,
      u: state.points[1].u,
    })
    expect(position.x).toBeCloseTo(12, 3)
    const {objectId} = await call('cameras.create', {fromCurrentView: true})
    const binding = {
      objectId,
      pathId,
      progressMode: 'independent',
      progress: 0.3,
      offset: 0.1,
      influence: 1,
      orient: true,
      tilt: false,
      roll: 10,
    }
    await call('cameras.bindPath', binding)
    const follow = await call('cameras.getPath', {objectId})
    expect(follow).toMatchObject({
      status: 'bound',
      pathId,
      progressMode: 'independent',
      progress: 0.3,
      offset: 0.1,
      influence: 1,
      orient: true,
      tilt: false,
      roll: 10,
    })
    expect(follow.position.x).toBeCloseTo(position.x, 3)
    for (const patch of [
      {progress: 2},
      {influence: -1},
      {offset: 5},
      {roll: '10'},
      {orient: 1},
      {progressMode: 'bad'},
      {tilt: null},
      {unknown: true},
    ]) {
      const error = await skillError([
        'call',
        'cameras.bindPath',
        JSON.stringify({objectId, pathId, roll: 25, ...patch}),
      ])
      expect(error.code).toBe('INVALID_ARGUMENT')
    }
    expect(await call('cameras.getPath', {objectId})).toMatchObject({
      roll: 10,
      progress: 0.3,
    })
    await call('cameras.bindPath', {
      objectId,
      pathId,
      progressMode: 'shared',
      offset: 0,
    })
    await call('keyframes.set', {
      objectId: pathId,
      propPath: ['progress'],
      at: 1,
      value: state.points[1].u,
    })
    await call('sequence.seek', {position: 1})
    expect((await call('paths.get', {pathId})).progress).toBeCloseTo(0.4)
    const shared = await call('cameras.getPath', {objectId})
    expect(shared).toMatchObject({progressMode: 'shared', offset: 0, roll: 10})
    expect(shared.position.x).toBeCloseTo(12, 3)
    await call('cameras.bindPath', {objectId, pathId, influence: 0})
    expect(await call('cameras.getPath', {objectId})).not.toHaveProperty(
      'position',
    )
    await call('cameras.bindPath', {objectId, pathId, influence: 1})
    const flags = {
      mode: 'keyframes',
      useTimecode: false,
      showMarkers: false,
      onlySelected: false,
    }
    expect(await call('sequence.setView', flags)).toMatchObject(flags)
    expect(await call('sequence.getView', {})).toMatchObject({
      ...flags,
      expanded: true,
    })
    for (const target of ['all', 'playhead', 'scene']) {
      const frame = await call('sequence.frameView', {target})
      expect(frame.end).toBeGreaterThan(frame.start)
    }
    const beforeInvalid = await call('sequence.getView', {})
    expect(
      (
        await skillError([
          'call',
          'sequence.setView',
          JSON.stringify({useTimecode: true, onlySelected: 'yes'}),
        ])
      ).code,
    ).toBe('INVALID_ARGUMENT')
    expect(await call('sequence.getView', {})).toMatchObject({
      useTimecode: beforeInvalid.useTimecode,
      onlySelected: beforeInvalid.onlySelected,
    })
    await call('sequence.setView', {mode: 'curves'})
    expect((await call('sequence.getView', {})).mode).toBe('curves')
    await call('sequence.setView', {
      mode: 'timeline',
      useTimecode: true,
      showMarkers: true,
    })
    expect((await call('sequence.getState', {})).position).toBeCloseTo(1)
    await call('cameras.unbindPath', {objectId})
    expect(await call('cameras.getPath', {objectId})).toMatchObject({
      status: 'unbound',
    })
  })

  test('agent skill: 冒烟——SKILL 示例命令逐条真实执行', async ({page}) => {
    await bootScene(page)

    // ── 1. health / schema:能力发现先于一切写操作 ──────────
    const health = await skillJson(['health'])
    expect(health.bridge).toBe('running')
    expect(health.scene).toBe('connected')

    const schema = await skillJson(['schema'])
    const reference = execFileSync(
      process.execPath,
      [path.join(path.dirname(SKILL_SCRIPT), 'schema-to-markdown.mjs')],
      {input: JSON.stringify(schema), encoding: 'utf8'},
    )
    const referencePath = path.resolve(
      path.dirname(SKILL_SCRIPT),
      '../references/commands.md',
    )
    expect(await readFile(referencePath, 'utf8')).toBe(reference)
    const commandNames = schema.commands.map(
      (command: {name: string}) => command.name,
    )
    for (const expected of [
      'context.inspect',
      'scene.getSnapshot',
      'assets.importModel',
      'assets.list',
      'models.create',
      'objects.update',
      'objects.get',
      'keyframes.set',
      'sequence.seekFrame',
      'animationStrips.insert',
      'actions.get',
      'actions.setKeyframe',
      'actions.moveKeyframe',
      'actions.deleteKeyframe',
      'characterPathClips.list',
      'characterPathClips.insert',
      'characterPathClips.update',
      'characterPathClips.remove',
      'cameras.create',
      'view.setCameraLock',
      'cameras.navigate',
      'sequence.getView',
      'sequence.setView',
      'sequence.frameView',
      'paths.get',
      'paths.create',
      'paths.insertPoint',
      'paths.setClosed',
      'paths.listPresets',
      'cameras.getPath',
      'paths.createPreset',
      'cameras.bindPath',
      'project.exportState',
      'objects.delete',
      'assets.delete',
      'history.undo',
    ]) {
      expect(commandNames).toContain(expected)
    }

    // ── 2. scene.getSnapshot:revision 是 expectedRevision 链的起点 ──
    const snapshot0 = await skillJson(['call', 'scene.getSnapshot', '{}'])
    expect(typeof snapshot0.revision).toBe('number')
    expect(Array.isArray(snapshot0.objects)).toBe(true)

    // ── 3. upload → assets.importModel → wait(SKILL 上传/导入工作流) ──
    const uploaded = await skillJson([
      'upload',
      MODEL_PATH,
      '--mime',
      MODEL_MIME,
    ])
    expect(uploaded.fileId).toBeTruthy()
    expect(uploaded.fileName).toBe('Y Bot.glb')
    expect(uploaded.mimeType).toBe(MODEL_MIME)

    const importStart = await skillJson([
      'call',
      'assets.importModel',
      JSON.stringify({
        file: {
          fileId: uploaded.fileId,
          fileName: uploaded.fileName,
          mimeType: uploaded.mimeType,
        },
      }),
    ])
    expect(importStart.jobId).toBeTruthy()
    // accepted 不是成功:wait 到终态再取 result
    const importFinal = await skillJson([
      'wait',
      importStart.jobId,
      '--timeout-ms',
      '120000',
    ])
    expect(importFinal.state).toBe('succeeded')
    expect(importFinal.result.kind).toBe('model')
    const assetId = importFinal.result.id as string

    // ── 4. models.create(参数全部由上几步输出构造) ──────────
    const created = await skillJson([
      'call',
      'models.create',
      JSON.stringify({
        assetId,
        position: {x: 0, y: 0, z: 0},
        expectedRevision: snapshot0.revision,
      }),
    ])
    const modelId = created.objectId as string
    expect(modelId.startsWith('model:')).toBe(true)
    expect(typeof created.revision).toBe('number')

    // ── 5. 快照读回验证:挂载完成且仅一份 ─────────────────
    const snapshot1 = await skillJson(['call', 'scene.getSnapshot', '{}'])
    const placed = snapshot1.objects.filter(
      (object: {id: string}) => object.id === modelId,
    )
    expect(placed).toHaveLength(1)
    expect(placed[0].kind).toBe('model')
    expect(placed[0].mounted).toBe(true)

    // ── 6. objects.update(沿 revision 链)+ objects.get 读回 ──
    const updated = await skillJson([
      'call',
      'objects.update',
      JSON.stringify({
        objectId: modelId,
        props: {position: {x: 2, y: 0, z: -1}},
        expectedRevision: created.revision,
      }),
    ])
    expect(typeof updated.revision).toBe('number')
    const moved = await skillJson([
      'call',
      'objects.get',
      JSON.stringify({objectId: modelId}),
    ])
    expect(moved.props.position).toMatchObject({x: 2, y: 0, z: -1})

    // ── 7. cameras.create / paths.createPreset / cameras.bindPath ──
    // 预设 id 从 paths.listPresets 实时拿,绝不猜
    const camera = await skillJson([
      'call',
      'cameras.create',
      JSON.stringify({fromCurrentView: true}),
    ])
    expect((camera.objectId as string).startsWith('camera:')).toBe(true)
    const cameraId = JSON.stringify({objectId: camera.objectId})
    const lens = {
      sensorFit: 'HORIZONTAL',
      focalLength: 50,
      sensorWidth: 36,
      sensorHeight: 24,
      near: 0.1,
      far: 100,
      zoom: 1,
    }
    await skillJson([
      'call',
      'objects.update',
      JSON.stringify({objectId: camera.objectId, props: lens}),
    ])
    expect(
      (await skillJson(['call', 'objects.get', cameraId])).props,
    ).toMatchObject(lens)
    await skillJson(['call', 'cameras.setActive', cameraId])
    await skillJson(['call', 'view.setShotView', '{"on":true}'])
    await skillJson(['call', 'view.setCameraLock', '{"on":true}'])
    expect(await skillJson(['call', 'view.getState', '{}'])).toMatchObject({
      shotView: true,
      cameraLocked: true,
      activeCameraKey: camera.objectId.slice('camera:'.length),
    })
    const before = await skillJson(['call', 'objects.get', cameraId])
    const navigation = await skillJson([
      'call',
      'cameras.navigate',
      JSON.stringify({objectId: camera.objectId, motion: 'dolly', delta: -1}),
    ])
    expect(navigation.revision).toBeGreaterThan(camera.revision)
    const after = await skillJson(['call', 'objects.get', cameraId])
    expect(after.props.position).not.toEqual(before.props.position)
    await skillJson(['call', 'view.setCameraLock', '{"on":false}'])
    await skillJson(['call', 'view.setShotView', '{"on":false}'])
    expect(await skillJson(['call', 'view.getState', '{}'])).toMatchObject({
      shotView: false,
      cameraLocked: false,
    })
    const presets = await skillJson(['call', 'paths.listPresets', '{}'])
    const preset =
      presets.find((entry: {id: string}) => entry.id === 'circle') ?? presets[0]
    expect(preset, 'paths.listPresets 应返回至少一个预设').toBeTruthy()
    const pathResult = await skillJson([
      'call',
      'paths.createPreset',
      JSON.stringify({preset: preset.id}),
    ])
    expect((pathResult.pathId as string).startsWith('path:')).toBe(true)
    await skillJson([
      'call',
      'cameras.bindPath',
      JSON.stringify({objectId: camera.objectId, pathId: pathResult.pathId}),
    ])
    const bound = await skillJson([
      'call',
      'objects.get',
      JSON.stringify({objectId: camera.objectId}),
    ])
    expect(bound.props.pathKey).toBe(pathResult.pathId.slice('path:'.length))

    // ── 8. sequence.setLength / keyframes.set / sequence.seek ──
    await skillJson(['call', 'sequence.setLength', JSON.stringify({length: 4})])
    const {trackId, stripId} = await skillJson([
      'call',
      'animationStrips.insert',
      JSON.stringify({
        objectId: modelId,
        objectChannels: ['scale'],
        startMs: 2000,
        sourceInMs: 100,
        sourceOutMs: 1000,
        repeat: 2,
      }),
    ])
    const target = {objectId: modelId, stripId}
    const action = await skillJson([
      'call',
      'actions.get',
      JSON.stringify(target),
    ])
    expect(action).toMatchObject({
      actionId: null,
      availableChannels: [{kind: 'scale'}],
      channels: [],
      sourceInMs: 100,
      sourceOutMs: 1000,
    })
    const scale = {...target, channel: {kind: 'scale'}}
    for (const [timeMs, size] of [
      [0, 1],
      [1000, 2],
    ]) {
      await skillJson([
        'call',
        'actions.setKeyframe',
        JSON.stringify({...scale, timeMs, value: {x: size, y: size, z: size}}),
      ])
    }
    const sampled = await skillJson([
      'call',
      'actions.get',
      JSON.stringify({...scale, timeMs: 500}),
    ])
    expect(sampled.sample).toEqual({x: 1.5, y: 1.5, z: 1.5})
    await skillJson([
      'call',
      'animationStrips.removeTrack',
      JSON.stringify({objectId: modelId, trackId}),
    ])

    await skillJson([
      'call',
      'keyframes.set',
      JSON.stringify({
        objectId: modelId,
        propPath: ['position', 'x'],
        at: 2,
        value: 4,
      }),
    ])
    const keyframes = await skillJson([
      'call',
      'keyframes.list',
      JSON.stringify({objectId: modelId, propPath: ['position', 'x']}),
    ])
    expect(
      keyframes.some(
        (keyframe: {position: number; value: number}) =>
          Math.abs(keyframe.position - 2) < 1e-6 && keyframe.value === 4,
      ),
    ).toBe(true)
    const seeked = await skillJson([
      'call',
      'sequence.seek',
      JSON.stringify({position: 1}),
    ])
    expect(seeked.length).toBe(4)
    expect(seeked.position).toBeCloseTo(1, 6)
    const frame = await skillJson([
      'call',
      'sequence.seekFrame',
      JSON.stringify({frame: 2 * seeked.fps}),
    ])
    expect(frame).toMatchObject({
      position: 2,
      currentFrame: 2 * seeked.fps,
      totalFrames: 4 * seeked.fps,
    })
    const timedPath = {
      objectId: modelId,
      pathId: pathResult.pathId,
      startMs: 0,
      durationMs: 1000,
    }
    const {clipId} = await skillJson([
      'call',
      'characterPathClips.insert',
      JSON.stringify(timedPath),
    ])
    const clips = await skillJson([
      'call',
      'characterPathClips.list',
      JSON.stringify({objectId: modelId}),
    ])
    expect(clips.clips).toEqual([
      {
        clipId,
        progressCurve: [
          {time: 0, value: 0, interpolation: 'linear'},
          {time: 1, value: 100, interpolation: 'linear'},
        ],
        pathId: pathResult.pathId,
        startMs: 0,
        durationMs: 1000,
        orient: null,
      },
    ])
    await skillJson([
      'call',
      'characterPathClips.remove',
      JSON.stringify({objectId: modelId, clipId}),
    ])

    // ── 9. project.exportState ──────────────────────────
    const exported = await skillJson(['call', 'project.exportState', '{}'])
    expect(exported.projectId).toBe('Space')
    expect(typeof exported.content).toBe('object')

    // ── 10. objects.delete 并验证清理 ───────────────────
    const deleted = await skillJson([
      'call',
      'objects.delete',
      JSON.stringify({objectId: modelId}),
    ])
    expect(deleted.deleted).toBe(modelId)
    const snapshot2 = await skillJson(['call', 'scene.getSnapshot', '{}'])
    expect(
      snapshot2.objects.some((object: {id: string}) => object.id === modelId),
    ).toBe(false)
  })

  test('agent skill: revision 冲突 / requestId 去重 / 资产删除不可撤销', async ({
    page,
  }) => {
    await bootScene(page)

    // 资产就位:upload → import → wait(全 SKILL 路径)
    const uploaded = await skillJson([
      'upload',
      MODEL_PATH,
      '--mime',
      MODEL_MIME,
    ])
    const importStart = await skillJson([
      'call',
      'assets.importModel',
      JSON.stringify({
        file: {
          fileId: uploaded.fileId,
          fileName: uploaded.fileName,
          mimeType: uploaded.mimeType,
        },
      }),
    ])
    const importFinal = await skillJson([
      'wait',
      importStart.jobId,
      '--timeout-ms',
      '120000',
    ])
    expect(importFinal.state).toBe('succeeded')
    const assetId = importFinal.result.id as string

    // ── requestId 去重:同 requestId 重放 models.create ──
    // 场景只新增一个模型,重放返回首次结果(workflows.md 配方 6b)
    const snapshot0 = await skillJson(['call', 'scene.getSnapshot', '{}'])
    const createArgs = JSON.stringify({
      assetId,
      position: {x: 0, y: 0, z: 0},
      expectedRevision: snapshot0.revision,
    })
    const requestId = `skill-e2e-dedup-${Date.now()}`
    const first = await skillJson([
      'call',
      'models.create',
      createArgs,
      '--request-id',
      requestId,
    ])
    const replay = await skillJson([
      'call',
      'models.create',
      createArgs,
      '--request-id',
      requestId,
    ])
    expect(replay.objectId).toBe(first.objectId)
    const modelId = first.objectId as string
    const snapshot1 = await skillJson(['call', 'scene.getSnapshot', '{}'])
    expect(
      snapshot1.objects.filter((object: {id: string}) => object.id === modelId),
    ).toHaveLength(1)
    expect(snapshot1.objects.length).toBe(snapshot0.objects.length + 1)

    // ── revision 冲突:「别人」在页面内先改,旧 expectedRevision 必冲突 ──
    const beforeRace = await skillJson(['call', 'scene.getSnapshot', '{}'])
    // demo 在桥接模式下 exposeGlobal:window.__workbenchApi 是宿主页内
    // JS API——此处只用它扮演「别人改了场景」的竞争写入者,不是 Agent 路径
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(
            (window as unknown as Record<string, unknown>).__workbenchApi,
          ),
        ),
      )
      .toBe(true)
    await page.evaluate(async (id) => {
      const api = (window as unknown as Record<string, any>).__workbenchApi
      await api.objects.update({
        objectId: id,
        props: {position: {x: 9, y: 0, z: 9}},
      })
    }, modelId)
    // revision 翻转经 core tick 生效:轮询快照确认竞争写入已落地,
    // 否则旧 expectedRevision 可能尚未失效(假冲突测试)
    await expect
      .poll(
        async () => {
          const snap = await skillJson(['call', 'scene.getSnapshot', '{}'])
          return snap.revision
        },
        {timeout: 15_000, intervals: [250, 500]},
      )
      .not.toBe(beforeRace.revision)

    const conflict = await skillError([
      'call',
      'objects.update',
      JSON.stringify({
        objectId: modelId,
        props: {position: {x: 1, y: 1, z: 1}},
        expectedRevision: beforeRace.revision,
      }),
    ])
    expect(conflict.code).toBe('REVISION_CONFLICT')

    // 按 errors.md / workflows.md 配方 6a 恢复:重读 → 新 revision → 重试成功
    const fresh = await skillJson(['call', 'scene.getSnapshot', '{}'])
    await skillJson([
      'call',
      'objects.update',
      JSON.stringify({
        objectId: modelId,
        props: {position: {x: 1, y: 1, z: 1}},
        expectedRevision: fresh.revision,
      }),
    ])
    const reread = await skillJson([
      'call',
      'objects.get',
      JSON.stringify({objectId: modelId}),
    ])
    expect(reread.props.position).toMatchObject({x: 1, y: 1, z: 1})

    // ── assets.delete + history.undo:资产不因撤销恢复 ──
    // errors.md「Asset operations do not undo」的行为级对照:删除先真实
    // 生效(否则后面的断言是空的),undo 后资产列表仍不含该条目
    const beforeDelete = await skillJson([
      'call',
      'assets.list',
      JSON.stringify({kind: 'model'}),
    ])
    expect(
      beforeDelete.some((entry: {id: string}) => entry.id === assetId),
    ).toBe(true)
    const deleteResult = await skillJson([
      'call',
      'assets.delete',
      JSON.stringify({assetId}),
    ])
    expect(deleteResult.deleted).toBe(true)
    const afterDelete = await skillJson([
      'call',
      'assets.list',
      JSON.stringify({kind: 'model'}),
    ])
    expect(
      afterDelete.some((entry: {id: string}) => entry.id === assetId),
    ).toBe(false)
    // history.undo 恢复的是项目状态;资产操作 Undoable:none,不进历史
    const undoBase = await skillJson(['call', 'scene.getSnapshot', '{}'])
    await skillJson([
      'call',
      'history.undo',
      JSON.stringify({expectedRevision: undoBase.revision}),
    ])
    const afterUndo = await skillJson([
      'call',
      'assets.list',
      JSON.stringify({kind: 'model'}),
    ])
    expect(afterUndo.some((entry: {id: string}) => entry.id === assetId)).toBe(
      false,
    )
  })
})

test('Workbench 2.0 skill selects native solids and round-trips motion curves through the bridge', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/takeover.html?modeling&bridge')
  await waitSceneConnected()
  const call = (name: string, input: Record<string, unknown> = {}) =>
    skillJson(['call', name, JSON.stringify(input)])
  const error = async (name: string, input: Record<string, unknown>) =>
    (await skillError(['call', name, JSON.stringify(input)])).code
  const before = await call('scene.getSnapshot')
  const workspace = await call('view.getWorkspace')
  expect(workspace.canPick).toBe(true)
  const settings = {
    cursor: [1, 2, 3],
    pivot: 'cursor',
    snap: true,
    snapTarget: 'vertex',
    orientation: 'local',
    proportional: true,
    radius: 2,
    step: 0.25,
  }
  expect(await call('view.setWorkspace', settings)).toMatchObject(settings)
  expect(await error('view.setWorkspace', {step: 0, snap: false})).toBe(
    'INVALID_ARGUMENT',
  )
  expect(await call('view.getWorkspace')).toMatchObject(settings)
  expect((await call('scene.getSnapshot')).revision).toBe(before.revision)
  const {primitives} = await call('modeling.capabilities')
  expect(primitives).toContain('cyl')
  const base = {
    kind: 'primitive',
    primitive: 'cyl',
    size: 1,
    height: 1,
    segments: 24,
  }
  const {objectId} = await call('modeling.create', {
    base,
    position: {x: 0, y: 0.4, z: 0},
  })
  const other = await call('modeling.create', {
    base,
    normal: {x: 1, y: 0, z: 0},
    position: {x: 1, y: 1, z: 0},
  })
  const solid = await call('modeling.inspect', {objectId})
  expect(solid.modifiers[0]).toMatchObject({
    kind: 'operation',
    op: 'cyl',
    params: {segments: 24},
  })
  expect(
    (await call('objects.get', {objectId: other.objectId})).props.rotation.z,
  ).toBeCloseTo(-Math.PI / 2)
  const point = await call('selection.pick', {x: 0.5, y: 0.5})
  expect(point.objectIds[0]).toBe(objectId)
  const box = await call('selection.box', {x: 0, y: 0, width: 1, height: 1})
  expect(box.objectIds.sort()).toEqual([objectId, other.objectId].sort())
  expect((await call('selection.get')).objectIds).toEqual([])
  await call('selection.selectObjects', box)
  await call('selection.selectObjects', {
    mode: 'subtract',
    objectIds: [other.objectId],
  })
  expect(await call('selection.get')).toEqual({objectIds: [objectId]})
  const target = {objectId, propPath: ['position', 'x']}
  await call('keyframes.set', {...target, at: 0, value: 0})
  const {revision} = await call('keyframes.set', {...target, at: 1, value: 2})
  const curve = [0.25, 0.05, 0.8, 1]
  const change = {...target, from: 0, to: 1, curve}
  await call('keyframes.setCurve', {...change, expectedRevision: revision})
  expect(
    await error('keyframes.setCurve', {
      ...change,
      curve: 'hold',
      expectedRevision: revision,
    }),
  ).toBe('REVISION_CONFLICT')
  const initial = await call('keyframes.inspect', target)
  expect(initial).toMatchObject({
    sequenced: true,
    currentKey: 1,
    keys: [
      {position: 0, curve},
      {position: 1, curve: null},
    ],
  })
  await call('keyframes.setCurve', {...change, curve: 'hold'})
  expect((await call('keyframes.inspect', target)).keys[0].curve).toBe('hold')
  await call('history.undo')
  expect((await call('keyframes.inspect', target)).keys).toEqual(initial.keys)
  const {stripId} = await call('animationStrips.packTransform', target)
  expect(await call('keyframes.list', target)).toEqual([])
  expect(
    (await call('animationStrips.unpackTransform', {objectId, stripId})).mode,
  ).toBe('restore')
  expect((await call('keyframes.inspect', target)).keys).toEqual(initial.keys)
  const packed = await call('animationStrips.packTransform', {objectId})
  const clip = {objectId, stripId: packed.stripId}
  await call('animationStrips.updateTiming', {
    ...clip,
    startMs: 0,
    sourceInMs: 0,
    sourceOutMs: 1000,
    playbackCurve: curve,
  })
  expect(await error('animationStrips.unpackTransform', clip)).toBe(
    'INVALID_STATE',
  )
  expect(await call('keyframes.list', target)).toEqual([])
  expect(
    (await call('animationStrips.unpackTransform', {...clip, allowBake: true}))
      .mode,
  ).toBe('bake')
  expect((await call('keyframes.list', target)).length).toBeGreaterThan(2)
  await call('history.undo')
  expect(await call('keyframes.list', target)).toEqual([])
})

test('scene Pipe CLI validates and executes the README file through the HTTP bridge', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/takeover.html?modeling&bridge&bake')
  await waitSceneConnected()
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60000,
  })
  const file = path.resolve(__dirname, '../../pipe/character-walk.pipe')
  const script = await readFile(file, 'utf8')
  expect(
    await readFile(path.resolve(__dirname, '../../../README.md'), 'utf8'),
  ).toContain('```pipe\n' + script + '```')
  const plan = await skillJson(['pipe', 'validate', file])
  expect(plan.assetIds).toHaveLength(2)
  const result = await skillJson([
    'pipe',
    'execute',
    file,
    '--revision',
    String(plan.revision),
  ])
  expect(result.objects.actor).toMatch(/^model:/)
  expect(result.objects.route).toMatch(/^path:/)
  expect(result.objects.shot).toMatch(/^camera:/)
  const {clips} = await skillJson([
    'call',
    'characterPathClips.list',
    JSON.stringify({objectId: result.objects.actor}),
  ])
  expect(clips).toMatchObject([
    {clipId: result.clipIds[0], pathId: result.objects.route, orient: true},
  ])
})

test('Skill executes segmented bevel Geometry Pipe and rejects invalid profile', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/takeover.html?modeling&bridge&bake')
  await waitSceneConnected()
  const call = (name: string, input: Record<string, unknown>) =>
    skillJson(['call', name, JSON.stringify(input)])
  const recipe = await readFile(
    path.resolve(__dirname, '../../pipe/segmented-chamfer.pipe'),
    'utf8',
  )
  const script = `part = solid(${JSON.stringify(recipe)})`
  const plan = await call('pipe.validate', {script})
  const result = await call('pipe.execute', {
    script,
    expectedRevision: plan.revision,
  })
  const view = await call('modeling.inspect', {
    objectId: result.objects.part,
    topology: true,
  })
  expect(view.topology.mesh.faces.length).toBeGreaterThan(8)
  const invalid = await skillError([
    'call',
    'modeling.apply',
    JSON.stringify({
      objectId: result.objects.part,
      expectedRevision: view.revision,
      expectedInputHash: view.inputHash,
      expectedGeneration: view.topology.mesh.generation,
      ops: [
        {
          op: 'bevel',
          edges: [view.topology.mesh.edges[0].id],
          amount: 0.05,
          segments: 2,
          profile: 2,
        },
      ],
    }),
  ])
  expect(invalid.code).toBe('INVALID_ARGUMENT')
  expect(
    (
      await call('modeling.inspect', {
        objectId: result.objects.part,
        topology: true,
      })
    ).inputHash,
  ).toBe(view.inputHash)
})

test('Skill CLI preflights and commits a Boolean cut through the bridge', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/takeover.html?modeling&bridge')
  await waitSceneConnected()
  const call = (name: string, args: Record<string, unknown> = {}) =>
    skillJson(['call', name, JSON.stringify(args)])
  const schema = await skillJson(['schema'])
  const folder = path.dirname(SKILL_SCRIPT)
  const reference = execFileSync(
    process.execPath,
    [path.join(folder, 'schema-to-markdown.mjs')],
    {input: JSON.stringify(schema), encoding: 'utf8'},
  )
  expect(
    await readFile(path.resolve(folder, '../references/commands.md'), 'utf8'),
  ).toBe(reference)
  expect((await call('modeling.capabilities')).operations).toContain('boolean')
  const base = {id: 'box', kind: 'box', size: [1, 1, 1], anchor: 'bottomCenter'}
  const {objectId} = await call('modeling.create', {
    base,
    position: {x: 0, y: 0, z: 0},
  })
  const tool = await call('modeling.create', {
    base,
    position: {x: 0.5, y: 0, z: 0},
  })
  const before = await call('modeling.inspect', {objectId})
  const request = {
    objectId,
    expectedRevision: before.revision,
    expectedInputHash: before.inputHash,
    ops: [
      {
        op: 'boolean',
        id: 'op1',
        operand: tool.objectId,
        operation: 'difference',
        linked: true,
      },
    ],
  }
  expect((await call('modeling.preflight', request)).reads).toContain(
    tool.objectId,
  )
  await call('modeling.apply', request)
  const result = await call('modeling.inspect', {objectId, sectionHeight: 0.4})
  expect(result.analysis.metrics.volume).toBeCloseTo(0.5)
  expect(result.modifiers[0]).toMatchObject({
    id: 'op1',
    kind: 'boolean',
    operation: 'difference',
  })
})
