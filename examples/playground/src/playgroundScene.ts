// A self-contained DreamBird save. The solids are construction documents so the
// dimensions, profiles and operation parameters remain editable after loading.
type XYZ = [number, number, number]
type Material = {color: string; roughness: number; metalness?: number}
const vec = ([x, y, z]: XYZ) => ({x, y, z})
const cameraKey = 'Shot Camera'
const pathKey = 'Dolly Arc'
const focusKey = 'Focus'

const duration = 6

function track(
  id: string,
  path: string[],
  from: number,
  to: number,
  linear = false,
) {
  const frames = [0, 1].map((value) => ({
    id: id + value,
    position: value * duration,
    handles: linear ? [0.65, 0.65, 0.35, 0.35] : [0.65, 1, 0.35, 0],
    connectedRight: true,
    value: value === 0 ? from : to,
  }))
  return {
    trackIdByPropPath: {[JSON.stringify(path)]: id},
    trackData: {
      [id]: {
        type: 'BasicKeyframedTrack',
        keyframes: {
          byId: Object.fromEntries(frames.map((f) => [f.id, f])),
          allIds: Object.fromEntries(frames.map((f) => [f.id, true])),
        },
      },
    },
  }
}

export function createPlaygroundScene() {
  const ivory = {color: '#fff2d3', roughness: 0.55}
  const persimmon = {color: '#fb7134', roughness: 0.39}
  const ink = {color: '#323845', roughness: 0.47, metalness: 0.22}
  const brass = {color: '#ffca7d', roughness: 0.25, metalness: 0.7}
  const teal = {color: '#368c89', roughness: 0.47}
  const models: Record<string, unknown> = {}
  const placements = new Array<{
    key: string
    procedural: {schema: number; uid: string}
    position: ReturnType<typeof vec>
  }>()

  function solid(
    key: string,
    location: XYZ,
    [width, height, depth]: XYZ,
    material: Material,
    {
      bevel,
      radius,
      profile,
      op,
      rotation = [0, 0, 0],
      scale = [1, 1, 1],
    }: {
      bevel?: number
      radius?: number
      profile?: [number, number][]
      op?: 'cyl' | 'sphere'
      rotation?: XYZ
      scale?: XYZ
    } = {},
  ) {
    const position = vec(location)
    const base = profile
      ? {
          id: 'profile',
          kind: 'profileExtrusion',
          plane: 'XZ',
          height: {bind: 'height'},
          points: profile.map(([x, z], i) => ({id: 'p' + i, x, z})),
        }
      : {
          id: 'box',
          kind: 'box',
          size: ['width', 'height', 'depth'].map((bind) => ({bind})),
          anchor: 'bottomCenter',
        }
    const modifiers = []
    if (bevel) modifiers.push({id: 'bevel', kind: 'chamfer', width: bevel})
    if (radius)
      modifiers.push({
        id: 'op1',
        kind: 'operation',
        op,
        enabled: true,
        params:
          op === 'sphere'
            ? {radius, segments: 32}
            : {radius, height, segments: 48},
      })
    placements.push({
      key,
      position,
      procedural: {schema: 1, uid: 'courier-' + placements.length},
    })
    models[key] = {
      position,
      rotation: vec(rotation),
      scale: vec(scale),
      modelingParams: {width, height, depth},
      modelingDocument: JSON.stringify({
        schema: 1,
        semantics: 'solid-v1',
        unit: 'm',
        up: 'Y',
        pivot: [0, 0, 0],
        base,
        modifiers,
        slots: [{id: 'body', label: 'Body'}],
      }),
      // Stable slot key for the procedural body's first mesh and material (0:0).
      materialOverrides: {body_tbs0x9: material},
    }
  }
  function disc(
    key: string,
    at: XYZ,
    radius: number,
    height: number,
    material: Material,
    axis: 'x' | 'z' = 'z',
  ) {
    solid(key, at, [radius * 2, height, radius * 2], material, {
      op: 'cyl',
      radius,
      rotation: axis === 'x' ? [0, 0, -Math.PI / 2] : [Math.PI / 2, 0, 0],
    })
  }
  function bubble(key: string, at: XYZ, radii: XYZ, material: Material) {
    solid(key, at, [2, 2, 2], material, {op: 'sphere', radius: 1, scale: radii})
  }
  // Courier 01. All dimensions are in metres. The propeller's origin sits
  // on its shaft so that its X track also works in the exported document.
  const enamel = {color: '#e74329', roughness: 0.32}
  const rubber = {color: '#182439', roughness: 0.65}
  const sky = {color: '#65b5cc', roughness: 0.93}
  solid('Body', [0, 1.52, 0], [3.22, 0.81, 0.88], persimmon, {bevel: 0.2})
  disc('Cowling', [1.53, 1.93, 0], 0.56, 0.43, enamel, 'x')
  disc('Engine ring', [1.755, 1.93, 0], 0.5, 0.06, brass, 'x')
  disc('Engine', [1.8, 1.93, 0], 0.43, 0.08, ink, 'x')
  disc('Shaft', [1.91, 1.93, 0], 0.12, 0.25, brass, 'x')
  solid('Propeller', [1.96, 1.93, 0], [2.04, 0.085, 0.22], ink, {
    rotation: [-0.42, 0, -Math.PI / 2],
    profile: [
      [-1.02, 0],
      [-0.98, -0.077],
      [-0.63, -0.12],
      [0, -0.05],
      [0.63, -0.12],
      [0.98, -0.077],
      [1.02, 0],
      [0.98, 0.077],
      [0.63, 0.12],
      [0, 0.05],
      [-0.63, 0.12],
      [-0.98, 0.077],
    ],
  })
  bubble('Hub', [2.06, 1.93, 0], [0.19, 0.2, 0.2], persimmon)
  bubble('Cockpit rim', [-0.18, 2.28, 0], [0.6, 0.15, 0.37], ivory)
  bubble('Canopy', [-0.18, 2.32, 0], [0.52, 0.37, 0.32], teal)
  solid('Upper wing', [0.64, 2.84, 0], [1.18, 0.16, 5.1], enamel, {
    bevel: 0.075,
  })
  solid('Lower wing', [0.47, 1.48, 0], [1.12, 0.16, 4.76], persimmon, {
    bevel: 0.075,
  })
  solid('Tailplane', [-1.5, 2.02, 0], [0.81, 0.14, 1.95], enamel, {
    bevel: 0.065,
  })
  solid('Tail fin', [-1.52, 2.13, 0.07], [1.1, 0.14, 0.91], enamel, {
    rotation: [-Math.PI / 2, 0, 0],
    profile: [
      [-0.42, 0],
      [0.65, 0],
      [0.54, 0.24],
      [0.04, 0.83],
      [-0.1, 0.92],
      [-0.3, 0.92],
      [-0.42, 0.8],
    ],
  })
  for (const side of [-1, 1]) {
    const label = side === 1 ? 'Port' : 'Starboard'
    for (const [i, x] of [0.18, 0.93].entries()) {
      solid(
        label + ' strut ' + (i + 1),
        [x - 0.085, 1.61, side * 1.72],
        [0.065, 1.27, 0.068],
        ink,
        {rotation: [0, 0, -0.14]},
      )
    }
    solid(
      label + ' tip',
      [0.64, 2.836, side * 2.09],
      [1.19, 0.17, 0.19],
      ivory,
      {bevel: 0.075},
    )
    solid(label + ' gear', [0.73, 1.01, side * 0.54], [0.1, 0.65, 0.095], ink, {
      rotation: [-side * 0.28, 0, 0.31],
    })
    disc(label + ' tyre', [0.73, 1.01, side * 0.54], 0.32, 0.19, rubber)
    disc(label + ' hub', [0.73, 1.01, side * 0.64], 0.19, 0.035, ivory)
    disc(label + ' cap', [0.73, 1.01, side * 0.67], 0.085, 0.04, brass)
    disc(label + ' roundel', [-0.97, 1.93, side * 0.443], 0.23, 0.015, ivory)
    disc(label + ' insignia', [-0.97, 1.93, side * 0.454], 0.14, 0.016, teal)
  }

  // A layered, moveable paper diorama. Keep the camera arc clear of scenery.
  solid('Sky', [0, -8, -5.5], [240, 25, 0.18], sky)
  disc('Sun', [-8.3, 4.74, -5.2], 1.38, 0.13, {
    color: '#ffcd60',
    roughness: 0.84,
  })
  const snow = {color: '#fff6dd', roughness: 0.94}
  const cloud = (key: string, [x, y, z]: XYZ, size: number) => {
    bubble(key, [x, y, z], [1.45 * size, 0.32 * size, 0.54 * size], snow)
    bubble(
      key + ' peak',
      [x - 0.16 * size, y + 0.21 * size, z],
      [0.72 * size, 0.54 * size, 0.48 * size],
      snow,
    )
  }
  cloud('Cirrus', [-9.5, 3.95, -4.7], 1.14)
  cloud('Cumulus', [0.33, 3.67, -3.5], 0.94)
  cloud('Drift', [-5.63, 1.3, -1.59], 0.76)
  cloud('Slipstream', [2.95, 0.84, 0.14], 0.68)
  solid('Horizon', [0, -0.4, 0], [50, 0.2, 50], {
    color: '#84c8cc',
    roughness: 0.82,
  })
  solid(
    'Ridgeline',
    [-1, -0.25, -4.3],
    [76, 0.3, 3.6],
    {color: '#4297aa', roughness: 0.88},
    {
      rotation: [-Math.PI / 2, 0, 0],
      profile: [
        [-38, 0],
        [38, 0],
        [38, 2.4],
        [7, 2.8],
        [5.8, 1.74],
        [3.6, 3.3],
        [0.3, 0.82],
        [-1.6, 2.05],
        [-2.5, 1.52],
        [-4.4, 2.78],
        [-6, 1.34],
        [-8, 2.29],
        [-38, 2.7],
      ],
    },
  )

  const path = [
    [1.2, 2.1, 7.2],
    [4.2, 3.45, 6.8],
    [6.4, 4.7, 4.5],
  ] as XYZ[]
  return {
    definitionVersion: '0.4.0',
    revisionHistory: ['dreambird-courier-1'],
    sheetsById: {
      Scene: {
        staticOverrides: {
          byObject: {
            'Camera / Camera': {position: vec([3.05, 3.12, 4.28])},
            'Camera / Target': {position: vec([-0.62, 1.29, 0])},
            'Key Light': {position: vec([-8, 11, 7]), intensity: 2.3},
            Placements: {list: JSON.stringify(placements)},
            ...models,
            Paths: {list: JSON.stringify([{pathKey}])},
            [pathKey]: {
              points: JSON.stringify(
                path.map((p, i) => ({key: 'P' + (i + 1), position: vec(p)})),
              ),
            },
            Anchors: {list: JSON.stringify([focusKey])},
            [focusKey]: {position: vec([0.12, 1.87, 0])},
            Cameras: {list: JSON.stringify([{cameraKey}])},
            [cameraKey]: {
              position: vec(path[0]),
              pathKey,
              aimTarget: 'anchor:' + focusKey,
              sensorFit: 'HORIZONTAL',
              focalLength: 42,
            },
          },
        },
        sequence: {
          type: 'PositionalSequence',
          length: duration,
          subUnitsPerUnit: 24,
          tracksByObject: {
            [pathKey]: track('dolly', ['progress'], 0, 1),
            Propeller: track(
              'spin',
              ['rotation', 'x'],
              -0.42,
              -0.42 + 24 * Math.PI,
              true,
            ),
            'Key Light': track('sun', ['position', 'x'], -8, 8),
          },
        },
      },
    },
  }
}
