import type {EditableCommand} from './editable'
import type {Mode} from './topology'
import type {Action, Label, ToolRequest} from './operators'
import type {FaceSelection} from './selection'

// IDs are local to one editable record. The palette intersects the available
// actions, while the preview builds a separate command from each frozen pick.
type Pick = NonNullable<ReturnType<FaceSelection['read']>>
type Spec = {
  label?: string
  chord?: string
  single?: boolean
  accepts: (mode: Mode, count: number) => boolean
  command: (
    mode: Mode,
    ids: number[],
    amount: number,
    options: MeshOptions,
  ) => EditableCommand
}
export type MeshOptions = {
  segments?: number
  profile?: number
  cuts?: number
  twist?: number
  span?: number
  offset?: number
}
const edge = (mode: Mode) => mode === 'edge'
const vertex = (mode: Mode) => mode === 'vertex'
function defineTools<T extends string>(specs: Record<T, Spec>) {
  return specs
}
const tools = defineTools({
  extrudeNormal: {
    single: true,
    accepts: (mode) => mode === 'face',
    command: (_, faces, distance) => ({
      op: 'extrude',
      faces,
      mode: 'normal',
      distance,
    }),
  },
  extrudeIndividual: {
    single: true,
    accepts: (mode) => mode === 'face',
    command: (_, faces, distance) => ({
      op: 'extrude',
      faces,
      mode: 'individual',
      distance,
    }),
  },
  bevel: {
    label: 'bevelEdges',
    chord: 'Ctrl+B',
    single: true,
    accepts: edge,
    command: (_, edges, amount, options) => ({
      op: 'bevel',
      edges,
      amount,
      segments: options.segments,
      profile: options.profile,
    }),
  },
  bridge: {
    label: 'mesh.bridgeLoops',
    single: true,
    accepts: (mode, n) => edge(mode) && n >= 6,
    command: (_, edges, _amount, options) => ({
      op: 'bridge',
      edges,
      cuts: options.cuts,
      twist: options.twist,
    }),
  },
  gridFill: {
    single: true,
    accepts: (mode, n) => edge(mode) && n >= 4 && n % 2 === 0,
    command: (_, edges, _amount, options) => ({
      op: 'gridFill',
      edges,
      span: options.span,
      offset: options.offset,
    }),
  },
  dissolveEdges: {
    chord: 'Ctrl+X',
    single: true,
    accepts: edge,
    command: (_, edges) => ({op: 'dissolve', edges}),
  },
  edgeSlide: {
    single: true,
    accepts: edge,
    command: (_, edges, factor) => ({op: 'slide', selection: {edges}, factor}),
  },
  vertexSlide: {
    chord: 'Shift+V',
    single: true,
    accepts: vertex,
    command: (_, vertices, factor) => ({
      op: 'slide',
      selection: {vertices},
      factor,
    }),
  },
  // Single-object fill, merge and delete keep their full topology panels.
  connect: {
    label: 'mesh.connect',
    chord: 'F',
    accepts: (mode, n) => vertex(mode) && n === 2,
    command: (_, vertices) => ({op: 'connect', vertices}),
  },
  fill: {
    chord: 'F',
    accepts: (mode, n) => mode !== 'face' && n >= 3,
    command: (mode, ids) =>
      edge(mode) ? {op: 'fill', edges: ids} : {op: 'fill', vertices: ids},
  },
  merge: {
    label: 'weld',
    chord: 'M',
    accepts: (mode, n) => vertex(mode) && n >= 2,
    command: (_, vertices) => ({op: 'merge', vertices}),
  },
  deleteVertices: {
    chord: 'X',
    accepts: vertex,
    command: (_, vertices) => ({
      op: 'delete',
      mode: 'vertices',
      selection: {vertices},
    }),
  },
  deleteEdges: {
    chord: 'X',
    accepts: edge,
    command: (_, edges) => ({op: 'delete', mode: 'edges', selection: {edges}}),
  },
  deleteFaces: {
    label: 'mesh.onlyFaces',
    chord: 'X',
    accepts: (mode) => mode === 'face',
    command: (_, faces) => ({
      op: 'delete',
      mode: 'onlyFaces',
      selection: {faces},
    }),
  },
})
export type EditableMeshOp = keyof typeof tools

export function editableTool(op: string): Spec | undefined {
  return Object.hasOwn(tools, op) ? tools[op as EditableMeshOp] : undefined
}

export function editableMeshActions(
  label: Label,
  picks: Pick[],
  multi: boolean,
  open: (request: Extract<ToolRequest, {group: 'meshEdit'}>) => void,
): Action[] {
  if (
    !picks.length ||
    picks.some((p) => !p.pinned || !p.count || p.mode !== picks[0].mode)
  )
    return []
  const actions: Action[] = []
  for (const initialOp of Object.keys(tools) as EditableMeshOp[]) {
    const spec: Spec = tools[initialOp]
    if (
      (!multi && !spec.single) ||
      !picks.every((p) => spec.accepts(p.mode, p.count!))
    )
      continue
    actions.push({
      id: 'mesh.' + initialOp,
      label: label(spec.label ?? initialOp),
      chord: spec.chord,
      run: () => open({group: 'meshEdit', initialOp}),
    })
  }
  return actions
}
