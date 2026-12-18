import assert from 'node:assert/strict'
import {domainFixture} from '../../../packages/workbench/src/scene/collaboration/domainFixture'
import {
  decode,
  encode,
} from '../../../packages/workbench/src/scene/modeling/document'
export function largeMeshScene(size = 18) {
  let id = 1
  const vertices = Array.from({length: (size + 1) ** 2}, (_, i) => ({
    id: id++,
    position: [i % (size + 1), Math.floor(i / (size + 1)), 0],
  }))
  const edges: {id: number; vertices: number[]}[] = []
  const faces: {id: number; vertices: number[]}[] = []
  const edgeIds = new Set<string>()
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const a = y * (size + 1) + x + 1
      const ring = [a, a + 1, a + size + 2, a + size + 1]
      for (let i = 0; i < 4; i++) {
        const pair = [ring[i], ring[(i + 1) % 4]].sort((u, v) => u - v)
        const key = pair.join(':')
        if (!edgeIds.has(key)) {
          edgeIds.add(key)
          edges.push({id: id++, vertices: pair})
        }
      }
      faces.push({id: id++, vertices: ring})
    }
  const state = domainFixture()
  state.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument = encode(
    {
      kind: 'mesh',
      data: [[], [], []],
      editable: {version: 1, generation: 0, nextId: id, vertices, edges, faces},
    },
  )
  if (size === 18)
    assert.equal(
      decode(
        String(
          state.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument,
        ),
      )?.editable?.faces.length,
      size * size,
    )
  return state
}
