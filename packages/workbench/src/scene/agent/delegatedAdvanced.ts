import type {SharedClient} from '../collaboration/client'
import type {
  SharedSnapshot,
  SharedResult,
  SharedStatus,
} from '../collaboration/shared'
import {scanAssetHealth} from '../collaboration/assetHealth'
import {assetSkeleton, previewBoneMapping} from '../collaboration/boneMapping'
import {listRuntime, runtimeCatalog} from '../collaboration/runtimeExtensions'
import {AgentApiError} from './errors'
import type {EditCommand} from './editCommands'
import {requireObject, requireString} from './validation'

type Expected = {expectedRevision: number}
export function delegatedAdvanced(
  client: Pick<SharedClient, 'inspect'> & {
    view(): {
      status?: {
        access: {
          runtimeCatalog?: SharedStatus['access']['runtimeCatalog']
          grant?: Pick<
            NonNullable<SharedStatus['access']['grant']>,
            'resources' | 'operations'
          >
        }
      }
    }
  },
  guard: (input: Expected, extra?: Record<string, true>) => SharedSnapshot,
  submit: (
    commands: readonly EditCommand[],
    revision: number,
  ) => Promise<SharedResult>,
  commit: (result: SharedResult) => {revision: number},
) {
  async function inspect(
    input: Expected,
    fields: Record<string, true>,
    operation: string,
    resources: string[] = [],
  ) {
    guard(input, fields)
    const result = await client.inspect()
    if (!result.ok) throw new AgentApiError('FORBIDDEN', result.message)
    const snapshot = guard(input, fields)
    const grant = client.view().status?.access.grant
    if (!grant) throw new AgentApiError('FORBIDDEN', 'Missing delegation')
    if (
      (!grant.operations.includes('*') &&
        !grant.operations.includes(operation)) ||
      resources.some(
        (r) => !grant.resources.includes('*') && !grant.resources.includes(r),
      )
    )
      throw new AgentApiError('FORBIDDEN', 'Resource access not delegated')
    return {snapshot, grant}
  }
  async function edit(
    input: Expected,
    fields: Record<string, true>,
    uid: string,
    operation: EditCommand['operation'],
    payload: object,
  ) {
    const {revision} = guard(input, fields)
    return commit(
      await submit(
        [{uid, operation, args: [JSON.stringify(payload)]}],
        revision,
      ),
    )
  }
  return {
    assetHealth: {
      async list(input: Expected) {
        const {snapshot, grant} = await inspect(input, {}, 'repair_asset')
        return scanAssetHealth(snapshot.state)
          .filter(
            (issue) =>
              grant.resources.includes('*') ||
              grant.resources.includes('asset:' + issue.id),
          )
          .map((issue) => ({
            ...issue,
            references: issue.references.filter(
              (uid) =>
                grant.resources.includes('*') ||
                grant.resources.includes('object:' + uid),
            ),
          }))
      },
      repair(
        input: Expected & {
          assetId: string
          action: string
          replacementId?: string
          revision?: number
        },
      ) {
        const assetId = requireString(input, 'assetId')
        const action = requireString(input, 'action')
        if (
          !['retry', 'cache', 'backup', 'history', 'replace'].includes(action)
        )
          throw new AgentApiError('INVALID_ARGUMENT', 'Invalid repair action')
        if (action === 'replace') requireString(input, 'replacementId')
        return edit(
          input,
          {assetId: true, action: true, replacementId: true, revision: true},
          'asset:' + assetId,
          'repair_asset',
          {
            action,
            ...(input.replacementId === undefined
              ? {}
              : {replacementId: input.replacementId}),
            ...(input.revision === undefined ? {} : {revision: input.revision}),
          },
        )
      },
    },
    bones: {
      async get(input: Expected & {assetId: string}) {
        const id = requireString(input, 'assetId')
        const {snapshot} = await inspect(input, {assetId: true}, 'map_bones', [
          'asset:' + id,
        ])
        return assetSkeleton(snapshot.state, id)
      },
      async preview(
        input: Expected & {
          targetId: string
          sourceId: string
          overrides?: Record<string, string>
        },
      ) {
        const target = requireString(input, 'targetId'),
          source = requireString(input, 'sourceId')
        const {snapshot} = await inspect(
          input,
          {targetId: true, sourceId: true, overrides: true},
          'map_bones',
          ['asset:' + target, 'asset:' + source],
        )
        if (
          input.overrides !== undefined &&
          Object.values(requireObject(input.overrides)).some(
            (v) => typeof v !== 'string',
          )
        )
          throw new AgentApiError('INVALID_ARGUMENT', 'Invalid bone overrides')
        return previewBoneMapping(
          snapshot.state,
          target,
          source,
          input.overrides,
        )
      },
      remove(
        input: Expected & {targetId: string; sourceId: string; version: number},
      ) {
        const target = requireString(input, 'targetId')
        const sourceId = requireString(input, 'sourceId')
        if (!Number.isSafeInteger(input.version) || input.version < 1)
          throw new AgentApiError('INVALID_ARGUMENT', 'Invalid mapping version')
        return edit(
          input,
          {targetId: true, sourceId: true, version: true},
          'asset:' + target,
          'map_bones',
          {sourceId, remove: true, version: input.version},
        )
      },
      map(
        input: Expected & {
          targetId: string
          sourceId: string
          overrides: Record<string, string>
          version: number
        },
      ) {
        const target = requireString(input, 'targetId'),
          sourceId = requireString(input, 'sourceId')
        if (
          Object.values(requireObject(input.overrides)).some(
            (v) => typeof v !== 'string',
          ) ||
          !Number.isSafeInteger(input.version)
        )
          throw new AgentApiError('INVALID_ARGUMENT', 'Invalid bone mapping')
        return edit(
          input,
          {targetId: true, sourceId: true, overrides: true, version: true},
          'asset:' + target,
          'map_bones',
          {sourceId, overrides: input.overrides, version: input.version},
        )
      },
    },
    runtimeExtensions: {
      async catalog(input: Expected) {
        await inspect(input, {}, 'runtime_extension')
        return client.view().status!.access.runtimeCatalog ?? runtimeCatalog()
      },
      async list(input: Expected) {
        const {snapshot, grant} = await inspect(input, {}, 'runtime_extension')
        return listRuntime(
          snapshot.state,
          client.view().status!.access.runtimeCatalog,
        ).filter(
          (item) =>
            grant.resources.includes('*') ||
            (grant.resources.includes('runtime:' + item.instanceId) &&
              grant.resources.includes('transform:' + item.target) &&
              grant.resources.includes('object:' + item.target)),
        )
      },
      run(
        input: Expected & {
          instanceId: string
          extension: string
          version: string
          target: string
          inputs: Record<string, number>
          seed: number
          start: number
          end: number
          fps: number
        },
      ) {
        const instanceId = requireString(input, 'instanceId')
        const {expectedRevision, instanceId: _, ...payload} = input
        return edit(
          input,
          {
            instanceId: true,
            extension: true,
            version: true,
            target: true,
            inputs: true,
            seed: true,
            start: true,
            end: true,
            fps: true,
          },
          'runtime:' + instanceId,
          'runtime_extension',
          {action: 'run', ...payload},
        )
      },
      change(
        input: Expected & {
          instanceId: string
          action: 'bake' | 'pause' | 'replay' | 'remove'
        },
      ) {
        const id = requireString(input, 'instanceId')
        if (!['bake', 'pause', 'replay', 'remove'].includes(input.action))
          throw new AgentApiError('INVALID_ARGUMENT', 'Invalid runtime action')
        return edit(
          input,
          {instanceId: true, action: true},
          'runtime:' + id,
          'runtime_extension',
          {action: input.action},
        )
      },
    },
  }
}
