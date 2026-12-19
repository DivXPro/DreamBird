import {createAgentEditApi} from '../agent/editCommands'
import {createSharedClient} from './client'
import {createSharedEditBus} from './editBus'
import {
  applySharedEdits,
  reversibleSharedChange,
  sharedCapabilities,
  sharedTargets,
  type SharedDomainContext,
} from './domain'
import type {SharedEdit, SharedSnapshot, SharedTransport} from './shared'
import {acceptsSharedOperation} from './sharedUiAccess'

export type SharedRender = {
  command: string
  quality?: 'draft' | 'standard' | 'high'
}
export type SharedRenderer = (
  snapshot: SharedSnapshot,
  request: Required<SharedRender>,
) => Promise<Uint8Array>

export function createHeadlessSession(options: {
  transport: SharedTransport
  pollMs?: number
  render?: SharedRenderer
  domainContext?: SharedDomainContext
}) {
  const client = createSharedClient(options)
  const bus = createSharedEditBus(client)
  const {submitScript, preflightScript} = createAgentEditApi(bus)
  const closed = {
    ok: false,
    code: 'DISABLED',
    message: 'Session closed',
  } as const
  const snapshot = () => {
    const value = bus.snapshot()
    if (!value) throw new Error('Join the scene before observing')
    return value
  }
  function targets(value: SharedSnapshot) {
    const status = client.view().status
    return sharedTargets(
      value.state,
      options.domainContext,
      status?.access.propertyKeys,
    ).flatMap((target) => {
      const operations = target.operations.filter((name) => {
        if (name === 'texture' && options.domainContext?.textures === undefined)
          return false
        return acceptsSharedOperation(status, target.uid, name, value.state)
      })
      return operations.length ? [{...target, operations}] : []
    })
  }
  return {
    ...client,
    ...bus,
    submitScript,
    preflightScript,
    capabilities: sharedCapabilities,
    targets: () => targets(snapshot()),
    analyze(edits: SharedEdit[]) {
      const change = applySharedEdits(snapshot().state, edits, {
        ...options.domainContext,
        runtimePhase: 'preview',
      })
      const {reads, writes, exclusive} = change
      return {
        reads,
        writes,
        exclusive,
        reversible: reversibleSharedChange(change),
      }
    },
    async observe(request?: SharedRender) {
      if (client.isClosed()) return closed
      const status = await client.inspectFresh()
      if (client.isClosed()) return closed
      if (!status.ok) return status
      const {snapshot: value, online, error} = client.view()
      if (!online && error) return {ok: false as const, ...error}
      if (!value)
        return {
          ok: false as const,
          code: 'OFFLINE' as const,
          message: 'Join the scene before observing',
        }
      const available = targets(value)
      if (request && !options.render)
        return {
          ok: false as const,
          code: 'INVALID' as const,
          message: 'Provide a renderer for image observations',
        }
      let image: Uint8Array | undefined
      if (request && options.render) {
        try {
          image = await options.render(structuredClone(value), {
            command: request.command,
            quality: request.quality ?? 'standard',
          })
        } catch {
          if (client.isClosed()) return closed
          return {
            ok: false as const,
            code: 'INVALID' as const,
            message:
              'Check the observation target and renderer, then observe again.',
          }
        }
      }
      if (client.isClosed()) return closed
      return {
        ok: true as const,
        revision: value.revision,
        incarnation: value.incarnation,
        targets: available,
        image,
      }
    },
    pipe(input: SharedEdit & {base: number}) {
      return bus.submit(
        [{uid: input.uid, source: input.source, upload: input.upload}],
        input.base,
      )
    },
  }
}
