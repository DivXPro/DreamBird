import type {RuntimeManifest} from './runtimeExtensions'

export type SharedEdit = {
  uid: string
  source: string
  upload?: Uint8Array
  blobId?: string
}
export type SharedIntent =
  | {kind: 'edit'; edits: SharedEdit[]}
  | {kind: 'undo' | 'redo'}

export type ResourceScope = {
  reads: string[]
  writes: string[]
  exclusive: boolean
}
export type SharedChange = ResourceScope & {
  state: unknown
  inverse?: SharedEdit[]
  created?: string[]
  removed?: string[]
  reversibleObjects?: true
}
export type ResourceStamp = {generation: number; revision: number}
export type SharedSnapshot = {
  scene: string
  incarnation: string
  revision: number
  state: unknown
  versions: Record<string, ResourceStamp>
}
export type SharedCursor = Pick<
  SharedSnapshot,
  'scene' | 'incarnation' | 'revision'
>
export type SharedDelta = SharedCursor & {
  base: number
  checksum?: string
  put: Record<string, Record<string, unknown>>
  remove: string[]
  versions: Record<string, ResourceStamp>
}
export type SharedActor = {
  canEdit?: boolean
  id: string
  session: string
  scene: string
  type: 'human' | 'agent'
  delegation?: {
    from: string
    issuerHistory?: true
    expires: number
    operations: string[]
    resources: string[]
    maxEdits: number
  }
}
export type SharedLease = ResourceScope & {
  targets: string[]
  id: string
  session: string
  fence: number
  expires: number
  base: number
}
export type SharedPresence = {
  id: string
  session: string
  type: SharedActor['type']
  selection: string[]
  action: string
}
export type SharedReceipt = {
  previousBarrier?: number
  reversible?: boolean
  requestId: string
  revision: number
  base: number
  actor: Omit<SharedActor, 'delegation'>
  from?: string
  issuerHistory?: true
  time: number
  operations: string[]
  reads: string[]
  writes: string[]
  linked?: string
  linkedRevision?: number
  result: 'COMMITTED'
}
export type SharedStatus = {
  self?: string
  canEdit: boolean
  access: {
    textures?: boolean
    models?: boolean
    animations?: boolean
    runtimeCatalog?: RuntimeManifest[]
    propertyKeys?: string[]
    modeling: boolean
    ik: boolean
    grant?: Omit<NonNullable<SharedActor['delegation']>, 'from'>
  }
  incarnation: string
  revision: number
  leases: SharedLease[]
  peers: SharedPresence[]
}
export type SpatialIntent = {
  kind: 'spatial'
  spatialRevision?: string
  cursor: SharedCursor
  edits: SharedEdit[]
}
export type SharedRequest =
  | {kind: 'snapshot'; since?: SharedCursor; binary?: boolean}
  | {kind: 'inspect'}
  | {kind: 'presence'; selection: string[]; action: string}
  | {
      kind: 'acquire' | 'preflight'
      intent: SharedIntent | SpatialIntent
      base: number
      incarnation: string
    }
  | {kind: 'renew' | 'release'; id: string; fence: number}
  | {
      kind: 'commit'
      id: string
      fence: number
      requestId: string
      edits?: SharedEdit[]
    }
  | {kind: 'receipt'; requestId: string}
  | {kind: 'leave'}
export type SharedCode =
  | 'DENIED'
  | 'LOCKED'
  | 'CONFLICT'
  | 'EXPIRED'
  | 'INVALID'
  | 'BOUNDARY'
  | 'UNKNOWN'
  | 'OFFLINE'
  | 'DISABLED'
export type SharedFailure = {
  code: SharedCode
  message: string
  details?: Record<string, unknown>
  nextAction?: string
}
export type SharedResult =
  | ({ok: false} & SharedFailure)
  | ({
      ok: true
      scope?: ResourceScope
      reversible?: boolean
      status?: SharedStatus
      lease?: SharedLease
      receipt?: SharedReceipt
    } & (
      | {snapshot?: SharedSnapshot; delta?: never}
      | {snapshot?: never; delta: SharedDelta}
    ))
export type SharedTransport = {
  send(request: SharedRequest, signal?: AbortSignal): Promise<SharedResult>
  subscribe?(notify: (revision: number) => void): () => void
}
