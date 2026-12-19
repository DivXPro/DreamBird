/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node"]}
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {TextDecoder, TextEncoder} from 'node:util'
import type {ObjectAddressKey} from '@dreamerbird/core/types/public'

beforeAll(() => {
  Object.assign(globalThis, {
    TextDecoder,
    TextEncoder,
    IS_REACT_ACT_ENVIRONMENT: true,
  })
})

test('the property control removes an exact key before a nearby grid key', async () => {
  const {__private, types} = await import('@dreamerbird/core')
  const {setupTestSheet} = await import(
    '@dreamerbird/workbench/integration-tests/testUtils'
  )
  const {encodePathToProp} = await import('@dreamerbird/utils/pathToProp')
  const {useEditingToolsForSimplePropInDetailsPanel} = await import(
    './useEditingToolsForSimpleProp'
  )
  const {asSequenceTrackId, asKeyframeId} = __private.ids
  const trackId = asSequenceTrackId('track')
  const gridKey = asKeyframeId('grid')
  const exactKey = asKeyframeId('exact')
  const {obj, objPublicAPI, ticker} = await setupTestSheet({
    staticOverrides: {byObject: {}},
    sequence: {
      type: 'PositionalSequence',
      subUnitsPerUnit: 30,
      tracksByObject: {
        ['obj' as ObjectAddressKey]: {
          trackIdByPropPath: {[encodePathToProp(['position', 'x'])]: trackId},
          trackData: {
            [trackId]: {
              type: 'BasicKeyframedTrack',
              keyframes: __private.keyframeUtils.fromArray([
                {
                  id: gridKey,
                  position: 1,
                  value: 7,
                  connectedRight: true,
                  handles: [0.5, 1, 0.5, 0],
                },
                {
                  id: exactKey,
                  position: 1.01,
                  value: 8,
                  connectedRight: true,
                  handles: [0.5, 1, 0.5, 0],
                },
              ]),
            },
          },
        },
      },
    },
  })
  const pointer = objPublicAPI.props.position.x
  const sequence = objPublicAPI.sheet.sequence
  const propConfig = types.number(0)

  function PropertyControl() {
    return useEditingToolsForSimplePropInDetailsPanel(
      pointer,
      obj,
      propConfig,
      'Position X',
    ).controlIndicators
  }

  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    sequence.position = 1.01
    await act(async () => root.render(<PropertyControl />))
    const button = container.querySelector('button')!
    expect(button.getAttribute('data-keyframe-state')).toBe('on')

    await act(async () => {
      button.click()
      ticker.tick()
    })
    expect(sequence.position).toBe(1.01)
    expect(sequence.getKeyframes(pointer)).toMatchObject([
      {id: gridKey, position: 1, value: 7},
    ])
    expect(button.getAttribute('data-keyframe-state')).toBe('on')

    await act(async () => {
      button.click()
      ticker.tick()
    })
    expect(sequence.position).toBe(1)
    expect(sequence.getKeyframes(pointer)).toEqual([])
    expect(button.getAttribute('data-keyframe-state')).toBe('off')
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

test('shared numeric fields capture the original key, session and revision and vector toggles submit one batch', async () => {
  const {types} = await import('@dreamerbird/core')
  const {privateAPI} = await import('@dreamerbird/core/privateAPIs')
  const {setupTestSheet} = await import(
    '@dreamerbird/workbench/integration-tests/testUtils'
  )
  const {useEditingToolsForSimplePropInDetailsPanel} = await import(
    './useEditingToolsForSimpleProp'
  )
  const {togglePropertyKeyframe, togglePropertyKeyframes, capturePropertyKeys} =
    await import('./propertyKeyframes')
  const {registerKeyframeEditing, setProjectReadOnly} = await import(
    '../projectUserEditing'
  )
  const {project, ticker} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const sheet = project.sheet('Scene')
  const object = sheet.object('Box', {
    position: {x: 1, y: 2, z: 3},
    fov: 45,
    progress: 0.5,
  })
  const obj = privateAPI(object)
  const {x, y, z} = object.props.position
  const id = object.address.projectId
  const config = types.number(0)
  togglePropertyKeyframe(obj, x)
  ticker.tick()
  const [original] = sheet.sequence.getKeyframes(x)
  let revision = 4
  let operation = 'transform_key'
  const submit = jest.fn(async (_edits: unknown[], _base: number) => true)
  const editor = {
    properties: {
      transform_key: ['position.x', 'position.y', 'position.z'],
      camera: ['fov'],
      path: ['progress'],
    },
    forObject: () => ({
      ready: () => true,
      accepts: (op: string) => op === operation,
      revision: () => revision,
      submit,
    }),
  }
  setProjectReadOnly(id, true)
  const unregister = registerKeyframeEditing(id, editor)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  let tools!: ReturnType<
    typeof useEditingToolsForSimplePropInDetailsPanel<number>
  >
  function Field() {
    tools = useEditingToolsForSimplePropInDetailsPanel(
      x,
      obj,
      config,
      'Position X',
    )
    return tools.controlIndicators
  }
  try {
    await act(async () => root.render(<Field />))
    expect(tools.readOnly).toBe(false)
    const valid = tools.beginNumericEdit!()
    await act(async () => tools.temporarilySetValue(7))
    expect(submit).not.toHaveBeenCalled()
    expect(valid()).toBe(true)
    await act(async () => tools.permanentlySetValue(7))
    expect(submit).toHaveBeenLastCalledWith(
      [{object, operation, args: ['key', 'position.x', original.id, 7]}],
      4,
    )
    container.querySelector('button')!.click()
    expect(submit).toHaveBeenLastCalledWith(
      [{object, operation, args: ['delete_key', 'position.x', original.id]}],
      4,
    )
    togglePropertyKeyframes(obj, [x, y, z])
    expect(submit).toHaveBeenLastCalledWith(
      [2, 3].map((value, i) => ({
        object,
        operation,
        args: [
          'add_key',
          'position.' + ['y', 'z'][i],
          expect.any(String),
          0,
          value,
        ],
      })),
      4,
    )
    expect(sheet.sequence.getKeyframes(x)).toEqual([original])
    expect(sheet.sequence.getKeyframes(y)).toEqual([])
    submit.mockClear()
    const stale = tools.beginNumericEdit!()
    revision++
    expect(stale()).toBe(false)
    await act(async () => tools.permanentlySetValue(8))
    expect(submit).not.toHaveBeenCalled()
    const moved = capturePropertyKeys(obj, [x])!
    await act(async () => {
      sheet.sequence.position = 1
      ticker.tick()
    })
    moved.set(10)
    expect(submit).not.toHaveBeenCalled()
    const old = capturePropertyKeys(obj, [x])!
    const replace = registerKeyframeEditing(id, {...editor})
    old.set(9)
    expect(submit).not.toHaveBeenCalled()
    for (const [kind, prop] of [
      ['camera', 'fov'],
      ['path', 'progress'],
    ] as const) {
      operation = kind
      togglePropertyKeyframe(obj, object.props[prop])
      expect(submit).toHaveBeenLastCalledWith(
        [
          {
            object,
            operation,
            args: ['add_key', prop, expect.any(String), 1, object.value[prop]],
          },
        ],
        5,
      )
    }
    await act(async () => replace())
  } finally {
    await act(async () => root.unmount())
    unregister()
    setProjectReadOnly(id, false)
    container.remove()
  }
})

test('standalone and hand controls capture typed values, session and property owner', async () => {
  const {privateAPI} = await import('@dreamerbird/core/privateAPIs')
  const {setupTestSheet} = await import(
    '@dreamerbird/workbench/integration-tests/testUtils'
  )
  const {registerOutlineEditing, setProjectReadOnly} = await import(
    '../projectUserEditing'
  )
  const {capturePropertyEdit} = await import('./propertyKeyframes')
  const {types} = await import('@dreamerbird/core')
  const {project} = await setupTestSheet({staticOverrides: {byObject: {}}})
  const object = project.sheet('Scene').object('Widget', {
    visible: true,
    gestureL: '',
    color: types.rgba({r: 0, g: 1, b: 0, a: 1}),
  })
  const obj = privateAPI(object)
  const id = object.address.projectId
  const submit = jest.fn(async (_commands: unknown[], _base: number) => true)
  let revision = 1
  setProjectReadOnly(id, true)
  const off = registerOutlineEditing(id, {
    sheetInstanceId: object.address.sheetInstanceId,
    ready: () => true,
    revision: () => revision,
    target: () => ({
      uid: 'property:Widget',
      operations: ['property', 'gesture'],
    }),
    accepts: () => true,
    submit,
    subscribe: () => () => {},
  })
  try {
    const edit = capturePropertyEdit(obj, [object.props.visible])!
    expect(edit.valid()).toBe(true)
    await edit.set(false, false)
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          uid: 'property:Widget',
          operation: 'property',
          args: ['set', 'visible', false],
        },
      ],
      1,
    )
    await capturePropertyEdit(obj, [object.props.color])!.toggle()
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          uid: 'property:Widget',
          operation: 'property',
          args: ['add_key', 'color', expect.any(String), 0, [0, 1, 0, 1]],
        },
      ],
      1,
    )
    await capturePropertyEdit(obj, [object.props.gestureL])!.set('', false)
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          uid: 'property:Widget',
          operation: 'gesture',
          args: ['set', 'gestureL', ''],
        },
      ],
      1,
    )
    revision++
    await edit.reset()
    expect(submit).toHaveBeenCalledTimes(3)
  } finally {
    off()
    setProjectReadOnly(id, false)
  }
})

test('inline shared checkbox edits the clicked frame, never the playhead or a newer revision', async () => {
  const {privateAPI} = await import('@dreamerbird/core/privateAPIs')
  const {setupTestSheet} = await import(
    '@dreamerbird/workbench/integration-tests/testUtils'
  )
  const {registerKeyframeEditing, setProjectReadOnly} = await import(
    '../projectUserEditing'
  )
  const {DeterminePropEditorForKeyframeTree: Inline} = await import(
    '../panels/SequenceEditorPanel/DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/DeterminePropEditorForSingleKeyframe'
  )
  const {types} = await import('@dreamerbird/core')
  const {project} = await setupTestSheet({staticOverrides: {byObject: {}}})
  const object = project.sheet('Scene').object('Widget', {visible: true})
  const obj = privateAPI(object)
  const id = object.address.projectId
  const submit = jest.fn(async () => true)
  let revision = 3
  setProjectReadOnly(id, true)
  const off = registerKeyframeEditing(id, {
    properties: {camera: [], path: [], transform_key: []},
    forObject: () => ({
      accepts: (op) => op === 'property',
      revision: () => revision,
      ready: () => true,
      submit,
    }),
  })
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    const props = {
      sheetObject: obj,
      indent: 0,
      propConfig: types.boolean(true),
      type: 'primitiveProp',
      pathToProp: ['visible'],
      trackId: 'track',
      keyframe: {
        id: 'clicked',
        value: true,
        position: 5,
        connectedRight: true,
        handles: [0, 0, 1, 1],
      },
    } as unknown as React.ComponentProps<typeof Inline>
    await act(async () => root.render(<Inline {...props} />))
    const box = container.querySelector('input')!
    expect(box.disabled).toBe(false)
    await act(async () => box.click())
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          object,
          operation: 'property',
          args: ['key', 'visible', 'clicked', false],
        },
      ],
      3,
    )
    revision++
    await act(async () => box.click())
    expect(submit).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    off()
    setProjectReadOnly(id, false)
  }
})
