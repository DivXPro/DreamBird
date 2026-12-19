// Values are recipe expressions, so profiles and vectors remain editable.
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
      `base | deform("${name}", axis={axis}, ${
        name === 'taper' ? 'factor' : 'angle'
      }={amount}, subdivs={segments})`,
      {amount: name === 'taper' ? '0.5' : '45', segments: '8', axis: '"z"'},
    ),
  ),
  recipe(
    'deform',
    'curve',
    'base | deform("curve", axis={axis}, path={path})',
    {
      path: '[(0,0,0),(0,0,1),(1,0,2)]',
      axis: '"z"',
    },
  ),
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
// Old documents rely on Pipe's per-primitive segment defaults. Emit the
// optional argument only for explicitly tessellated primitives.
export const segmentedPrimitives = ['cyl', 'cone', 'sphere', 'torus', 'pipe']
function templateFor(item: Recipe, segments: boolean) {
  return segments && segmentedPrimitives.includes(item.name)
    ? item.template.slice(0, -1) + ', segs={segments})'
    : item.template
}
export function recipeCode(
  recipe: Recipe,
  fields: Record<string, string>,
): string {
  return (
    'result = ' +
    templateFor(recipe, fields.segments !== undefined).replace(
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

// The WASM kernel parses and evaluates recipe programs. Reject obviously
// unbounded input early so the synchronous authority path stays bounded.
export function validRecipeCode(code: string): boolean {
  if (
    typeof code !== 'string' ||
    !code.trim() ||
    code.length > 8192 ||
    code.includes('\0') ||
    hasFileAccess(code)
  )
    return false
  const statements = code
    .replace(/#[^\n]*/g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (statements.length === 0 || statements.length > 32) return false
  if (!/(?:^|[;\n])\s*result\s*=/.test(statements.join('\n'))) return false
  const tokens = (code.match(/[|(]/g)?.length ?? 0) + 1
  if (tokens > 64) return false
  return !/[`;]|=>|<\/?script|\$\{/.test(code)
}

// Restore editable fields only for an exact template match. Delimiters inside
// a quoted string, vector, nested call or profile belong to that argument.
export function presetFields(code: string) {
  for (const [index, item] of recipes.entries()) {
    const template = templateFor(item, code.includes(', segs='))
    const chunks = ('result = ' + template + '\n').split(/\{(\w+)\}/)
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
    if (pos === code.length && recipeCode(item, fields) === code) {
      if (fields.axis && /^[xyz]$/.test(fields.axis))
        fields.axis = JSON.stringify(fields.axis)
      try {
        operationFromFields(index, fields)
        return {index, fields}
      } catch {
        // Keep expressions editable in the script editor.
        continue
      }
    }
  }
  return {index: -1, fields: {}}
}

export type OperationValue = number | boolean | string | OperationValue[]
export type Operation = {
  kind: 'operation'
  op: string
  params: Record<string, OperationValue>
}

// Parse literal values only. Parenthesized tuples are accepted for compatibility
// with existing preset fields; no identifiers, calls or operators are evaluated.
export function parseOperationValue(source: string): OperationValue {
  let json = '',
    quoted = false,
    escaped = false
  for (const c of source) {
    if (quoted) {
      json += c
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') quoted = false
    } else if (c === '"') {
      quoted = true
      json += c
    } else if (c === '(') json += '['
    else if (c === ')') json += ']'
    else json += c
  }
  return JSON.parse(json) as OperationValue
}
const number = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 10000
const vector = (v: unknown, n: number): boolean =>
  Array.isArray(v) && v.length === n && v.every(number)
const points = (v: unknown, n: number, min = 2): boolean =>
  Array.isArray(v) &&
  v.length >= min &&
  v.length <= 128 &&
  v.every((p) => vector(p, n))
const faceSelectors = [
  'top',
  'bottom',
  'front',
  'back',
  'left',
  'right',
  'sides',
  'all',
]
const edgeSelectors = [
  'vertical',
  'horizontal',
  'top_rim',
  'bottom_rim',
  'outer_rim',
  'sharp',
  'boundary',
  'all',
]
function validParameter(
  op: string,
  key: string,
  value: unknown,
  sample: OperationValue,
): boolean {
  if (key === 'axis')
    return typeof value === 'string' && ['x', 'y', 'z'].includes(value)
  if (key === 'crease' && op === 'subsurf')
    return (
      typeof value === 'boolean' ||
      (number(value) && value >= 0 && value <= 180)
    )
  if (key === 'faces')
    return typeof value === 'string' && faceSelectors.includes(value)
  if (key === 'edges')
    return (
      typeof value === 'string' &&
      (edgeSelectors.includes(value) ||
        /^sharp:(?:\d{1,3})(?:\.\d+)?$/.test(value))
    )
  if (key === 'text' || key === 'name')
    return (
      typeof value === 'string' &&
      value.length <= 128 &&
      !/[\x00-\x1f]/.test(value)
    )
  if (key === 'profile') return points(value, 2, 3)
  if (key === 'holes')
    return (
      Array.isArray(value) &&
      value.length <= 32 &&
      value.every((p) => points(p, 2, 3))
    )
  if (key === 'path') return points(value, 3)
  if (key === 'positions') return points(value, 3, 1)
  if (key === 'normal' || key === 'color')
    return (
      vector(value, 3) &&
      (key !== 'normal' || (value as number[]).some((x) => x !== 0)) &&
      (key !== 'color' || (value as number[]).every((x) => x >= 0 && x <= 1))
    )
  if (key === 'corners')
    return (
      Array.isArray(value) &&
      value.length === 8 &&
      value.every((p) => vector(p, 3))
    )
  if (key === 'sections')
    return (
      Array.isArray(value) &&
      value.length >= 2 &&
      value.length <= 64 &&
      value.every(
        (p) =>
          Array.isArray(p) &&
          p.length === 2 &&
          number(p[0]) &&
          points(p[1], 2, 3),
      )
    )
  if (typeof sample === 'boolean') return typeof value === 'boolean'
  if (typeof sample !== 'number' || !number(value)) return false
  if (['segments', 'levels', 'teeth', 'turns'].includes(key))
    return (
      Number.isInteger(value) &&
      value >= (key === 'levels' ? 0 : 1) &&
      value <= 128
    )
  if (
    [
      'radius',
      'height',
      'tube',
      'outer',
      'inner',
      'module',
      'pitch',
      'thickness',
      'width',
      'size',
      'scaleEnd',
    ].includes(key)
  )
    return value > 0
  if (['top', 'bore', 'margin'].includes(key)) return value >= 0
  if (key === 'ratio') return value > 0 && value <= 1
  return true
}
export function operationFromFields(
  index: number,
  fields: Record<string, string>,
): Operation {
  const item = recipes[index]
  if (!item) throw new Error('Unknown operation')
  const params: Record<string, OperationValue> = {}
  for (const key of Object.keys(item.fields))
    params[key] = parseOperationValue(fields[key])
  if (segmentedPrimitives.includes(item.name) && fields.segments !== undefined)
    params.segments = parseOperationValue(fields.segments)
  const result: Operation = {kind: 'operation', op: item.name, params}
  if (!validOperation(result)) throw new Error('Invalid operation parameters')
  return result
}
export function validOperation(value: Operation): boolean {
  if (!value || value.kind !== 'operation' || typeof value.op !== 'string')
    return false
  const item = recipes.find((r) => r.name === value.op)
  if (
    !item ||
    !value.params ||
    typeof value.params !== 'object' ||
    Array.isArray(value.params)
  )
    return false
  const keys: string[] = Object.keys(item.fields)
  if (
    segmentedPrimitives.includes(value.op) &&
    value.params.segments !== undefined
  ) {
    if (
      typeof value.params.segments !== 'number' ||
      !Number.isInteger(value.params.segments) ||
      value.params.segments < 3 ||
      value.params.segments > 128
    )
      return false
    keys.push('segments')
  }
  if (Object.keys(value.params).length !== keys.length) return false
  try {
    return keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(value.params, key) &&
        validParameter(
          value.op,
          key,
          value.params[key],
          parseOperationValue(item.fields[key] ?? '32'),
        ),
    )
  } catch {
    return false
  }
}
export function operationCode(effect: Operation): string {
  if (!validOperation(effect)) throw new Error('Invalid operation parameters')
  const item = recipes.find((r) => r.name === effect.op)!
  const fields: Record<string, string> = {}
  for (const [key, value] of Object.entries(effect.params))
    fields[key] = key === 'axis' ? String(value) : JSON.stringify(value)
  return recipeCode(item, fields)
}
