import {useCallback, useSyncExternalStore} from 'react'
import {useVal} from '@dreamerbird/react'
import type {ISheetObject} from '@dreamerbird/core'
import type {AnimationStrip} from '../animationStrips/model'
import {
  diagnostic,
  inspectionBase,
  type RootMotionInspection,
} from './inspection'

export type RootMotionInfo = {
  boneName: string
  distance: number
  speed: number
  kind: string
  footPlacement?: {leftContacts: number; rightContacts: number}
}
type Model = ISheetObject<any>
type Analyze = (strip: AnimationStrip) => RootMotionInfo | undefined
type Inspect = (strip: AnimationStrip, timeMs: number) => RootMotionInspection
type Provider = {analyze: Analyze; inspect?: Inspect}
const sources = new WeakMap<Model, Provider>()
const listeners = new WeakMap<Model, Set<() => void>>()
const ground = new WeakMap<Model, {strip: AnimationStrip; timeMs: number}>()
function notify(object: Model) {
  listeners.get(object)?.forEach((listener) => listener())
}

// Only actual supporting-foot probes can report a missed surface. Queries for
// other times must never inherit the last rendered frame's contact result.
export function reportMissedGround(
  object: Model,
  strip: AnimationStrip,
  timeMs: number,
  missed: boolean,
) {
  const previous = ground.get(object)
  if (missed) ground.set(object, {strip, timeMs})
  else ground.delete(object)
  if (
    Boolean(previous) !== missed ||
    (previous?.strip.id !== strip.id && missed)
  )
    notify(object)
}
export function missedGroundAt(
  object: Model,
  strip: AnimationStrip,
  timeMs: number,
) {
  const miss = ground.get(object)
  return (
    !!miss &&
    miss.strip.id === strip.id &&
    miss.strip.assetId === strip.assetId &&
    Math.abs(miss.timeMs - timeMs) < 0.001 &&
    JSON.stringify(miss.strip) === JSON.stringify(strip)
  )
}

/** Resources load asynchronously. Only notify inspectors for this model. */
export function registerRootMotionInfo(
  object: Model,
  analyze: Analyze,
  inspect?: Inspect,
) {
  const provider = {analyze, inspect}
  sources.set(object, provider)
  notify(object)
  return () => {
    if (sources.get(object) === provider) {
      sources.delete(object)
      ground.delete(object)
      notify(object)
    }
  }
}
export function getRootMotionInfo(object: Model, strip: AnimationStrip) {
  return sources.get(object)?.analyze(strip)
}
export function inspectRootMotion(
  object: Model,
  strip: AnimationStrip,
  timeMs: number,
): RootMotionInspection {
  const provider = sources.get(object)
  if (provider?.inspect) return provider.inspect(strip, timeMs)
  const result = inspectionBase(
    'model:' + object.address.objectKey,
    strip,
    timeMs,
  )
  const analysis = provider?.analyze(strip)
  if (analysis) {
    result.status = 'ready'
    result.analysis = analysis
  } else
    result.diagnostics.push(
      diagnostic('LOADING', result.objectId, strip, strip.assetId),
    )
  return result
}
function subscribe(object: Model, listener: () => void) {
  const set = listeners.get(object) ?? new Set()
  listeners.set(object, set)
  set.add(listener)
  return () => {
    set.delete(listener)
    if (!set.size) listeners.delete(object)
  }
}
export function useRootMotionInspection(object: Model, strip: AnimationStrip) {
  const timeMs = useVal(object.sheet.sequence.pointer.position) * 1000
  useVal(object.props.scale?.x)
  useVal(object.props.characterPathClips)
  useVal(object.props.characterPathInfluence)
  useVal(object.props.characterPathModelOrient)
  useVal(object.props.characterPathOrient)
  const listen = useCallback(
    (listener: () => void) => subscribe(object, listener),
    [object],
  )
  useSyncExternalStore(
    listen,
    () => sources.get(object),
    () => undefined,
  )
  useSyncExternalStore(
    listen,
    () => missedGroundAt(object, strip, timeMs),
    () => false,
  )
  return inspectRootMotion(object, strip, timeMs)
}
