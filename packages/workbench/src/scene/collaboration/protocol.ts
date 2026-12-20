// Pure ESM entry for hosts, including Node servers without a renderer.
export {createRemoteScene} from './remote'
export * from './shared'
export * from './transactionLimits'
export {
  hasExternalAssetBytes,
  registerExternalAssetBytes,
} from '../modeling/importBytes'
export {exportProjectArchive, importProjectArchive} from './geometryArchive'
export {
  importCommand,
  importMime,
  encodeImportRequest,
  decodeImportRequest,
} from './importTransport'
export {createSharedAuthority, createAsyncSharedAuthority} from './authority'
export type {
  AuthorityRecord,
  AsyncSharedAuthorityOptions,
  LocalEditAuthorityOptions,
} from './authority'
export * from './client'
export * from './domain'
export * from './headless'
export * from './editBus'
export * from './editCapabilities'
export {
  clearPackedGeometryCache,
  packGeometry,
  unpackGeometry,
  geometryIds,
  geometryId,
  fitsExpandedScene,
  maxSceneBytes,
} from './geometryAssets'
export {
  encodeGeometryReply,
  geometryCache,
  geometryMime,
} from './geometryTransport'
export * from './localEditClient'
export * from '../agent/editCommands'
export {createDelegatedAgentApi} from '../agent/delegatedAgent'
export type {RemoteScene, RemoteStatus, RemoteOptions} from './remote'
export {staticTargets, moveStaticTarget} from './staticMove'
export type {StaticPosition, StaticTarget} from './staticMove'

import {parseDelegatedMove} from './delegatedPipe'
import type {RemoteScene} from './remote'

/** The trusted host supplies the same client as the position editor. No
 * transport credentials or implicit rebasing are exposed to the script. */
export async function submitRemotePosition(
  client: RemoteScene,
  request: {uid: string; baseRevision: number; source: string},
): Promise<void> {
  const {uid, baseRevision, source} = request
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 0)
    throw new TypeError('Missing observation revision')
  const command = parseDelegatedMove(source)
  if (command.uid !== 'target') throw new TypeError('Expected bound target')
  return client.move(uid, command.position, baseRevision)
}
export {prepareAnchorDecoder} from './anchorDecoder'
export {createAnchorWorldSampler, configureAnchorIK} from './sampleAnchorWorld'
export {createProjectAnchorSampler} from './projectAnchorSampler'
export * from './advanced'
export * from './spatialBridge'
