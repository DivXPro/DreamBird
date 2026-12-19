import {
  ensure,
  identifier,
  transformProperties,
  validSequenceValue,
} from './domainPipe'

export type RuntimeManifest = {
  id: string
  version: string
  mode: 'deterministic' | 'authoritative' | 'visual-only'
  inputs: Record<string, {min: number; max: number; default: number}>
  property: string
  reads: string[]
  writes: string[]
}
export type RuntimeGrant = {
  reads: string[]
  writes: string[]
  targets?: string[]
}
export type RuntimeProgram = readonly (
  | number
  | 'time'
  | 'base'
  | 'random'
  | 'sin'
  | 'cos'
  | '+'
  | '-'
  | '*'
  | `input:${string}`
)[]
export type RuntimeHostRequest = Readonly<{
  target: string
  property: string
  inputs: Readonly<Record<string, number>>
  seed: number
  times: readonly number[]
  base?: number
}>
type Adapter = (request: RuntimeHostRequest) => readonly number[]
type Implementation = {
  manifest: RuntimeManifest
  grant: RuntimeGrant
  run: Adapter
}

export function runtimeId(id: unknown): id is string {
  return identifier(id) && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(id)
}
export function runtimeVersion(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(v)
  )
}
export function exact(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  ensure(
    !!value &&
      typeof value === 'object' &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key)),
    'Invalid runtime fields',
  )
}
export function scalar(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e9
}
export function validOutput(property: string, value: unknown): value is number {
  return scalar(value) && validSequenceValue('transform_key', property, value)
}
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

// Compile only numeric stack instructions. No loops, property traversal,
// arbitrary function calls, module loading, or ambient clock/network access.
function compile(program: RuntimeProgram, manifest: RuntimeManifest): Adapter {
  ensure(
    Array.isArray(program) && program.length > 0 && program.length <= 128,
    'Invalid runtime instruction budget',
  )
  const code = Array.from(program)
  let depth = 0
  for (const op of code) {
    if (
      scalar(op) ||
      op === 'time' ||
      op === 'random' ||
      (op === 'base' && manifest.reads.includes('transform')) ||
      (typeof op === 'string' &&
        op.startsWith('input:') &&
        Object.hasOwn(manifest.inputs, op.slice(6)))
    )
      depth++
    else if (op === 'sin' || op === 'cos')
      ensure(depth >= 1, 'Invalid runtime operand')
    else {
      ensure(
        depth >= 2 && (op === '+' || op === '-' || op === '*'),
        'Invalid runtime instruction',
      )
      depth--
    }
  }
  ensure(depth === 1, 'Expected one runtime output')
  return ({inputs, base, times, seed}) => {
    let random =
      manifest.mode === 'authoritative'
        ? Math.floor(Math.random() * 2 ** 32)
        : seed
    return times.map((time) => {
      const stack: number[] = []
      for (const op of code) {
        if (typeof op === 'number') stack.push(op)
        else if (op === 'time') stack.push(time)
        else if (op === 'base') stack.push(base!)
        else if (op === 'random') {
          random = (Math.imul(random, 1664525) + 1013904223) >>> 0
          stack.push(random / 2 ** 32)
        } else if (op === 'sin' || op === 'cos')
          stack.push((op === 'sin' ? Math.sin : Math.cos)(stack.pop()!))
        else if (op.startsWith('input:')) stack.push(inputs[op.slice(6)])
        else {
          const b = stack.pop()!,
            a = stack.pop()!
          stack.push(op === '+' ? a + b : op === '-' ? a - b : a * b)
        }
        ensure(
          Number.isFinite(stack[stack.length - 1]),
          'Runtime arithmetic overflow',
        )
      }
      return stack[0]
    })
  }
}

export class RuntimeRegistry {
  private readonly extensions = new Map<string, Implementation>()
  register(
    manifest: RuntimeManifest,
    program: RuntimeProgram,
    grant: RuntimeGrant,
  ) {
    const spec = clone(manifest)
    this.install(spec, compile(program, spec), clone(grant))
  }
  /** Trusted authority code only. Foreign programs must use register().
   * Adapters synchronously return data from the host (e.g. cached physics results). */
  registerHost(
    manifest: RuntimeManifest,
    adapter: Adapter,
    grant: RuntimeGrant,
  ) {
    const spec = clone(manifest)
    ensure(
      spec.mode === 'authoritative' && typeof adapter === 'function',
      'Host adapters require authoritative recording',
    )
    this.install(spec, adapter, clone(grant))
  }
  private install(
    manifest: RuntimeManifest,
    run: Adapter,
    grant: RuntimeGrant,
  ) {
    exact(manifest, [
      'id',
      'version',
      'mode',
      'property',
      'inputs',
      'reads',
      'writes',
    ])
    const {id, version, mode, property, inputs, reads, writes} = manifest
    ensure(
      runtimeId(id) && runtimeVersion(version) && !this.has(id, version),
      'Invalid or duplicate runtime version',
    )
    ensure(
      ['deterministic', 'authoritative', 'visual-only'].includes(mode) &&
        transformProperties.includes(property),
      'Invalid runtime mode or property',
    )
    const output = mode === 'visual-only' ? 'visual' : 'transform'
    ensure(
      Array.isArray(reads) &&
        reads.length <= 1 &&
        reads.every((r) => r === 'transform') &&
        Array.isArray(writes) &&
        writes.length === 1 &&
        writes[0] === output,
      'Invalid runtime declarations',
    )
    ensure(
      Array.isArray(grant.reads) &&
        Array.isArray(grant.writes) &&
        reads.every((r) => grant.reads.includes(r)) &&
        grant.writes.includes(output) &&
        (grant.targets === undefined ||
          (Array.isArray(grant.targets) && grant.targets.every(identifier))),
      'Insufficient runtime permissions',
    )
    exact(inputs, Object.keys(inputs))
    ensure(Object.keys(inputs).length <= 32, 'Runtime input budget exceeded')
    for (const [key, range] of Object.entries(inputs)) {
      exact(range, ['min', 'max', 'default'])
      ensure(
        runtimeId(key) &&
          scalar(range.min) &&
          scalar(range.max) &&
          scalar(range.default) &&
          range.min <= range.default &&
          range.default <= range.max,
        'Invalid runtime input schema',
      )
    }
    this.extensions.set(id + '@' + version, {manifest, grant, run})
  }
  has(id: string, version: string) {
    return this.extensions.has(id + '@' + version)
  }
  unregister(id: string, version: string) {
    return this.extensions.delete(id + '@' + version)
  }
  catalog(): RuntimeManifest[] {
    return Array.from(this.extensions.values(), (e) => clone(e.manifest))
  }
  resolve(
    id: string,
    version: string,
    target: string,
    inputs: Record<string, number>,
  ) {
    ensure(
      runtimeId(id) && runtimeVersion(version) && identifier(target),
      'Invalid runtime identity',
    )
    const implementation = this.extensions.get(id + '@' + version)
    ensure(implementation, 'Missing runtime extension version')
    const {manifest, grant, run} = implementation
    ensure(
      !grant.targets || grant.targets.includes(target),
      'Runtime target denied',
    )
    exact(inputs, Object.keys(manifest.inputs))
    for (const [key, {min, max}] of Object.entries(manifest.inputs)) {
      const value = inputs[key]
      ensure(
        scalar(value) && value >= min && value <= max,
        'Invalid runtime input',
      )
    }
    const registry = this.extensions
    const parameters = Object.freeze({...inputs})
    return {
      manifest: clone(manifest),
      evaluate(times: number[], seed: number, base: number) {
        ensure(
          registry.get(id + '@' + version) === implementation,
          'Runtime version was removed',
        )
        ensure(
          times.length >= 2 &&
            times.length <= 601 &&
            times.every(
              (t, i) => scalar(t) && t >= 0 && (!i || t > times[i - 1]),
            ) &&
            Number.isInteger(seed) &&
            seed >= 0 &&
            seed <= 0xffffffff &&
            (!manifest.reads.length || validOutput(manifest.property, base)),
          'Invalid runtime evaluation request',
        )
        const output = run(
          Object.freeze({
            times: Object.freeze([...times]),
            seed,
            target,
            property: manifest.property,
            inputs: parameters,
            ...(manifest.reads.length ? {base} : {}),
          }),
        )
        ensure(
          Array.isArray(output) &&
            output.length === times.length &&
            Object.keys(output).length === times.length,
          'Invalid runtime sample count',
        )
        return times.map((time, i) => {
          const field = Object.getOwnPropertyDescriptor(output, i)
          ensure(
            field &&
              'value' in field &&
              validOutput(manifest.property, field.value),
            'Invalid runtime sample',
          )
          return {time, value: field.value as number}
        })
      },
    }
  }
}

export function createRuntimeRegistry() {
  const registry = new RuntimeRegistry()
  for (const [id, property, mode] of [
    ['wind', 'position.x', 'deterministic'],
    ['gust', 'rotation.y', 'authoritative'],
    ['sway', 'rotation.z', 'visual-only'],
  ] as const) {
    const resources = {
      reads: ['transform'],
      writes: [mode === 'visual-only' ? 'visual' : 'transform'],
    }
    const wave: RuntimeProgram =
      mode === 'authoritative'
        ? [
            'random',
            2,
            '*',
            1,
            '-',
            'time',
            'input:frequency',
            '*',
            2 * Math.PI,
            '*',
            'cos',
            '*',
          ]
        : ['time', 'input:frequency', '*', 2 * Math.PI, '*', 'sin']
    registry.register(
      {
        id,
        version: '1.0.0',
        property,
        mode,
        ...resources,
        inputs: {
          amplitude: {min: 0, max: 100, default: 1},
          frequency: {min: 0, max: 60, default: 1},
        },
      },
      ['base', ...wave, 'input:amplitude', '*', '+'],
      resources,
    )
  }
  return registry
}
