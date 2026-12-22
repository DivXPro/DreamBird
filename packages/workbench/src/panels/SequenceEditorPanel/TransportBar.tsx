import {beginSharedLengthEdit, type SharedLengthEdit} from './lengthEditing'
import {usePrism} from '@dreamerbird/react'
import type {Pointer} from '@dreamerbird/dataverse'
import type {SequenceEditorPanelLayout} from './layout/layout'
import TimelineMenus from './TimelineMenus'
import {
  TimelineAddMenu,
  TimelineCreationMenuActions,
} from './DopeSheet/Left/TrackMenu'
import {useTimelineCreation} from './sharedTimelineEditor'
import {timelineFormatter, timelineView} from './timelineView'
import {val} from '@dreamerbird/dataverse'
import React, {useState} from 'react'
import styled from 'styled-components'
import type Sheet from '@dreamerbird/core/sheets/Sheet'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import ChevronDown from '@dreamerbird/workbench/uiComponents/icons/ChevronDown'
import DoubleChevronLeft from '@dreamerbird/workbench/uiComponents/icons/DoubleChevronLeft'
import DoubleChevronRight from '@dreamerbird/workbench/uiComponents/icons/DoubleChevronRight'
import Play from '@dreamerbird/workbench/uiComponents/icons/Play'
import Pause from '@dreamerbird/workbench/uiComponents/icons/Pause'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  getProjectUserEditing,
  useProjectReadOnly,
  useSequenceLengthEditing,
  useProjectUserEditingCancel,
} from '@dreamerbird/workbench/projectUserEditing'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {timelineSafeArea} from './safeArea'

/** 工具条行高:比原 18px 标题栏高一点,容得下按钮;配色/字号沿用 TitleBar */
export const transportBarHeight = 42
export const collapsedTimelineHeight = `calc(${transportBarHeight}px + ${timelineSafeArea.bottom})`

const Bar = styled.div`
  height: ${transportBarHeight}px;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 4px;
  padding: 0 10px;
  padding-left: calc(10px + ${timelineSafeArea.left});
  padding-right: calc(10px + ${timelineSafeArea.right});
  color: var(--theatre-text-secondary);
  border-bottom: 1px solid var(--theatre-panel-border);
  background-color: var(--theatre-panel-bg-95);
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  white-space: nowrap;
  @media (max-width: 480px) {
    gap: 1px;
    padding-left: calc(3px + ${timelineSafeArea.left});
    padding-right: calc(3px + ${timelineSafeArea.right});
  }
`

const ButtonGroup = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  @media (max-width: 480px) {
    gap: 0;
    > button {
      width: 23px;
    }
  }
`

const TimelineTitle = styled.span`
  padding-right: 10px;
  margin-right: 3px;
  border-right: 1px solid var(--theatre-panel-border);
  color: var(--theatre-text-primary);
  @media (max-width: 660px) {
    display: none;
  }
`

const TransportButton = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 27px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  cursor: pointer;

  svg {
    width: 14px;
    height: 14px;
  }

  &:hover:not(:disabled) {
    background: var(--theatre-ui-hover, rgba(255, 255, 255, 0.08));
    color: var(--theatre-ui-text, #fff);
  }

  &:disabled {
    opacity: 0.35;
    cursor: default;
  }
`

const PlayButton = styled(TransportButton)`
  width: 32px;
  height: 28px;
  color: var(--theatre-accent);

  svg {
    width: 16px;
    height: 16px;
  }
`

const TimeReadout = styled.span`
  justify-self: end;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  font-size: 12px;
  @media (max-width: 520px) {
    font-size: 10px;
  }
`

const Fps = styled.span`
  @media (max-width: 700px) {
    display: none;
  }
  margin-left: 8px;
  padding-left: 8px;
  border-left: 1px solid var(--theatre-panel-border);
  color: var(--theatre-text-muted);
`

/** 总时长(只读态):提示可点 */
const LengthValue = styled.span`
  cursor: text;
  border-radius: 3px;
  padding: 4px 8px;
  @media (max-width: 480px) {
    padding-inline: 2px;
  }
  background: var(--theatre-ui-input, #222);

  &:hover {
    background: var(--theatre-ui-hover, rgba(255, 255, 255, 0.08));
    color: var(--theatre-ui-text, #fff);
  }
`

/** 总时长编辑框:和读数同字号,避免切换时跳动 */
const LengthInput = styled.input`
  width: 52px;
  padding: 1px 3px;
  border: 1px solid var(--theatre-ui-border, #4a4d52);
  border-radius: 3px;
  background: var(--theatre-ui-input, #1a1c1f);
  color: var(--theatre-ui-text, #fff);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  outline: none;
`

/**
 * 时间轴顶部的操作条:收拢/展开 + 播放控制(回开头、播放/暂停、时间)。
 * 收拢模式下它自己就是整个停靠条;展开模式下它是面板的第一行。
 * 播放作用于当前选中的序列(和空格键同一对象),没选中时按钮置灰。
 * 时间读数斜杠后的总时长可点击编辑(秒),回车/失焦确认,Esc 取消——
 * 本地使用 core 的 setLength 事务，共享场景按开始编辑时的版本提交。
 */
const TransportBar: React.FC<{
  sheet: Sheet | undefined
  collapsed: boolean
  tools?: React.ReactNode
  layoutP?: Pointer<SequenceEditorPanelLayout>
  onToggle: () => void
}> = ({sheet, collapsed, onToggle, tools, layoutP}) => {
  const t = useT()
  const [draft, setDraft] = useState<string | null>(null)
  const [lengthEdit, renderedEdit] = useRefAndState<
    | {
        sheet: Sheet
        shared?: SharedLengthEdit
        canEdit: () => boolean
        frameRate: number | undefined
        initial: string
      }
    | undefined
  >(undefined)
  const projectId = sheet?.address.projectId
  const {commands} = useTimelineCreation(sheet)
  const creationActions = commands.map(({label, run, disabled}) => ({
    label,
    navigation: true,
    run: disabled
      ? undefined
      : () => {
          run()
          if (collapsed) onToggle()
        },
  }))
  const editing =
    projectId === undefined ? undefined : getProjectUserEditing(projectId)
  const locked = useProjectReadOnly(projectId)
  const sharedEditor = useSequenceLengthEditing(sheet?.address)
  const readOnly = locked && !sharedEditor?.ready()
  const cancelLengthEdit = () => {
    lengthEdit.current = undefined
    setDraft(null)
  }
  useProjectUserEditingCancel(projectId, () => setDraft(null))

  const {
    playing,
    positionText,
    lengthText,
    lengthSec,
    hasSeq,
    fps,
    useTimecode,
  } = usePrism(() => {
    if (!sheet)
      return {
        playing: false,
        positionText: '',
        lengthText: '',
        lengthSec: 0,
        hasSeq: false,
        fps: 0,
        useTimecode: true,
      }
    const seq = sheet.getSequence()
    const fmt = timelineFormatter(sheet)
    const lengthSec = val(seq.pointer.length)
    return {
      playing: seq.playing,
      positionText: fmt.formatForPlayhead(val(seq.pointer.position)),
      lengthText: fmt.formatBasic(lengthSec),
      lengthSec,
      hasSeq: true,
      fps: seq.subUnitsPerUnit,
      useTimecode: val(timelineView(sheet).pointer.useTimecode),
    }
  }, [sheet])

  const stepFrame = (delta: number) => {
    const seq = sheet?.getSequence()
    if (!seq || !fps) return
    const frame = Math.round(seq.position * fps) + delta
    seq.position = Math.max(
      0,
      Math.min(seq.length, seq.closestGridPosition(frame / fps)),
    )
  }
  const togglePlay = () => {
    const seq = sheet?.getSequence()
    if (!seq) return
    // 内部 play() 要显式传 ticker,公开 API 自己取 core ticker
    if (seq.playing) {
      seq.publicApi.pause()
    } else {
      void seq.publicApi.play()
    }
  }
  const goToStart = () => {
    const seq = sheet?.getSequence()
    if (seq) seq.position = 0
  }
  const goToEnd = () => {
    const seq = sheet?.getSequence()
    if (seq) seq.position = seq.length
  }

  /** 提交时长编辑;非法/无变化直接还原,不产生事务 */
  const commitLength = () => {
    if (!renderedEdit || renderedEdit !== lengthEdit.current) return
    cancelLengthEdit()
    if (
      !sheet ||
      renderedEdit.sheet !== sheet ||
      !renderedEdit.canEdit() ||
      draft === null
    ) {
      return
    }
    const {frameRate, initial} = renderedEdit
    if (draft.trim() === initial) return
    const parsed = Number(frameRate ? draft : draft.trim().replace(/s$/i, ''))
    if (!Number.isFinite(parsed) || parsed <= 0) return
    if (frameRate && !Number.isSafeInteger(parsed)) return
    const length = frameRate
      ? parsed / frameRate
      : Math.round(parsed * 100) / 100
    if (Math.abs(length - lengthSec) < 1e-9) return
    if (renderedEdit.shared) return renderedEdit.shared.commit(length)
    getWorkbench().transaction(({stateEditors}) => {
      stateEditors.coreByProject.historic.sheetsById.sequence.setLength({
        ...sheet.address,
        length,
      })
    })
  }

  return (
    <Bar role="toolbar" aria-label={t('workspace.timeline')}>
      <ButtonGroup>
        <TransportButton
          onClick={onToggle}
          title={t(
            collapsed
              ? 'workspace.timeline.expand'
              : 'workspace.timeline.collapse',
          )}
        >
          <ChevronDown
            style={collapsed ? {transform: 'rotate(180deg)'} : undefined}
          />
        </TransportButton>
        {layoutP ? (
          <TimelineMenus layoutP={layoutP} />
        ) : (
          <TimelineTitle>{t('workspace.timeline')}</TimelineTitle>
        )}
        <TimelineCreationMenuActions.Provider value={creationActions}>
          {tools ??
            (projectId !== undefined && creationActions.length > 0 && (
              <TimelineAddMenu projectId={projectId} groups={[]} />
            ))}
        </TimelineCreationMenuActions.Provider>
      </ButtonGroup>
      <ButtonGroup>
        <TransportButton
          onClick={goToStart}
          disabled={!hasSeq}
          title={t('workspace.goToStart')}
        >
          <DoubleChevronLeft />
        </TransportButton>
        <TransportButton
          onClick={() => stepFrame(-1)}
          disabled={!hasSeq}
          title={t('workspace.timeline.previousFrame')}
        >
          <svg viewBox="0 0 16 16" fill="currentColor">
            <path d="M3 2h1.5v12H3zM13 2 5 8l8 6z" />
          </svg>
        </TransportButton>
        <PlayButton
          aria-pressed={playing}
          onClick={togglePlay}
          disabled={!hasSeq}
          title={t(playing ? 'workspace.pause' : 'workspace.play')}
        >
          {playing ? <Pause /> : <Play />}
        </PlayButton>
        <TransportButton
          data-timeline-next-frame=""
          onClick={() => stepFrame(1)}
          disabled={!hasSeq}
          title={t('workspace.timeline.nextFrame')}
        >
          <svg viewBox="0 0 16 16" fill="currentColor">
            <path d="M13 2h-1.5v12H13zM3 2l8 6-8 6z" />
          </svg>
        </TransportButton>
        <TransportButton
          data-timeline-end=""
          onClick={goToEnd}
          disabled={!hasSeq}
          title={t('workspace.goToEnd')}
        >
          <DoubleChevronRight />
        </TransportButton>
      </ButtonGroup>
      <TimeReadout>
        {positionText}
        {' / '}
        {renderedEdit && renderedEdit.sheet === sheet ? (
          <LengthInput
            autoFocus
            readOnly={readOnly}
            value={draft ?? renderedEdit.initial}
            onChange={(e) => {
              if (!editing || lengthEdit.current !== renderedEdit) return
              if (!renderedEdit.canEdit()) {
                if (renderedEdit.shared) return
                const canEdit = editing.guard()
                if (!canEdit()) return
                lengthEdit.current = {...renderedEdit, canEdit}
              }
              setDraft(e.target.value)
            }}
            onBlur={commitLength}
            onKeyDown={(e) => {
              if (readOnly && e.key !== 'Escape') return
              if (e.key === 'Enter') commitLength()
              else if (
                e.key === 'Escape' &&
                lengthEdit.current === renderedEdit
              ) {
                cancelLengthEdit()
              }
            }}
            onFocus={(e) => e.target.select()}
          />
        ) : (
          <LengthValue
            title={t(
              useTimecode
                ? 'workspace.editPlaybackDuration'
                : 'workspace.timeline.editFrames',
            )}
            aria-disabled={readOnly}
            onClick={() => {
              if (!sheet || !editing) return
              const shared = beginSharedLengthEdit(sheet.address)
              const canEdit = shared?.valid ?? editing.guard()
              if (!canEdit()) return
              const initial = useTimecode ? lengthSec.toFixed(2) : lengthText
              lengthEdit.current = {
                sheet,
                shared,
                canEdit,
                initial,
                frameRate: useTimecode ? undefined : fps,
              }
              setDraft(initial)
            }}
          >
            {lengthText}
          </LengthValue>
        )}
        {hasSeq && <Fps>{fps} fps</Fps>}
      </TimeReadout>
    </Bar>
  )
}

export default TransportBar
