import * as ik from '@dreamerbird/threeik'
import {reportMissedGround} from './registry'
import {samplePlacementAt} from './placementSample'
import {prepareFootSolver, type FootFrame} from './footSolver'
export type {FootPass} from './footSolver'

export function prepareFootPass(frame: FootFrame) {
  return prepareFootSolver(ik, frame, samplePlacementAt, reportMissedGround)
}
