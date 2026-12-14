// A self-contained Studio save. The solids are construction documents so the
// dimensions, profiles and operation parameters remain editable after loading.
type XYZ = [number, number, number]
type Material = {color: string; roughness: number; metalness?: number}
const vec = ([x, y, z]: XYZ) => ({x, y, z})
const cameraKey = 'Shot Camera'
const pathKey = 'Dolly Arc'
const focusKey = 'Focus'

const duration = 6

function track(id: string, path: string[], from: number, to: number) {
  const frames = [0, 1].map((value) => ({
    id: id + value,
    position: value * duration,
    handles: [0.65, 1, 0.35, 0],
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
      turn = 0,
    }: {
      bevel?: number
      radius?: number
      profile?: [number, number][]
      turn?: number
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
        op: 'cyl',
        enabled: true,
        params: {radius, height, segments: 64},
      })
    placements.push({
      key,
      position,
      procedural: {schema: 1, uid: 'studio-' + placements.length},
    })
    models[key] = {
      position,
      rotation: vec([turn, 0, 0]),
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
  function cylinder(
    key: string,
    location: XYZ,
    radius: number,
    height: number,
    material: Material,
    forward = false,
  ) {
    // Generated cylinders pivot at the centre. Describe the stack by faces.
    const center: XYZ = [...location]
    center[forward ? 2 : 1] += height / 2
    solid(key, center, [radius * 2, height, radius * 2], material, {
      radius,
      turn: forward ? Math.PI / 2 : 0,
    })
  }

  // Rangefinder
  solid('Body', [0, 0.96, 0], [3.22, 1.42, 1.02], persimmon, {bevel: 0.13})
  solid('Top Plate', [0, 2.21, 0], [3.26, 0.51, 1.06], ivory, {bevel: 0.08})
  solid('Base Plate', [0, 0.91, 0], [3.2, 0.15, 1], ivory, {bevel: 0.055})
  solid('Viewfinder', [-1.12, 2.29, 0.52], [0.6, 0.32, 0.11], ink, {
    bevel: 0.04,
  })
  solid('Finder Glass', [-1.12, 2.36, 0.585], [0.38, 0.18, 0.04], teal)
  cylinder('Shutter Bezel', [1.12, 2.72, 0], 0.255, 0.075, brass)
  cylinder('Shutter', [1.12, 2.795, 0], 0.195, 0.1, persimmon)
  cylinder('Film Dial', [-1.04, 2.72, 0], 0.34, 0.14, ink)
  cylinder('Lens Mount', [0.06, 1.8, 0.49], 0.84, 0.15, brass, true)
  cylinder('Lens Barrel', [0.06, 1.8, 0.64], 0.78, 0.42, ink, true)
  cylinder('Filter Ring', [0.06, 1.8, 1.06], 0.72, 0.06, ivory, true)
  cylinder('Aperture', [0.06, 1.8, 1.12], 0.65, 0.065, ink, true)
  cylinder(
    'Front Element',
    [0.06, 1.8, 1.185],
    0.48,
    0.04,
    {color: '#49879a', roughness: 0.17, metalness: 0.45},
    true,
  )
  cylinder(
    'Lens Glint',
    [-0.115, 2.0, 1.225],
    0.1,
    0.008,
    {color: '#c4f5f9', roughness: 0.21},
    true,
  )
  cylinder('Lens Spark', [0.05, 2.09, 1.225], 0.042, 0.008, ivory, true)
  cylinder('Meter', [1.17, 2.45, 0.53], 0.095, 0.022, persimmon, true)

  // Turntable and stage
  cylinder('Plinth', [0, 0.05, 0], 2.12, 0.72, teal)
  cylinder('Plinth Trim', [0, 0.77, 0], 2.12, 0.04, brass)
  cylinder('Turntable', [0, 0.81, 0], 2.12, 0.1, ivory)
  solid('Floor', [0, -0.1, 0], [35, 0.15, 25], {
    color: '#edb790',
    roughness: 0.77,
  })
  solid('Backdrop', [0, 0, -4.6], [36, 14, 0.25], {
    color: '#8cbdba',
    roughness: 0.82,
  })

  function arch(key: string, span: number, z: number, material: Material) {
    const rise = 2.1
    const profile: [number, number][] = [[span, 0]]
    for (let i = 0; i <= 48; i++) {
      const angle = (Math.PI * i) / 48
      profile.push([span * Math.cos(angle), rise + span * Math.sin(angle)])
    }
    profile.push([-span, 0])
    solid(key, [-0.84, 0, z], [span * 2, 0.44, rise + span], material, {
      profile,
      turn: -Math.PI / 2,
    })
  }
  arch('Outer Arch', 4.2, -3.9, ivory)
  arch('Inner Arch', 3.68, -3.45, {color: '#eb9161', roughness: 0.71})
  arch('Alcove', 3.12, -3, {color: '#f8bd81', roughness: 0.74})

  solid('Steps', [2.65, 0.05, -1.4], [3.25, 1.65, 2.5], ivory, {
    turn: -Math.PI / 2,
    profile: [
      [0, 0],
      [3.25, 0],
      [3.25, 2.5],
      [2.6, 2.5],
      [2.6, 2],
      [1.95, 2],
      [1.95, 1.5],
      [1.3, 1.5],
      [1.3, 1],
      [0.65, 1],
      [0.65, 0.5],
      [0, 0.5],
    ],
  })

  const path = [
    [-3.8, 2.08, 8.1],
    [0, 2.45, 8],
    [3.9, 3.4, 7.8],
  ] as XYZ[]
  return {
    definitionVersion: '0.4.0',
    revisionHistory: ['playground-1'],
    sheetsById: {
      Scene: {
        staticOverrides: {
          byObject: {
            'Camera / Camera': {position: vec([1.25, 2.7, 4.53])},
            'Camera / Target': {position: vec([-0.41, 0.77, 0])},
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
            [focusKey]: {position: vec([0.06, 1.75, 0.18])},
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
            'Key Light': track('sun', ['position', 'x'], -8, 8),
          },
        },
      },
    },
  }
}
