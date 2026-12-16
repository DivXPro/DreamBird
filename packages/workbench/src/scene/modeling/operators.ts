import type {EditableMeshOp} from './editableMeshTools'
import type {MeshStep} from './meshStep'
import {transformOperators} from '../viewportKeymap'
import type {FaceSelection} from './selection'
import {bevelStart} from './kernel'
import {
  booleanOps,
  generator,
  maxEffects,
  maxOpenings,
  patternKinds,
  type BooleanOp,
  type Effect,
  type MeshEditOp,
  type Shape,
} from './document'
import {primitiveKinds, type PrimitiveKind} from './primitiveModel'
import {drawTools, type DrawTool} from './profileDrawModel'
import {deformTools, solidTools} from './viewportControls'
import {operationGroup, quickKinds, surfaceTools} from './modifierTools'
import type {Constraint} from './topology'
import type {Mode} from './topology'

// Tool is a stable gesture discriminator, not a keyboard binding. The same
// descriptor drives search, the toolbar, context menu and keyboard dispatch.
type Descriptor = {id: string; label: string; chord?: string}
export const meshOperators = {
  ...transformOperators,
  P: {id: 'mesh.push_pull', label: 'push', chord: 'Shift+P'},
  E: {id: 'mesh.extrude', label: 'faceDetail', chord: 'E'},
  I: {id: 'mesh.inset', label: 'inset', chord: 'I'},
  V: {id: 'mesh.chamfer', label: 'edgeBevel'},
  L: {id: 'mesh.loopcut', label: 'loopCut', chord: 'Ctrl+R'},
  K: {id: 'mesh.plane_cut', label: 'planeCut', chord: 'Shift+K'},
  B: {id: 'mesh.bevel', label: 'fillet', chord: 'Ctrl+B'},
  H: {id: 'mesh.shell', label: 'shell'},
  T: {id: 'mesh.subdivide', label: 'split'},
  J: {id: 'mesh.merge_center', label: 'weld', chord: 'M'},
  F: {id: 'mesh.bridge_faces', label: 'bridge'},
} as const
export type Tool = keyof typeof meshOperators
export function operator(tool: Tool): Descriptor {
  return meshOperators[tool]
}
type Pick = NonNullable<ReturnType<FaceSelection['read']>>
export function toolsFor(
  pick: Pick | null,
  cursorPivot = false,
  room = true,
): Tool[] {
  if (!pick) return []
  const tools: Tool[] = []
  if (pick.pinned && pick.anchors?.length) {
    tools.push('G')
    if (pick.anchors.length >= 6 || cursorPivot) tools.push('R', 'S')
    if (pick.mode === 'vertex' && pick.count === 2) tools.push('J')
    if (pick.mode === 'face') {
      if (pick.count === 1) tools.push('H')
      if (pick.count === 2) tools.push('F')
      if (
        pick.count === 1 &&
        pick.normal &&
        pick.role !== undefined &&
        pick.role < bevelStart
      )
        tools.push('P')
      if (pick.count! <= 64) tools.push('E', 'I')
    }
    if (pick.mode === 'edge') {
      if (pick.count! <= 64) tools.push('V', 'B')
      if (pick.count === 1) tools.push('L', 'T')
    }
  }
  return room ? [...tools, 'K'] : tools.filter((tool) => tool === 'P')
}
export const groupTools = ['profile', 'modify', 'deform', 'surface'] as const
export type GroupTool = (typeof groupTools)[number]
export const creationTools = ['box', 'primitive', 'sketch'] as const
export type CreationTool = (typeof creationTools)[number]

export const selectionModes = ['vertex', 'edge', 'face'] as const
export const constraintModes = [
  'above',
  'below',
  'center',
  'min',
  'max',
] as const
export type Create = (kind: CreationTool, initialKind?: PrimitiveKind) => void
export type Action = Descriptor & {
  run: () => void
  toolGroup?: ToolRequest['group']
  gesture?: Tool
  active?: boolean
  searchOnly?: boolean
}
export type Label = (key: string) => string

export type ToolRequest =
  | {group: 'convertTopology'}
  | {group: 'editableTopology'; intent?: 'fill' | 'merge' | 'delete'}
  | {group: 'repeatEdit'; edit: Effect; repeat?: boolean}
  | {
      group: 'meshObjects'
      initialOp: 'join' | 'separate' | 'duplicate' | 'loose'
    }
  | {group: 'knife'}
  | {
      group: 'meshEdit'
      initialOp: MeshEditOp | EditableMeshOp
      edit?: Extract<Effect, {kind: 'meshEdit'}>
    }
  | {
      group: 'profile'
      initialOp?: DrawTool
      edit?: Extract<Effect, {kind: 'operation'}>
    }
  | {
      group: 'modify' | 'deform'
      initialOp?: string
      edit?: Extract<Effect, {kind: 'operation'}>
    }
  | {
      group: 'surface'
      initialOp?: (typeof surfaceTools)[number]
      edit?: Extract<Effect, {kind: 'operation' | 'facePaint'}>
    }
  | {group: 'pattern'; initialOp?: (typeof patternKinds)[number]; edit?: Effect}
  | {group: 'boolean'; initialOp: BooleanOp}
  | {group: 'constraint'; initialOp?: Constraint['mode']; edit?: Constraint}
  | {group: 'geometry'}
  | {group: 'exportModel'}
  | {
      group: 'recipe'
      asset?: Extract<Effect, {kind: 'recipe'}>['asset']
      edit?: Extract<Effect, {kind: 'operation' | 'recipe'}>
    }
  | {group: 'opening'; id: string}
  | {group: 'base'}

export function adjustment(edit: Effect): ToolRequest | undefined {
  if (!edit.enabled) return
  if (edit.kind === 'meshEdit' && edit.amount !== undefined)
    return {group: 'meshEdit', initialOp: edit.op, edit}
  if (edit.kind === 'operation')
    return {group: operationGroup(edit.op) ?? 'recipe', edit}
  if (edit.kind === 'recipe') return {group: 'recipe', edit}
  if (edit.kind === 'constraint') return {group: 'constraint', edit}
  if (edit.kind === 'facePaint') return {group: 'surface', edit}
  if (quickKinds.includes(edit.kind)) return {group: 'pattern', edit}
}

export function creationActions(
  label: Label,
  title: string,
  names: readonly string[],
  create: Create,
): Action[] {
  const labels = {box: label('add'), primitive: title, sketch: label('draw')}
  return [
    ...creationTools.map((kind) => ({
      id: 'add.' + kind,
      label: labels[kind],
      run: () => create(kind),
    })),
    ...primitiveKinds.map((kind, i) => ({
      id: 'add.' + kind,
      label: names[i],
      searchOnly: true,
      run: () => create('primitive', kind),
    })),
  ]
}

// Both the inspector and the keyboard use the same selection transitions.
// Selecting the current mode is idempotent. Exit is an explicit command.
export function selectMode(faces: FaceSelection, next?: Mode) {
  if (!next) faces.stop()
  else if (faces.read()?.mode !== next) faces.toggle(next)
}

export function selectionActions(label: Label, faces: FaceSelection): Action[] {
  const editing = !!faces.read()
  const actions: Action[] = []
  if (editing) {
    const add = (
      op: 'all' | 'none' | 'invert' | 'loop' | 'ring',
      name: string,
      chord?: string,
    ) =>
      actions.push({
        id: 'select.' + op,
        label: label(name),
        chord,
        run: () => faces.select(op),
      })
    add('all', 'selectAll', 'A')
    add('none', 'deselectAll', 'Alt+A')
    add('invert', 'invertSelection', 'Ctrl+I')
    if (faces.read()?.mode === 'edge') {
      add('loop', 'edgeLoop')
      add('ring', 'edgeRing')
    }
    actions.push({
      id: 'select.xray',
      label: label('xray'),
      active: faces.read()?.xray,
      chord: 'Alt+Z',
      run: () => faces.toggleXray(),
    })
  }
  return [
    {
      id: editing ? 'object.exit' : 'object.edit',
      label: label(editing ? 'objectMode' : 'editMode'),
      chord: 'Tab',
      run: () => selectMode(faces, editing ? undefined : 'face'),
    },
    ...actions,
    ...selectionModes.map((mode, index) => ({
      id: 'select.' + mode,
      label: label(mode),
      chord: editing ? String(index + 1) : undefined,
      run: () => selectMode(faces, mode),
    })),
  ]
}

// Exclude operations with a single object's construction plane or base
// dimensions. A local mesh step can be applied once per selected mesh.
export const groupStepTools: readonly Exclude<MeshStep['tool'], 'G'>[] = [
  'E',
  'I',
  'B',
  'V',
  'T',
  'L',
  'H',
  'F',
  'J',
]

export function gestureActions(
  label: Label,
  pick: Pick | null,
  cursorPivot: boolean,
  room: boolean,
  start: (tool: Tool) => void,
  members?: Pick[],
): Action[] {
  let tools = toolsFor(pick, cursorPivot, room)
  if (members) {
    tools = tools.filter((t) => 'GRS'.includes(t))
    if (pick && room) tools.push('K')
    if (members.length && room) {
      const choices = members.map((p) => toolsFor(p))
      tools.push(
        ...groupStepTools.filter((t) =>
          choices.every((list) => list.includes(t)),
        ),
      )
    }
  }
  return tools.map((tool) => ({
    ...operator(tool),
    gesture: tool,
    label: label(operator(tool).label),
    run: () => start(tool),
  }))
}

export function canAddOpening(shape: Shape, pick: Pick | null) {
  return (
    shape.kind === 'box' &&
    !generator(shape) &&
    !shape.effects?.some(
      (e) =>
        e.enabled &&
        e.kind === 'operation' &&
        primitiveKinds.some((k) => k === e.op),
    ) &&
    (shape.openings?.length ?? 0) < maxOpenings &&
    (!pick?.pinned ||
      (pick.mode === 'face' &&
        pick.count === 1 &&
        (pick.role === undefined || pick.role <= 1)))
  )
}

export function hasRoom(shape: Shape) {
  return (shape.effects?.length ?? 0) < maxEffects
}

// Each member must qualify on its own. Two isolated faces on different
// meshes cannot be dissolved together, even though the toolbar count is two.
export function meshEditActions(
  label: Label,
  picks: Pick[],
  open: (request: Extract<ToolRequest, {group: 'meshEdit'}>) => void,
): Action[] {
  if (
    !picks.length ||
    !picks.every(
      (p) => p.mode === picks[0].mode && p.pinned && p.anchors?.length,
    )
  )
    return []
  const actions: Action[] = []
  const edit = (initialOp: MeshEditOp, chord?: string) =>
    actions.push({
      id: 'mesh.' + initialOp,
      label: label(initialOp),
      chord,
      run: () => open({group: 'meshEdit', initialOp}),
    })
  const {mode} = picks[0]
  if (mode === 'face') {
    if (picks.every((p) => p.count! <= 64)) {
      edit('deleteFaces', 'X')
      if (picks.every((p) => p.count! >= 2)) edit('dissolveFaces', 'Ctrl+X')
    }
  } else {
    if (mode === 'edge') {
      edit('deleteEdges', 'X')
      edit('dissolveEdges', 'Ctrl+X')
      edit('subdivideEdges')
      edit('edgeSlide')
    } else {
      edit('deleteVertices', 'X')
      edit('dissolveVertices', 'Ctrl+X')
      edit('vertexSlide', 'Shift+V')
    }
    edit('fill', 'F')
    edit('gridFill')
    if (picks.every((p) => p.anchors!.length >= 6)) edit('mergeDistance')
  }
  return actions
}

export function toolActions(
  label: Label,
  shape: Shape,
  pick: Pick | null,
  hasPeer: boolean,
  open: (request: ToolRequest) => void,
): Action[] {
  const actions: Action[] = []
  function add(id: string, title: string, request: ToolRequest) {
    actions.push({
      id,
      label: title,
      toolGroup: request.group,
      run: () => open(request),
    })
  }
  if (!hasRoom(shape)) return actions
  if (pick) {
    actions.push({
      id: 'mesh.knife',
      label: label('knife'),
      chord: 'K',
      run: () => open({group: 'knife'}),
    })
    actions.push(...meshEditActions(label, [pick], open))
  }
  for (const group of groupTools)
    add('tools.' + group, label('recipeGroup.' + group), {group})
  for (const op of [...solidTools, ...deformTools])
    add('mesh.' + op, label(op), {
      group: solidTools.includes(op) ? 'modify' : 'deform',
      initialOp: op,
    })
  const canGenerate =
    shape.kind !== 'mesh' &&
    !shape.effects?.some((e) => e.enabled) &&
    !(shape.bevel && !shape.bevelDisabled) &&
    !(shape.kind === 'box' && shape.openings?.some((o) => o.enabled))
  for (const op of drawTools) {
    if (
      !canGenerate &&
      (op === 'bezierSweep' || op === 'nurbsSweep') &&
      !generator(shape)
    )
      continue
    add(
      'profile.' + op,
      label('recipeGroup.profile') +
        ' · ' +
        label(op === 'extrude2d' ? 'extrude' : op),
      {group: 'profile', initialOp: op},
    )
  }
  for (const op of surfaceTools) {
    if (
      op === 'mat' &&
      !(pick?.pinned && pick.mode === 'face' && pick.parts?.length)
    )
      continue
    add('surface.' + op, label('surface.' + op), {
      group: 'surface',
      initialOp: op,
    })
  }
  for (const op of patternKinds) {
    if (!canGenerate && !['mirror', 'linearArray', 'radialArray'].includes(op))
      continue
    add('pattern.' + op, label('generator') + ' · ' + label(op), {
      group: 'pattern',
      initialOp: op,
    })
  }
  if (hasPeer) {
    for (const op of booleanOps)
      add('boolean.' + op, label('boolean') + ' · ' + label(op), {
        group: 'boolean',
        initialOp: op,
      })
    for (const op of constraintModes)
      add(
        'constraint.' + op,
        label('constraint') + ' · ' + label('constraint.' + op),
        {group: 'constraint', initialOp: op},
      )
  }
  add('tools.recipe', label('recipe'), {group: 'recipe'})
  add('tools.import', label('recipeImport'), {group: 'geometry'})
  return actions
}

export function openingActions(
  label: Label,
  shape: Shape,
  pick: Pick | null,
  add: (window: boolean) => void,
): Action[] {
  if (!canAddOpening(shape, pick)) return []
  return ['door', 'window'].map((key) => ({
    id: 'opening.' + key,
    label: label(key),
    run: () => add(key === 'window'),
  }))
}
