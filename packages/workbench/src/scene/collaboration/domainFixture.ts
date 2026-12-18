import {boxDocument, encode} from '../modeling/document'
import {serializeCustomPose} from '../poseMode/poseValue'

export function domainFixture() {
  const position = {x: 0, y: 0, z: 0}
  const quad = encode({
    kind: 'mesh',
    data: [[], [], []],
    editable: {
      version: 1,
      generation: 0,
      nextId: 10,
      vertices: [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
      ].map((position, i) => ({id: i + 1, position})),
      edges: [
        [1, 2],
        [2, 3],
        [3, 4],
        [4, 1],
      ].map((vertices, i) => ({id: i + 5, vertices})),
      faces: [{id: 9, vertices: [1, 2, 3, 4]}],
    },
  })
  const entries = [
    ...['Box', 'Lamp', 'Panel', 'PanelCopy', 'Wall'].map((key, i) => ({
      key,
      position: {...position, x: i * 2},
      procedural: {
        schema: 1,
        uid: key.toLowerCase(),
        ...(key.startsWith('Panel') ? {resourceId: 'panels'} : {}),
      },
    })),
    {key: 'Actor', uid: 'actor', position, libraryEntryId: 'figure'},
    {key: 'Film', uid: 'film', position, primitive: 'box'},
  ]
  const animationTracks = JSON.stringify({
    version: 2,
    tracks: [
      {
        id: 'main',
        kind: 'object',
        strips: [
          {
            id: 'slide',
            assetId: 'local:object-transform',
            baked: true,
            actionId: 'travel',
            startMs: 0,
            sourceInMs: 0,
            sourceOutMs: 1000,
            objectChannels: ['position'],
            sourceDurationMs: 1000,
          },
        ],
      },
    ],
    actions: [
      {
        id: 'travel',
        channels: [
          {
            kind: 'position',
            keys: [
              {id: 'origin', timeMs: 0, value: position},
              {id: 'destination', timeMs: 1000, value: {...position, x: 1}},
            ],
          },
        ],
      },
    ],
  })
  const byObject: Record<string, Record<string, unknown>> = {
    Placements: {list: JSON.stringify(entries)},
    Box: {modelingDocument: boxDocument},
    Lamp: {modelingDocument: boxDocument},
    Panel: {modelingDocument: quad},
    PanelCopy: {modelingDocument: quad},
    Wall: {modelingDocument: boxDocument},
    Actor: {pose: serializeCustomPose({Head: {rotation: [0, 0, 0, 1]}})},
    Film: {animationTracks},
  }
  return {
    definitionVersion: '0.4.0',
    revisionHistory: ['baseline'],
    sheetsById: {
      Scene: {
        staticOverrides: {byObject},
        sequence: {
          type: 'PositionalSequence',
          length: 10,
          subUnitsPerUnit: 24,
          tracksByObject: {},
        },
      },
    },
  }
}

export const extrusion =
  'target | meshEdit(' +
  JSON.stringify(JSON.stringify([{op: 'extrude', face: 9, delta: [0, 0, 1]}])) +
  ')'
