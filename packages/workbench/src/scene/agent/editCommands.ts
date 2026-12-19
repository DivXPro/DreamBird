import {parseScenePipe} from './pipe/parser'
import {delegatedAdvanced} from './delegatedAdvanced'
import {AgentApiError} from './errors'
import {requireKnownFields} from './validation'
import {describeEdits} from '../collaboration/editCapabilities'
import type {
  EditBus,
  LocalEditBus,
  TransactionBus,
} from '../collaboration/editBus'
import {
  identifier,
  sharedCapabilities,
  validateEdit,
} from '../collaboration/domainPipe'
import {maxTransactionEdits} from '../collaboration/transactionLimits'
import type {SharedEdit, SharedResult} from '../collaboration/shared'

export type EditCommand = {
  uid: string
  operation: keyof typeof sharedCapabilities
  upload?: Uint8Array
  blobId?: string
  args: readonly unknown[]
  options?: Readonly<Record<string, unknown>>
}

function literal(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(literal).join(', ') + ']'
  if (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return JSON.stringify(value)
  throw new Error('Invalid edit argument')
}

export function bindEdit(
  uid: string,
  {
    operation,
    upload,
    blobId,
    args,
    options,
  }: Omit<EditCommand, 'uid' | 'operation'> & {
    operation: string
  },
): SharedEdit {
  if (
    typeof operation !== 'string' ||
    !Object.hasOwn(sharedCapabilities, operation)
  )
    throw new Error('Unknown edit operation')
  const values = args.map(literal)
  for (const [key, value] of Object.entries(options ?? {})) {
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(key))
      throw new Error('Invalid edit option')
    values.push(key + '=' + literal(value))
  }
  const prefix = operation === 'mesh' ? 'target = ' : 'target | '
  const edit = {uid, source: prefix + operation + '(' + values.join(', ') + ')'}
  validateEdit(edit)
  return {
    ...edit,
    ...(upload === undefined ? {} : {upload}),
    ...(blobId === undefined ? {} : {blobId}),
  }
}

// Only standalone Studio objects accept generic property patches. Registered
// resources keep their specific validators, axis ownership and lease scopes.
export function patchCommands(
  uid: string,
  props: Readonly<Record<string, unknown>>,
): EditCommand[] {
  if (!uid.startsWith('property:')) return transformCommands(uid, props)
  const commands: EditCommand[] = []
  function visit(path: string[], value: unknown) {
    if (path.length > 16 || commands.length >= maxTransactionEdits)
      throw new Error('Property patch too large')
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const data = value as Record<string, unknown>
      const keys = Object.keys(data)
      const rgba =
        keys.length === 4 &&
        ['r', 'g', 'b', 'a'].every((key) => Object.hasOwn(data, key))
      const asset =
        (data.type === 'image' || data.type === 'file') &&
        keys.every((key) => key === 'type' || key === 'id')
      if (path.length && rgba) value = [data.r, data.g, data.b, data.a]
      else if (path.length && asset) value = data.id ?? ''
      else {
        if (!keys.length) throw new Error('Empty property patch')
        for (const key of keys) {
          if (!identifier(key) || key.includes('.'))
            throw new Error('Invalid property name')
          visit([...path, key], data[key])
        }
        return
      }
    }
    if (
      !path.length ||
      !(
        typeof value === 'boolean' ||
        typeof value === 'string' ||
        Number.isFinite(value) ||
        (Array.isArray(value) &&
          value.length === 4 &&
          value.every(Number.isFinite))
      )
    )
      throw new Error('Invalid property value')
    commands.push({
      uid,
      operation: 'property',
      args: ['set', path.join('.'), value],
    })
  }
  visit([], props)
  return commands
}

// The legacy object API writes XYZ rotations in radians. Omitted axes
// stay untouched at the authority, including sparse inherited defaults.
export function transformCommands(
  uid: string,
  props: Readonly<Record<string, unknown>>,
): EditCommand[] {
  if (!props || typeof props !== 'object' || !Object.keys(props).length)
    throw new Error('Expected a nonempty transform patch')
  return Object.entries(props).map(([field, value]) => {
    if (field !== 'position' && field !== 'rotation' && field !== 'scale')
      throw new Error('Use the domain command for ' + field)
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !Object.keys(value).length ||
      Object.keys(value).some((key) => !['x', 'y', 'z'].includes(key))
    )
      throw new Error('Expected XYZ components')
    const axes = ['x', 'y', 'z'].filter((axis) => Object.hasOwn(value, axis))
    const args = axes.map((axis) => {
      const component = (value as Record<string, unknown>)[axis]
      if (typeof component !== 'number' || !Number.isFinite(component))
        throw new Error('Expected a finite component')
      return field === 'rotation' ? (component * 180) / Math.PI : component
    })
    return {
      uid,
      operation: field === 'rotation' ? 'rotate' : field,
      args,
      ...(axes.length < 3 ? {options: {axes: axes.join('')}} : {}),
    }
  })
}

export type EditScript = {
  script: string
  bindings: Readonly<Record<string, string>>
}

// Bind every alias explicitly. Never resolve a display name or fall back to
// the active selection, v1 commands, or a privileged browser session.
export function scriptCommands({script, bindings}: EditScript): EditCommand[] {
  if (
    typeof script !== 'string' ||
    !bindings ||
    typeof bindings !== 'object' ||
    Array.isArray(bindings)
  )
    throw new Error('Expected a Scene Pipe script and target bindings')
  const calls = parseScenePipe(script)
  if (calls.length > 64) throw new Error('Expected 1 to 64 edits')
  return calls.map(({text, target, binding, args, options}) => {
    const alias = text === 'mesh' ? binding : target
    if (
      !alias ||
      !Object.hasOwn(bindings, alias) ||
      typeof bindings[alias] !== 'string'
    )
      throw new Error('Expected an explicitly bound edit target')
    if (!Object.hasOwn(sharedCapabilities, text))
      throw new Error('Unknown edit operation')
    return {
      uid: bindings[alias],
      operation: text as EditCommand['operation'],
      args,
      options: Object.fromEntries(options),
    }
  })
}

export function createAgentEditApi(
  bus: EditBus &
    Partial<TransactionBus> &
    Partial<Pick<LocalEditBus, 'localCapabilities'>>,
  options?: {trustedLocal?: boolean},
) {
  async function dispatch(
    method: 'preview' | 'begin' | 'submit',
    commands: readonly EditCommand[],
    base: number,
  ): Promise<SharedResult> {
    let edits: SharedEdit[]
    try {
      if (
        !Array.isArray(commands) ||
        !commands.length ||
        commands.length > maxTransactionEdits
      )
        throw new Error(`Expected 1 to ${maxTransactionEdits} edits`)
      edits = commands.map((command) => bindEdit(command.uid, command))
    } catch (error) {
      return {
        ok: false,
        code: 'INVALID',
        message: error instanceof Error ? error.message : 'Invalid edit',
        nextAction: 'Check command arguments and target capabilities.',
      }
    }
    return bus[method](edits, base)
  }
  async function runScript(
    method: 'preview' | 'submit',
    input: EditScript,
    base: number,
  ): Promise<SharedResult> {
    let commands: EditCommand[]
    try {
      commands = scriptCommands(input)
    } catch (error) {
      return {
        ok: false,
        code: 'INVALID',
        message: error instanceof Error ? error.message : 'Invalid script',
      }
    }
    return dispatch(method, commands, base)
  }
  const unavailable = async (): Promise<SharedResult> => ({
    ok: false,
    code: 'DISABLED',
    message: 'This adapter does not support recovery.',
  })
  // Snapshot queries are only available when the caller explicitly owns this
  // local bus. Remote buses must use the delegated facade's scope checks.
  const advanced =
    options?.trustedLocal && bus.localCapabilities
      ? delegatedAdvanced(
          {
            inspect: async () => ({ok: true}),
            view: () => ({
              status: {
                access: {
                  ...bus.localCapabilities!(),
                  grant: {operations: ['*'], resources: ['*']},
                },
              },
            }),
          },
          (input, fields = {}) => {
            requireKnownFields(input, {expectedRevision: true, ...fields})
            const snapshot = bus.snapshot()
            if (!snapshot)
              throw new AgentApiError('INVALID_STATE', 'Missing scene snapshot')
            if (
              !Number.isSafeInteger(input.expectedRevision) ||
              input.expectedRevision < 0
            )
              throw new AgentApiError('INVALID_ARGUMENT', 'Invalid revision')
            if (snapshot.revision !== input.expectedRevision)
              throw new AgentApiError(
                'REVISION_CONFLICT',
                'Scene revision changed',
              )
            return snapshot
          },
          (commands, revision) => dispatch('submit', commands, revision),
          (result) => {
            if (!result.ok)
              throw new AgentApiError(
                result.code === 'CONFLICT'
                  ? 'REVISION_CONFLICT'
                  : result.code === 'DENIED'
                    ? 'FORBIDDEN'
                    : 'INVALID_ARGUMENT',
                result.message,
              )
            if (!result.receipt)
              throw new AgentApiError('INVALID_STATE', 'Missing edit receipt')
            return {revision: result.receipt.revision, receipt: result.receipt}
          },
        )
      : undefined
  return {
    advanced,
    describeEdits: () => bus.describeEdits?.() ?? describeEdits(),
    preflight: (commands: readonly EditCommand[], base: number) =>
      dispatch('preview', commands, base),
    begin: (commands: readonly EditCommand[], base: number) =>
      dispatch('begin', commands, base),
    commit: () => bus.commit(),
    cancel: () => bus.cancel(),
    receipt: (requestId: string) => bus.receipt?.(requestId) ?? unavailable(),
    retry: () => bus.retry?.() ?? unavailable(),
    recover: () => bus.recover?.() ?? unavailable(),
    preview: (commands: readonly EditCommand[], base: number) =>
      dispatch('preview', commands, base),
    submit: (commands: readonly EditCommand[], base: number) =>
      dispatch('submit', commands, base),
    async patch(
      uid: string,
      props: Readonly<Record<string, unknown>>,
      base: number,
    ): Promise<SharedResult> {
      let commands: EditCommand[]
      try {
        commands = patchCommands(uid, props)
      } catch (error) {
        return {
          ok: false,
          code: 'INVALID',
          message: error instanceof Error ? error.message : 'Invalid patch',
        }
      }
      return dispatch('submit', commands, base)
    },
    preflightScript: (input: EditScript, base: number) =>
      runScript('preview', input, base),
    submitScript: (input: EditScript, base: number) =>
      runScript('submit', input, base),
    pipe: (edit: SharedEdit, base: number) => bus.submit([edit], base),
    undo: () => bus.undo(),
    redo: () => bus.redo(),
  }
}
