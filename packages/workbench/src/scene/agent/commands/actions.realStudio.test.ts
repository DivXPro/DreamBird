import {registerStudio} from '@dreamerbird/workbench/registration'
registerStudio()
import theatre, {getProject, onChange, types as t} from '@dreamerbird/core'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import {getCoreTicker} from '@dreamerbird/core'
import {privateAPI} from '@dreamerbird/core'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {Library} from '../../assetLibrary/library'
import {animationTracksProp} from '../../animationStrips/storage'
import {inlineObjectActionId} from '../../animationStrips/model'
import {PLACEMENTS_REGISTRY_KEY} from '../../PlacementManager'
import {AgentCommandRegistry} from '../registry'
import {createAgentRuntime} from '../runtime'
import * as objectRuntime from '../runtime/objectRuntime'
import type {CommandContext} from '../types'
import {registerActionCommands, type ActionDetails} from './actions'

const studio = getWorkbench()!
void theatre.init({workbench: true, usePersistentStorage: false})

const ctx = (): CommandContext => ({
  requestId: 'test',
  signal: new AbortController().signal,
})

async function setup(name: string) {
  const project = getProject(name, {
    state: {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      sheetsById: {
        Scene: {
          staticOverrides: {byObject: {}},
          sequence: {
            type: 'PositionalSequence',
            length: 10,
            subUnitsPerUnit: 30,
            tracksByObject: {},
          },
        },
      },
    } as never,
  })
  getCoreTicker().tick()
  await project.ready
  const sheet = project.sheet('Scene')
  const placements = sheet.object(
    PLACEMENTS_REGISTRY_KEY,
    {list: t.string('[]')},
    {hideFromOutline: true},
  )
  placements.initialValue = {list: JSON.stringify([{key: 'Actor'}])}
  const vector = (value: number) =>
    t.compound({x: t.number(value), y: t.number(value), z: t.number(value)})
  const actor = sheet.object('Actor', {
    animationTracks: animationTracksProp,
    position: vector(0),
    rotation: vector(0),
    scale: vector(1),
  })
  const initialValue = {x: 1, y: 1, z: 1}
  actor.initialValue = {
    animationTracks: JSON.stringify({
      version: 2,
      tracks: [
        {
          id: 'track',
          kind: 'object',
          strips: [0, 1000].map((startMs, index) => ({
            id: `strip-${index}`,
            assetId: inlineObjectActionId,
            startMs,
            sourceInMs: 0,
            sourceOutMs: index === 0 ? 1000 : 500,
            sourceDurationMs: index === 0 ? 1000 : 500,
            objectChannels: ['scale'],
            actionId: 'shared',
          })),
        },
      ],
      actions: [
        {
          id: 'shared',
          channels: [
            {
              kind: 'scale',
              keys: [{id: 'key-0', timeMs: 0, value: initialValue}],
            },
          ],
        },
      ],
    }),
  }
  objectRuntime.registerSceneSheetObject('model:Actor', actor as never)

  const runtime = createAgentRuntime({
    project,
    sheet,
    library: new Library({sources: []}),
    getWorkbench: () => studio as never,
    subscribeHistoric: (listener) =>
      onChange(privateAPI(project).pointers.historic, () => listener()),
  })
  runtime.markReady()
  const registry = new AgentCommandRegistry()
  registerActionCommands(registry, runtime)
  return {
    registry,
    initialValue,
    runtime,
    dispose() {
      runtime.dispose()
      objectRuntime.unregisterSceneSheetObject('model:Actor', actor as never)
    },
  }
}

test('共享动作默认分离，scope all 修改所有引用并可单步撤销', async () => {
  const {registry, initialValue, dispose} = await setup(
    'agent-actions-shared-real',
  )
  try {
    const channel = {kind: 'scale'}
    const base = {objectId: 'model:Actor', channel}
    const read = async (stripId: string) =>
      (await registry.execute('actions.get', {...base, stripId}, ctx())) as {
        actionId: string | null
        referenceCount: number
        channels: Array<{keys: Array<{timeMs: number; value: unknown}>}>
      }
    const original = await read('strip-0')
    expect(original.actionId).toBe('shared')
    expect(original.referenceCount).toBe(2)
    expect(await read('strip-1')).toMatchObject({
      actionId: 'shared',
      referenceCount: 2,
      channels: original.channels,
    })

    const changed = {x: 2, y: 3, z: 4}
    await registry.execute(
      'actions.setKeyframe',
      {...base, stripId: 'strip-0', timeMs: 500, value: changed},
      ctx(),
    )
    const detached = await read('strip-0')
    expect(detached.actionId).not.toBe('shared')
    expect(detached.referenceCount).toBe(1)
    expect(detached.channels[0]!.keys).toEqual([
      {timeMs: 0, value: initialValue},
      {timeMs: 500, value: changed},
    ])
    expect(await read('strip-1')).toMatchObject({
      actionId: 'shared',
      referenceCount: 1,
      channels: original.channels,
    })
    studio.undo()
    getCoreTicker().tick()
    expect(await read('strip-0')).toMatchObject(original)
    expect(await read('strip-1')).toMatchObject({
      actionId: 'shared',
      referenceCount: 2,
      channels: original.channels,
    })

    await registry.execute(
      'actions.setKeyframe',
      {...base, stripId: 'strip-0', timeMs: 500, value: changed, scope: 'all'},
      ctx(),
    )
    for (const stripId of ['strip-0', 'strip-1']) {
      const shared = await read(stripId)
      expect(shared.actionId).toBe('shared')
      expect(shared.referenceCount).toBe(2)
      expect(shared.channels[0]!.keys).toEqual(detached.channels[0]!.keys)
    }
    studio.undo()
    getCoreTicker().tick()
    expect(await read('strip-0')).toMatchObject(original)
    expect(await read('strip-1')).toMatchObject({
      actionId: 'shared',
      referenceCount: 2,
      channels: original.channels,
    })

    await expect(
      registry.execute(
        'actions.setKeyframe',
        {
          ...base,
          stripId: 'strip-0',
          timeMs: 750,
          value: changed,
          scope: 'all',
        },
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    expect(await read('strip-0')).toMatchObject(original)
    expect(await read('strip-1')).toMatchObject({
      actionId: 'shared',
      referenceCount: 2,
      channels: original.channels,
    })
    await registry.execute(
      'actions.setKeyframe',
      {...base, stripId: 'strip-0', timeMs: 750, value: changed},
      ctx(),
    )
    expect(await read('strip-0')).toMatchObject({
      actionId: expect.not.stringMatching(/^shared$/),
      referenceCount: 1,
      channels: [
        {
          keys: [
            {timeMs: 0, value: initialValue},
            {timeMs: 750, value: changed},
          ],
        },
      ],
    })
    expect(await read('strip-1')).toMatchObject({
      actionId: 'shared',
      referenceCount: 1,
      channels: original.channels,
    })

    const key = {...base, stripId: 'strip-0', timeMs: 0}
    const interpolate = (curve: object) =>
      registry.execute('actions.setInterpolation', {...key, ...curve}, ctx())
    for (const curve of [
      {},
      {interpolation: 'spline'},
      {interpolation: 'hold', handles: [0, 0, 1, 1]},
      {interpolation: 'bezier', handles: [0, 0, 2, 1]},
      {interpolation: 'bezier', handles: [0, Infinity, 1, 1]},
      {interpolation: 'bezier', handles: [0, 1]},
    ])
      await expect(interpolate(curve)).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      })
    await interpolate({interpolation: 'hold'})
    await expect(
      registry.execute('actions.get', {...key, timeMs: 375}, ctx()),
    ).resolves.toMatchObject({sample: initialValue})
    const curve = {interpolation: 'bezier', handles: [0.25, -0.2, 0.75, 1.2]}
    await interpolate(curve)
    const duplicate = (toTimeMs: number) =>
      registry.execute('actions.duplicateKeyframe', {...key, toTimeMs}, ctx())
    await expect(duplicate(750)).rejects.toMatchObject({code: 'INVALID_STATE'})
    await expect(duplicate(1001)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    })
    await duplicate(250)
    expect((await read('strip-0')).channels[0]!.keys).toEqual([
      {timeMs: 0, value: initialValue, ...curve},
      {timeMs: 250, value: initialValue, ...curve},
      {timeMs: 750, value: changed},
    ])
    studio.undo()
    getCoreTicker().tick()
    expect((await read('strip-0')).channels[0]!.keys).toEqual([
      {timeMs: 0, value: initialValue, ...curve},
      {timeMs: 750, value: changed},
    ])
    expect((await read('strip-1')).channels).toEqual(original.channels)
  } finally {
    dispose()
  }
}, 20000)

test('批量写入保留分量曲线，冲突不部分提交，撤销只需一步', async () => {
  const {registry, runtime, dispose} = await setup('agent-actions-keys-real')
  const channel = {kind: 'scale'}
  const target = {objectId: 'model:Actor', stripId: 'strip-0'}
  const run = (command: string, args: object) =>
    registry.execute('actions.' + command, {...target, ...args}, ctx())
  const read = async () =>
    ((await run('get', {channel})) as ActionDetails).channels[0]!.keys
  const keys = (...times: number[]) =>
    times.map((timeMs) => ({channel, timeMs}))
  const times = async () => (await read()).map((k) => k.timeMs)
  const origin = {channel, timeMs: 0, component: 'scale.x'}
  const curve = {interpolation: 'bezier', handles: [0.25, 2, 0.75, 2]}
  try {
    await run('setKeyframe', {channel, timeMs: 200, value: {x: 1, y: 3, z: 5}})
    await run('setComponentCurve', {...origin, curve})
    await expect(run('get', {channel, timeMs: 100})).resolves.toMatchObject({
      sample: {x: 2.5, y: 2, z: 3},
    })
    await run('setKeyComponent', {
      ...origin,
      timeMs: 200,
      value: 2,
      toTimeMs: 250,
    })
    const before = await read()
    expect(before).toEqual([
      {
        timeMs: 0,
        value: {x: 1, y: 1, z: 1},
        componentCurves: {'scale.x': curve},
      },
      {timeMs: 250, value: {x: 2, y: 3, z: 5}},
    ])
    const revision = runtime.revision
    await run('copyKeyframes', {
      keys: keys(250, 0),
      toTimeMs: 500,
      expectedRevision: revision,
    })
    expect(await read()).toEqual([
      ...before,
      {...before[0], timeMs: 500},
      {...before[1], timeMs: 750},
    ])
    await expect(
      run('deleteKeyframes', {
        keys: keys(500, 750),
        expectedRevision: revision,
      }),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    await expect(
      run('moveKeyframes', {keys: keys(0, 500), deltaMs: 250}),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    await expect(
      run('deleteKeyframes', {keys: keys(0, 999)}),
    ).rejects.toMatchObject({code: 'KEYFRAME_NOT_FOUND'})
    expect(await times()).toEqual([0, 250, 500, 750])
    studio.undo()
    getCoreTicker().tick()
    expect(await read()).toEqual(before)
    await run('moveKeyframes', {keys: keys(0, 250), deltaMs: 250})
    expect(await times()).toEqual([250, 500])
    await run('scaleKeyframes', {keys: keys(250, 500), factor: 2, pivotMs: 250})
    expect(await times()).toEqual([250, 750])
    await run('duplicateKeyframes', {
      keys: keys(250, 750),
      deltaMs: 57,
      snapToFrame: true,
    })
    expect(await times()).toEqual([250, 300, 750, 800])
    await run('deleteKeyframes', {keys: keys(250, 750)})
    expect(await read()).toEqual([
      {...before[0], timeMs: 300},
      {...before[1], timeMs: 800},
    ])
    await run('setComponentCurve', {...origin, timeMs: 300, curve: null})
    expect((await read())[0]).not.toHaveProperty('componentCurves')
    const after = await read()
    for (const args of [
      {keys: []},
      {keys: keys(300, 300)},
      {keys: [{channel, timeMs: 300, bogus: true}]},
      {keys: keys(300), snapToFrame: 'no'},
    ])
      await expect(run('deleteKeyframes', args)).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      })
    await expect(
      run('deleteKeyframes', {keys: keys(300, 800)}),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    await expect(
      run('scaleKeyframes', {keys: keys(300), pivotMs: 0, factor: 0}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    for (const bad of [
      {curve: {interpolation: 'bezier'}},
      {curve: {interpolation: 'bezier', handles: [1, 0, -1, 1]}},
      {curve: {interpolation: 'hold', unknown: true}},
      {curve, component: 'position.x'},
      {curve, component: 'scale.w'},
    ])
      await expect(
        run('setComponentCurve', {...origin, timeMs: 300, ...bad}),
      ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    expect(await read()).toEqual(after)
  } finally {
    dispose()
  }
}, 20000)
