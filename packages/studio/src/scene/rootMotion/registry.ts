import {useSyncExternalStore} from 'react'
import type {ISheetObject} from '@dreamerbird/core'
import type {AnimationStrip} from '../animationStrips/model'

export type RootMotionInfo = {
  boneName: string
  distance: number
  speed: number
  kind: string
  footPlacement?: {leftContacts: number; rightContacts: number}
}
type Model = ISheetObject<any>
type Analyze = (strip: AnimationStrip) => RootMotionInfo | undefined
const sources = new WeakMap<Model, Analyze>()
const listeners = new WeakMap<Model, Set<() => void>>()

/** Resources load asynchronously. Only notify inspectors for this model. */
export function registerRootMotionInfo(object: Model, analyze: Analyze) {
  sources.set(object, analyze)
  listeners.get(object)?.forEach((listener) => listener())
  return () => {
    if (sources.get(object) === analyze) {
      sources.delete(object)
      listeners.get(object)?.forEach((listener) => listener())
    }
  }
}

export function getRootMotionInfo(object: Model, strip: AnimationStrip) {
  return sources.get(object)?.(strip)
}

export function useRootMotionInfo(object: Model, strip: AnimationStrip) {
  const analyze = useSyncExternalStore(
    (listener) => {
      const subscribers = listeners.get(object) ?? new Set()
      subscribers.add(listener)
      listeners.set(object, subscribers)
      return () => {
        subscribers.delete(listener)
      }
    },
    () => sources.get(object),
    () => undefined,
  )
  return analyze?.(strip)
}
