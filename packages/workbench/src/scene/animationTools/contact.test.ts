import {Group, Bone, Vector3} from 'three'
import type {ISheetObject} from '@dreamerbird/core'
import type * as Contacts from './contact'

const transaction = jest.fn((write) =>
  write({
    set: (object: {animationContacts: string}, next: string) =>
      (object.animationContacts = next),
  }),
)
jest.doMock('@dreamerbird/core', () => ({
  getWorkbenchSync: () => ({transaction}),
}))
const {contact, registerContactModel, restoreContacts, solveAt} =
  require('./contact') as typeof Contacts

function scene() {
  const sheet = {sequence: {position: 0.25}}
  function place(id: string) {
    const value = {animationContacts: ''}
    const group = new Group(),
      instance = new Group()
    group.add(instance)
    const object = {
      value,
      sheet,
      props: {animationContacts: value},
    } as unknown as ISheetObject<any>
    const dispose = registerContactModel(id, {object, instance, group})
    return {value, group, instance, dispose}
  }
  const actor = place('A'),
    prop = place('B')
  function bone(
    name: string,
    parent: Group | Bone,
    x: number,
    y: number,
    z: number,
  ) {
    const b = new Bone()
    b.name = name
    b.position.set(x, y, z)
    parent.add(b)
    return b
  }
  const hips = bone('Hips', actor.instance, 0, 1, 0)
  for (const side of ['Left', 'Right']) {
    const sign = side === 'Left' ? -1 : 1
    const thigh = bone(side + 'UpLeg', hips, sign * 0.1, 0, 0)
    const shin = bone(side + 'Leg', thigh, 0, -0.45, 0.1)
    bone(side + 'Foot', shin, 0, -0.45, -0.1)
    const arm = bone(side + 'Arm', hips, sign * 0.2, 0.5, 0)
    const forearm = bone(side + 'ForeArm', arm, sign * 0.4, 0, -0.1)
    bone(side + 'Hand', forearm, sign * 0.4, 0, 0.1)
  }
  function sample(ms: number, part = 'LeftHand') {
    restoreContacts(actor.instance)
    actor.group.updateMatrixWorld(true)
    solveAt('A', ms)
    return actor.instance.getObjectByName(part)!.getWorldPosition(new Vector3())
  }
  return {
    actor,
    prop,
    sample,
    cleanup: () => {
      actor.dispose()
      prop.dispose()
    },
  }
}

test('validate, persist, seek and release simultaneous foot and hand locks', () => {
  const {actor, sample, cleanup} = scene()
  try {
    const first = sample(0)
    const foot = sample(0, 'RightFoot')
    const hand = {limb: 'leftHand', startMs: 100, endMs: 500}
    contact('A', hand, true)
    expect(actor.value.animationContacts).toBe('')
    contact('A', hand, false)
    contact('A', {...hand, limb: 'rightFoot'}, false)
    expect(contact('A', {action: 'list'}, true).contacts).toHaveLength(2)
    actor.group.position.set(-0.07, -0.02, 0.02)
    expect(sample(100).distanceTo(first)).toBeLessThan(1e-5)
    expect(sample(350, 'RightFoot').distanceTo(foot)).toBeLessThan(1e-5)
    expect(
      sample(500).distanceTo(first.clone().add(actor.group.position)),
    ).toBeLessThan(1e-5)
    expect(sample(200).distanceTo(first)).toBeLessThan(1e-5)
    const contactId = contact('A', {action: 'list'}, true).contacts[0]!
      .contactId
    contact('A', {action: 'remove', contactId}, false)
    expect(sample(200).distanceTo(first)).toBeGreaterThan(0.05)
  } finally {
    cleanup()
  }
})

test('captured offset follows a moving, rotating and scaled model, and survives target deletion', () => {
  const {prop, sample, cleanup} = scene()
  try {
    const first = sample(0, 'RightHand')
    prop.group.position.set(0.9, 1.5, 0)
    prop.group.scale.setScalar(2)
    contact('A', {limb: 'rightHand', targetId: 'model:B'}, false)
    prop.group.rotation.y = Math.PI / 2
    prop.group.position.y += 0.05
    expect(
      sample(350, 'RightHand').distanceTo(new Vector3(0.9, 1.55, -0.1)),
    ).toBeLessThan(1e-5)
    prop.dispose()
    expect(sample(350, 'RightHand').distanceTo(first)).toBeLessThan(1e-5)
  } finally {
    cleanup()
  }
})

test('fades are deterministic across repeated samples and overlapping ranges are rejected', () => {
  const {sample, cleanup} = scene()
  try {
    const opts = {
      limb: 'leftFoot',
      point: {x: -0.1, y: 0.2, z: 0},
      startMs: 0,
      endMs: 400,
      fadeMs: 100,
    }
    contact('A', opts, false)
    expect(sample(50, 'LeftFoot').y).toBeCloseTo(0.15)
    expect(sample(100, 'LeftFoot').y).toBeCloseTo(0.2)
    expect(sample(50, 'LeftFoot').y).toBeCloseTo(0.15)
    for (const patch of [
      {},
      {startMs: 500},
      {targetId: 'model:A'},
      {targetId: 'model:missing'},
      {weight: Infinity},
      {limb: 'head'},
      {point: {x: 0}},
    ]) {
      expect(() => contact('A', {...opts, ...patch}, false)).toThrow()
    }
    expect(
      contact('A', {...opts, startMs: 400, endMs: 600}, true).contacts,
    ).toHaveLength(2)
    expect(contact('A', {action: 'list'}, false).contacts).toHaveLength(1)
  } finally {
    cleanup()
  }
})

test('malformed stored data is preserved, and singular targets do not capture a bogus origin', () => {
  const {actor, prop, sample, cleanup} = scene()
  try {
    const base = sample(0)
    prop.group.scale.x = 0
    expect(() =>
      contact('A', {limb: 'leftHand', targetId: 'model:B'}, false),
    ).toThrow()
    actor.value.animationContacts = '[null]'
    expect(sample(350)).toEqual(base)
    expect(() => contact('A', {limb: 'leftHand'}, false)).toThrow()
    expect(actor.value.animationContacts).toBe('[null]')
  } finally {
    cleanup()
  }
})
