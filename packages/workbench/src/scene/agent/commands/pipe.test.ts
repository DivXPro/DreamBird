import {
  enterPoseSession,
  getPoseSession,
  clearPoseSession,
} from '../../poseMode/poseSession'
import {beginInteraction, setInteractionContext} from '../../interaction'
import {registerContextCommands} from './context'
import {AgentApiError} from '../errors'
import {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {registerPipeCommands} from './pipe'

function setup() {
  const registry = new AgentCommandRegistry()
  const controller = new AbortController()
  const runtime = {
    revision: 1,
    nextRevision: async () => runtime.revision,
    assertCurrent: jest.fn(),
    assertActive: jest.fn(),
    assertRevision(revision: number) {
      if (revision !== runtime.revision)
        throw new AgentApiError('REVISION_CONFLICT', 'stale')
    },
    sheet: {
      sequence: {closestGridPosition: (n: number) => Math.round(n * 30) / 30},
    },
  }
  const calls: [string, unknown][] = []
  const handlers: Record<string, (args: unknown) => unknown> = {
    'modeling.capabilities': () => ({}),
    'objects.get': (args: any) => ({id: args.objectId}),
    'modeling.inspect': () => ({inputHash: 'hash'}),
    'modeling.preflight': () => ({
      revision: runtime.revision,
      scope: 'scene',
      targets: ['model:wall'],
      reads: ['wall'],
      writes: ['wall'],
      inputHash: 'hash',
    }),
    'modeling.features': () => ({
      matches: [{id: 'door'}],
      revision: runtime.revision,
    }),
    'modeling.apply': () => ({revision: ++runtime.revision}),
    'modeling.create': () => ({
      objectId: 'model:solid',
      revision: ++runtime.revision,
    }),
    'primitives.create': () => ({
      objectId: 'model:box',
      revision: ++runtime.revision,
    }),
    'materials.list': () => [{slotId: 'root:0'}],
    'materials.update': () => ({revision: ++runtime.revision}),
    'assets.list': () => [
      {id: 'male', name: 'Male'},
      {id: 'walk', name: 'Walk'},
    ],
    'motion.status': () => ({
      data: {enabled: false},
      revision: runtime.revision,
    }),
    'motion.contact': () => ({
      data: {contacts: []},
      revision: ++runtime.revision,
    }),
    'motion.bake': () => ({data: {frames: 61}, revision: ++runtime.revision}),
    'models.create': () => ({
      objectId: 'model:actor',
      revision: ++runtime.revision,
    }),
    'animationStrips.insert': () => ({
      stripId: 'walk1',
      startMs: 500,
      endMs: 2625,
      revision: ++runtime.revision,
    }),
    'animationStrips.inspectRootMotion': () => ({status: 'ready'}),
    'paths.create': () => ({pathId: 'path:line', revision: ++runtime.revision}),
    'characterPathClips.insert': () => ({
      clipId: 'path1',
      revision: ++runtime.revision,
    }),
    'animationStrips.setRootMotion': () => ({revision: ++runtime.revision}),
    'poses.session.start': () => {
      enterPoseSession('actor')
      return {objectId: 'model:actor'}
    },
    'poses.session.setSettings': () => ({}),
    'poses.session.setFkRotation': () => ({}),
    'poses.session.setIkTarget': () => ({}),
    'poses.session.mirror': () => ({}),
    'poses.session.commit': () => {
      clearPoseSession()
      runtime.revision++
      return {}
    },
    'animationStrips.moveToTrack': () => ({revision: ++runtime.revision}),
    'animationStrips.setStripBlend': () => ({revision: ++runtime.revision}),
    'animationStrips.setTrackBlend': () => ({revision: ++runtime.revision}),
    'actions.setKeyframe': () => ({revision: ++runtime.revision}),
    'actions.duplicateKeyframe': () => ({revision: ++runtime.revision}),
    'actions.moveKeyframe': () => ({revision: ++runtime.revision}),
    'actions.deleteKeyframe': () => ({revision: ++runtime.revision}),
    'actions.moveKeyframes': () => ({revision: ++runtime.revision}),
    'actions.duplicateKeyframes': () => ({revision: ++runtime.revision}),
    'actions.scaleKeyframes': () => ({revision: ++runtime.revision}),
    'actions.copyKeyframes': () => ({revision: ++runtime.revision}),
    'actions.deleteKeyframes': () => ({revision: ++runtime.revision}),
    'actions.setKeyComponent': () => ({revision: ++runtime.revision}),
    'actions.setComponentCurve': () => ({revision: ++runtime.revision}),
    'actions.setInterpolation': () => ({revision: ++runtime.revision}),
    'poses.apply': () => ({revision: ++runtime.revision}),
    'exports.startVideo': () => ({jobId: 'video1'}),
  }
  registerContextCommands(registry, runtime as unknown as AgentRuntime)
  registerPipeCommands(registry, runtime as unknown as AgentRuntime)
  for (const name of Object.keys(handlers)) {
    registry.register({
      name,
      kind: 'mutation',
      stateDomain: 'session',
      undoable: 'none',
      inputSchema: {},
      outputSchema: {},
      errorCodes: [],
      validate: (v) => v,
      async execute(args) {
        calls.push([name, args])
        return handlers[name](args)
      },
    })
  }
  const run = (script: string, validate = false, expectedRevision?: number) =>
    registry.execute(
      validate ? 'pipe.validate' : 'pipe.execute',
      validate ? {script} : {script, expectedRevision},
      {requestId: 'pipe', signal: controller.signal},
    )
  return {run, calls, handlers, runtime, controller}
}

const walk = [
  'actor = model("Male") # existing asset',
  'route = path([(0,0,0),(1,.5,-1e-2)])',
  'actor | pose("walk") | animate("Walk", start=0.5, repeat=2)',
  '  | follow(route, orient=false) | root_motion("inPlace")',
  'video(fps=24)',
].join('\n')

test('validation resolves assets but never writes, execution chains exact clip timing and revisions', async () => {
  const {run, calls} = setup()
  await expect(run(walk, true)).resolves.toEqual({
    revision: 1,
    steps: 7,
    assetIds: ['male', 'walk'],
  })
  expect(calls.map(([name]) => name)).toEqual([
    'assets.list',
    'assets.list',
    'assets.list',
  ])
  await expect(run(walk, false, 1)).resolves.toMatchObject({
    objects: {actor: 'model:actor', route: 'path:line'},
    stripIds: ['walk1'],
    clipIds: ['path1'],
    jobIds: ['video1'],
    revision: 7,
  })
  expect(calls).toContainEqual([
    'animationStrips.insert',
    {
      assetId: 'walk',
      objectId: 'model:actor',
      repeat: 2,
      startMs: 500,
      expectedRevision: 4,
    },
  ])
  expect(calls).toContainEqual([
    'characterPathClips.insert',
    expect.objectContaining({
      orient: false,
      startMs: 500,
      durationMs: 2125,
      expectedRevision: 5,
    }),
  ])
  expect(calls).toContainEqual([
    'animationStrips.setRootMotion',
    {
      objectId: 'model:actor',
      stripId: 'walk1',
      rootMotion: {mode: 'inPlace'},
      expectedRevision: 6,
    },
  ])
  expect(calls).toContainEqual(['exports.startVideo', {fps: 24}])
})

test.each([
  'require_context(mode="object")',
  'a = camera()',
  'a | animate("Walk", repeat=0)',
  'a | root_motion("auto")',
  'a | follow(unknown, duration=1)',
  'a | follow(a, duration=1)',
  'a | animate("Walk", repeat=1, repeat=2)',
  'a | position(0, 0, 1e400)',
  'a | material("#ffffff", typo=0)',
  'a | active()',
  'play() | pause()',
  'a | keyframe("position", 0, 1)',
  'a | linear("position.x")',
  'a | keyframe("position.x",0,1) | keyframe("position.x",0.001,2) | linear("position.x")',
  'video(); play()',
  'video(start=2,end=1)',
  'still(width=640)',
  'video(fps=0)',
  'a | pose(fetch("x"))',
  'window.alert("x")',
  '__proto__ = camera()',
  'eval("js")',
  'a | pipe.execute("play()")',
  'a | pose("bad)',
  'a | pose([[[[[0]]]]])',
  'pause();'.repeat(128),
])('rejects %s before any writes', async (tail) => {
  const {run, calls} = setup()
  await expect(run('a = model("Male")\n' + tail)).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
    details: {line: 2},
  })
  expect(calls.every(([name]) => name === 'assets.list')).toBe(true)
})

test('missing and ambiguous assets never leave a partial scene', async () => {
  const {run, handlers, calls} = setup()
  await expect(
    run('a=model("Male") | animate("missing")'),
  ).rejects.toMatchObject({code: 'ASSET_NOT_FOUND'})
  handlers['assets.list'] = () => [
    {id: 'first', name: 'Same'},
    {id: 'second', name: 'Same'},
  ]
  await expect(run('a=model("Same")')).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  })
  expect(calls.every(([name]) => name === 'assets.list')).toBe(true)
  await expect(run('a=model("first")', true)).resolves.toMatchObject({
    assetIds: ['first'],
  })
})

test('aborted, stale and oversized requests never invoke domains', async () => {
  const {run, controller, calls} = setup()
  await expect(run('play()', false, 2)).rejects.toMatchObject({
    code: 'REVISION_CONFLICT',
  })
  await expect(run(' '.repeat(32769))).rejects.toMatchObject({
    code: 'PAYLOAD_TOO_LARGE',
  })
  controller.abort()
  await expect(run('play()')).rejects.toMatchObject({code: 'JOB_CANCELLED'})
  expect(calls).toEqual([])
})

test('fails closed if a competing write lands during preflight', async () => {
  const {run, runtime, handlers, calls} = setup()
  handlers['assets.list'] = () => {
    runtime.revision++
    return [{id: 'male', name: 'Male'}]
  }
  await expect(run('a=model("Male")')).rejects.toMatchObject({
    code: 'REVISION_CONFLICT',
  })
  expect(calls).toHaveLength(1)
})

test('unavailable animation returns partial receipts without exporting or repeating the script', async () => {
  const {run, handlers, calls} = setup()
  handlers['animationStrips.inspectRootMotion'] = () => ({
    status: 'unavailable',
    diagnostics: ['missing rig'],
  })
  await expect(run(walk)).rejects.toMatchObject({
    code: 'RESOURCE_LOAD_FAILED',
    retryable: false,
    details: {
      completed: 3,
      command: 'animate',
      line: 3,
      objects: {actor: 'model:actor', route: 'path:line'},
      stripIds: ['walk1'],
      cause: ['missing rig'],
    },
  })
  expect(calls.some(([name]) => name === 'exports.startVideo')).toBe(false)
})

test.each([
  'require_context()',
  'require_context("object")',
  'require_context(mode=false)',
  'require_context(selectionCount=0.5)',
  'require_context(selectionCount=-1)',
  'require_context(operator="")',
  'require_context(key="G")',
])('%s rejects invalid context checks', async (script) => {
  const {run} = setup()
  await expect(run(script, true)).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  })
})

test('context preflight checks exact mode, operator, region and count without invoking the operator', async () => {
  const {run, calls} = setup()
  const release = setInteractionContext({
    mode: 'mesh',
    selectionCount: 1,
    operators: ['transform.move'],
  })
  try {
    const script =
      'require_context(mode="mesh", operator="transform.move", region="viewport", selectionCount=1); a=model("Male")'
    await expect(run(script, true)).resolves.toMatchObject({
      steps: 2,
      revision: 1,
    })
    for (const condition of [
      'mode="object"',
      'region="timeline"',
      'selectionCount=0',
      'operator="transform.rotate"',
    ]) {
      await expect(
        run('require_context(' + condition + '); a=model("Male")'),
      ).rejects.toMatchObject({
        code: 'INVALID_STATE',
        details: {
          command: 'require_context',
          line: 1,
          completed: 0,
          cause: {actual: {mode: 'mesh'}},
        },
      })
    }
    expect(calls.map(([name]) => name)).toEqual(['assets.list'])
    await expect(run(script, false, 1)).resolves.toMatchObject({revision: 2})
  } finally {
    release()
  }
})

test('context is rechecked after resolving assets even without a revision change', async () => {
  const {run, handlers, calls} = setup()
  let release: (() => void) | undefined
  handlers['assets.list'] = () => {
    release = setInteractionContext({mode: 'path'})
    return [{id: 'male', name: 'Male'}]
  }
  try {
    await expect(
      run('require_context(mode="object"); a=model("Male")'),
    ).rejects.toMatchObject({
      code: 'INVALID_STATE',
      details: {completed: 0, command: 'require_context'},
    })
    expect(calls.map(([name]) => name)).toEqual(['assets.list'])
  } finally {
    release?.()
  }
})

test('a preview that starts mid-script protects the next edit and reports completed operations', async () => {
  const {run, handlers, calls} = setup()
  let lease: ReturnType<typeof beginInteraction>
  handlers['models.create'] = () => {
    lease = beginInteraction({tool: 'transform.move'})
    return {objectId: 'model:actor', revision: 1}
  }
  try {
    await expect(run('a=model("Male"); b=model("Male")')).rejects.toMatchObject(
      {
        code: 'INVALID_STATE',
        details: {
          completed: 1,
          objects: {a: 'model:actor'},
          cause: {actual: {busy: true}},
        },
      },
    )
    expect(calls.map(([name]) => name)).toEqual([
      'assets.list',
      'models.create',
    ])
    await expect(
      run('require_context(mode="object")', true),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
  } finally {
    lease?.end()
  }
})

test('an animation layer compiles without writes and keys address only the latest strip or explicit id', async () => {
  const {run, calls} = setup()
  const script = `actor=model("Male")
actor | animate("Walk", layer="additive", weight=0.6, mute=false, solo=true, influence=0.4, fade_in=.2, fade_out=.25)
 | action_key("bone:Hips",.1,[0,1,0],[0,0,0,1],[1,1,1])
 | action_duplicate("bone:Hips",.1,.3)
 | action_move("bone:Hips",.3,.4)
 | action_curve("bone:Hips",.1,"bezier",handles=[.1,.2,.9,1],scope="all")
 | action_delete("position",.2,strip="other")
 | blend_track("base", weight=.25, mode="replace")
 | blend_strip("other",fade_out=.3)`
  await run(script, true)
  expect(calls.every(([k]) => k === 'assets.list')).toBe(true)
  await expect(run(script)).resolves.toMatchObject({revision: 10})
  const arg = (method: string) => calls.find(([k]) => k === method)?.[1]
  expect(arg('animationStrips.insert')).toMatchObject({
    trackBlend: {blend: 'additive', influence: 0.6, mute: false, solo: true},
    stripBlend: {influence: 0.4, blendInMs: 200, blendOutMs: 250},
  })
  expect(arg('actions.setKeyframe')).toMatchObject({
    stripId: 'walk1',
    timeMs: 100,
    channel: {kind: 'bone', boneName: 'Hips'},
    value: {position: {x: 0, y: 1, z: 0}},
  })
  expect(arg('actions.setInterpolation')).toMatchObject({
    scope: 'all',
    handles: [0.1, 0.2, 0.9, 1],
    expectedRevision: 6,
  })
  expect(arg('actions.deleteKeyframe')).toMatchObject({
    stripId: 'other',
    channel: {kind: 'position'},
  })
  expect(arg('animationStrips.setTrackBlend')).toMatchObject({
    trackId: 'base',
    influence: 0.25,
  })
  expect(arg('animationStrips.setStripBlend')).toMatchObject({
    stripId: 'other',
    blendOutMs: 300,
  })
})

test.each([
  'animate("Walk",layer="unknown")',
  'animate("Walk",weight=.1)',
  'animate("Walk",fade_out=-1)',
  'blend_track("t",mute=1)',
  'blend_strip("s",influence=2)',
  'action_key("quaternion",0,[0,0,0,0],strip="s")',
  'action_curve("position",0,"linear",strip="s",handles=[0,0,1,1])',
  'action_move("position",0,1)',
  'action_component("position",0,"scale.x",1,strip="s")',
  'action_component_curve("scale",0,"scale.y","bezier",strip="s")',
  'action_component_curve("scale",0,"scale.y","reset",handles=[0,1,1,0],strip="s")',
  'action_scale_keys([["scale",0]],0,0,strip="s")',
  'action_move_keys([["scale",0],["scale",0]],1,strip="s")',
  'action_delete_keys([],strip="s")',
  'action_copy_keys([["scale",-1]],1,strip="s")',
  'fk("hand",[1,0,0])',
  'mirror_pose("invalid")',
  'ik("hand",[1,2,3],mode="fk")',
])(
  'rejects invalid animation step %s before creating the model',
  async (step) => {
    const {run, calls} = setup()
    await expect(run('actor=model("Male") | ' + step)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
      details: {completed: 0},
    })
    expect(calls.every(([k]) => k === 'assets.list')).toBe(true)
  },
)

test('Pipe commits only its own pose session and cancels failed poses', async () => {
  const {run, handlers, calls} = setup()
  const script =
    'actor=model("Male") | fk("head",[0,0,0,1],limits=true) | mirror_pose("swap") | ik("armL",[1,2,3])'
  await expect(run(script)).resolves.toMatchObject({revision: 5})
  expect(calls.filter(([k]) => k === 'poses.session.commit')).toHaveLength(3)
  expect(
    calls.find(([k]) => k === 'poses.session.setIkTarget')?.[1],
  ).toMatchObject({mode: 'local'})
  handlers['poses.session.setFkRotation'] = () => {
    throw new AgentApiError('INVALID_ARGUMENT', 'joint')
  }
  await expect(run(script)).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  expect(getPoseSession()).toBeNull()
  enterPoseSession('user')
  try {
    await expect(run(script)).rejects.toMatchObject({code: 'INVALID_STATE'})
    expect(getPoseSession()?.key).toBe('user')
  } finally {
    clearPoseSession()
  }
})

test('masked animation, weight corrections and a single cross-track move use the current revision', async () => {
  const {run, calls} = setup()
  const script = `actor=model("Male") | animate("Walk", layer="replace",mask="right_arm",auto_crossfade=true)
 | blend_strip("walk1",mask=[["arm",0.6],["hand",1]],auto_crossfade=false)
 | move_strip("walk1","layer2",start=.25)`
  await run(script, true)
  expect(calls.every(([k]) => k === 'assets.list')).toBe(true)
  await expect(run(script)).resolves.toMatchObject({revision: 5})
  const input = (name: string) =>
    calls.find(([k]) => k === 'animationStrips.' + name)?.[1]
  expect(input('insert')).toMatchObject({
    stripBlend: {mask: 'right_arm', autoCrossfade: true},
  })
  expect(input('setStripBlend')).toMatchObject({
    stripId: 'walk1',
    mask: {weights: {arm: 0.6, hand: 1}},
    autoCrossfade: false,
    expectedRevision: 3,
  })
  expect(input('moveToTrack')).toMatchObject({
    stripId: 'walk1',
    trackId: 'layer2',
    startMs: 250,
    expectedRevision: 4,
  })
})

test.each([
  'mask="bogus"',
  'mask=[]',
  'mask=[["arm",0],["arm",1]]',
  'mask=[["arm",2]]',
  'mask=[["__proto__",0.1]]',
  'mask=["arm"]',
  'auto_crossfade=1',
])('rejects %s before writes', async (option) => {
  const {run, calls} = setup()
  await expect(
    run('actor=model("Male") | animate("Walk",' + option + ')'),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT', details: {completed: 0}})
  expect(calls.every(([k]) => k === 'assets.list')).toBe(true)
})

test('action selections and F-curves compile without writes and forward revisions', async () => {
  const {run, calls} = setup()
  const script = `actor=model("Male") | animate("Walk")
 | action_component("bone:Hips",.2,"position.y",3,to=.35)
 | action_component_curve("bone:Hips",.35,"position.y","bezier",handles=[.1,1,.75,-1])
 | action_move_keys([["bone:Hips",.35],["bone:Hand",.2]],-.1,scope="all",snap=true)
 | action_scale_keys([["bone:Hips",.25]],1.5,.1)
 | action_duplicate_keys([["bone:Hand",.1]],.2)
 | action_copy_keys([["bone:Hand",.3]],.8)
 | action_delete_keys([["bone:Hand",.3]])
 | action_component_curve("position",.2,"position.x","reset",strip="other")`
  await run(script, true)
  expect(calls.every(([k]) => k === 'assets.list')).toBe(true)
  await expect(run(script)).resolves.toMatchObject({revision: 11})
  expect(calls.filter(([name]) => name.startsWith('actions.'))).toMatchObject([
    [
      'actions.setKeyComponent',
      {
        component: 'position.y',
        value: 3,
        timeMs: 200,
        toTimeMs: 350,
        stripId: 'walk1',
        expectedRevision: 3,
      },
    ],
    [
      'actions.setComponentCurve',
      {
        component: 'position.y',
        curve: {interpolation: 'bezier', handles: [0.1, 1, 0.75, -1]},
      },
    ],
    [
      'actions.moveKeyframes',
      {
        keys: [
          {channel: {kind: 'bone', boneName: 'Hips'}, timeMs: 350},
          {channel: {kind: 'bone', boneName: 'Hand'}, timeMs: 200},
        ],
        scope: 'all',
        snapToFrame: true,
        deltaMs: -100,
      },
    ],
    ['actions.scaleKeyframes', {factor: 1.5, pivotMs: 100}],
    ['actions.duplicateKeyframes', {deltaMs: 200}],
    ['actions.copyKeyframes', {toTimeMs: 800}],
    ['actions.deleteKeyframes', {keys: [{timeMs: 300}]}],
    [
      'actions.setComponentCurve',
      {
        component: 'position.x',
        curve: null,
        stripId: 'other',
        expectedRevision: 10,
      },
    ],
  ])
})

test('inspect_context reports active gestures without writing, even during a preview', async () => {
  const {run, calls} = setup()
  const release = setInteractionContext({mode: 'pose'})
  const gesture = beginInteraction({tool: 'pose.rotate'})!
  try {
    await expect(run('inspect_context()', true)).resolves.toMatchObject({
      context: {mode: 'pose', tool: 'pose.rotate', busy: true},
    })
    expect(calls).toEqual([])
    await expect(run('inspect_context()\nseek(0)', true)).rejects.toMatchObject(
      {code: 'INVALID_ARGUMENT'},
    )
    gesture.end()
    await expect(run('inspect_context()', false)).resolves.toMatchObject({
      context: {mode: 'pose', tool: null, busy: false},
    })
  } finally {
    gesture.end()
    release()
  }
})

test('motion tools resolve targets, preserve query results and chain revisions', async () => {
  const {run, calls} = setup()
  const script =
    'a=model("Male"); table=model("Male"); a | pose_status() | ik_contact(action="add",limb="leftHand",targetId=table,point=[1,2,3],startMs=0,endMs=900) | bake_motion(fps=30)'
  await run(script, true)
  expect(calls.every(([name]) => name === 'assets.list')).toBe(true)
  await expect(run(script)).resolves.toMatchObject({
    revision: 5,
    motion: [
      {tool: 'status', data: {enabled: false}},
      {tool: 'contact', data: {contacts: []}},
      {tool: 'bake', data: {frames: 61}},
    ],
  })
  expect(calls.slice(-2)).toEqual([
    [
      'motion.contact',
      {
        objectId: 'model:actor',
        expectedRevision: 3,
        action: 'add',
        limb: 'leftHand',
        targetId: 'model:actor',
        point: {x: 1, y: 2, z: 3},
        startMs: 0,
        endMs: 900,
      },
    ],
    ['motion.bake', {objectId: 'model:actor', expectedRevision: 4, fps: 30}],
  ])
})

test.each([
  'ik_contact(action="add",limb="leftFoot",startMs=200,endMs=100)',
  'bake_motion(fps=0)',
  'refine_action(stripId="a",operation="smooth",strength=2)',
  'match_motion(fromStripId="a",toStripId="a")',
  'move_path_key(position=0,value=[1,2])',
  'auto_key(action="jump")',
  'display_path(action="remove")',
  'pending_poses(action="erase")',
  'pose_status(expectedRevision=3)',
])('preflight rejects %s before any scene mutation', async (op) => {
  const {run, calls} = setup()
  await expect(run('actor=model("Male") | ' + op)).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  })
  expect(calls.every(([name]) => name === 'assets.list')).toBe(true)
})

test('Pipe compiles Unicode bindings, creation names, glass and primitives before writing', async () => {
  const {run, calls} = setup()
  const script = [
    '地板 = solid("result = box(14, 12, 0.12)") | material("#ecfbff", opacity=1, transmission=0.95, ior=1.52, roughness=0.08) | name("地板")',
    's = solid("result = box(2,2,2)", name="测试块")',
    'p = primitive("box")',
  ].join('\n')
  await expect(run(script, true)).resolves.toMatchObject({
    revision: 1,
    steps: 5,
  })
  expect(calls.map(([name]) => name)).toEqual([
    'modeling.capabilities',
    'modeling.capabilities',
  ])
  await expect(run(script, false, 1)).resolves.toMatchObject({
    revision: 5,
    objects: {地板: 'model:solid', p: 'model:box'},
  })
  expect(calls.slice(-5)).toMatchObject([
    ['modeling.create', {name: '地板', expectedRevision: 1}],
    ['materials.list', {objectId: 'model:solid'}],
    [
      'materials.update',
      {
        values: {opacity: 1, transmission: 0.95, ior: 1.52, roughness: 0.08},
        expectedRevision: 2,
      },
    ],
    ['modeling.create', {name: '测试块', expectedRevision: 3}],
    ['primitives.create', {kind: 'box', expectedRevision: 4}],
  ])
})

test.each([
  'p=primitive("unknown")',
  'p=primitive("box",name="a") | name("b")',
  ...['ior=0.5', 'ior=3', 'opacity=2', 'transmission=-1'].map(
    (field) => 'p=primitive("sphere") | material("#ffffff", ' + field + ')',
  ),
])(
  'rejects invalid creation or glass parameters before writes: %s',
  async (script) => {
    const {run, calls} = setup()
    await expect(run(script)).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    expect(calls).toEqual([])
  },
)

test('semantic modeling preflights existing objects and forwards guarded operations', async () => {
  const {run, calls} = setup()
  const script =
    'wall = object("model:wall") | features("{\\"kind\\":\\"feature\\"}") | door("opening01",1,2) | bind("opening01","centerX","box.width / 2") | resize("opening01","width",1.2) | bevel(0.04)'
  const plan = (await run(script, true)) as any
  expect(plan.modelingPlans[0]).toMatchObject({
    scope: 'scene',
    reads: ['wall'],
    writes: ['wall'],
  })
  expect(plan.features[0].matches).toEqual([{id: 'door'}])
  expect(calls.some(([name]) => name === 'modeling.apply')).toBe(false)
  calls.length = 0
  await run(script)
  const applied = calls
    .filter(([name]) => name === 'modeling.apply')
    .map(([, args]) => args as any)
  expect(applied.map((a) => a.ops[0].op)).toEqual([
    'append',
    'bindParam',
    'setParam',
    'append',
  ])
  expect(applied.every((a) => a.expectedInputHash === 'hash')).toBe(true)
  expect(applied.map((a) => a.expectedRevision)).toEqual([1, 2, 3, 4])
})

test('wall door operations replay through the real modeling kernel', async () => {
  const {readFileSync} = await import('node:fs')
  const {join} = await import('node:path')
  const {bindKernel} = await import('../../modeling/kernel')
  const {applyEdits, createSolid} = await import('../../modeling/edits')
  const {resolveBindings} = await import('../../modeling/document')
  const {queryFeatures} = await import('../../modeling/featureQuery')
  const solve = bindKernel(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync(join(__dirname, '../../modeling/kernel.wasm')),
      ),
    ),
  )
  const {run, calls} = setup()
  await run(
    'wall = wall(6,3,0.35) | door("opening01",1,2) | bind("opening01","centerX","(box.width-box.width)/2") | bevel(0.04) | resize("opening01","width",1.2)',
  )
  const create = calls.find(([name]) => name === 'modeling.create')![1] as any
  let solid = createSolid(create.base)
  for (const [, args] of calls.filter(([name]) => name === 'modeling.apply')) {
    solid = applyEdits(solid, (args as any).ops)
    const resolved = resolveBindings(solid)
    expect(solve(resolved.size, resolved.shape).indices.length).toBeGreaterThan(
      0,
    )
  }
  const resolved = resolveBindings(solid)
  const packet = solve(resolved.size, resolved.shape)
  expect(
    queryFeatures(packet, resolved.shape, {
      kind: 'feature',
      owner: 'opening01',
      role: 'rectOpening',
    }).matches,
  ).toHaveLength(1)
  expect(
    queryFeatures(packet, resolved.shape, {kind: 'feature', owner: 'opening99'})
      .diagnostic?.code,
  ).toBe('noMatch')
  if (solid.shape.kind !== 'box') throw new Error('Expected box')
  expect(solid.shape.openings?.[0]).toMatchObject({
    id: 'opening01',
    width: 1.2,
    centerX: 0,
  })
})

test('feature queries reject invalid filters before writes and preserve diagnostics', async () => {
  const {run, calls, handlers} = setup()
  await expect(
    run('wall = wall(6,3,0.35) | features("{\\"kind\\":\\"unknown\\"}")'),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  expect(calls.some(([name]) => name === 'modeling.create')).toBe(false)
  handlers['modeling.features'] = () => ({
    matches: [],
    diagnostic: {code: 'noMatch', message: 'No match'},
  })
  const result = (await run(
    'wall = object("model:wall") | features("{\\"kind\\":\\"face\\"}")',
    true,
  )) as any
  expect(result.features[0].diagnostic).toMatchObject({code: 'noMatch'})
})

test('feature pagination and unbinding forward to modeling API', async () => {
  const {run, calls} = setup()
  await run(
    'wall = object("model:wall") | features("{\\"kind\\":\\"face\\",\\"cardinality\\":\\"many\\"}",offset=2,limit=10) | unbind("opening01","centerX")',
  )
  expect(
    calls.find(([name]) => name === 'modeling.features')?.[1],
  ).toMatchObject({offset: 2, limit: 10})
  expect(calls.find(([name]) => name === 'modeling.apply')?.[1]).toMatchObject({
    ops: [
      {op: 'bindParam', id: 'opening01', field: 'centerX', expression: null},
    ],
  })
  await expect(
    run(
      'wall = wall(6,3,0.35) | features("{\\"kind\\":\\"face\\"}",limit=129)',
    ),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
})
