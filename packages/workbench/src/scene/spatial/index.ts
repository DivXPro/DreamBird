export * from './types'
export * from './snapshot'
export * from './spatialIndex'
export {createGeometryCache} from './cache'
export * from './bounds'
export * from './query'
export * from './distance'
export * from './collision'
export * from './placement'
export * from './camera'
export * from './layout'
export * from './diagnostics'
export * from './telemetry'
export * from './adapters/modeling'
export * from './adapters/animation'
export * from './integration'
export type {SpatialDependencies} from './snapshot'
export {
  SPATIAL_API_VERSION,
  SPATIAL_SCHEMA_VERSION,
  SPATIAL_COMMAND_NAMES,
} from './dto'
export type {
  SpatialApplyRequest,
  SpatialBudgetDto,
  SpatialCaptureEnvelope,
  SpatialCollisionOptions,
  SpatialCommandName,
  SpatialCommandResult,
  SpatialCursorDto,
  SpatialJsonObject,
  SpatialJsonPrimitive,
  SpatialJsonValue,
  SpatialProposalDto,
  SpatialProposalObjectDto,
  SpatialProposalTransformDto,
  SpatialQueryOptions,
  SpatialQueryRequest,
  SpatialRayDto,
  SpatialSolveRequest,
  SpatialVec3Dto,
} from './dto'
export {
  SPATIAL_QUERY_OPERATIONS,
  SPATIAL_SOLVE_OPERATIONS,
  assertSpatialProposalFresh,
  createSpatialCommandEngine,
  parseSpatialProposal,
} from './commandEngine'
export type {
  SpatialApplyHostResult,
  SpatialCommandContext,
  SpatialCommandEngine,
  SpatialCommandHost,
  SpatialQueryOperation,
  SpatialSolveOperation,
} from './commandEngine'
export {createHeadlessSpatialSession} from './headless'
export type {
  HeadlessSpatialAssetResolver,
  HeadlessSpatialBus,
  HeadlessSpatialPool,
  HeadlessSpatialProposal,
  HeadlessSpatialSession,
  HeadlessSpatialSessionOptions,
  HeadlessSpatialSnapshot,
} from './headless'
