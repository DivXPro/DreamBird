/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import {setProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import {registerSharedUiEditing} from '../collaboration/sharedUiEditing'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import theatre, {getProject, types} from '@dreamerbird/core'
import {getCoreTicker} from '@dreamerbird/core'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import {privateAPI} from '@dreamerbird/core'
import {PortalContext} from '../../runtime'
import {Bone, Group} from 'three'
import {IDBFactory} from 'fake-indexeddb'
import {clearPoseSession, getPoseSession} from './poseSession'
import {writePoseKeyframe} from './poseTrack'
import {TextDecoder, TextEncoder} from 'util'

Object.assign(globalThis, {
  TextDecoder,
  TextEncoder,
  indexedDB: new IDBFactory(),
  IS_REACT_ACT_ENVIRONMENT: true,
})
require('@dreamerbird/workbench/registration').registerStudio()
void theatre.init({workbench: true, usePersistentStorage: false})

const model = new Group()
for (const name of [
  'Hips',
  'Spine',
  'Spine1',
  'Spine2',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'RightHand',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
]) {
  const bone = new Bone()
  bone.name = `mixamorig:${name}`
  model.add(bone)
}

test('empty diamond inserts a key directly and a filled diamond enters pose mode', async () => {
  jest.doMock('../PlacementManager', () => ({
    getPlacementInstanceForObject: () => ({
      entry: {key: 'Character'},
      instance: model,
    }),
    getPlacementEntryForObject: () => ({key: 'Character'}),
  }))
  const editor =
    require('./PosePropEditor') as typeof import('./PosePropEditor')
  const {ScenePosePropEditor} = editor
  const project = getProject('pose-scene-prop-editor', {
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
  const object = sheet.object('Character', {
    pose: types.string(''),
    defaultPose: types.string(''),
  })
  const container = document.createElement('div')
  const root = createRoot(container)
  const tools = {type: 'Default'} as unknown as React.ComponentProps<
    typeof ScenePosePropEditor
  >['editingTools']
  try {
    act(() =>
      root.render(
        <ScenePosePropEditor
          obj={privateAPI(object)}
          value=""
          propConfig={types.string('')}
          editingTools={tools}
        />,
      ),
    )
    const diamond = () =>
      container.querySelector<HTMLButtonElement>(
        '[data-testid="ScenePoseDiamond"]',
      )
    const coverage = () =>
      container.querySelector('[data-coverage]')?.getAttribute('data-coverage')
    expect(coverage()).toBe('none')
    expect(diamond()?.textContent).toBe('◇')
    await act(async () => {
      diamond()?.click()
      getCoreTicker().tick()
    })
    expect(getPoseSession()).toBeNull()
    expect(coverage()).toBe('key')
    expect(diamond()?.textContent).toBe('◆')
    act(() => diamond()?.click())
    expect(getPoseSession()).toMatchObject({key: 'Character', target: 'scene'})

    await act(async () => {
      clearPoseSession()
      sheet.sequence.position = 2
      writePoseKeyframe(object, '{"kind":"custom","bones":{}}')
      getCoreTicker().tick()
    })
    expect(coverage()).toBe('key')
    expect(diamond()?.textContent).toBe('◆')

    await act(async () => {
      sheet.sequence.position = 1
      getCoreTicker().tick()
    })
    expect(coverage()).toBe('between')
    expect(diamond()?.textContent).toBe('◇')
    const submit = jest.fn(async () => true)
    let release = () => {}
    act(() => {
      setProjectReadOnly(object.address.projectId, true)
      release = registerSharedUiEditing(object.address.projectId, {
        accepts: (target, op) => target === object && op === 'pose_key',
        ready: () => true,
        revision: () => 8,
        subscribe: () => () => {},
        submit,
      })
    })
    try {
      act(() => diamond()?.click())
      expect(submit).toHaveBeenCalledWith(
        [
          {
            object,
            operation: 'pose_key',
            args: [
              'add_key',
              'pose',
              expect.any(String),
              1,
              expect.stringContaining('mixamorig:Head'),
            ],
          },
        ],
        8,
        undefined,
      )
      expect(coverage()).toBe('between')
    } finally {
      act(() => {
        release()
        setProjectReadOnly(object.address.projectId, false)
      })
    }
  } finally {
    act(() => root.unmount())
    clearPoseSession()
    jest.dontMock('../PlacementManager')
  }
})

test('default pose row has no edit-default action', async () => {
  const {DefaultPosePropEditor} =
    require('./PosePropEditor') as typeof import('./PosePropEditor')
  const project = getProject('pose-default-prop-editor', {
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
  const object = sheet.object('Character', {
    defaultPose: types.string(''),
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const tools = {type: 'Default'} as unknown as React.ComponentProps<
    typeof DefaultPosePropEditor
  >['editingTools']
  try {
    act(() =>
      root.render(
        <PortalContext.Provider value={container}>
          <DefaultPosePropEditor
            obj={privateAPI(object)}
            value=""
            propConfig={types.string('')}
            editingTools={tools}
          />
        </PortalContext.Provider>,
      ),
    )
    expect(container.textContent).not.toContain('编辑默认')
    expect(container.textContent).not.toContain('Edit default')
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup=dialog]',
    )!
    expect(trigger.className).toContain('cs-picker-trigger')
    await act(async () => trigger.click())
    const picker = document.querySelector('[data-testid=PosePickerFrame]')
    expect(picker).not.toBeNull()
    expect(document.querySelector('[role=menu]')).toBeNull()
    await act(async () => {
      picker?.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}),
      )
    })
    expect(document.querySelector('[data-testid=PosePickerFrame]')).toBeNull()
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})
