/**
 * 工作台顶部工具条:变换、添加、渲染和输出操作。
 *   [选择|移动|旋转|缩放] 变换模式(互斥单选,和 W 快捷键、对象
 *     右键菜单共用 useGizmoMode 的 state;选择模式下只点选不挂手柄;
 *     无选中对象时也可先设好模式)
 *   [添加] 按场景对象、建模分组，复用视口创建命令
 *   [漫画模式开关|人物名称] 视口显示
 *   [相机视图|导出视频] 输出
 * 姿势/动作绑定具体物体,入口在右键模型的菜单里;物体的属性设置在各自
 * 面板(见 docs/superpowers/specs/2026-09-12-asset-library-split-design.md)。
 *
 * 图标使用 Phosphor，样式见 styles/chrome.css。
 */
import {ViewportPanel, type ViewportPanelProps} from './ViewportPanel'
import {selectionIcons, groupIcons, quickIcons} from './modeling/toolIcons'
import {ToolMenu, type MenuAction, type MenuSection} from './ui/dropdown-menu'
import {Button} from './ui/controls'
import {Tooltip} from './ui/tooltip'
import React, {useEffect, useState} from 'react'
import {
  ArrowClockwise,
  ArrowsOut,
  ArrowsOutCardinal,
  Camera,
  Door,
  SquaresFour,
  UploadSimple,
  CirclesThree,
  Intersect,
  Link,
  Code,
  ChartBar,
  Crosshair,
  Cube,
  CubeTransparent,
  Sphere,
  CubeFocus,
  Polygon,
  Plus,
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
import {creationActions, selectionModes, groupTools} from './modeling/operators'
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
    <Tooltip
      content={
        <>
          {tip}
          {hint && <span>{hint}</span>}
        </>
      }
    >
      <Button
        type="button"
        aria-label={tip}
        className={['cs-toolbar-button', className].filter(Boolean).join(' ')}
        {...props}
      >
        {children}
      </Button>
    </Tooltip>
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

function SolidModeButtons({
  tools,
  actions,
  count,
}: {tools: SolidTools} & ReturnType<typeof useSolidActions>) {
  const t = useT()
  const {mode} = tools
  const groups = groupTools.flatMap((group) => {
    const action = actions.find((item) => item.id === 'tools.' + group)
    return action ? [{...action, icon: groupIcons[group]}] : []
  })
  // Detailed presets are available inside their editor and in F3. Only
  // commands that operate on the selection belong in the edit menu.
  const sections: MenuSection[] = []
  for (const [group, key, icon] of [
    ['pattern', 'generator', CirclesThree],
    ['boolean', 'boolean', Intersect],
    ['constraint', 'constraint', Link],
  ] as const) {
    const label = t('pg.modeling.' + key)
    const items = actions
      .filter((item) => item.toolGroup === group)
      .map((item) => ({...item, label: item.label.replace(label + ' · ', '')}))
    if (items.length) sections.push({id: group, label, icon, items})
  }
  const utilities = actions
    .filter((a) => a.id === 'tools.geometry' || a.id === 'tools.recipe')
    .map((a) => ({...a, icon: a.id === 'tools.geometry' ? ChartBar : Code}))
  const operations = actions.filter(
    (item) =>
      !item.toolGroup &&
      !item.id.startsWith('object.') &&
      !item.id.startsWith('select.') &&
      !item.id.startsWith('opening.'),
  )
  const editGroups = [
    operations.filter((item) => item.gesture || item.id === 'mesh.knife'),
    operations.filter((item) => !item.gesture && item.id !== 'mesh.knife'),
  ]
  const toggle = actions.find((item) => item.chord === 'Tab')
  return (
    <div className="cs-toolbar-tray" data-solid-tools="">
      <div className="cs-toolbar-group">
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
      </div>
      <div className="cs-toolbar-group">
        {mode &&
          !tools.inspecting &&
          actions
            .filter((action) => quickIcons[action.id])
            .map((action) => {
              const Icon = quickIcons[action.id]
              return (
                <ToolbarBtn
                  key={action.id}
                  data-quick-tool={action.id}
                  tip={action.label}
                  hint={action.chord}
                  onClick={action.run}
                >
                  <Icon size={15} aria-hidden />
                </ToolbarBtn>
              )
            })}
        {(groups.length > 0 || utilities.length > 0 || sections.length > 0) && (
          <ToolMenu
            name="modeling"
            icon={SquaresFour}
            hint={t('pg.toolbar.modeling')}
            label={t('pg.toolbar.modeling')}
            groups={[groups, sections, utilities]}
          />
        )}
        {mode && !tools.inspecting && operations.length > 0 && (
          <ToolMenu
            name="edit"
            icon={CubeFocus}
            hint={t('pg.modeling.editMode')}
            label={t('pg.modeling.editMode')}
            groups={editGroups}
          />
        )}
      </div>
    </div>
  )
}

export function TopToolbar({
  viewport,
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
  viewport?: ViewportPanelProps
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
  const t = useT()
  const solidActions = useSolidActions(solidTools)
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
  const mangaEnabled = renderMode !== 'original'
  const characterNamesLabel = t('pg.toolbar.characterNames')
  const poseSessionKey = usePoseSessionKey()
  const creationDisabled =
    readOnly || libraryDisabled || boxBusy || !!poseSessionKey || exporting
  const meshActions: MenuAction[] = []
  for (const action of createActions) {
    if (action.id === 'add.box' && onAddBox)
      meshActions.push({
        ...action,
        icon: CubeTransparent,
        disabled: creationDisabled,
      })
    if (action.id === 'add.primitive' && onCreatePrimitive)
      meshActions.push({
        ...action,
        icon: Sphere,
        disabled: creationDisabled || shotView,
      })
    if (action.id === 'add.sketch' && onSketch)
      meshActions.push({
        ...action,
        icon: Polygon,
        disabled: creationDisabled || shotView,
      })
  }
  for (const action of solidActions.actions) {
    const icon =
      action.id === 'tools.import'
        ? UploadSimple
        : action.id === 'opening.door'
          ? Door
          : action.id === 'opening.window'
            ? SquaresFour
            : undefined
    if (icon) meshActions.push({...action, icon, disabled: creationDisabled})
  }
  const sceneActions: MenuAction[] = [
    {
      id: 'add.model',
      icon: Cube,
      label: t('pg.toolbar.addModel'),
      hint: t(
        libraryDisabled ? 'pg.toolbar.placing' : 'pg.toolbar.addModel.hint',
      ),
      disabled: libraryDisabled,
      run: onToggleModelLibrary,
    },
    {
      id: 'add.path',
      icon: Path,
      label: t('pg.toolbar.addPath'),
      hint: t(
        libraryDisabled ? 'pg.toolbar.placing' : 'pg.toolbar.addPath.hint',
      ),
      disabled: libraryDisabled,
      run: onTogglePathLibrary,
    },
    {
      id: 'add.camera',
      icon: Camera,
      label: t('pg.toolbar.addCamera'),
      hint: t('pg.toolbar.addCamera.hint'),
      run: onAddCamera,
    },
    {
      id: 'add.anchor',
      icon: Crosshair,
      label: t('pg.toolbar.addAnchor'),
      hint: t('pg.toolbar.addAnchor.hint'),
      run: onAddAnchor,
    },
  ]

  const poseModes = usePoseSelectionModes()
  const editMode = usePoseEditMode()
  const fullbodyAvailable = useFullbodyAvailable()
  const [poseMode, setPoseMode] = useState(getPoseManipulatorMode)
  useEffect(() => {
    setPoseMode(getPoseManipulatorMode())
    return onPoseManipulatorModeChange(setPoseMode)
  }, [])

  const selection = solidTools &&
    !solidTools.request &&
    !solidTools.gesture && (
      <SolidModeButtons tools={solidTools} {...solidActions} />
    )
  const toolbar = (settings?: React.ReactNode, panel?: React.ReactNode) => (
    <div className="cs-toolbar-position">
      <div className="cs-toolbar-stack">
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
                        ? mode ===
                          (poseMode === 'move' ? 'translate' : 'rotate')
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
                      else if (mode === 'rotate')
                        setPoseManipulatorMode('rotate')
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
              <ToolMenu
                name="add"
                hint={t('pg.toolbar.add')}
                label={t('pg.toolbar.add')}
                icon={Plus}
                disabled={readOnly}
                groups={[sceneActions, meshActions]}
                groupLabels={[
                  t('pg.toolbar.sceneObjects'),
                  t('pg.toolbar.modeling'),
                ]}
              />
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
              {exporting ? (
                <ToolbarBtn
                  className="danger"
                  onClick={onStopExport}
                  tip={t('pg.toolbar.stopExport')}
                  hint={t('pg.toolbar.export.esc')}
                >
                  <Stop size={18} />
                </ToolbarBtn>
              ) : (
                <ToolMenu
                  name="export"
                  align="end"
                  icon={Export}
                  label={t('pg.toolbar.exportMenu')}
                  disabled={exportDisabled}
                  hint={
                    !hasCamera ? t('pg.toolbar.cameraView.disabled') : undefined
                  }
                  groups={[
                    [
                      {
                        id: 'export.image',
                        icon: Image,
                        label: t('pg.toolbar.exportImage'),
                        run: onExportImage,
                      },
                      {
                        id: 'export.video',
                        icon: VideoCamera,
                        label: t('pg.toolbar.export'),
                        run: onExportVideo,
                      },
                    ],
                  ]}
                />
              )}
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
          {!solidTools && settings}
        </div>
        {selection && (
          <div
            className="cs-context-bar"
            data-selection-bar=""
            role="toolbar"
            aria-label={t('pg.toolbar.modeling')}
          >
            {selection}
            {settings}
          </div>
        )}
        {panel}
      </div>
    </div>
  )
  return <ViewportPanel viewport={viewport}>{toolbar}</ViewportPanel>
}
