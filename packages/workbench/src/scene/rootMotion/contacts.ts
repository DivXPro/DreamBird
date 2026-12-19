import {suggestBoneMap} from '@dreamerbird/threeik'
import {analyzeFootContacts as analyze} from './contactAnalysis'
export type {FootContacts, FootTrack} from './contactAnalysis'
export const analyzeFootContacts = analyze.bind(null, suggestBoneMap)
