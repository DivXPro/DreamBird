/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import {setProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import {registerSharedUiEditing} from '../collaboration/sharedUiEditing'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import theatre, {getCoreTicker, getProject, types} from '@dreamerbird/core'
import {IDBFactory} from 'fake-indexeddb'
import {Bone, Group} from 'three'
import {TextDecoder, TextEncoder} from 'util'
import {registerContactModel} from './contact'

Object.assign(globalThis, {
  TextDecoder,
  TextEncoder,
  indexedDB: new IDBFactory(),
  IS_REACT_ACT_ENVIRONMENT: true,
})
require('@dreamerbird/workbench/registration').registerStudio()
void theatre.init({workbench: true, usePersistentStorage: false})

test('the IK contact dialog saves and removes a world lock on a mounted placement', async () => {
  jest.doMock('../PlacementManager', () => ({readPlacementEntries: () => []}))
  const {ContactEditor} =
    require('./ContactEditor') as typeof import('./ContactEditor')
  const project = getProject('contact-dialog')
  getCoreTicker().tick()
  await project.ready
  const sheet = project.sheet('Scene')
  const object = sheet.object('Actor', {
    animationContacts: types.string('', {hidden: true}),
  })
  const group = new Group()
  const instance = new Group()
  group.add(instance)
  let parent = instance as Group | Bone
  for (const name of ['Hips', 'LeftArm', 'LeftForeArm', 'LeftHand']) {
    const joint = new Bone()
    joint.name = name
    joint.position.x = 1
    parent.add(joint)
    parent = joint
  }
  const dispose = registerContactModel('Actor', {group, instance, object})
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(<ContactEditor object={object} id="Actor" />),
    )
    await act(async () => container.querySelector('button')!.click())
    const button = (text: string) =>
      Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent === text,
      )!
    await act(async () => {
      button('Pin current position').click()
      getCoreTicker().tick()
    })
    expect(JSON.parse(object.value.animationContacts)[0]).toMatchObject({
      limb: 'leftHand',
      startMs: 0,
      endMs: 1000,
      point: {x: 4, y: 0, z: 0},
    })
    await act(async () => {
      button('Remove').click()
      getCoreTicker().tick()
    })
    expect(object.value.animationContacts).toBe('')
    const submit = jest.fn(async () => true)
    let release = () => {}
    act(() => {
      setProjectReadOnly(object.address.projectId, true)
      release = registerSharedUiEditing(object.address.projectId, {
        accepts: (target, op) => target === object && op === 'pose_contact',
        ready: () => true,
        revision: () => 5,
        subscribe: () => () => {},
        submit,
      })
    })
    try {
      await act(async () => container.querySelector('button')!.click())
      await act(async () => button('Pin current position').click())
      expect(submit).toHaveBeenCalledWith(
        [
          {
            object,
            operation: 'pose_contact',
            args: [
              expect.any(String),
              expect.stringContaining('"point":{"x":4,"y":0,"z":0}'),
            ],
          },
        ],
        5,
        undefined,
      )
      expect(object.value.animationContacts).toBe('')
    } finally {
      act(() => {
        release()
        setProjectReadOnly(object.address.projectId, false)
      })
    }
  } finally {
    act(() => root.unmount())
    container.remove()
    dispose()
    jest.dontMock('../PlacementManager')
  }
})
