/**
 * 工作台顶部工具条:变换、添加、渲染和输出操作。
 *   [选择|移动|旋转|缩放] 变换模式(互斥单选,和 W/G/R/S 快捷键、对象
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
import React, {useCallback, useEffect, useRef, useState} from 'react'
import {
  ArrowClockwise,
  ArrowsOut,
  ArrowsOutCardinal,
  Camera,
  Crosshair,
  Cube,
  Cursor,
  Export,
  Image,
  IdentificationBadge,
  Path,
  PersonSimple,
  FrameCorners,
  Stop,
  SignOut,
} from '@phosphor-icons/react'
import {useMenu} from '@dreamerbird/studio/camera-studio'
import {useT} from '@dreamerbird/studio/i18n'
import {buildExportMenuItems} from './menuModel'
import type {ExportSink} from './videoExport/sinks'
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

export function TopToolbar({
  readOnly = false,
  gizmoMode,
  onSelectGizmoMode,
  renderMode,
  onSelectRenderMode,
  characterNamesVisible,
  onToggleCharacterNames,
  onToggleModelLibrary,
  onTogglePathLibrary,
  onAddCamera,
  onAddAnchor,
  exportSinks,
  exporting,
  exportDisabled,
  onExportImage,
  onExportVideo,
  onPickExportSink,
  onStopExport,
  shotView,
  onToggleShotView,
  hasCamera,
  viewLocked,
  libraryDisabled = false,
  headerActions,
  onCloseScene,
}: {
  readOnly?: boolean
  /** 变换模式组的当前模式,与 G/R/S 快捷键、对象右键菜单同源 */
  gizmoMode: GizmoMode
  onSelectGizmoMode: (mode: GizmoMode) => void
  renderMode: ViewportRenderMode
  onSelectRenderMode: (mode: ViewportRenderMode) => void
  characterNamesVisible: boolean
  onToggleCharacterNames: () => void
  onToggleModelLibrary: () => void
  onTogglePathLibrary: () => void
  onAddCamera: () => void
  onAddAnchor: () => void
  exportSinks: readonly ExportSink[]
  exporting: boolean
  exportDisabled: boolean
  onExportImage: () => void
  onExportVideo?: () => void
  onPickExportSink: (sink: ExportSink) => void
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
  const exportMenuItems = useCallback(
    () => buildExportMenuItems(exportSinks, (sink) => onPickExportSink(sink)),
    [exportSinks, onPickExportSink],
  )
  const [exportMenuNode, openExportMenu] = useMenu({items: exportMenuItems})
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
          <div className="cs-toolbar-group">
            {GIZMO_MODES.map(({mode, tipKey, hintKey, Icon}) => (
              <ToolbarBtn
                key={mode}
                className={
                  (
                    poseSessionKey
                      ? mode === (poseMode === 'move' ? 'translate' : 'rotate')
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
                  else if (mode === 'translate') setPoseManipulatorMode('move')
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
            <ToolbarBtn
              onClick={onExportImage}
              disabled={exportDisabled || exporting}
              tip={t('pg.toolbar.exportImage')}
              hint={
                !hasCamera
                  ? t('pg.toolbar.cameraView.disabled')
                  : t('pg.toolbar.exportImage.hint')
              }
            >
              <Image size={18} />
            </ToolbarBtn>
            <ToolbarBtn
              ref={exportButtonRef}
              disabled={exportDisabled && !exporting}
              className={exporting ? 'danger' : undefined}
              onClick={() => {
                if (exporting) {
                  onStopExport()
                  return
                }
                if (onExportVideo) {
                  onExportVideo()
                  return
                }
                const rect = exportButtonRef.current?.getBoundingClientRect()
                openExportMenu(
                  rect
                    ? {clientX: rect.left, clientY: rect.bottom + 4}
                    : undefined,
                )
              }}
              tip={
                exporting ? t('pg.toolbar.stopExport') : t('pg.toolbar.export')
              }
              hint={
                exporting
                  ? t('pg.toolbar.export.esc')
                  : !hasCamera
                    ? t('pg.toolbar.cameraView.disabled')
                    : t('pg.toolbar.export.hint')
              }
            >
              {exporting ? <Stop size={18} /> : <Export size={18} />}
            </ToolbarBtn>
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
      {exportMenuNode}
    </div>
  )
}
