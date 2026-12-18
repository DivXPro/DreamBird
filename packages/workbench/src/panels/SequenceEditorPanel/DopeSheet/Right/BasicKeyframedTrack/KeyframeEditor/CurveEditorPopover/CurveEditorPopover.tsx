import BasicPopover from '@dreamerbird/workbench/uiComponents/Popover/BasicPopover'
import {Atom, prism, val, type Pointer} from '@dreamerbird/dataverse'
import type {KeyboardEvent} from 'react'
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import styled from 'styled-components'
import fuzzy from 'fuzzy'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import CurveSegmentEditor from './CurveSegmentEditor'
import EasingOption from './EasingOption'
import type {CSSCubicBezierArgsString, CubicBezierHandles} from './shared'
import {
  cssCubicBezierArgsFromHandles,
  handlesFromCssCubicBezierArgs,
  EASING_PRESETS,
  PLAYBACK_PRESETS,
  areEasingsSimilar,
} from './shared'
import {COLOR_BASE, COLOR_POPOVER_BACK} from './colors'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {useUIOptionGrid, Outcome} from './useUIOptionGrid'
import type {KeyframeConnectionWithAddress} from '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/selections'
import type {BasicKeyframe} from '@dreamerbird/core/types/public'
import {captureCurves} from '@dreamerbird/workbench/panels/SequenceEditorPanel/sharedGraph'
import type {SequenceEditorPanelLayout} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import {propertyTracks} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import {
  isProjectReadOnly,
  useProjectUserEditingCancel,
} from '@dreamerbird/workbench/projectUserEditing'

export const EasingPopover = styled(BasicPopover)`
  --popover-outer-stroke: transparent;
  --popover-inner-stroke: ${COLOR_POPOVER_BACK};
  border-radius: 2px;
  padding: 0;
`

const PRESET_COLUMNS = 3
const PRESET_SIZE = 53

const APPROX_TOOLTIP_HEIGHT = 25

const Grid = styled.div`
  background: ${COLOR_POPOVER_BACK};
  display: grid;
  grid-template-areas:
    'search  tween'
    'presets tween';
  grid-template-rows: 32px 1fr;
  grid-template-columns: ${PRESET_COLUMNS * PRESET_SIZE}px 120px;
  gap: 1px;
  height: 120px;
`

const OptionsContainer = styled.div`
  overflow: auto;
  grid-area: presets;

  display: grid;
  grid-template-columns: repeat(${PRESET_COLUMNS}, 1fr);
  grid-auto-rows: min-content;
  gap: 1px;

  overflow-y: scroll;
  scrollbar-width: none; /* Firefox */
  -ms-overflow-style: none; /* Internet Explorer 10+ */
  &::-webkit-scrollbar {
    /* WebKit */
    width: 0;
    height: 0;
  }
`

const SearchBox = styled.input.attrs({type: 'text'})`
  background-color: ${COLOR_BASE};
  border: none;
  border-radius: 2px;
  color: var(--theatre-ui-text, rgba(255, 255, 255, 0.8));
  padding: 6px;
  font-size: 12px;
  outline: none;
  cursor: text;
  text-align: left;
  width: 100%;
  height: 100%;
  box-sizing: border-box;

  grid-area: search;
  &[aria-invalid='true'] {
    box-shadow: inset 0 0 0 1px var(--theatre-ui-danger, #ff8080);
  }

  &:hover {
    background-color: var(--theatre-ui-recessed, #212121);
  }

  &:focus {
    background-color: var(--theatre-ui-input, rgba(16, 16, 16, 0.26));
    outline: 1px solid rgba(0, 0, 0, 0.35);
  }
`

const CurveEditorContainer = styled.div`
  grid-area: tween;
  background: ${COLOR_BASE};
`

const NoResultsFoundContainer = styled.div`
  grid-column: 1 / 4;
  padding: 6px;
  color: var(--theatre-text-muted);
`
/**
 * Tracking for what kinds of events are allowed to change the input's value.
 */
enum TextInputMode {
  /**
   * Initial mode, don't try to override the value.
   */
  init,
  /**
   * In `user` mode, the text input field does not update when the curve
   * changes so that the user's search is preserved.
   */
  user,
  /**
   * In `auto` mode, the text input field is continually updated to
   * a CSS cubic bezier args string to reflect the state of the curve.
   */
  auto,
  multipleValues,
}

type ICurveEditorPopoverProps = {
  layoutP: Pointer<SequenceEditorPanelLayout>
  /**
   * Called when user hits enter/escape
   */
  onRequestClose: (reason: string) => void
  canEdit: () => boolean

  curveConnection: KeyframeConnectionWithAddress
  additionalConnections: Array<KeyframeConnectionWithAddress>
}

const CurveEditorPopover: React.FC<ICurveEditorPopoverProps> = (props) => {
  const allConnections = useMemo(
    () => [props.curveConnection, ...props.additionalConnections],
    [props.curveConnection, ...props.additionalConnections],
  )

  // Pin the session, affected tracks and revision when the popover opens.
  // Shared edits never use the local transaction, even after disconnection.
  const [shared] = useState(() =>
    isProjectReadOnly(props.curveConnection.projectId)
      ? captureCurves(
          propertyTracks(val(props.layoutP.tree)),
          allConnections,
        ) ?? (false as const)
      : null,
  )
  const pending = useRef<string | null>(null)
  const [display, setDisplay] = useState<string | null>(null)
  function cancel() {
    pending.current = null
    discardTempValue(tempTransaction)
  }
  ////// `tempTransaction` //////
  /*
   * `tempTransaction` is used for all edits in this popover. The transaction
   * is discared if the user presses escape, otherwise it is committed when the
   * popover closes.
   */
  const tempTransaction = useRef<CommitOrDiscardOrRecapture | null>(null)
  useProjectUserEditingCancel(props.curveConnection.projectId, cancel)
  useEffect(() => {
    const unlock = getLock(allConnections)
    // Clean-up function, called when this React component unmounts.
    // When it unmounts, we want to commit edits that are outstanding
    return () => {
      unlock()
      const value = pending.current
      pending.current = null
      if (shared && value !== null && props.canEdit()) {
        void shared.submit(handlesFromCssCubicBezierArgs(value))
      } else if (props.canEdit()) tempTransaction.current?.commit()
      else discardTempValue(tempTransaction)
    }
  }, [tempTransaction])

  if (shared === false) return null
  const shown =
    display === null ? undefined : handlesFromCssCubicBezierArgs(display)
  ////// Keyframe and trackdata //////
  const easing: CubicBezierHandles = [
    props.curveConnection.left.handles[2],
    props.curveConnection.left.handles[3],
    props.curveConnection.right.handles[0],
    props.curveConnection.right.handles[1],
  ]

  return (
    <CurveEditor
      projectId={props.curveConnection.projectId}
      easing={shown ?? easing}
      hold={
        shown === undefined
          ? props.curveConnection.left.type === 'hold'
          : shown === null
      }
      backgroundConnections={props.additionalConnections}
      multiple={allConnections.some(
        areConnectedKeyframesTheSameAs(props.curveConnection),
      )}
      canEdit={() => props.canEdit() && (!shared || shared.ready())}
      onRequestClose={props.onRequestClose}
      onCancel={cancel}
      onEdit={(value, hovering) => {
        if (shared) {
          setDisplay(value)
          if (!hovering) pending.current = value
          return
        }
        if (value === null) discardTempValue(tempTransaction)
        else setTempValue(tempTransaction, allConnections, value)
      }}
    />
  )
}

type CurveEditorProps = Pick<
  ICurveEditorPopoverProps,
  'canEdit' | 'onRequestClose'
> & {
  projectId: KeyframeConnectionWithAddress['projectId']
  easing: CubicBezierHandles
  hold?: boolean
  multiple?: boolean
  backgroundConnections?: KeyframeConnectionWithAddress[]
  bounded?: boolean
  onEdit: (value: string | null, hovering: boolean) => void
  onCancel: () => void
}

export function CurveEditor(props: CurveEditorProps) {
  const {easing} = props
  const presets = props.bounded ? PLAYBACK_PRESETS : EASING_PRESETS
  ////// Text input data and reactivity //////
  const inputRef = useRef<HTMLInputElement>(null)

  // Select the easing string on popover open for quick copy&paste
  useLayoutEffect(() => {
    inputRef.current?.select()
    inputRef.current?.focus()
  }, [])

  const formatted = cssCubicBezierArgsFromHandles(easing)
  const [inputValue, setInputValue] = useState<string>(
    props.multiple ? '' : formatted,
  )

  const [textInputMode, setTextInputMode] = useState(
    props.multiple ? TextInputMode.multipleValues : TextInputMode.init,
  )
  const [edit, setEdit] = useState<CSSCubicBezierArgsString | null>(null)
  const [preview, setPreview] = useState<CSSCubicBezierArgsString | null>(null)
  const [invalid, setInvalid] = useState(false)

  const onInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!props.canEdit()) return
    const value = event.target.value
    setTextInputMode(TextInputMode.user)
    setInputValue(value)
    setPreview(null)
    const handles = handlesFromCssCubicBezierArgs(value)
    const valid =
      handles && (!props.bounded || handles.every((n) => n >= 0 && n <= 1))
    setInvalid(Boolean(value) && !valid && !/^[A-Za-z]/.test(value))
    setEdit(valid ? value : null)
  }
  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') e.preventDefault()
    if (e.key === 'ArrowDown' && displayedPresets.length) {
      grid.focusFirstItem()
      optionsRef.current[displayedPresets[0].label]?.current?.focus()
    }
  }

  useEffect(() => {
    if (textInputMode === TextInputMode.auto) {
      setInputValue(props.multiple && !edit && !preview ? '' : formatted)
    }
  }, [textInputMode, formatted, props.multiple, edit, preview])

  // Only user actions start a transaction. Opening the editor or hovering
  // and leaving a preset must not round or overwrite the original handles.
  useEffect(() => {
    if (
      props.canEdit() &&
      textInputMode !== TextInputMode.init &&
      textInputMode !== TextInputMode.multipleValues
    )
      props.onEdit(preview ?? edit, preview !== null)
  }, [preview, edit, textInputMode])

  //////  Curve editing reactivity //////
  const onCurveChange = (newHandles: CubicBezierHandles) => {
    if (!props.canEdit()) return
    setTextInputMode(TextInputMode.auto)
    if (props.bounded) {
      newHandles[1] = Math.min(1, Math.max(0, newHandles[1]))
      newHandles[3] = Math.min(1, Math.max(0, newHandles[3]))
    }
    setInvalid(false)
    setPreview(null)
    const value = cssCubicBezierArgsFromHandles(newHandles)
    setInputValue(value)
    setEdit(value)

    // ensure that the text input is selected when curve is changing.
    inputRef.current?.select()
    inputRef.current?.focus()
  }

  ////// Preset reactivity //////
  const displayedPresets = useMemo(() => {
    const isInputValueAQuery = /^[A-Za-z]/.test(inputValue)

    if (isInputValueAQuery) {
      return fuzzy
        .filter(inputValue, presets, {
          extract: (el) => el.label,
        })
        .map((result) => result.original)
    } else {
      return presets
    }
  }, [inputValue, presets])

  // Use the first preset in the search when the displayed presets change
  useEffect(() => {
    if (
      textInputMode === TextInputMode.user &&
      /^[A-Za-z]/.test(inputValue) &&
      displayedPresets[0]
    )
      setEdit(displayedPresets[0].value)
  }, [displayedPresets])

  ////// Option grid specification and reactivity //////
  const onEasingOptionMouseOver = (item: {label: string; value: string}) => {
    if (
      textInputMode === TextInputMode.init ||
      textInputMode === TextInputMode.multipleValues
    )
      setTextInputMode(TextInputMode.auto)
    setPreview(item.value)
  }
  const onEasingOptionMouseOut = () => setPreview(null)
  const onSelectEasingOption = (item: {label: string; value: string}) => {
    if (!props.canEdit()) return Outcome.Handled
    props.onEdit(item.value, false)
    props.onRequestClose('selected easing option')

    return Outcome.Handled
  }

  // A map to store all html elements corresponding to easing options
  const optionsRef = useRef(
    presets.reduce(
      (acc, curr) => {
        acc[curr.label] = {current: null}

        return acc
      },
      {} as {[key: string]: {current: HTMLDivElement | null}},
    ),
  )

  const [optionsContainerRef, optionsContainer] =
    useRefAndState<HTMLDivElement | null>(null)
  // Keep track of option container scroll position
  const [optionsScrollPosition, setOptionsScrollPosition] = useState(0)
  useEffect(() => {
    const listener = () => {
      setOptionsScrollPosition(optionsContainer?.scrollTop ?? 0)
    }
    optionsContainer?.addEventListener('scroll', listener)
    return () => optionsContainer?.removeEventListener('scroll', listener)
  }, [optionsContainer])

  const grid = useUIOptionGrid({
    items: displayedPresets,
    uiColumns: PRESET_COLUMNS,
    onSelectItem: onSelectEasingOption,
    canVerticleExit(exitSide) {
      if (exitSide === 'top') {
        inputRef.current?.select()
        inputRef.current?.focus()
        return Outcome.Handled
      }
      return Outcome.Passthrough
    },
    renderItem: ({item: preset, select}) => (
      <EasingOption
        key={preset.label}
        easing={preset}
        tabIndex={0}
        role="button"
        aria-label={preset.label}
        ref={optionsRef.current[preset.label]}
        onMouseEnter={() => onEasingOptionMouseOver(preset)}
        onMouseLeave={onEasingOptionMouseOut}
        onClick={(e) => select(e.nativeEvent)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            e.stopPropagation()
            select(e.nativeEvent)
          }
        }}
        tooltipPlacement={
          (optionsRef.current[preset.label].current?.offsetTop ?? 0) -
            (optionsScrollPosition ?? 0) <
          PRESET_SIZE + APPROX_TOOLTIP_HEIGHT
            ? 'bottom'
            : 'top'
        }
        isSelected={areEasingsSimilar(
          easing,
          handlesFromCssCubicBezierArgs(preset.value),
        )}
      />
    ),
  })

  // When the user navigates highlight between presets, focus the preset el and set the
  // easing data to match the highlighted preset
  useLayoutEffect(() => {
    if (
      props.canEdit() &&
      grid.currentSelection !== null &&
      !inputRef.current?.matches(':focus') // prevents taking focus away from input
    ) {
      const maybePresetEl =
        optionsRef.current?.[grid.currentSelection.label]?.current
      maybePresetEl?.focus()
      setPreview(null)
      setInvalid(false)
      setTextInputMode(TextInputMode.user)
      setEdit(grid.currentSelection.value)
      const isInputValueAQuery = /^[A-Za-z]/.test(inputValue)
      if (!isInputValueAQuery) {
        setInputValue(grid.currentSelection.value)
      }
    }
  }, [grid.currentSelection])

  return (
    <Grid
      data-curve-editor={props.bounded ? 'playback' : 'keyframe'}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape' || event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') props.onCancel()
          else if (preview !== null && props.canEdit())
            props.onEdit(preview, false)
          props.onRequestClose('key ' + event.key)
        }
      }}
    >
      <SearchBox
        value={inputValue}
        placeholder={
          textInputMode === TextInputMode.multipleValues
            ? 'Multiple easings selected'
            : 'Search presets...'
        }
        aria-invalid={invalid}
        aria-label="Cubic Bézier"
        onChange={onInputChange}
        ref={inputRef}
        onKeyDown={onSearchKeyDown}
      />
      <OptionsContainer
        ref={optionsContainerRef}
        onKeyDown={(evt) => grid.onParentEltKeyDown(evt)}
      >
        {grid.gridItems}
        {grid.gridItems.length === 0 ? (
          <NoResultsFoundContainer>No results found</NoResultsFoundContainer>
        ) : undefined}
      </OptionsContainer>
      <CurveEditorContainer onClick={() => inputRef.current?.focus()}>
        <CurveSegmentEditor
          projectId={props.projectId}
          shared={!props.bounded && isProjectReadOnly(props.projectId)}
          easing={easing}
          hold={props.hold}
          backgroundConnections={props.backgroundConnections ?? []}
          onCurveChange={onCurveChange}
        />
      </CurveEditorContainer>
    </Grid>
  )
}

export default CurveEditorPopover

function setTempValue(
  tempTransaction: React.MutableRefObject<CommitOrDiscardOrRecapture | null>,
  keyframeConnections: Array<KeyframeConnectionWithAddress>,
  newCurveCssCubicBezier: string,
): void {
  tempTransaction.current?.discard()
  tempTransaction.current = null

  const handles = handlesFromCssCubicBezierArgs(newCurveCssCubicBezier)
  if (handles === null) {
    tempTransaction.current = transactionSetHold(keyframeConnections)
  } else {
    tempTransaction.current = transactionSetCubicBezier(
      keyframeConnections,
      handles,
    )
  }
}

function discardTempValue(
  tempTransaction: React.MutableRefObject<CommitOrDiscardOrRecapture | null>,
): void {
  tempTransaction.current?.discard()
  tempTransaction.current = null
}

function transactionSetCubicBezier(
  keyframeConnections: Array<KeyframeConnectionWithAddress>,
  handles: CubicBezierHandles,
): CommitOrDiscardOrRecapture {
  return getWorkbench().tempTransaction(({stateEditors}) => {
    const {setHandlesForKeyframe, setKeyframeType: setKeyframeType} =
      stateEditors.coreByProject.historic.sheetsById.sequence

    for (const {
      projectId,
      sheetId,
      objectKey,
      trackId,
      left,
      right,
    } of keyframeConnections) {
      setHandlesForKeyframe({
        projectId,
        sheetId,
        objectKey,
        trackId,
        keyframeId: left.id,
        start: [handles[0], handles[1]],
      })
      setHandlesForKeyframe({
        projectId,
        sheetId,
        objectKey,
        trackId,
        keyframeId: right.id,
        end: [handles[2], handles[3]],
      })
      setKeyframeType({
        projectId,
        sheetId,
        objectKey,
        trackId,
        keyframeId: left.id,
        keyframeType: 'bezier',
      })
    }
  })
}

function transactionSetHold(
  keyframeConnections: Array<KeyframeConnectionWithAddress>,
): CommitOrDiscardOrRecapture {
  return getWorkbench().tempTransaction(({stateEditors}) => {
    const {setKeyframeType: setKeyframeType} =
      stateEditors.coreByProject.historic.sheetsById.sequence

    for (const {
      projectId,
      sheetId,
      objectKey,
      trackId,
      left,
    } of keyframeConnections) {
      setKeyframeType({
        projectId,
        sheetId,
        objectKey,
        trackId,
        keyframeId: left.id,
        keyframeType: 'hold',
      })
    }
  })
}

/**
 * n mod m without negative results e.g. `mod(-1,5) = 4` contrasted with `-1 % 5 = -1`.
 *
 * ref: https://web.archive.org/web/20090717035140if_/javascript.about.com/od/problemsolving/a/modulobug.htm
 */
export function mod(n: number, m: number) {
  return ((n % m) + m) % m
}

function areConnectedKeyframesTheSameAs({
  left: left1,
  right: right1,
}: {
  left: BasicKeyframe
  right: BasicKeyframe
}) {
  return ({
    left: left2,
    right: right2,
  }: {
    left: BasicKeyframe
    right: BasicKeyframe
  }) =>
    left1.handles[2] !== left2.handles[2] ||
    left1.handles[3] !== left2.handles[3] ||
    right1.handles[0] !== right2.handles[0] ||
    right1.handles[1] !== right2.handles[1]
}

const {isCurveEditorOpenD, isConnectionEditingInCurvePopover, getLock} =
  (() => {
    const connectionsInCurvePopoverEdit = new Atom<
      Array<KeyframeConnectionWithAddress>
    >([])

    return {
      getLock(connections: Array<KeyframeConnectionWithAddress>) {
        connectionsInCurvePopoverEdit.set(connections)

        return function unlock() {
          connectionsInCurvePopoverEdit.set([])
        }
      },
      isCurveEditorOpenD: prism(() => {
        return connectionsInCurvePopoverEdit.prism.getValue().length > 0
      }),
      // must be run in a prism
      isConnectionEditingInCurvePopover(con: KeyframeConnectionWithAddress) {
        prism.ensurePrism()
        return connectionsInCurvePopoverEdit.prism
          .getValue()
          .some(
            ({left, right}) =>
              con.left.id === left.id && con.right.id === right.id,
          )
      },
    }
  })()

export {isCurveEditorOpenD, isConnectionEditingInCurvePopover}
