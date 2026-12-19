import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {configureSharedModeling} from './domainModeling'
import {surfaceFor} from './anchorTerrain'
import * as ik from '@dreamerbird/threeik'
import {AnimationClip, VectorKeyframeTrack, Raycaster, Vector3} from 'three'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {anchorWorld, type AnchorPivot} from './domainAnchor'
import {createAnchorWorldSampler, configureAnchorIK} from './sampleAnchorWorld'
import type {SharedDomainContext} from './domainTexture'
import {serializeCustomPose} from '../poseMode/poseValue'

configureAnchorIK(ik)
const joint = {position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1]}
const pivot: AnchorPivot = {
  scale: 0.5,
  modelScale: 0.5,
  lift: 2,
  bones: {
    Armature: {...joint, parent: null, nonBone: true, scale: [2, 2, 2]},
    Hips: {...joint, parent: 'Armature'},
    Head: {...joint, parent: 'Hips', position: [0, 2, 0]},
  },
}
const clip = (distance: number) =>
  new AnimationClip('walk', 1, [
    new VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, distance, 0, 0]),
  ])
const source = clip(4)
const context: SharedDomainContext = {
  animationCatalog: {
    modelRigs: new Map(),
    clips: new Map(),
    anchorPivots: new Map([['figure', pivot]]),
  },
}
const sample = createAnchorWorldSampler(context, (id) =>
  id === 'walk'
    ? source
    : id === 'short'
      ? {clip: source, metersPerUnit: 1}
      : undefined,
)
context.animationCatalog!.sampleAnchorWorld = sample

function stage() {
  const project = domainFixture()
  const {Actor, Film} = readScene(project).objects
  const doc = JSON.parse(String(Film.animationTracks))
  doc.tracks.push({
    id: 'stride',
    kind: 'bone',
    influence: 0.5,
    strips: [
      {
        id: 'step',
        assetId: 'walk',
        startMs: 0,
        sourceInMs: 0,
        sourceOutMs: 1000,
      },
    ],
  })
  Actor.animationTracks = JSON.stringify(doc)
  return {
    Actor,
    doc,
    project,
    at: (seconds: number, id = 'bone:Actor#head') =>
      anchorWorld(readScene(project), id, context, seconds).toArray(),
  }
}

test('absolute seeks combine object and masked mixer layers without changing clips, bind transforms or project', () => {
  const {project, at, Actor} = stage()
  const before = JSON.stringify([project, pivot, source])
  expect(at(0.75)).toEqual([2.25, 3, 0])
  expect(at(0.25)).toEqual([0.75, 3, 0])
  expect(at(0.75)).toEqual([2.25, 3, 0])
  expect(JSON.stringify([project, pivot, source])).toBe(before)
  Actor.pose = serializeCustomPose({Head: {position: [0, 4, 0]}})
  expect(at(0.75)).toEqual([2.25, 5, 0])
})

test('legacy mixers loop on absolute sequence time and convert units through non-bone ancestors', () => {
  const {Actor, at} = stage()
  delete Actor.animationTracks
  Actor.animation = 'short'
  expect(at(2.5)).toEqual([1, 3, 0])
  Actor.animation = 'walk'
  expect(at(1.5)).toEqual([2, 3, 0])
  expect(at(0)).toEqual([0, 3, 0])
})

test('root motion moves the model origin while leaving the corrected skeleton on the same trajectory', () => {
  const {Actor, doc, project, at} = stage()
  doc.tracks.shift()
  doc.tracks[0].influence = 1
  doc.tracks[0].strips[0].rootMotion = {mode: 'apply', horizontal: 'linear'}
  Actor.animationTracks = JSON.stringify(doc)
  expect(
    sample({project, uid: 'actor', target: 'model:Actor', seconds: 0.5})?.slice(
      12,
      15,
    ),
  ).toEqual([2, 1, 0])
  expect(at(0.5)).toEqual([2, 3, 0])
})

test('missing clip and wrong target identity cannot silently yield a rest matrix', () => {
  const {project, at, Actor, doc} = stage()
  doc.tracks[1].strips[0].assetId = 'unknown'
  Actor.animationTracks = JSON.stringify(doc)
  expect(() => at(0.5)).toThrow()
  expect(() =>
    sample({project, uid: 'film', target: 'model:Actor', seconds: 0.5}),
  ).toThrow()
})

test('path clips use authority geometry and retain their endpoint after the clip', () => {
  const {Actor, project, at} = stage()
  const {objects} = readScene(project)
  delete Actor.animationTracks
  objects.Paths = {
    list: JSON.stringify([{pathKey: 'Rail', characterPathId: 'rail'}]),
  }
  objects.Rail = {
    points: JSON.stringify(
      [0, 2, 4].map((x, i) => ({key: 'P' + i, position: {x, y: 0, z: 0}})),
    ),
  }
  Actor.characterPathClips = JSON.stringify({
    version: 2,
    clips: [
      {
        id: 'move',
        pathKey: 'Rail',
        pathId: 'rail',
        startMs: 0,
        endMs: 2000,
        orient: false,
        progressCurve: [
          {time: 0, value: 0, interpolation: 'linear'},
          {time: 1, value: 100, interpolation: 'linear'},
        ],
      },
    ],
  })
  expect(at(1)[0]).toBeCloseTo(2)
  expect(at(4)[0]).toBeCloseTo(4)
})

test('world contact pins the hand only during the active interval', () => {
  const {Actor, project} = stage()
  delete Actor.animationTracks
  const rig: AnchorPivot = {
    lift: 0,
    scale: 1,
    bones: {
      Hips: {...joint, parent: null, position: [0, 1, 0]},
      LeftArm: {...joint, parent: 'Hips', position: [-0.2, 0.5, 0]},
      LeftForeArm: {...joint, parent: 'LeftArm', position: [-0.4, 0, -0.1]},
      LeftHand: {...joint, parent: 'LeftForeArm', position: [-0.4, 0, 0.1]},
    },
  }
  const sampler = createAnchorWorldSampler(
    {
      animationCatalog: {
        ...context.animationCatalog!,
        anchorPivots: new Map([['figure', rig]]),
      },
    },
    () => undefined,
  )
  Actor.animationContacts = JSON.stringify([
    {
      contactId: 'hold',
      limb: 'leftHand',
      point: {x: -0.9, y: 1.5, z: 0},
      weight: 1,
      fadeMs: 0,
      startMs: 0,
      endMs: 1000,
    },
  ])
  const handX = (seconds: number) =>
    sampler({project, uid: 'actor', target: 'bone:Actor#handL', seconds})![12]
  expect(handX(0.5)).toBeCloseTo(-0.9)
  expect(handX(1)).toBeCloseTo(-1)
})

test('paused pose adjustments override only on their snapped frame', () => {
  const {Actor, at} = stage()
  Actor.poseAdjustments = JSON.stringify({
    '0.5': serializeCustomPose({Head: {position: [0, 5, 0]}}),
  })
  expect(at(0.51)[1]).toBeCloseTo(6)
  expect(at(0.55)[1]).toBeCloseTo(3)
})

test('automatic foot placement samples the top of a primitive in the same scene as the detached rig', () => {
  const {Actor, doc, project} = stage()
  const {objects, entries} = readScene(project)
  objects.Placements.list = JSON.stringify(
    entries.filter((e) => e.key === 'Actor' || e.key === 'Film'),
  )
  objects.Film = {position: {x: 0, y: -0.9, z: 0}}
  const bones: NonNullable<AnchorPivot['bones']> = {
    Hips: {...joint, parent: null, position: [0, 1, 0]},
  }
  for (const side of ['Left', 'Right']) {
    bones[side + 'UpLeg'] = {
      ...joint,
      parent: 'Hips',
      position: [side === 'Left' ? -0.1 : 0.1, 0, 0],
    }
    bones[side + 'Leg'] = {
      ...joint,
      parent: side + 'UpLeg',
      position: [0, -0.45, 0.12],
    }
    bones[side + 'Foot'] = {
      ...joint,
      parent: side + 'Leg',
      position: [0, -0.45, -0.12],
    }
  }
  const step = new AnimationClip('step', 1, [
    new VectorKeyframeTrack('Hips.position', [0, 1], [0, 1, 0, 0, 1, 0.2]),
  ])
  const sampler = createAnchorWorldSampler(
    {
      animationCatalog: {
        ...context.animationCatalog!,
        anchorPivots: new Map([['figure', {lift: 0, scale: 1, bones}]]),
      },
    },
    () => step,
  )
  doc.tracks.shift()
  doc.tracks[0].influence = 1
  function knee(surface: string, groundHeight: number) {
    doc.tracks[0].strips[0].rootMotion = {
      mode: 'auto',
      footPlacement: {mode: 'lock', surface, groundHeight},
    }
    Actor.animationTracks = JSON.stringify(doc)
    return sampler({
      project,
      uid: 'actor',
      target: 'bone:Actor#legL',
      seconds: 0.75,
    })![13]
  }
  expect(knee('scene', 0)).toBeCloseTo(knee('plane', 0.1), 5)
  expect(knee('scene', 0)).not.toBeCloseTo(knee('plane', 0), 5)
})

test('terrain samples the procedural mesh after dimension edits', () => {
  const bytes = readFileSync(join(__dirname, '../modeling/kernel.wasm'))
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(bytes)),
  )
  const project = domainFixture()
  const {objects} = readScene(project)
  const height = (height: number) => {
    objects.Box.modelingParams = {height}
    const index = readScene(project)
    const support = surfaceFor(
      index,
      index.items.get('box')!,
      {scale: 1, lift: 0},
      0,
    )
    support.updateMatrixWorld(true)
    const ray = new Raycaster(new Vector3(0, 10, 0), new Vector3(0, -1, 0))
    return ray.intersectObject(support)[0].point.y
  }
  expect(height(2)).toBeGreaterThan(height(1))
})
