import '@dreamerbird/workbench/integration-tests/setupIntegrationTestEnv'
import '@dreamerbird/workbench/integration-tests/testUtils'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {getProject, types as t} from '@dreamerbird/core'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {OnDiskState, ProjectId} from '@dreamerbird/core/types/public'

const fixture = JSON.parse(
  fs.readFileSync(
    path.resolve(
      __dirname,
      '../../../../core/src/utils/state/__fixtures__/0.7/representative.json',
    ),
    'utf8',
  ),
) as OnDiskState

test('T7 legacy project survives a Workbench save and reload', async () => {
  const id = 'T7 legacy project' as ProjectId
  const project = getProject(id, {state: fixture})
  await project.ready
  const saved = getWorkbench()!.createContentOfSaveFile(id)
  const reloaded = getProject('T7 reloaded project', {
    state: JSON.parse(JSON.stringify(saved)),
  })
  await reloaded.ready
  const sheet = reloaded.sheet('SheetA')
  const object = sheet.object('obj', {
    position: {x: 0, y: 0, z: 0},
    color: t.rgba(),
    label: t.stringLiteral('r', {r: 'Red', g: 'Green'}),
    asset: t.file('model.glb'),
    deeply: {nested: {checkbox: false}},
  })
  expect(
    sheet.sequence
      .getKeyframes(object.props.position.y)
      .map((key) => [key.value, key.type]),
  ).toEqual([
    [0, 'bezier'],
    [5, 'bezier'],
    [5, 'hold'],
  ])
  expect(object.value.asset).toEqual({type: 'file', id: 'model.glb'})
  const box = reloaded.sheet('SheetB').object('box', {opacity: 1, scale: 1})
  expect(box.value.scale).toBe(3)
})

test('T7 pose, contacts and transform values survive Workbench save and reload', async () => {
  const project = getProject('T7 scene values')
  await project.ready
  const props = {
    pose: t.string(''),
    animationContacts: t.string(''),
    position: {x: 0, y: 0, z: 0},
    scale: {x: 1, y: 1, z: 1},
  }
  const object = project.sheet('Scene').object('Actor', props)
  const pose = JSON.stringify({kind: 'lib', id: 'seed-pose-stand-relaxed'})
  const contacts = JSON.stringify([
    {
      contactId: 'grip',
      limb: 'leftHand',
      startMs: 100,
      endMs: 500,
      point: {x: 0.2, y: 1, z: 0},
      weight: 1,
      fadeMs: 50,
    },
  ])
  getWorkbench()!.transaction(({set}) => {
    set(object.props.pose, pose)
    set(object.props.animationContacts, contacts)
    set(object.props.position.x, 4)
    set(object.props.scale.z, 2)
  })
  const saved = getWorkbench()!.createContentOfSaveFile(
    project.address.projectId,
  )
  const reloaded = getProject('T7 scene values reloaded', {
    state: JSON.parse(JSON.stringify(saved)),
  })
  await reloaded.ready
  const restored = reloaded.sheet('Scene').object('Actor', props)
  expect(restored.value.pose).toBe(pose)
  expect(restored.value.animationContacts).toBe(contacts)
  expect(restored.value.position.x).toBe(4)
  expect(restored.value.scale.z).toBe(2)
})
