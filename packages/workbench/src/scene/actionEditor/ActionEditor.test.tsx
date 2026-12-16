/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import {PortalContext} from 'reakit'
import type {ProjectId} from '@dreamerbird/core'
import {setLanguage} from '@dreamerbird/workbench/i18n'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import type * as ActionModule from './ActionEditor'
import {createActionEditorSession, type ActionEditorOptions} from './session'

// Jest maps the ESM-only ref helper to a CSS proxy. Keep the real curve UI.
jest.doMock('react-merge-refs', () => ({
  mergeRefs:
    (refs: Array<React.Ref<unknown> | undefined>) => (node: unknown) => {
      for (const ref of refs) {
        if (typeof ref === 'function') ref(node)
        else if (ref) ref.current = node
      }
    },
}))
const {ActionEditor} = require('./ActionEditor') as typeof ActionModule

Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})

function mount(
  overrides: Partial<ActionEditorOptions> = {},
  onRequestBoneGizmo?: () => void,
) {
  setLanguage('en')
  const onApply = jest.fn()
  const onClose = jest.fn()
  const session = createActionEditorSession({
    strip: {
      id: 'object',
      startMs: 2000,
      sourceInMs: 0,
      sourceOutMs: 1000,
      repeat: 3,
    },
    name: 'Turn',
    durationMs: 1000,
    sceneTimeMs: 3250,
    referenceCount: 2,
    channels: [
      {
        kind: 'position',
        keys: [{id: 'start', timeMs: 0, value: {x: 0, y: 0, z: 0}}],
      },
      {
        kind: 'quaternion',
        keys: [{id: 'start', timeMs: 0, value: {x: 0, y: 0, z: 0, w: 1}}],
      },
    ],
    sample: () => ({object: {}, bones: {}}),
    onApply,
    onClose,
    ...overrides,
  })
  const element = document.createElement('div')
  document.body.append(element)
  const root = createRoot(element)
  act(() =>
    root.render(
      <PortalContext.Provider value={element}>
        <ActionEditor
          session={session}
          onRequestBoneGizmo={onRequestBoneGizmo}
        />
      </PortalContext.Provider>,
    ),
  )
  const button = (label: string) =>
    [...element.querySelectorAll('button')].find(
      (item) => (item.getAttribute('aria-label') ?? item.textContent) === label,
    )!
  const field = (label: string) =>
    element.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
  return {
    element,
    button,
    field,
    onApply,
    onClose,
    session,
    dispose() {
      act(() => root.unmount())
      element.remove()
    },
  }
}

function change(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', {bubbles: true}))
    input.dispatchEvent(new Event('change', {bubbles: true}))
  })
}

it('edits XYZ and Euler inputs, records one frame, and applies to the current strip', () => {
  const view = mount()
  try {
    expect(view.element.textContent).toContain('Loop 2 / 3')
    expect(view.field('Local time (s)').value).toBe('0.25')
    change(view.field('Position X'), '8')
    change(view.field('Rotation (rad) Z'), String(Math.PI / 2))
    act(() => view.button('Add Rotation (rad) keyframe').click())
    expect(
      view
        .button('Rotation (rad) keyframe at 0.25 s')
        .getAttribute('aria-pressed'),
    ).toBe('true')
    expect(view.button('Apply and return').disabled).toBe(true)
    act(() => view.button('Restore sampled values').click())
    act(() => view.button('Apply and return').click())
    const commit = view.onApply.mock.calls[0][0]
    expect(commit.scope).toBe('strip')
    expect(commit.channels[0].keys).toHaveLength(1)
    expect(commit.channels[1].keys[1].value.z).toBeCloseTo(Math.SQRT1_2)
    expect(view.onClose).toHaveBeenCalledWith('applied')
    expect(view.session.getSnapshot().entry.sceneTimeMs).toBe(3250)
  } finally {
    view.dispose()
  }
})

it('navigates by local frames and shows source bone keys before any edits', () => {
  const transform = {
    position: {x: 0, y: 0, z: 0},
    quaternion: {x: 0, y: 0, z: 0, w: 1},
    scale: {x: 1, y: 1, z: 1},
  }
  const view = mount({
    framesPerSecond: 24,
    channels: [],
    boneNames: ['Hand'],
    sample: () => ({object: {}, bones: {Hand: transform}}),
    seedBoneKeys: () =>
      [0, 250, 500].map((timeMs) => ({timeMs, value: transform})),
  })
  try {
    expect(view.field('Local frame').value).toBe('6')
    act(() => view.button('Next frame').click())
    expect(view.field('Local frame').value).toBe('7')
    act(() => view.session.selectBone('Hand'))
    expect(view.session.getSnapshot().isDirty).toBe(false)
    act(() => view.button('Hand keyframe at frame 6').click())
    expect(view.field('Local frame').value).toBe('6')
    expect(view.button('Update Hand keyframe')).toBeDefined()
    change(view.field('Keyframe number'), '8')
    act(() => view.button('Move keyframe').click())
    expect(view.field('Local frame').value).toBe('8')
    act(() => view.button('Delete keyframe').click())
    act(() => view.button('Apply and return').click())
    expect(
      view.onApply.mock.calls[0][0].channels[0].keys.map(
        (key: {timeMs: number}) => key.timeMs,
      ),
    ).toEqual([0, 500])
  } finally {
    view.dispose()
  }
})

it('selects and moves timeline keys and requests confirmation before discarding edits', () => {
  const view = mount()
  try {
    act(() => view.button('Add Position keyframe').click())
    act(() => view.button('Position keyframe at 0 s').click())
    expect(view.field('Local time (s)').value).toBe('0')
    change(view.field('Keyframe time (s)'), '0.5')
    act(() => view.button('Move keyframe').click())
    expect(view.field('Local time (s)').value).toBe('0.5')
    act(() => view.button('Delete keyframe').click())
    expect(view.button('Position keyframe at 0.5 s')).toBeUndefined()
    act(() => view.button('Cancel').click())
    expect(view.onClose).not.toHaveBeenCalled()
    act(() => view.button('Discard edits').click())
    expect(view.onApply).not.toHaveBeenCalled()
    expect(view.onClose).toHaveBeenCalledWith('cancelled')
  } finally {
    view.dispose()
  }
})

it('opens viewport posing before selecting a bone and keeps bone details collapsed', () => {
  const request = jest.fn()
  const value = {
    position: {x: 0, y: 0, z: 0},
    quaternion: {x: 0, y: 0, z: 0, w: 1},
    scale: {x: 1, y: 1, z: 1},
  }
  const view = mount(
    {
      channels: [],
      boneNames: ['Hand'],
      referenceCount: 1,
      sourcePoseKeyTimes: [0, 250],
      sample: () => ({object: {}, bones: {Hand: value}}),
    },
    request,
  )
  try {
    expect(view.element.querySelector('[data-slot=select-trigger]')).toBeNull()
    expect(
      view.element.querySelector(
        '.cs-action-panel.cs-action-inspector .ae-pose-tools',
      ),
    ).not.toBeNull()
    expect(view.button('Pose keyframe at 0.25 s')).toBeDefined()
    act(() => view.button('Edit in viewport').click())
    expect(request).toHaveBeenCalledWith()
    act(() => view.button('Bone details').click())
    expect(
      view.element.querySelector('[data-slot=select-trigger]'),
    ).not.toBeNull()
    act(() => view.session.selectBone('Hand'))
    const preview = {...value, position: {...value.position, x: 2}}
    act(() => {
      view.session.setBonePreview('Hand', preview)
    })
    expect(view.session.getSnapshot().channels).toHaveLength(0)
    act(() => view.button('Add Hand keyframe').click())
    act(() => view.button('Apply and return').click())
    expect(view.onApply.mock.calls[0][0].channels).toEqual([
      {
        kind: 'bone',
        boneName: 'Hand',
        keys: [{id: expect.any(String), timeMs: 250, value: preview}],
      },
    ])
  } finally {
    view.dispose()
  }
})

it('edits the active channel with shortcuts and protects number fields', () => {
  const view = mount({framesPerSecond: 24})
  try {
    const timeline = view.element.querySelector('.cs-action-timeline')!
    function press(
      key: string,
      modifiers: KeyboardEventInit = {},
      target: Element = timeline,
    ) {
      act(() => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            ...modifiers,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
    }
    press('i')
    act(() => view.button('Previous keyframe').click())
    act(() => view.button('Hold').click())
    expect(view.session.getSnapshot().channels[0]!.keys[0]!.interpolation).toBe(
      'hold',
    )
    press('ArrowDown')
    press('D', {shiftKey: true})
    expect(view.field('Local frame').value).toBe('7')
    press('Delete', {}, view.field('Position X'))
    expect(view.button('Position keyframe at frame 7')).toBeDefined()
    press('Delete')
    expect(view.button('Position keyframe at frame 7')).toBeUndefined()
    press('z', {ctrlKey: true})
    expect(view.button('Position keyframe at frame 7')).toBeDefined()
    act(() => view.button('Redo').click())
    expect(view.button('Position keyframe at frame 7')).toBeUndefined()
    act(() => view.button('Undo').click())
    press('Escape')
    expect(view.session.getSnapshot().selectedKey).toBeNull()
    expect(view.onApply).not.toHaveBeenCalled()
  } finally {
    view.dispose()
  }
})

it('snaps drag edits to frames and cancels before releasing a key', () => {
  const view = mount({framesPerSecond: 24})
  try {
    const marker = view.button('Position keyframe at frame 0')
    Object.assign(marker, {setPointerCapture: jest.fn()})
    Object.assign(marker.parentElement!, {
      getBoundingClientRect: () => ({width: 240, left: 0}),
    })
    function pointer(type: string, clientX: number) {
      act(() => {
        marker.dispatchEvent(
          Object.assign(new MouseEvent(type, {clientX, bubbles: true}), {
            pointerId: 1,
          }),
        )
      })
    }
    pointer('pointerdown', 0)
    pointer('pointermove', 61)
    act(() => {
      marker.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}),
      )
    })
    pointer('pointerup', 61)
    expect(view.session.getSnapshot().isDirty).toBe(false)
    pointer('pointerdown', 0)
    pointer('pointermove', 61)
    pointer('pointerup', 61)
    expect(view.button('Position keyframe at frame 6')).toBeDefined()
    act(() => view.button('Undo').click())
    expect(view.session.getSnapshot().isDirty).toBe(false)
  } finally {
    view.dispose()
  }
})

it('updates the shared Workbench curve while editing', () => {
  const view = mount({projectId: 'Action curves' as ProjectId})
  try {
    act(() => view.button('Add Position keyframe').click())
    act(() => view.button('Previous keyframe').click())
    const edit = (key: string) => {
      act(() => view.button('Edit curve').click())
      const input = view.field('Cubic Bézier')
      expect(input).toBeTruthy()
      change(input, '0.2, 0.3, 0.7, 1')
      act(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}))
      })
    }
    edit('Escape')
    expect(view.session.getSnapshot().channels[0]!.keys[0]).toMatchObject({
      interpolation: 'bezier',
      handles: [0.2, 0.3, 0.7, 1],
    })
    act(() => view.button('Undo').click())
    expect(
      view.session.getSnapshot().channels[0]!.keys[0]!.interpolation,
    ).toBeUndefined()
    expect(view.onApply).not.toHaveBeenCalled()
  } finally {
    view.dispose()
  }
})

it('marquee-selects across rows, toggles with Shift and drags a group as a single undoable edit', () => {
  const view = mount({framesPerSecond: 24})
  try {
    const markers = [
      ...view.element.querySelectorAll<HTMLButtonElement>('.ae-key'),
    ]
    const marker = markers[0]!
    const lane = marker.parentElement!
    for (const [i, node] of markers.entries()) {
      Object.assign(node, {
        getBoundingClientRect: () => ({
          left: 32,
          top: 10 + i * 30,
          width: 16,
          height: 20,
        }),
        setPointerCapture: jest.fn(),
      })
    }
    Object.assign(lane, {
      getBoundingClientRect: () => ({width: 240, left: 40}),
      setPointerCapture: jest.fn(),
    })
    function pointer(
      target: HTMLElement,
      type: string,
      clientX: number,
      clientY: number,
      altKey = false,
    ) {
      act(() => {
        target.dispatchEvent(
          Object.assign(
            new MouseEvent(type, {clientX, clientY, altKey, bubbles: true}),
            {pointerId: 1},
          ),
        )
      })
    }
    pointer(lane, 'pointerdown', 90, 5)
    pointer(lane, 'pointermove', 35, 60)
    expect(view.element.querySelector('.ae-selection-box')).not.toBeNull()
    pointer(lane, 'pointerup', 35, 60)
    expect(view.session.getSnapshot().selectedKeys).toHaveLength(2)
    expect(view.session.getSnapshot().isDirty).toBe(false)
    function toggle() {
      act(() => {
        marker.dispatchEvent(
          new MouseEvent('click', {bubbles: true, shiftKey: true}),
        )
      })
    }
    toggle()
    expect(view.session.getSnapshot().selectedKeys).toHaveLength(1)
    toggle()
    pointer(marker, 'pointerdown', 40, 20)
    pointer(marker, 'pointermove', 101, 20)
    for (const node of markers)
      expect(node.style.getPropertyValue('--ae-time')).toBe('25%')
    pointer(marker, 'pointerup', 101, 20)
    const times = () =>
      view.session
        .getSnapshot()
        .channels.map((c) => c.keys.map((k) => k.timeMs))
    expect(times()).toEqual([[250], [250]])
    pointer(marker, 'pointerdown', 100, 20)
    pointer(marker, 'pointermove', 160, 20)
    pointer(marker, 'pointerup', 160, 20, true)
    expect(times()).toEqual([
      [250, 500],
      [250, 500],
    ])
    act(() => view.button('Undo').click())
    expect(times()).toEqual([[250], [250]])
    act(() => view.button('Undo').click())
    expect(times()).toEqual([[0], [0]])
    expect(view.session.getSnapshot().selectedKeys).toHaveLength(2)
    expect(view.session.getSnapshot().canUndo).toBe(false)
  } finally {
    view.dispose()
  }
})

it('uses the numeric transform forms and local clipboard, and switches to the independent graph', () => {
  const view = mount({framesPerSecond: 24})
  try {
    const timeline = view.element.querySelector('.cs-action-timeline')!
    function press(key: string, ctrlKey = false) {
      act(() => {
        timeline.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            ctrlKey,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
    }
    const times = () =>
      view.session
        .getSnapshot()
        .channels.map((c) => c.keys.map((k) => k.timeMs))
    press('a')
    press('c', true)
    press('s')
    const scale = view.element.querySelector<HTMLInputElement>(
      'form input[name=value]',
    )!
    change(scale, '0.5')
    act(() => scale.form!.requestSubmit())
    expect(times()).toEqual([[125], [125]])
    act(() => view.button('Snap to frames').click())
    press('g')
    const offset = view.element.querySelector<HTMLInputElement>(
      'form input[name=value]',
    )!
    change(offset, '1.5')
    act(() => offset.form!.requestSubmit())
    expect(times()).toEqual([[187.5], [187.5]])
    change(view.field('Local frame'), '12')
    press('v', true)
    expect(times()).toEqual([
      [187.5, 500],
      [187.5, 500],
    ])
    press('Delete')
    expect(times()).toEqual([[187.5], [187.5]])
    act(() => view.button('Graph editor').click())
    expect(view.button('Graph editor').getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(view.element.querySelector('.ae-tracks')).toBeNull()
    act(() => view.button('Graph editor').click())
    expect(view.element.querySelector('.ae-tracks')).not.toBeNull()
  } finally {
    view.dispose()
  }
})

it('commits edits live and returns with the back button', () => {
  const view = mount({live: {history: jest.fn()}})
  try {
    expect(view.button('Apply and return')).toBeUndefined()
    act(() => view.button('Add Position keyframe').click())
    expect(view.onApply).toHaveBeenCalled()
    act(() => view.button('Back').click())
    expect(view.onClose).toHaveBeenCalled()
  } finally {
    view.dispose()
  }
})

it('refines edited channels from the inspector and undoes one operation', () => {
  const view = mount({
    channels: [
      {
        kind: 'position',
        keys: [0, 1.1, 2].map((x, i) => ({
          id: String(i),
          timeMs: i * 500,
          value: {x, y: 0, z: 0},
        })),
      },
    ],
  })
  try {
    act(() => view.element.querySelector('summary')!.click())
    change(view.field('Tolerance (units or rad)'), '0.2')
    act(() => view.button('Simplify').click())
    expect(view.session.getSnapshot().channels[0].keys).toHaveLength(2)
    act(() => {
      view.session.undo()
    })
    expect(view.session.getSnapshot().channels[0].keys).toHaveLength(3)
    act(() => view.button('Remap time').click())
    expect(view.session.getSnapshot().channels[0].keys[1].timeMs).toBe(250)
  } finally {
    view.dispose()
  }
})
