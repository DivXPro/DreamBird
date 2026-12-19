import {StaticCatalogSource} from '../assetLibrary/staticCatalogSource'
import type {SharedClient} from '../collaboration/client'
import type {SharedSnapshot, SharedResult} from '../collaboration/shared'
import {projectAssets} from '../collaboration/domainAssets'
import {modelCommand, prepareModels} from '../collaboration/projectModels'
import {readScene} from '../collaboration/domainScene'
import {AgentApiError} from './errors'
import type {EditCommand} from './editCommands'
import {
  buildGeneratedModel,
  validateSaveModel,
  type SaveModelArgs,
} from './commands/generatedModel'
import {optionalPlacementName, requireString, requireVec3} from './validation'

type Expected = {expectedRevision: number}
type Asset = Expected & {assetId: string}
type ObjectArgs = Expected & {objectId: string}
export function delegatedAssets(
  client: SharedClient,
  guard: (input: Expected, extra?: Record<string, true>) => SharedSnapshot,
  submit: (
    commands: readonly EditCommand[],
    revision: number,
  ) => Promise<SharedResult>,
  commit: (result: SharedResult) => {revision: number},
) {
  async function save(
    input: Expected,
    commands: Promise<EditCommand[]>,
    fields: Record<string, true>,
  ) {
    const edits = await commands
    const {revision} = guard(input, fields)
    const result = commit(await submit(edits, revision))
    const entries = projectAssets(client.view().snapshot?.state)
    return {
      ...result,
      entries: edits.map(
        (e) => entries.find((m) => m.entry.id === e.uid)?.entry,
      ),
    }
  }
  function allowImport(input: Expected, fields: Record<string, true>) {
    guard(input, fields)
    const status = client.view().status!
    const {operations} = status.access.grant!
    if (
      !status.canEdit ||
      !status.access.models ||
      !status.access.grant!.resources.includes('*') ||
      (!operations.includes('*') && !operations.includes('import_asset'))
    )
      throw new AgentApiError('FORBIDDEN', 'Model import not delegated')
  }
  async function query(input: Expected, fields: Record<string, true>) {
    guard(input, fields)
    const response = await client.inspect()
    if (!response.ok) throw new AgentApiError('FORBIDDEN', response.message)
    const {state, revision} = guard(input, fields)
    const {resources, operations} = client.view().status!.access.grant!
    if (
      !operations.some((op) =>
        [
          '*',
          'place_model',
          'import_asset',
          'rename_asset',
          'delete_asset',
          'replace_model',
        ].includes(op),
      )
    )
      throw new AgentApiError('FORBIDDEN', 'Model access not delegated')
    return {
      revision,
      entries: [
        ...projectAssets(state).map((m) => m.entry),
        ...(await new StaticCatalogSource().listEntries()),
      ].filter(
        (entry) =>
          resources.includes('*') || resources.includes('asset:' + entry.id),
      ),
    }
  }
  async function recover(input: ObjectArgs, replace: boolean) {
    const {revision, state} = guard(
      input,
      replace ? {assetId: true, objectId: true} : {objectId: true},
    )
    const item = [...readScene(state).items.values()].find(
      (item) => 'model:' + item.key === input.objectId,
    )
    if (!item) throw new AgentApiError('OBJECT_NOT_FOUND', 'Unknown model')
    return commit(
      await submit(
        [
          {
            uid: item.uid,
            operation: replace ? 'replace_model' : 'retry_model',
            args: replace ? [requireString({...input}, 'assetId')] : [],
          },
        ],
        revision,
      ),
    )
  }
  return {
    assets: {
      async list(input: Expected & {kind?: 'model' | 'animation' | 'pose'}) {
        if (
          input.kind !== undefined &&
          !['model', 'animation', 'pose'].includes(input.kind)
        )
          throw new AgentApiError('INVALID_ARGUMENT', 'Expected model')
        const {entries, revision} = await query(input, {kind: true})
        return {
          revision,
          entries: entries.filter((e) => !input.kind || e.kind === input.kind),
        }
      },
      async get(input: Asset) {
        const {entries, revision} = await query(input, {assetId: true})
        const entry = entries.find((entry) => entry.id === input.assetId)
        if (!entry) throw new AgentApiError('OBJECT_NOT_FOUND', 'Unknown model')
        return {revision, entry}
      },
      async importModel(input: Expected & {file: File}) {
        allowImport(input, {file: true})
        const {entries, ...result} = await save(
          input,
          prepareModels([input.file]),
          {file: true},
        )
        return {...result, entry: entries.find((e) => e?.kind === 'model')}
      },
      async importModels(input: Expected & {files: File[]}) {
        allowImport(input, {files: true})
        return save(input, prepareModels(input.files, {requireModel: false}), {
          files: true,
        })
      },
      async saveModel(input: Expected & SaveModelArgs) {
        const fields = {name: true, meshes: true} as const
        allowImport(input, fields)
        const {name, meshes} = validateSaveModel(input)
        const {exportModelGLB} = await import('../assetLibrary/exportGLB')
        const glb = await exportModelGLB(buildGeneratedModel(meshes), 'meters')
        const edit = modelCommand({
          name,
          glb,
          rig: 'static',
          boneCount: 0,
          vertexCount: meshes.reduce((n, m) => n + m.positions.length / 3, 0),
        })
        const {entries, ...result} = await save(
          input,
          Promise.resolve([edit]),
          fields,
        )
        return {...result, entry: entries[0]}
      },
      async rename(input: Asset & {name: string}) {
        const {revision} = guard(input, {assetId: true, name: true})
        return commit(
          await submit(
            [
              {
                uid: input.assetId,
                operation: 'rename_asset',
                args: [requireString(input, 'name').trim()],
              },
            ],
            revision,
          ),
        )
      },
      async delete(input: Asset) {
        const {revision} = guard(input, {assetId: true})
        return {
          ...commit(
            await submit(
              [{uid: input.assetId, operation: 'delete_asset', args: []}],
              revision,
            ),
          ),
          deleted: true,
        }
      },
    },
    models: {
      async create(
        input: Asset & {
          position: {x: number; y: number; z: number}
          name?: string
        },
      ) {
        const {revision} = guard(input, {
          assetId: true,
          position: true,
          name: true,
        })
        const {x, y, z} = requireVec3(input.position)
        const uid = crypto.randomUUID()
        const name = optionalPlacementName(input) ?? 'Model ' + uid
        return {
          ...commit(
            await submit(
              [
                {
                  uid,
                  operation: 'place_model',
                  args: [input.assetId, [x, y, z]],
                  options: {name},
                },
              ],
              revision,
            ),
          ),
          objectId: 'model:' + name,
        }
      },
      replace: (input: ObjectArgs & Asset) => recover(input, true),
      retry: (input: ObjectArgs) => recover(input, false),
    },
  }
}
