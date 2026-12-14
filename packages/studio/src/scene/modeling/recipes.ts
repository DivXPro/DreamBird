// Values are Sculta expressions, so profiles and vectors remain editable.
export type Recipe = {
  group: string
  name: string
  template: string
  fields: Record<string, string>
}
const recipe = (
  group: string,
  name: string,
  template: string,
  fields: Record<string, string> = {},
): Recipe => ({group, name, template, fields})
export const recipes: Recipe[] = [
  recipe('primitive', 'cyl', 'cyl({radius}, {height})', {
    radius: '0.5',
    height: '1',
  }),
  recipe('primitive', 'cone', 'cone({radius}, {top}, {height})', {
    radius: '0.5',
    top: '0',
    height: '1',
  }),
  recipe('primitive', 'sphere', 'sphere({radius})', {radius: '0.5'}),
  recipe('primitive', 'icosphere', 'icosphere({radius}, subdiv={levels})', {
    radius: '0.5',
    levels: '1',
  }),
  recipe('primitive', 'torus', 'torus({radius}, {tube})', {
    radius: '0.5',
    tube: '0.1',
  }),
  recipe('primitive', 'pipe', 'pipe({outer}, {inner}, {height})', {
    outer: '0.5',
    inner: '0.4',
    height: '1',
  }),
  recipe(
    'primitive',
    'gear',
    'gear({teeth}, module={module}, h={height}, bore={bore})',
    {teeth: '16', module: '0.05', height: '0.1', bore: '0.1'},
  ),
  recipe('primitive', 'thread', 'thread({inner}, {outer}, {pitch}, {turns})', {
    inner: '0.4',
    outer: '0.5',
    pitch: '0.2',
    turns: '3',
  }),
  recipe(
    'primitive',
    'text3d',
    'text3d({text}, height={height}, depth={depth})',
    {text: '"TEXT"', height: '0.5', depth: '0.1'},
  ),
  recipe(
    'profile',
    'extrude2d',
    'extrude2d({profile}, 0, {height}, holes={holes})',
    {
      profile: '[(-1,-1),(1,-1),(1,1),(-1,1)]',
      height: '0.5',
      holes: '[[(-0.3,-0.3),(-0.3,0.3),(0.3,0.3),(0.3,-0.3)]]',
    },
  ),
  recipe('profile', 'loft', 'loft({sections}, segs={segments})', {
    sections:
      '[(0,[(-1,-1),(1,-1),(1,1),(-1,1)]),(1,[(0,-0.5),(0.5,0.5),(-0.5,0.5)])]',
    segments: '24',
  }),
  recipe(
    'profile',
    'sweep',
    'sweep({profile}, {path}, twist={angle}, scale_end={scaleEnd}, closed={closed})',
    {
      profile: '[(-0.1,-0.1),(0.1,-0.1),(0.1,0.1),(-0.1,0.1)]',
      path: '[(0,0,0),(0,0,1),(0.5,0,2)]',
      angle: '45',
      scaleEnd: '1',
      closed: 'false',
    },
  ),
  recipe(
    'modify',
    'bisect',
    'base | bisect(normal={normal}, offset={offset}, clear_inner={clear})',
    {normal: '(0,0,1)', offset: '0.5', clear: 'false'},
  ),
  recipe(
    'modify',
    'subsurf',
    'base | subsurf(levels={levels}, crease={crease})',
    {levels: '1', crease: 'false'},
  ),
  recipe('modify', 'solidify', 'base | solidify({thickness})', {
    thickness: '0.1',
  }),
  ...['bend', 'twist', 'taper'].map((name) =>
    recipe(
      'deform',
      name,
      `base | deform("${name}", axis=z, ${
        name === 'taper' ? 'factor' : 'angle'
      }={amount}, subdivs={segments})`,
      {amount: name === 'taper' ? '0.5' : '45', segments: '8'},
    ),
  ),
  recipe('deform', 'curve', 'base | deform("curve", axis=z, path={path})', {
    path: '[(0,0,0),(0,0,1),(1,0,2)]',
  }),
  recipe('deform', 'lattice', 'base | deform("lattice", corners={corners})', {
    corners:
      '[(-1,-1,-1),(1,-1,-1),(-1,1,-1),(1,1,-1),(-1,-1,1),(1,-1,1),(-1,1,1),(1,1,1)]',
  }),
  recipe('surface', 'decimate', 'base | decimate(ratio={ratio})', {
    ratio: '0.5',
  }),
  recipe('surface', 'remesh', 'base | remesh(voxel_size={size})', {
    size: '0.05',
  }),
  recipe('surface', 'unwrap', 'base | unwrap(angle={angle}, margin={margin})', {
    angle: '45',
    margin: '0.01',
  }),
  recipe('surface', 'smooth', 'base | smooth({angle}, weighted={weighted})', {
    angle: '35',
    weighted: 'true',
  }),
  recipe('surface', 'flat', 'base | flat()'),
  recipe(
    'selection',
    'bevel',
    'base | bevel({edges}, {width}, segs={segments})',
    {edges: '"top_rim"', width: '0.05', segments: '1'},
  ),
  recipe('selection', 'extrude', 'base | extrude({faces}, {depth})', {
    faces: '"top"',
    depth: '0.1',
  }),
  recipe(
    'selection',
    'inset',
    'base | inset({faces}, {amount}, depth={depth})',
    {faces: '"top"', amount: '0.1', depth: '0'},
  ),
  recipe('surface', 'mat', 'base | mat({name}, color={color}, faces={faces})', {
    name: '"material"',
    color: '(0.5,0.5,0.5)',
    faces: '"all"',
  }),
  recipe('surface', 'vcolor', 'base | vcolor(color={color})', {
    color: '(0.5,0.5,0.5)',
  }),
  recipe(
    'modify',
    'cut',
    'base | cut(cyl({radius}, {height}), at={positions})',
    {radius: '0.1', height: '2', positions: '[(-0.25,0,0),(0.25,0,0)]'},
  ),
]
export function recipeCode(
  recipe: Recipe,
  fields: Record<string, string>,
): string {
  return (
    'result = ' +
    recipe.template.replace(
      /\{(\w+)\}/g,
      (_, key: string) => fields[key] ?? recipe.fields[key],
    ) +
    '\n'
  )
}
// The sandboxed kernel also disables filesystem imports independently.
export function hasFileAccess(code: string): boolean {
  return /\b(?:load|load_scene|load_solid|import)\s*\(/i.test(
    code.replace(/#[^\n]*/g, ''),
  )
}

// Restore editable fields only for an exact template match. Delimiters inside
// a quoted string, vector, nested call or profile belong to that argument.
export function presetFields(code: string) {
  for (const [index, item] of recipes.entries()) {
    const chunks = ('result = ' + item.template + '\n').split(/\{(\w+)\}/)
    if (!code.startsWith(chunks[0])) continue
    const fields: Record<string, string> = {}
    let pos = chunks[0].length
    for (let k = 1; k < chunks.length; k += 2) {
      const start = pos
      let quote = '',
        depth = 0
      for (; pos < code.length; pos++) {
        const c = code[pos]
        if (quote) {
          if (c === '\\') pos++
          else if (c === quote) quote = ''
        } else if (!depth && code.startsWith(chunks[k + 1], pos)) break
        else if (c === '"' || c === "'") quote = c
        else if ('(['.includes(c)) depth++
        else if (')]'.includes(c)) depth--
        if (depth < 0 || c === '\n') break
      }
      fields[chunks[k]] = code.slice(start, pos)
      pos += chunks[k + 1].length
    }
    if (pos === code.length && recipeCode(item, fields) === code)
      return {index, fields}
  }
  return {index: -1, fields: {}}
}
