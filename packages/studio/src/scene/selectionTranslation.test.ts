import {Group, Vector3} from 'three'
import {captureSelectionTranslation} from './selectionTranslation'

test('moves selected objects by the same world displacement across parent transforms', () => {
  const scene = new Group()
  const firstParent = new Group()
  const secondParent = new Group()
  secondParent.rotation.z = Math.PI / 2
  secondParent.scale.setScalar(2)
  const first = new Group()
  const second = new Group()
  first.position.set(1, 2, 3)
  second.position.set(2, 1, 0)
  scene.add(firstParent, secondParent)
  firstParent.add(first)
  secondParent.add(second)
  const initialFirst = first.getWorldPosition(new Vector3())
  const initialSecond = second.getWorldPosition(new Vector3())
  const selection = captureSelectionTranslation([first, second])
  const positions = selection.positions(new Vector3(2, 4, 1))
  first.position.copy(positions[0].position)
  second.position.copy(positions[1].position)
  expect(
    first
      .getWorldPosition(new Vector3())
      .distanceTo(initialFirst.add(new Vector3(2, 4, 1))),
  ).toBeLessThan(1e-8)
  expect(
    second
      .getWorldPosition(new Vector3())
      .distanceTo(initialSecond.add(new Vector3(2, 4, 1))),
  ).toBeLessThan(1e-8)
})

test('moves a selected parent and child only once', () => {
  const parent = new Group()
  const child = new Group()
  child.position.set(1, 0, 0)
  parent.add(child)
  const selection = captureSelectionTranslation([child, parent])
  const positions = selection.positions(new Vector3(3, 0, 0))
  expect(positions.map(({node}) => node)).toEqual([parent])
  parent.position.copy(positions[0].position)
  expect(child.getWorldPosition(new Vector3()).x).toBe(4)
})
