import {setupTestSheet} from '../../integration-tests/testUtils'
import {
  registerOutlineEditing,
  setProjectReadOnly,
  type OutlineEditing,
} from '../../projectUserEditing'
import type TheatreStudio from '../../TheatreStudio'
import {guardedMenu} from '../../guardedMenu'
import {domainFixture} from './domainFixture'
import {createLocalEditBus} from './editBus'
import {bindEdit} from '../agent/editCommands'

test('extension transactions commit once and never mutate the shared projection', async () => {
  const {project, studio, objPublicAPI} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const object = project
    .sheet('Scene')
    .object('Key Light', {intensity: 1, position: {x: 1, y: 2, z: 3}})
  const api = studio.publicApi as TheatreStudio
  const id = project.address.projectId
  const bus = createLocalEditBus({
    scene: 'extension',
    actorId: 'alice',
    state: domainFixture(),
  })
  const editor: OutlineEditing = {
    owns: (obj) => obj.project === project,
    sheetInstanceId: object.address.sheetInstanceId,
    ready: () => true,
    revision: () => bus.snapshot().revision,
    target: (key) => ({uid: 'property:' + key, operations: ['property']}),
    accepts: () => true,
    subscribe: () => () => {},
    submit: jest.fn(
      async (edits, base) =>
        (
          await bus.submit(
            edits.map((e) => bindEdit(e.uid, e)),
            base,
          )
        ).ok,
    ),
  }
  const release = registerOutlineEditing(id, editor)
  setProjectReadOnly(id, true)
  studio._store.protectProject(id)
  try {
    const base = editor.revision()
    let pending: ReturnType<typeof api.transaction> = undefined
    const menu = guardedMenu(
      [
        {
          type: 'normal',
          label: 'edit',
          onSelect() {
            pending = api.transaction(({set}) => {
              set(object.props.position, {x: 3, y: 4, z: 8})
              set(object.props.intensity, 5)
            })
          },
        },
      ],
      () => editor.revision() === base,
    )!
    menu[0].onSelect()
    expect(await pending).toBe(true)
    menu[0].onSelect()
    expect(editor.submit).toHaveBeenCalledTimes(1)
    expect(object.value.intensity).toBe(1)
    expect(bus.snapshot().state).toMatchObject({
      sheetsById: {
        Scene: {
          staticOverrides: {
            byObject: {
              'Key Light': {intensity: 5, position: {x: 3, y: 4, z: 8}},
            },
          },
        },
      },
    })
    expect(() =>
      api.transaction(({set}) => {
        set(object.props.intensity, 3)
        set(objPublicAPI.props.position.x, 2)
      }),
    ).toThrow()
    expect(() =>
      api.transaction(({set}) => {
        set(object.props.intensity, 3)
        throw new Error('abort')
      }),
    ).toThrow('abort')
    expect(editor.submit).toHaveBeenCalledTimes(1)
    expect(
      await api.transaction(({sequenceProp, set}) => {
        sequenceProp(object.props.intensity)
        set(object.props.intensity, 7)
      }),
    ).toBe(true)
    expect(bus.snapshot().revision).toBe(2)
    expect(
      await api.transaction(({forgetObject}) =>
        forgetObject(object as import('@dreamerbird/core').ISheetObject<any>),
      ),
    ).toBe(true)
    expect(bus.snapshot().revision).toBe(3)
    expect(
      await api.transaction(({sequenceProp, set, unsequenceProp}) => {
        sequenceProp(object.props.intensity)
        set(object.props.intensity, 9)
        unsequenceProp(object.props.intensity)
      }),
    ).toBe(true)
    expect(bus.snapshot().state).toMatchObject({
      sheetsById: {
        Scene: {staticOverrides: {byObject: {'Key Light': {intensity: 9}}}},
      },
    })
    expect(
      await api.transaction(({forgetSheet}) => forgetSheet(object.sheet)),
    ).toBe(true)
    expect(bus.snapshot().state).toMatchObject({
      sheetsById: {
        Scene: {staticOverrides: {byObject: {Placements: {list: '[]'}}}},
      },
    })
    expect(object.value.intensity).toBe(1)
  } finally {
    release()
    setProjectReadOnly(id, false)
  }
})

test('scene reset cannot remove locked objects or forget the registry as an ordinary object', async () => {
  const state = domainFixture()
  Object.assign(state.sheetsById.Scene.staticOverrides.byObject.Box, {
    locked: true,
  })
  const bus = createLocalEditBus({scene: 'locks', actorId: 'alice', state})
  for (const edit of [
    bindEdit('scene:Scene', {operation: 'forget_scene', args: []}),
    bindEdit('property:Placements', {
      operation: 'forget_object',
      args: ['Placements'],
    }),
    bindEdit('box', {operation: 'forget_object', args: ['Box']}),
  ])
    expect(await bus.submit([edit], 0)).toMatchObject({ok: false})
  expect(bus.snapshot().revision).toBe(0)
})
