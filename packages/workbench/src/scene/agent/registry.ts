/**
 * Agent 命令注册表(2026-10-17):命令的登记、按名分发和自描述。
 * `describe()` 只复制元数据与 schema,供 SKILL 和 HTTP schema 使用,
 * 不携带 validate/execute 函数(spec 第 8 节)。
 */
import {trackLegacyWrite} from './pendingWrites'
import {assertIdleScene} from './commands/context'
import {AgentApiError, asAgentApiError} from './errors'
import type {CommandContext, CommandDefinition} from './types'
import type {IProject} from '@dreamerbird/core'

const sharedProjects = new WeakSet<IProject>()

export function protectSharedProject(project: IProject) {
  sharedProjects.add(project)
}

function allowedInSharedProject({
  kind,
  stateDomain,
  name,
}: CommandDefinition<unknown, unknown>) {
  if (kind === 'query') return true
  if (stateDomain !== 'session') return false
  return (
    /^(exports|selection|sequence|ui|jobs)\./.test(name) ||
    (name.startsWith('view.') && name !== 'view.setCameraLock')
  )
}

/** 命令的可发布元数据:`describe()` 与后续 SKILL/HTTP schema 共用 */
export type CommandDescription = {
  name: string
  kind: CommandDefinition<unknown, unknown>['kind']
  stateDomain: CommandDefinition<unknown, unknown>['stateDomain']
  undoable: CommandDefinition<unknown, unknown>['undoable']
  completion?: CommandDefinition<unknown, unknown>['completion']
  cancelable?: boolean
  inputSchema: CommandDefinition<unknown, unknown>['inputSchema']
  outputSchema: CommandDefinition<unknown, unknown>['outputSchema']
  jobResultSchema?: CommandDefinition<unknown, unknown>['jobResultSchema']
  errorCodes: readonly string[]
  /** 命令是否接受 `expectedRevision` 做乐观并发控制(spec 8.7) */
  acceptsExpectedRevision: boolean
}

/** 注册表自描述快照 */
export type RegistryDescription = {
  apiVersion: 1
  commands: CommandDescription[]
}

// Shared by the JS facade, bridge and each nested Pipe dispatch. Always allow
// queries and cleanup, including cancellation of a previously accepted job.
function requiresIdleScene({
  kind,
  stateDomain,
  name,
}: CommandDefinition<unknown, unknown>) {
  return (
    kind !== 'query' &&
    (stateDomain === 'project' || stateDomain === 'session') &&
    // The v1 contract classifies selection.get as a session mutation. It only reads IDs.
    name !== 'selection.get' &&
    name !== 'jobs.cancel' &&
    name !== 'exports.releaseCaptureTask'
  )
}

export class AgentCommandRegistry {
  constructor(private readonly project?: IProject) {}

  private allowed(definition: CommandDefinition<unknown, unknown>) {
    return (
      !this.project ||
      !sharedProjects.has(this.project) ||
      allowedInSharedProject(definition)
    )
  }
  private readonly definitions = new Map<
    string,
    CommandDefinition<unknown, unknown>
  >()

  register<A, R>(definition: CommandDefinition<A, R>): void {
    if (this.definitions.has(definition.name)) {
      throw new AgentApiError('INVALID_STATE', `命令已注册: ${definition.name}`)
    }
    this.definitions.set(
      definition.name,
      definition as CommandDefinition<unknown, unknown>,
    )
  }

  has(name: string): boolean {
    const definition = this.definitions.get(name)
    return !!definition && this.allowed(definition)
  }

  /**
   * 分发顺序固定:查命令 → validate(args) → execute → asAgentApiError 归一。
   */
  async execute(
    name: string,
    args: unknown,
    context: CommandContext,
  ): Promise<unknown> {
    const definition = this.definitions.get(name)
    if (!definition) {
      throw new AgentApiError('COMMAND_NOT_FOUND', `未知命令: ${name}`)
    }
    if (!this.allowed(definition))
      throw new AgentApiError('FORBIDDEN', '共享工程的编辑须经协作客户端提交', {
        details: {command: name, action: 'useSharedClient'},
      })
    try {
      const validated = definition.validate(args)
      if (requiresIdleScene(definition)) assertIdleScene()
      const done = definition.execute(validated, context)
      if (
        this.project &&
        definition.stateDomain === 'asset' &&
        definition.kind !== 'query'
      )
        trackLegacyWrite(this.project, done)
      return await done
    } catch (error) {
      throw asAgentApiError(error)
    }
  }

  /** 返回按 name 排序的元数据快照;不含 validate/execute 函数 */
  describe(): RegistryDescription {
    const commands = [...this.definitions.values()]
      .filter((definition) => this.allowed(definition))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map(
        (definition): CommandDescription => ({
          name: definition.name,
          kind: definition.kind,
          stateDomain: definition.stateDomain,
          undoable: definition.undoable,
          completion: definition.completion,
          cancelable: definition.cancelable,
          inputSchema: definition.inputSchema,
          outputSchema: definition.outputSchema,
          jobResultSchema: definition.jobResultSchema,
          errorCodes:
            requiresIdleScene(definition) &&
            !definition.errorCodes.includes('INVALID_STATE')
              ? [...definition.errorCodes, 'INVALID_STATE']
              : definition.errorCodes,
          acceptsExpectedRevision:
            definition.stateDomain === 'project' && definition.kind !== 'query',
        }),
      )
    return {apiVersion: 1, commands}
  }
}
