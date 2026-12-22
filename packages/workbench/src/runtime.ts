/** Shared editor services for the scene and animation entry points. */
import type {OnDiskState, ProjectId} from '@dreamerbird/core'
import type {ComponentPropsWithRef, ComponentType, Context} from 'react'
import {PortalContext as studioPortalContext} from 'reakit'
import getStudioInternal from './getWorkbench'
import {SequenceRowIconButton as StudioSequenceRowIconButton} from './panels/SequenceEditorPanel/DopeSheet/Left/AnyCompositeRow'
import type {ITransactionPrivateApi} from './StudioStore/StudioStore'
import StudioDetailPanelButton from './uiComponents/DetailPanelButton'
import StudioToolbarIconButton from './uiComponents/toolbar/ToolbarIconButton'
import StudioToolbarSwitchSelectContainer from './uiComponents/toolbar/ToolbarSwitchSelectContainer'
export {
  TrackMenu,
  TimelineAddMenu,
} from './panels/SequenceEditorPanel/DopeSheet/Left/TrackMenu'
export {timelineControls} from './panels/SequenceEditorPanel/timelineControls'
export {
  getProjectUserEditing,
  registerTransformEditing,
  registerKeyframeEditing,
  registerOutlineEditing,
  registerSequenceLengthEditing,
  getSequenceLengthEditing,
  useSequenceLengthEditing,
  type ProjectUserEditing,
} from './projectUserEditing'

type StudioInternals = {
  readonly initialized: Promise<void>
  readonly ui: {
    bindWorkspace(mount: (root: HTMLElement) => void): () => void
  }
  readonly _store: {
    protectProject(
      projectId: ProjectId,
    ): (state: unknown, apply: () => void) => void
    hasTemporaryChanges(): boolean
    getCommittedProjectState(projectId: ProjectId): OnDiskState | undefined
    applyCommittedProjectState(projectId: ProjectId, state: OnDiskState): void
    subscribeToProjectState(
      projectId: ProjectId,
      listener: (state: OnDiskState) => void,
      options?: {includeExternalChanges?: boolean},
    ): () => void
  }
  releaseProject(projectId: ProjectId): void
  transaction(
    fn: (api: ITransactionPrivateApi) => void,
    undoable?: boolean,
  ): unknown
}

export const getWorkbench: () => StudioInternals = getStudioInternal
export const PortalContext: Context<HTMLElement | null> = studioPortalContext

type ButtonComponent = ComponentType<ComponentPropsWithRef<'button'>>
export const SequenceRowIconButton: ButtonComponent =
  StudioSequenceRowIconButton
export const DetailPanelButton: ButtonComponent = StudioDetailPanelButton
export const ToolbarIconButton: ButtonComponent = StudioToolbarIconButton
export const ToolbarSwitchSelectContainer: ComponentType<
  ComponentPropsWithRef<'div'>
> = StudioToolbarSwitchSelectContainer

export {DetailPanelPortal} from './panels/DetailPanel/DetailPanelPortal'
export {pruneObjectFromOutlineCollections} from './panels/OutlinePanel/outlineOps/stateOps'
export {
  getSequenceEditorView,
  registerAdditionalSequenceRows,
  registerSequenceEditorView,
  revealAdditionalSequenceRows,
  type AdditionalSequenceRow,
} from './panels/SequenceEditorPanel/additionalRows'
export type {SequenceEditorPanelLayout} from './panels/SequenceEditorPanel/layout/layout'
export {
  registerCustomPropEditor,
  unregisterCustomPropEditor,
} from './propEditors/customPropEditors'
export type {ISimplePropEditorReactProps} from './propEditors/simpleEditors/ISimplePropEditorReactProps'
export {
  default as usePopover,
  PopoverAutoCloseLock,
} from './uiComponents/Popover/usePopover'
export type {ContextMenuItem} from './uiComponents/chordial/chordialInternals'
export {default as ContextMenu} from './uiComponents/simpleContextMenu/ContextMenu/ContextMenu'
export {default as useContextMenu} from './uiComponents/simpleContextMenu/useContextMenu'
export {default as useMenu} from './uiComponents/simpleContextMenu/useMenu'
export {default as useDrag} from './uiComponents/useDrag'
export {
  capturePropertyEdit,
  findPropertyKeyframeAtPosition,
  togglePropertyKeyframe,
} from './propEditors/propertyKeyframes'
export {default as BasicNumberInput} from './uiComponents/form/BasicNumberInput'
export {default as useRefAndState} from './utils/useRefAndState'
export {CompactKeyframeButton} from './propEditors/NextPrevKeyframeCursors'
export {PropertyNumberField} from './panels/DetailPanel/DeterminePropEditorForDetail/PropertyNumberField'
export {registerDetailSection} from './propEditors/detailSections'
export {
  CurveEditor,
  EasingPopover,
} from './panels/SequenceEditorPanel/DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/CurveEditorPopover/CurveEditorPopover'
export {
  PLAYBACK_PRESETS,
  handlesFromCssCubicBezierArgs,
} from './panels/SequenceEditorPanel/DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/CurveEditorPopover/shared'
export {
  treeRegistry,
  parseTreeLayout,
} from './panels/OutlinePanel/outlineOps/treeLayout'

// Scene modules are emitted separately. Keep editor components and their
// registries in the same runtime instance as the timeline and inspector.
export {
  PropertyPanelField,
  PropertyPanelSection,
} from './uiComponents/propertyPanel'
export {default as ObjectDetails} from './panels/DetailPanel/ObjectDetails'
export {
  registerSharedInspector,
  useSharedInspector,
  type InspectorProps,
  type InspectorSection,
} from './panels/DetailPanel/sharedInspector'
export {
  registerSharedTimelineEditor,
  type CreationKind,
} from './panels/SequenceEditorPanel/sharedTimelineEditor'
export {outlineSelection} from './selectors'
