import {createSharedClient} from './client'
import {
  applySharedEdits,
  sharedCapabilities,
  sharedTargets,
  type SharedDomainContext,
} from './domain'
import type {SharedEdit, SharedSnapshot, SharedTransport} from './shared'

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
  const closed = {
    ok: false,
    code: 'DISABLED',
    message: 'Session closed',
  } as const
  const snapshot = () => {
    const value = client.view().snapshot
    if (!value) throw new Error('Join the scene before observing')
    return value
  }
  function targets(value: SharedSnapshot) {
    const status = client.view().status
    if (!status?.canEdit) return []
    const {grant, modeling, ik} = status.access
    const limited = grant && !grant.resources.includes('*')
    return sharedTargets(value.state).flatMap((target) => {
      if (limited && !grant.resources.includes('object:' + target.uid))
        return []
      const operations = target.operations.filter((name) => {
        if (name === 'texture' && options.domainContext?.textures === undefined)
          return false
        if (!ik && name === 'ik') return false
        if (
          !modeling &&
          [
            'meshEdit',
            'modeling',
            'applyModifiers',
            'bevel',
            'resize',
          ].includes(name)
        )
          return false
        if (!grant) return true
        if (
          !grant.maxEdits ||
          !(grant.operations.includes('*') || grant.operations.includes(name))
        )
          return false
        if (!limited) return true
        const mode = sharedCapabilities[name as keyof typeof sharedCapabilities]
        if (mode === 'scene') return false
        return (
          mode !== 'parallel' ||
          grant.resources.includes('transform:' + target.uid)
        )
      })
      return operations.length ? [{...target, operations}] : []
    })
  }
  return {
    ...client,
    capabilities: sharedCapabilities,
    targets: () => targets(snapshot()),
    analyze(edits: SharedEdit[]) {
      const {reads, writes, exclusive} = applySharedEdits(
        snapshot().state,
        edits,
        options.domainContext,
      )
      return {reads, writes, exclusive}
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
      return client.submit([{uid: input.uid, source: input.source}], input.base)
    },
  }
}
