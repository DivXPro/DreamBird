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
import {registerActionCommands} from './actions'

const studio = getWorkbench()!
void theatre.init({workbench: true, usePersistentStorage: false})

const ctx = (): CommandContext => ({
  requestId: 'test',
  signal: new AbortController().signal,
})

test('共享动作默认分离，scope all 修改所有引用并可单步撤销', async () => {
  const project = getProject('agent-actions-shared-real', {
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
  try {
    const registry = new AgentCommandRegistry()
    registerActionCommands(registry, runtime)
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
    runtime.dispose()
    objectRuntime.unregisterSceneSheetObject('model:Actor', actor as never)
  }
}, 20000)
