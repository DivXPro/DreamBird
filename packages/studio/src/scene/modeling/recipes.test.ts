import {presetFields, hasFileAccess, recipeCode, recipes} from './recipes'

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

test('file operations are rejected in editor feedback', () => {
  for (const op of ['load', 'load_scene', 'load_solid', 'import'])
    expect(hasFileAccess(`result = ${op}("file.obj")`)).toBe(true)
  expect(hasFileAccess('# load("file.obj")\nresult = base')).toBe(false)
})
