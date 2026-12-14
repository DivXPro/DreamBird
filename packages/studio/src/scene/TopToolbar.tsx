/**
 * 工作台顶部工具条:变换、添加、渲染和输出操作。
 *   [选择|移动|旋转|缩放] 变换模式(互斥单选,和 W 快捷键、对象
 *     右键菜单共用 useGizmoMode 的 state;选择模式下只点选不挂手柄;
 *     无选中对象时也可先设好模式)
 *   [添加模型|添加路径|添加相机|添加锚点] 各弹各的框体
 *   [漫画模式开关|人物名称] 视口显示
 *   [相机视图|导出视频] 输出
 * 姿势/动作绑定具体物体,入口在右键模型的菜单里;物体的属性设置在各自
 * 面板(见 docs/superpowers/specs/2026-09-12-asset-library-split-design.md)。
 *
 * 图标使用 Phosphor，样式见 styles/chrome.css。
 */
import React, {useEffect, useRef, useState} from 'react'
import {
  ArrowClockwise,
  ArrowsOut,
  ArrowsOutCardinal,
  Camera,
  Crosshair,
  Cube,
  CubeTransparent,
  Sphere,
  CubeFocus,
  DotOutline,
  LineSegment,
  Square,
  Polygon,
  Cursor,
  Export,
  Image,
  VideoCamera,
  IdentificationBadge,
  Path,
  PersonSimple,
  FrameCorners,
  Stop,
  SignOut,
} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/studio/i18n'
import {primitiveLabels, primitiveNames} from './modeling/primitiveLabels'
import {creationActions, selectionModes} from './modeling/operators'
import type {SolidTools} from './modeling/useSolidTools'
import {useSolidActions} from './modeling/useSolidActions'
import type {GizmoMode} from './PlacementManager'
import type {ViewportRenderMode} from './mangaViewport'
import {
  getPoseManipulatorMode,
  onPoseManipulatorModeChange,
  setPoseManipulatorMode,
  setPoseEditMode,
  usePoseEditMode,
  useFullbodyAvailable,
  usePoseSelectionModes,
  usePoseSessionKey,
} from './poseMode/poseSession'

function ToolbarBtn({
  tip,
  hint,
  children,
  className,
  ...props
}: {
  /** tooltip 第一行:动作名 */
  tip: string
  /** tooltip 第二行:补充说明/禁用原因(可空) */
  hint?: string
  children: React.ReactNode
} & React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      aria-label={tip}
      className={['cs-toolbar-button cs-tooltip-trigger', className]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {children}
      <span className="tip">
        {tip}
        {hint ? <span className="hint">{hint}</span> : null}
      </span>
    </button>
  )
}

const GIZMO_MODES: ReadonlyArray<{
  mode: GizmoMode
  tipKey: string
  hintKey: string
  Icon: typeof ArrowsOutCardinal
}> = [
  {
    mode: 'select',
    tipKey: 'pg.gizmo.select',
    hintKey: 'pg.gizmo.select.hint',
    Icon: Cursor,
  },
  {
    mode: 'translate',
    tipKey: 'pg.gizmo.translate',
    hintKey: 'pg.gizmo.translate.hint',
    Icon: ArrowsOutCardinal,
  },
  {
    mode: 'rotate',
    tipKey: 'pg.gizmo.rotate',
    hintKey: 'pg.gizmo.rotate.hint',
    Icon: ArrowClockwise,
  },
  {
    mode: 'scale',
    tipKey: 'pg.gizmo.scale',
    hintKey: 'pg.gizmo.scale.hint',
    Icon: ArrowsOut,
  },
]

const selectionIcons = {vertex: DotOutline, edge: LineSegment, face: Square}

function SolidModeButtons({tools}: {tools: SolidTools}) {
  const t = useT()
  const {mode} = tools
  const {actions, count} = useSolidActions(tools)
  const operations = actions.filter(
    (item) => !item.id.startsWith('object.') && !item.id.startsWith('select.'),
  )
  const toggle = actions.find((item) => item.chord === 'Tab')
  return (
    <div className="cs-toolbar-group" data-solid-tools="">
      <ToolbarBtn
        aria-keyshortcuts="Tab"
        tip={t(mode ? 'pg.modeling.objectMode' : 'pg.modeling.editMode')}
        hint={mode ? 'Tab · Esc' : 'Tab'}
        disabled={!toggle}
        onClick={toggle?.run}
      >
        {mode ? <Cube size={18} /> : <CubeFocus size={18} />}
      </ToolbarBtn>
      {mode &&
        selectionModes.map((item, index) => {
          const Icon = selectionIcons[item]
          const shortcut = String(index + 1)
          const active = mode === item
          return (
            <ToolbarBtn
              key={item}
              tip={t('pg.modeling.' + item) + ' · ' + shortcut}
              hint={t('pg.modeling.multi')}
              aria-keyshortcuts={shortcut}
              aria-pressed={active}
              className={active ? 'selected' : undefined}
              disabled={!toggle}
              onClick={actions.find((a) => a.id === 'select.' + item)?.run}
            >
              <Icon size={19} weight={active ? 'fill' : 'regular'} />
              {active && count > 0 && (
                <span className="cs-selection-count">{count}</span>
              )}
            </ToolbarBtn>
          )
        })}
      {mode && !tools.inspecting && operations.length > 0 && (
        <select
          className="cs-solid-actions"
          aria-label={t('pg.modeling.editMode')}
          value=""
          onChange={(e) =>
            operations.find((item) => item.id === e.target.value)?.run()
          }
        >
          <option disabled value="">
            {t('pg.modeling.editMode')}
          </option>
          {operations.map((item) => (
            <option key={item.id} value={item.id}>
              {item.chord ? item.chord + ' · ' : ''}
              {item.label}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

export function TopToolbar({
  solidTools,
  readOnly = false,
  gizmoMode,
  onSelectGizmoMode,
  renderMode,
  onSelectRenderMode,
  characterNamesVisible,
  onToggleCharacterNames,
  onToggleModelLibrary,
  onAddBox,
  onCreatePrimitive,
  onSketch,
  boxBusy,
  onTogglePathLibrary,
  onAddCamera,
  onAddAnchor,
  exporting,
  exportDisabled,
  onExportImage,
  onExportVideo,
  onStopExport,
  shotView,
  onToggleShotView,
  hasCamera,
  viewLocked,
  libraryDisabled = false,
  headerActions,
  onCloseScene,
}: {
  solidTools?: SolidTools
  readOnly?: boolean
  /** 变换模式组的当前模式,与对象右键菜单同源，G/R/S 仅启动临时变换 */
  gizmoMode: GizmoMode
  onSelectGizmoMode: (mode: GizmoMode) => void
  renderMode: ViewportRenderMode
  onSelectRenderMode: (mode: ViewportRenderMode) => void
  characterNamesVisible: boolean
  onToggleCharacterNames: () => void
  onToggleModelLibrary: () => void
  onAddBox?: () => void
  onCreatePrimitive?: () => void
  onSketch?: () => void
  boxBusy?: boolean
  onTogglePathLibrary: () => void
  onAddCamera: () => void
  onAddAnchor: () => void
  exporting: boolean
  exportDisabled: boolean
  onExportImage: () => void
  onExportVideo: () => void
  onStopExport: () => void
  shotView: boolean
  onToggleShotView: () => void
  hasCamera: boolean
  viewLocked: boolean
  /** 放置中/拖拽中禁用添加入口,避免再开一次放置流程 */
  libraryDisabled?: boolean
  headerActions?: React.ReactNode
  onCloseScene?: () => void
}) {
  const exportButtonRef = useRef<HTMLButtonElement>(null)
  const t = useT()
  const createActions = creationActions(
    (key) => t('pg.modeling.' + key),
    primitiveLabels().title,
    primitiveNames(),
    (kind) => {
      if (kind === 'box') onAddBox?.()
      else if (kind === 'sketch') onSketch?.()
      else onCreatePrimitive?.()
    },
  )
  const exportContainerRef = useRef<HTMLDivElement>(null)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  useEffect(() => {
    if (!exportMenuOpen) return
    const closeOnOutside = (event: MouseEvent) => {
      if (!exportContainerRef.current?.contains(event.target as Node))
        setExportMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutside)
    return () => document.removeEventListener('pointerdown', closeOnOutside)
  }, [exportMenuOpen])
  const exportMenu = (
    <div
      className="cs-export-menu"
      role="menu"
      aria-label={t('pg.toolbar.exportMenu')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          setExportMenuOpen(false)
          exportButtonRef.current?.focus()
          return
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]',
          ),
        )
        const index = buttons.indexOf(event.target as HTMLButtonElement)
        const direction = event.key === 'ArrowDown' ? 1 : -1
        buttons[(index + direction + buttons.length) % buttons.length]?.focus()
      }}
    >
      <ToolbarBtn
        role="menuitem"
        autoFocus
        tip={t('pg.toolbar.exportImage')}
        onClick={() => {
          setExportMenuOpen(false)
          onExportImage()
        }}
      >
        <Image size={18} />
      </ToolbarBtn>
      <ToolbarBtn
        role="menuitem"
        tip={t('pg.toolbar.export')}
        onClick={() => {
          setExportMenuOpen(false)
          onExportVideo()
        }}
      >
        <VideoCamera size={18} />
      </ToolbarBtn>
    </div>
  )
  const mangaEnabled = renderMode !== 'original'
  const characterNamesLabel = t('pg.toolbar.characterNames')
  const poseSessionKey = usePoseSessionKey()
  const poseModes = usePoseSelectionModes()
  const editMode = usePoseEditMode()
  const fullbodyAvailable = useFullbodyAvailable()
  const [poseMode, setPoseMode] = useState(getPoseManipulatorMode)
  useEffect(() => {
    setPoseMode(getPoseManipulatorMode())
    return onPoseManipulatorModeChange(setPoseMode)
  }, [])

  return (
    <div className="cs-toolbar-position">
      <div
        className="cs-toolbar-bar"
        role="toolbar"
        aria-label={t('pg.toolbar.actions')}
      >
        {poseSessionKey && (
          <div
            className="cs-toolbar-tray cs-toolbar-pose-modes"
            role="group"
            aria-label={t('pg.posebar.mode')}
          >
            <ToolbarBtn
              tip={t('pg.posebar.local')}
              aria-pressed={editMode === 'local'}
              className={editMode === 'local' ? 'selected' : undefined}
              onClick={() => setPoseEditMode('local')}
            >
              <Crosshair size={18} aria-hidden="true" />
            </ToolbarBtn>
            <ToolbarBtn
              tip={t('pg.posebar.fullbody')}
              disabled={!fullbodyAvailable}
              aria-pressed={editMode === 'fullbody'}
              className={editMode === 'fullbody' ? 'selected' : undefined}
              onClick={() => setPoseEditMode('fullbody')}
            >
              <PersonSimple size={18} aria-hidden="true" />
            </ToolbarBtn>
          </div>
        )}
        <div
          className="cs-toolbar-tray"
          role="group"
          aria-label={t('pg.toolbar.editing')}
        >
          {solidTools && <SolidModeButtons tools={solidTools} />}
          {!solidTools?.mode && (
            <div className="cs-toolbar-group">
              {GIZMO_MODES.map(({mode, tipKey, hintKey, Icon}) => (
                <ToolbarBtn
                  key={mode}
                  className={
                    (
                      poseSessionKey
                        ? mode ===
                          (poseMode === 'move' ? 'translate' : 'rotate')
                        : gizmoMode === mode
                    )
                      ? 'selected'
                      : undefined
                  }
                  aria-pressed={
                    poseSessionKey
                      ? mode === (poseMode === 'move' ? 'translate' : 'rotate')
                      : gizmoMode === mode
                  }
                  disabled={
                    readOnly ||
                    (!!poseSessionKey &&
                      (mode === 'translate'
                        ? !poseModes.move
                        : mode === 'rotate'
                          ? !poseModes.rotate
                          : true))
                  }
                  onClick={() => {
                    if (!poseSessionKey) onSelectGizmoMode(mode)
                    else if (mode === 'translate')
                      setPoseManipulatorMode('move')
                    else if (mode === 'rotate') setPoseManipulatorMode('rotate')
                  }}
                  tip={t(tipKey)}
                  hint={t(
                    poseSessionKey && mode === 'translate'
                      ? 'pg.posebar.move.hint'
                      : poseSessionKey && mode === 'rotate'
                        ? 'pg.posebar.rotate.hint'
                        : hintKey,
                  )}
                >
                  <Icon size={18} />
                </ToolbarBtn>
              ))}
            </div>
          )}
          <div className="cs-toolbar-group">
            <ToolbarBtn
              disabled={readOnly || libraryDisabled}
              onClick={onToggleModelLibrary}
              tip={t('pg.toolbar.addModel')}
              hint={
                libraryDisabled
                  ? t('pg.toolbar.placing')
                  : t('pg.toolbar.addModel.hint')
              }
            >
              <Cube size={18} />
            </ToolbarBtn>
            {onSketch && (
              <ToolbarBtn
                disabled={
                  readOnly ||
                  libraryDisabled ||
                  boxBusy ||
                  !!poseSessionKey ||
                  exporting ||
                  shotView
                }
                onClick={
                  createActions.find((item) => item.id === 'add.sketch')?.run
                }
                tip={t('pg.modeling.draw')}
              >
                <Polygon size={18} />
              </ToolbarBtn>
            )}
            {onCreatePrimitive && (
              <ToolbarBtn
                data-primitive-create
                disabled={
                  readOnly ||
                  libraryDisabled ||
                  boxBusy ||
                  !!poseSessionKey ||
                  exporting ||
                  shotView
                }
                onClick={
                  createActions.find((item) => item.id === 'add.primitive')?.run
                }
                tip={primitiveLabels().title}
              >
                <Sphere size={18} />
              </ToolbarBtn>
            )}
            {onAddBox && (
              <ToolbarBtn
                disabled={
                  readOnly ||
                  libraryDisabled ||
                  boxBusy ||
                  !!poseSessionKey ||
                  exporting
                }
                onClick={
                  createActions.find((item) => item.id === 'add.box')?.run
                }
                tip={t('pg.modeling.add')}
              >
                <CubeTransparent size={18} />
              </ToolbarBtn>
            )}
            <ToolbarBtn
              disabled={readOnly || libraryDisabled}
              onClick={onTogglePathLibrary}
              tip={t('pg.toolbar.addPath')}
              hint={
                libraryDisabled
                  ? t('pg.toolbar.placing')
                  : t('pg.toolbar.addPath.hint')
              }
            >
              <Path size={18} />
            </ToolbarBtn>
            <ToolbarBtn
              disabled={readOnly}
              onClick={onAddCamera}
              tip={t('pg.toolbar.addCamera')}
              hint={t('pg.toolbar.addCamera.hint')}
            >
              <Camera size={18} />
            </ToolbarBtn>
            <ToolbarBtn
              disabled={readOnly}
              onClick={onAddAnchor}
              tip={t('pg.toolbar.addAnchor')}
              hint={t('pg.toolbar.addAnchor.hint')}
            >
              <Crosshair size={18} />
            </ToolbarBtn>
          </div>
          <div
            className="cs-toolbar-group"
            role="group"
            aria-label={t('pg.toolbar.render')}
          >
            <ToolbarBtn
              role="switch"
              aria-label={t('pg.toolbar.render.manga')}
              aria-checked={mangaEnabled}
              className={mangaEnabled ? 'selected' : undefined}
              onClick={() =>
                onSelectRenderMode(mangaEnabled ? 'original' : 'line')
              }
              tip={t('pg.toolbar.render.manga')}
              hint={t('pg.toolbar.render.manga.hint')}
            >
              <svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                aria-hidden
              >
                <circle cx={5} cy={5} r={2.5} />
                <circle cx={5} cy={12} r={1.6} />
                <circle cx={5} cy={19} r={0.8} />
                <circle cx={12} cy={5} r={1.6} />
                <circle cx={12} cy={12} r={0.8} />
                <circle cx={19} cy={5} r={0.8} />
                <path d="M12 19h.01M19 12h.01M19 19h.01" />
              </svg>
            </ToolbarBtn>
            <ToolbarBtn
              role="switch"
              aria-checked={characterNamesVisible}
              className={characterNamesVisible ? 'selected' : undefined}
              onClick={onToggleCharacterNames}
              tip={characterNamesLabel}
            >
              <IdentificationBadge size={18} />
            </ToolbarBtn>
          </div>
        </div>
        <div
          className="cs-toolbar-tray"
          role="group"
          aria-label={t('pg.toolbar.output')}
        >
          <div className="cs-toolbar-group">
            <ToolbarBtn
              onClick={onToggleShotView}
              disabled={!hasCamera || viewLocked}
              aria-keyshortcuts="Numpad0"
              aria-pressed={shotView && hasCamera}
              className={shotView && hasCamera ? 'selected' : undefined}
              tip={t('pg.toolbar.cameraView')}
              hint={
                !hasCamera
                  ? t('pg.toolbar.cameraView.disabled')
                  : shotView
                    ? t('pg.toolbar.cameraView.hide')
                    : t('pg.toolbar.cameraView.show')
              }
            >
              <FrameCorners size={18} />
            </ToolbarBtn>
            <div className="cs-export-container" ref={exportContainerRef}>
              <ToolbarBtn
                ref={exportButtonRef}
                disabled={exportDisabled && !exporting}
                className={exporting ? 'danger' : undefined}
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
                onClick={() => {
                  if (exporting) {
                    onStopExport()
                    return
                  }
                  setExportMenuOpen((open) => !open)
                }}
                tip={
                  exporting
                    ? t('pg.toolbar.stopExport')
                    : t('pg.toolbar.exportMenu')
                }
                hint={
                  exporting
                    ? t('pg.toolbar.export.esc')
                    : !hasCamera
                      ? t('pg.toolbar.cameraView.disabled')
                      : undefined
                }
              >
                {exporting ? <Stop size={18} /> : <Export size={18} />}
              </ToolbarBtn>
              {exportMenuOpen && !exportDisabled && !exporting && exportMenu}
            </div>
          </div>
          {onCloseScene && (
            <div className="cs-toolbar-group">
              <ToolbarBtn
                onClick={onCloseScene}
                tip={t('pg.toolbar.closeScene')}
              >
                <SignOut size={18} />
              </ToolbarBtn>
            </div>
          )}
          {headerActions && (
            <div className="cs-toolbar-group">{headerActions}</div>
          )}
        </div>
      </div>
    </div>
  )
}
