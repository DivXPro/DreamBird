import {
  presetFields,
  hasFileAccess,
  recipeCode,
  recipes,
  operationFromFields,
  validOperation,
  operationCode,
} from './recipes'
import {box, encode, decode} from './document'
import {applyEdits} from './edits'

test('each recipe produces a result and substitutes its fields', () => {
  for (const recipe of recipes) {
    const code = recipeCode(recipe, recipe.fields)
    expect(code).toMatch(/^result = /)
    expect(code).not.toMatch(/\{\w+\}/)
    expect(hasFileAccess(code)).toBe(false)
    expect(presetFields(code)).toEqual({
      index: recipes.indexOf(recipe),
      fields: recipe.fields,
    })
    for (const key of Object.keys(recipe.fields)) {
      const changed = recipeCode(recipe, {...recipe.fields, [key]: '12345'})
      expect(changed).not.toEqual(code)
    }
  }
})

test('legacy literal axes recover while expressions stay in the script editor', () => {
  const index = recipes.findIndex((r) => r.name === 'twist')
  const item = recipes[index]
  expect(
    presetFields(operationCode(operationFromFields(index, item.fields))),
  ).toEqual({index, fields: item.fields})
  expect(
    presetFields(recipeCode(recipes[0], {radius: 'r * 2', height: '1'})).index,
  ).toBe(-1)
})

test('file operations are rejected in editor feedback', () => {
  for (const op of ['load', 'load_scene', 'load_solid', 'import'])
    expect(hasFileAccess(`result = ${op}("file.obj")`)).toBe(true)
  expect(hasFileAccess('# load("file.obj")\nresult = base')).toBe(false)
})

test('structured presets compile only validated literal data', () => {
  for (const [index, item] of recipes.entries()) {
    const operation = operationFromFields(index, item.fields)
    expect(validOperation(operation)).toBe(true)
    expect(operationCode(operation)).toMatch(/^result = /)
    expect(
      validOperation({...operation, params: {...operation.params, extra: 1}}),
    ).toBe(false)
  }
  const cylinder = operationFromFields(0, recipes[0].fields)
  expect(() =>
    operationCode({
      ...cylinder,
      params: {...cylinder.params, radius: '1) | load("evil")'},
    }),
  ).toThrow()
  expect(() =>
    operationFromFields(0, {...recipes[0].fields, radius: '1) | cut(base)'}),
  ).toThrow()
  const text = operationFromFields(
    recipes.findIndex((r) => r.name === 'text3d'),
    recipes.find((r) => r.name === 'text3d')!.fields,
  )
  const code = operationCode({
    ...text,
    params: {...text.params, text: 'a" | load("x")'},
  })
  expect(code).toContain('a\\" | load(\\"x\\")')
})

test('setParam validates one structured field and survives document round trip', () => {
  const cylinder = operationFromFields(0, recipes[0].fields)
  const solid = {shape: box, size: {width: 1, height: 1, depth: 1}}
  const added = applyEdits(solid, [
    {op: 'append', modifier: {...cylinder, id: 'op1', enabled: true}},
  ])
  const edited = applyEdits(added, [
    {op: 'setParam', id: 'op1', field: 'radius', value: 0.75},
  ])
  expect(edited.shape.effects?.[0]).toMatchObject({
    kind: 'operation',
    params: {radius: 0.75, height: 1},
  })
  expect(decode(encode(edited.shape))).toEqual(edited.shape)
  expect(() =>
    applyEdits(edited, [
      {op: 'setParam', id: 'op1', field: 'radius', value: '1 | cut(base)'},
    ]),
  ).toThrow()
  expect(() =>
    applyEdits(edited, [
      {op: 'setParam', id: 'op1', field: 'unknown', value: 2},
    ]),
  ).toThrow()
})

test('constraint data is validated and only supported parameters may change', () => {
  const solid = {shape: box, size: {width: 1, height: 1, depth: 1}}
  const constraint = {
    kind: 'constraint',
    id: 'op1',
    enabled: true,
    source: 'target',
    axis: 'Z',
    mode: 'above',
    gap: 0,
    bounds: [-1, -1, 0, 1, 1, 2],
  }
  const added = applyEdits(solid, [{op: 'append', modifier: constraint}])
  const edited = applyEdits(added, [
    {op: 'setParam', id: 'op1', field: 'gap', value: 0.2},
  ])
  expect(decode(encode(edited.shape))).toEqual(edited.shape)
  expect(() =>
    applyEdits(added, [
      {op: 'setParam', id: 'op1', field: 'source', value: 'other'},
    ]),
  ).toThrow()
  expect(() =>
    applyEdits(solid, [
      {op: 'append', modifier: {...constraint, bounds: [1, 0, 0, -1, 1, 1]}},
    ]),
  ).toThrow()
})

test('reselect removes a semantic selector', () => {
  const solid = {shape: box, size: {width: 1, height: 1, depth: 1}}
  const anchors = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]
  const added = applyEdits(solid, [
    {
      op: 'append',
      modifier: {
        kind: 'shell',
        id: 'op1',
        enabled: true,
        selector: 'top',
        anchors,
        thickness: 0.1,
      },
    },
  ])
  const edited = applyEdits(added, [{op: 'reselect', id: 'op1', anchors}])
  expect(edited.shape.effects?.[0]).not.toHaveProperty('selector')
})
