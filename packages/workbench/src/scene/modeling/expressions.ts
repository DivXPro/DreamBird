import type {Dimensions, Shape} from './document'

export type ParamBinding = {id: string; field: string; expression: string}
export class BindingError extends Error {
  constructor(
    readonly id: string,
    readonly field: string,
    reason: string,
  ) {
    super(`${id}.${field}: ${reason}`)
  }
}

const openingFields = ['width', 'height', 'centerX', 'bottom'] as const

// Compile to postfix before following references, so nested parentheses in
// separate formulas never multiply the depth of the dependency traversal.
function parse({id, field, expression}: ParamBinding) {
  if (typeof expression !== 'string' || expression.length > 128)
    throw new BindingError(id, field, 'expected up to 128 characters')
  const program: (number | string)[] = []
  let pos = 0
  function peek() {
    while (/\s/.test(expression.charAt(pos))) pos++
    return expression.charAt(pos)
  }
  function atom(): void {
    const token = peek()
    if (token === '(') {
      pos++
      sum()
      if (peek() !== ')')
        throw new BindingError(id, field, `missing ) at ${pos}`)
      pos++
    } else if (token === '+' || token === '-') {
      pos++
      atom()
      if (token === '-') program.push('negative')
    } else {
      const match = /^(?:[a-zA-Z]\w*\.[a-zA-Z]\w*|\d+(?:\.\d+)?|\.\d+)/.exec(
        expression.slice(pos),
      )
      if (!match) throw new BindingError(id, field, `expected value at ${pos}`)
      pos += match[0].length
      program.push(/^[a-zA-Z]/.test(match[0]) ? match[0] : Number(match[0]))
    }
  }
  function product() {
    atom()
    while (peek() === '*' || peek() === '/') {
      const op = expression[pos++]
      atom()
      program.push(op)
    }
  }
  function sum() {
    product()
    while (peek() === '+' || peek() === '-') {
      const op = expression[pos++]
      product()
      program.push(op)
    }
  }
  sum()
  if (peek()) throw new BindingError(id, field, `unexpected token at ${pos}`)
  return program
}

export function bindingReferences(binding: ParamBinding): string[] {
  return parse(binding).filter(
    (token): token is string =>
      typeof token === 'string' && token.includes('.'),
  )
}

// The only available names are numeric parameters of this document. Never
// interpret a user-provided name as a property path or execute user code.
// On load the animated dimensions are unavailable. Validate the dependency
// graph then, and check numeric results when the current frame is known.
export function evaluateBindings(shape: Shape, size?: Dimensions): Shape {
  const bindings = shape.bindings
  if (bindings === undefined) return shape
  if (shape.kind !== 'box')
    throw new BindingError(shape.kind, 'bindings', 'expected a box')
  if (!Array.isArray(bindings) || !bindings.length || bindings.length > 64)
    throw new BindingError('box', 'bindings', 'expected 1 to 64 bindings')
  const values = new Map<string, number>()
  for (const cut of shape.openings ?? [])
    for (const field of openingFields)
      values.set(`${cut.id}.${field}`, cut[field])
  if (shape.bevel !== undefined) values.set('bevel.width', shape.bevel)
  const programs = new Map<
    string,
    {binding: ParamBinding; code: ReturnType<typeof parse>}
  >()
  for (const binding of bindings) {
    if (
      !binding ||
      typeof binding.id !== 'string' ||
      typeof binding.field !== 'string' ||
      Object.keys(binding).length !== 3
    )
      throw new BindingError('box', 'bindings', 'invalid binding')
    const {id, field} = binding
    const name = `${id}.${field}`
    if (!values.has(name)) throw new BindingError(id, field, 'unknown target')
    if (programs.has(name))
      throw new BindingError(id, field, 'duplicate target')
    programs.set(name, {binding, code: parse(binding)})
  }
  for (const field of ['width', 'height', 'depth'] as const)
    values.set(`box.${field}`, size?.[field] ?? NaN)

  const path: string[] = []
  function resolve(name: string): number {
    const program = programs.get(name)
    if (!program) return values.get(name)!
    const {
      binding: {id, field},
      code,
    } = program
    if (path.includes(name))
      throw new BindingError(
        id,
        field,
        `cyclic reference: ${[...path, name].join(' -> ')}`,
      )
    path.push(name)
    const stack: number[] = []
    for (const token of code) {
      if (typeof token === 'number') stack.push(token)
      else if (token === 'negative') stack.push(-stack.pop()!)
      else if (token.length === 1) {
        const b = stack.pop()!,
          a = stack.pop()!
        if (token === '/' && b === 0)
          throw new BindingError(id, field, 'division by zero')
        stack.push(
          token === '+'
            ? a + b
            : token === '-'
              ? a - b
              : token === '*'
                ? a * b
                : a / b,
        )
      } else {
        if (!values.has(token))
          throw new BindingError(id, field, `unknown parameter ${token}`)
        stack.push(resolve(token))
      }
      if (size && !Number.isFinite(stack.at(-1)))
        throw new BindingError(id, field, 'non-finite result')
    }
    path.pop()
    const result = stack[0]
    if (
      (size || !Number.isNaN(result)) &&
      (Math.abs(result) > 10000 ||
        (field !== 'centerX' &&
          result < 0.001 &&
          !(field === 'bottom' && result === 0)))
    )
      throw new BindingError(id, field, 'result out of range')
    values.set(name, result)
    programs.delete(name)
    return result
  }
  for (const name of programs.keys()) resolve(name)
  if (!size) return shape
  const next = {...shape}
  if (shape.bevel !== undefined) next.bevel = values.get('bevel.width')!
  if (shape.openings)
    next.openings = shape.openings.map((cut) => {
      const updated = {...cut}
      for (const field of openingFields)
        updated[field] = values.get(`${cut.id}.${field}`)!
      return updated
    })
  return next
}
