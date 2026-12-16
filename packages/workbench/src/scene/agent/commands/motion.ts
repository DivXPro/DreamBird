import {getProjectUserEditing} from '../../../runtime'
import type {AgentRuntime} from '../runtime'
import type {AgentCommandRegistry} from '../registry'
import {AgentApiError} from '../errors'
import {parseSceneObjectId} from '../objectIds'
import {requireKnownFields, requireString} from '../validation'
import {
  fields,
  str,
  required,
  validateMotion,
  invalid,
  type MotionTool,
  type MotionResult,
} from './motionSchema'
import {resolveSceneSheetObject} from '../objectResolver'
import {assertIdleScene} from './context'

// Lazy-load viewport dependencies only when the corresponding command runs.
// A generation change during import or asynchronous clip loading cancels the write.
type Handler = (
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
  guard: () => void,
) => unknown
async function handler(tool: MotionTool): Promise<Handler> {
  switch (tool) {
    case 'autoKey':
    case 'pending':
    case 'status':
      return (await import('../../animationTools/autoKey')).autoKey
    case 'contact':
    case 'contacts':
      return (await import('../../animationTools/contact')).contact
    case 'bake':
      return (await import('../../animationTools/bake')).bake
    case 'align':
      return (await import('../../animationTools/align')).align
    case 'trajectory':
    case 'pathDisplay':
    case 'movePoint':
      return (await import('../../animationTools/trajectory')).trajectory
    case 'refine':
      return (await import('../../animationTools/refine')).refine
  }
}

export function registerMotionCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  for (const tool of Object.keys(fields) as MotionTool[]) {
    const query = ['status', 'contacts', 'trajectory'].includes(tool)
    const session = tool === 'autoKey' || tool === 'pathDisplay'
    const revision = {type: 'integer', minimum: 1}
    const properties = {
      objectId: str,
      ...fields[tool],
      ...(!query && !session ? {expectedRevision: revision} : {}),
    }
    registry.register<
      {id: string; expectedRevision?: number; options: Record<string, unknown>},
      MotionResult
    >({
      name: 'motion.' + tool,
      kind: query ? 'query' : 'mutation',
      stateDomain: session ? 'session' : 'project',
      undoable: query || session ? 'none' : 'single-step',
      completion: query ? undefined : 'committed',
      inputSchema: {
        type: 'object',
        properties,
        required: ['objectId', ...required[tool]],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {revision, data: {type: 'object'}},
        required: ['revision', 'data'],
        additionalProperties: false,
      },
      errorCodes: [
        'INVALID_ARGUMENT',
        'INVALID_STATE',
        'OBJECT_NOT_FOUND',
        'INVALID_ID_KIND',
        'REVISION_CONFLICT',
        'API_DISPOSED',
        'JOB_CANCELLED',
        'PAYLOAD_TOO_LARGE',
      ],
      validate(value) {
        const input = requireKnownFields(value, properties)
        const {objectId, expectedRevision, ...options} = input
        const id = requireString(input, 'objectId')
        if (parseSceneObjectId(id).kind !== 'model') invalid('Expected a model')
        if (
          expectedRevision !== undefined &&
          (typeof expectedRevision !== 'number' ||
            !Number.isSafeInteger(expectedRevision) ||
            expectedRevision < 1)
        )
          invalid('Invalid expectedRevision')
        validateMotion(tool, options)
        return {id, expectedRevision, options}
      },
      async execute({id, expectedRevision, options}, context) {
        const revisionAtStart = expectedRevision ?? runtime.revision
        const editable =
          !query && !session
            ? getProjectUserEditing(runtime.sheet.address.projectId).guard()
            : undefined
        function guard() {
          if (editable && !editable())
            throw new AgentApiError(
              'INVALID_STATE',
              'The project is read-only or has changed',
            )
          runtime.assertCurrent()
          if (context.signal.aborted)
            throw new AgentApiError('JOB_CANCELLED', 'Cancelled')
          if (!query) {
            assertIdleScene()
            runtime.assertRevision(revisionAtStart)
          }
        }
        guard()
        const run = await handler(tool)
        guard()
        if (!resolveSceneSheetObject(runtime.sheet, id, 'model'))
          throw new AgentApiError('INVALID_STATE', 'Model not mounted')
        if (tool === 'contacts') options.action = 'list'
        if (tool === 'movePoint') options.action = 'move'
        let data: Record<string, unknown>
        try {
          data = (await run(
            parseSceneObjectId(id).key,
            options,
            false,
            guard,
          )) as Record<string, unknown>
        } catch (error) {
          if (error instanceof AgentApiError) throw error
          throw new AgentApiError(
            error instanceof RangeError ? 'INVALID_ARGUMENT' : 'INVALID_STATE',
            error instanceof Error ? error.message : 'Motion operation failed',
          )
        }
        return {
          revision:
            query || session ? runtime.revision : await runtime.nextRevision(),
          data,
        }
      },
    })
  }
}
