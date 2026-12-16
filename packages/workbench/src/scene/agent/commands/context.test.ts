import {beginInteraction, setInteractionContext} from '../../interaction'
import {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {registerContextCommands} from './context'

const context = {requestId: 'r1', signal: new AbortController().signal}

test('context.inspect is read-only, checks session lifetime and rejects input', async () => {
  const registry = new AgentCommandRegistry()
  const assertActive = jest.fn()
  registerContextCommands(registry, {assertActive} as unknown as AgentRuntime)
  const release = setInteractionContext({
    mode: 'mesh',
    selectionCount: 2,
    operators: ['transform.move'],
  })
  try {
    const inspect = () =>
      registry.execute('context.inspect', undefined, context)
    const value = await inspect()
    expect(value).toEqual({
      mode: 'mesh',
      region: 'viewport',
      selectionCount: 2,
      busy: false,
      tool: null,
      operators: ['transform.move'],
    })
    ;(value as {operators: string[]}).operators.length = 0
    await expect(inspect()).resolves.toMatchObject({
      operators: ['transform.move'],
    })
    expect(assertActive).toHaveBeenCalledTimes(2)
    await expect(
      registry.execute('context.inspect', {key: 'G'}, context),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  } finally {
    release()
  }
})

test('previews block scene writes at dispatch while inspection and cleanup remain available', async () => {
  const registry = new AgentCommandRegistry()
  registerContextCommands(registry, {
    assertActive: jest.fn(),
  } as unknown as AgentRuntime)
  const execute = jest.fn(async () => true)
  for (const name of [
    'objects.update',
    'selection.clear',
    'selection.get',
    'jobs.cancel',
  ]) {
    registry.register({
      name,
      kind: 'mutation',
      stateDomain: name === 'objects.update' ? 'project' : 'session',
      undoable: 'none',
      inputSchema: {},
      outputSchema: {},
      errorCodes: [],
      validate: (v) => v,
      execute,
    })
  }
  const call = (name: string) => registry.execute(name, {}, context)
  const preview = beginInteraction({tool: 'transform.move'})!
  try {
    const actual = await call('context.inspect')
    expect(actual).toMatchObject({busy: true, tool: 'transform.move'})
    for (const name of ['objects.update', 'selection.clear']) {
      await expect(call(name)).rejects.toMatchObject({
        code: 'INVALID_STATE',
        details: {actual},
      })
    }
    expect(execute).not.toHaveBeenCalled()
    await expect(call('selection.get')).resolves.toBe(true)
    await expect(call('jobs.cancel')).resolves.toBe(true)
  } finally {
    preview.end()
  }
  await expect(call('objects.update')).resolves.toBe(true)
})

test('an edit mode remains writable after its active gesture ends', async () => {
  const registry = new AgentCommandRegistry()
  registerContextCommands(registry, {
    assertActive: jest.fn(),
  } as unknown as AgentRuntime)
  const release = setInteractionContext({mode: 'pose'})
  const gesture = beginInteraction({tool: 'pose.rotate'})!
  try {
    await expect(
      registry.execute('context.inspect', {}, context),
    ).resolves.toMatchObject({
      mode: 'pose',
      busy: true,
      tool: 'pose.rotate',
    })
    gesture.end()
    await expect(
      registry.execute('context.inspect', {}, context),
    ).resolves.toMatchObject({
      mode: 'pose',
      busy: false,
      tool: null,
    })
  } finally {
    gesture.end()
    release()
  }
})
