import type {EditBus} from '../collaboration/editBus'
import {sharedCapabilities, validateEdit} from '../collaboration/domainPipe'
import type {SharedEdit, SharedResult} from '../collaboration/shared'

export type EditCommand = {
  uid: string
  operation: keyof typeof sharedCapabilities
  upload?: Uint8Array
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
  return upload === undefined ? edit : {...edit, upload}
}

export function createAgentEditApi(bus: EditBus) {
  async function dispatch(
    method: 'preview' | 'submit',
    commands: readonly EditCommand[],
    base: number,
  ): Promise<SharedResult> {
    let edits: SharedEdit[]
    try {
      if (!Array.isArray(commands) || !commands.length || commands.length > 64)
        throw new Error('Expected 1 to 64 edits')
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
  return {
    preview: (commands: readonly EditCommand[], base: number) =>
      dispatch('preview', commands, base),
    submit: (commands: readonly EditCommand[], base: number) =>
      dispatch('submit', commands, base),
    pipe: (edit: SharedEdit, base: number) => bus.submit([edit], base),
    undo: () => bus.undo(),
    redo: () => bus.redo(),
  }
}
