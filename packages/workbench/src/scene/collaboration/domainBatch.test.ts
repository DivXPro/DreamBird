import {applySharedEdits} from './domain'
import {domainFixture} from './domainFixture'
import {batchSceneReader, readScene} from './domainScene'

test('one parse per unchanged large document in a mixed transaction, no reuse across transactions', () => {
  const scene = domainFixture()
  const rows = scene.sheetsById.Scene.staticOverrides.byObject
  const text = String(rows.Panel.modelingDocument).padEnd(2048)
  rows.Panel.modelingDocument = rows.PanelCopy.modelingDocument = text
  const parse = jest.spyOn(JSON, 'parse')
  const commands = [
    {uid: 'box', source: 'target | position(2,3,4)'},
    {uid: 'lamp', source: 'target | position(1,2,3)'},
  ]
  try {
    const result = applySharedEdits(scene, commands)
    expect(parse.mock.calls.filter(([source]) => source === text)).toHaveLength(
      1,
    )
    applySharedEdits(result.state, commands)
    expect(parse.mock.calls.filter(([source]) => source === text)).toHaveLength(
      2,
    )
  } finally {
    parse.mockRestore()
  }
})

test('revalidates changed bytes on the same owner and never exposes cached shapes to public reads', () => {
  const scene = domainFixture()
  const row = scene.sheetsById.Scene.staticOverrides.byObject.Box
  const text = String(row.modelingDocument).padEnd(2048)
  row.modelingDocument = text
  const batch = batchSceneReader()
  batch(scene)
  row.modelingDocument = '!' + text.slice(1)
  expect(() => batch(scene)).toThrow()
  row.modelingDocument = text
  const original = String(
    scene.sheetsById.Scene.staticOverrides.byObject.Panel.modelingDocument,
  ).padEnd(2048)
  row.modelingDocument = original
  expect(batch(scene).items.get('box')!.solid!.shape).not.toBe(
    readScene(scene).items.get('box')!.solid!.shape,
  )
})
