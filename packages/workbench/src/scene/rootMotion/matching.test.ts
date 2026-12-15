import {Vector3} from 'three'
import type {AnimationStrip} from '../animationStrips/model'
import type {CharacterPathEvaluation} from '../characterPaths'
import {progressRamp} from '../characterPaths/progress'
import type {RootAnalysis} from './analyze'
import {matchRootTime, speedMismatch} from './matching'

const strip: AnimationStrip = {
  id: 'walk',
  assetId: 'gait',
  startMs: 1000,
  sourceInMs: 200,
  sourceOutMs: 1200,
  repeat: 5,
  rootMotion: {mode: 'auto', synchronization: 'speed'},
}
const distanceStrip: AnimationStrip = {
  ...strip,
  rootMotion: {mode: 'auto', synchronization: 'distance'},
}

// Accelerating stride. At half of the source duration, only 1/4 has elapsed spatially.
const analysis: RootAnalysis = {
  boneName: 'Hips',
  hasPosition: true,
  hasRotation: false,
  resolvedHorizontal: 'linear',
  extractsYaw: false,
  features: {
    kind: 'travel',
    horizontal: true,
    vertical: false,
    turning: false,
    distance: 2,
    displacement: 2,
    yaw: 0,
  },
  kind: 'travel',
  distance: 2,
  speed: 2,
  sample(ms) {
    const distance = 2 * ((ms - 200) / 1000) ** 2
    return {distance, x: distance, y: 0, z: 0, yaw: 0}
  },
  sourceAtDistance: (meters) => 200 + 1000 * Math.sqrt(meters / 2),
  correctModelPoint: jest.fn(),
  correct: jest.fn(),
}

const path: CharacterPathEvaluation = {
  status: 'active',
  pathId: 'road',
  pathKey: 'road',
  orient: true,
  progress: 50,
  holding: false,
  position: new Vector3(),
  tangent: new Vector3(),
  up: new Vector3(),
  tilt: 0,
  yaw: 0,
  distance: 5,
  totalLength: 10,
  clip: {
    id: 'path',
    pathId: 'road',
    pathKey: 'road',
    startMs: 0,
    endMs: 4000,
    progressCurve: progressRamp(10, 90),
    orient: true,
  },
}

test('respects source trims and repetition bounds when manual or without travel', () => {
  const manual: AnimationStrip = {
    ...strip,
    rootMotion: {mode: 'auto', synchronization: 'manual'},
  }
  expect(matchRootTime(manual, analysis, 2250, path, 2)).toBe(450)
  expect(matchRootTime(strip, analysis, 2250, {status: 'unbound'}, 2)).toBe(450)
  expect(matchRootTime(strip, analysis, 2250, path, 0)).toBe(450)
  expect(
    matchRootTime(strip, {...analysis, speed: 0, distance: 0}, 2250, path, 2),
  ).toBe(450)
  expect(matchRootTime(strip, analysis, 0, path, 2)).toBe(200)
  expect(matchRootTime(strip, analysis, 6000, path, 2)).toBe(1200)
})

test('starts at the trim point mid-path and distinguishes average speed from distance inversion', () => {
  // From the strip start to 1500 ms the path moves 1 world meter, or 0.5 model meters.
  expect(matchRootTime(strip, analysis, 1500, path, 2)).toBeCloseTo(450)
  expect(matchRootTime(distanceStrip, analysis, 1500, path, 2)).toBeCloseTo(700)
  expect(matchRootTime(distanceStrip, analysis, 3000, path, 2)).toBeCloseTo(200)
  expect(matchRootTime(distanceStrip, analysis, 3500, path, 2)).toBeCloseTo(700)
})

test('retraces a nonuniform path through pauses, backward seeks and a final hold', () => {
  const clip = {
    ...path.clip,
    progressCurve: [
      {time: 0, value: 80, interpolation: 'hold' as const},
      {time: 0.5, value: 80, interpolation: 'linear' as const},
      {time: 0.75, value: 50, interpolation: 'linear' as const},
      {time: 1, value: 70, interpolation: 'linear' as const},
    ],
  }
  for (const [time, expected] of [
    [2500, 450],
    [3000, 700],
    [5000, 700],
    [1500, 200],
    [2500, 450],
  ] as const) {
    expect(
      matchRootTime(
        strip,
        analysis,
        time,
        {...path, clip, holding: time >= 4000},
        1,
      ),
    ).toBeCloseTo(expected)
  }
})

test('continues free phase into a path and accounts for partial path influence', () => {
  const late = {
    ...path,
    clip: {...path.clip, startMs: 1500},
    motion: {
      firstStartMs: 1500,
      influence: 0.5,
      distanceBetween: (start: number, end: number) => (end - start) / 1000,
    },
  }
  expect(matchRootTime(distanceStrip, analysis, 1250, late, 1)).toBe(450)
  expect(matchRootTime(distanceStrip, analysis, 1500, late, 1)).toBe(700)
  expect(matchRootTime(distanceStrip, analysis, 2500, late, 1)).toBeCloseTo(
    200 + 1000 * Math.sqrt(0.5),
  )
})

test('compares scene speeds over the overlapping clip range, including both legs of a reversal', () => {
  expect(speedMismatch(analysis, path, 0.5)).toBe(false)
  expect(speedMismatch(analysis, path, 2)).toBe(false)
  expect(speedMismatch(analysis, path, 3)).toBe(true)
  expect(speedMismatch(analysis, path, 0.1, {...strip, startMs: 4000})).toBe(
    false,
  )
  const clip = {
    ...path.clip,
    progressCurve: [
      {time: 0, value: 0, interpolation: 'linear' as const},
      {time: 0.5, value: 100, interpolation: 'linear' as const},
      {time: 1, value: 0, interpolation: 'linear' as const},
    ],
  }
  expect(speedMismatch(analysis, {...path, clip}, 1)).toBe(true)
})

test('path sync owns gait phase while a path is active and falls back to the clip curve', () => {
  const eased: AnimationStrip = {
    ...strip,
    playbackCurve: [1 / 3, 0, 2 / 3, 1 / 3],
  }
  expect(matchRootTime(eased, analysis, 1250, path, 2)).toBeCloseTo(325)
  expect(
    matchRootTime(eased, analysis, 1250, {status: 'unbound'}, 2),
  ).toBeCloseTo(262.5)
})
