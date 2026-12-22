/**
 * 工作台顶部工具条:变换、添加、渲染和输出操作。
 *   [选择|移动|旋转|缩放] 变换模式(互斥单选,和 W 快捷键、对象
 *     右键菜单共用 useGizmoMode 的 state;选择模式下只点选不挂手柄;
 *     无选中对象时也可先设好模式)
 *   [添加] 按场景对象、建模分组，复用视口创建命令
 *   [显示|相机视图] 显示菜单独立切换漫画模式与人物名称
 *   视口设置与宿主入口跟随编辑工具，导出与退出固定在末尾。
 * 姿势/动作绑定具体物体,入口在右键模型的菜单里;物体的属性设置在各自
 * 面板(见 docs/superpowers/specs/2026-09-12-asset-library-split-design.md)。
 *
 * 图标使用 Phosphor，样式见 styles/chrome.css。
 */
import {
  setMotionPathsVisible,
  useMotionPathsVisible,
} from './animationTools/trajectoryVisibility'
import {ContextBar, ContextStatus, transformActions} from './ContextBar'
import {
  invokeOperator,
  registerOperator,
  setInteractionContext,
  useInteractionSnapshot,
} from './interaction'
import {transformOperators} from './viewportKeymap'
import {ViewportPanel, type ViewportPanelProps} from './ViewportPanel'
import {selectionIcons, groupIcons, quickIcons} from './modeling/toolIcons'
import {ToolMenu, type MenuAction, type MenuSection} from './ui/dropdown-menu'
import {Button} from './ui/controls'
import {Tooltip} from './ui/tooltip'
import React, {useEffect, useState} from 'react'
import {
  MagnifyingGlass,
  SlidersHorizontal,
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
  Eye,
  DotsNine,
  IdentificationBadge,
  Path,
  BezierCurve,
  PencilSimple,
  Check,
  ArrowLeft,
  PersonSimpleWalk,
  DotsThree,
  PersonSimple,
  Bone,
  Gauge,
  FlipHorizontal,
  Diamond,
  X,
  Books,
  FrameCorners,
  Stop,
  SignOut,
} from '@phosphor-icons/react'
import {getLanguage, useT} from '@dreamerbird/workbench/i18n'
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
  getPoseTools,
  useJointLimits,
  useFullbodyAvailable,
  usePoseSelectionModes,
  requestPoseExit,
  requestPoseCancel,
  usePoseSession,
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
        tabIndex={-1}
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
  gesture?: keyof typeof transformOperators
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
    gesture: 'G',
    tipKey: 'pg.gizmo.translate',
    hintKey: 'pg.gizmo.translate.hint',
    Icon: ArrowsOutCardinal,
  },
  {
    mode: 'rotate',
    gesture: 'R',
    tipKey: 'pg.gizmo.rotate',
    hintKey: 'pg.gizmo.rotate.hint',
    Icon: ArrowClockwise,
  },
  {
    mode: 'scale',
    gesture: 'S',
    tipKey: 'pg.gizmo.scale',
    hintKey: 'pg.gizmo.scale.hint',
    Icon: ArrowsOut,
  },
]

function SolidModeButtons({
  tools,
  actions,
  count,
  disabled,
}: {tools: SolidTools; disabled: boolean} & ReturnType<
  typeof useSolidActions
>) {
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
    .filter((a) =>
      ['tools.recipe', 'mesh.convert', 'mesh.editableTopology'].includes(a.id),
    )
    .map((a) => ({
      ...a,
      icon: a.id === 'tools.recipe' ? Code : CubeTransparent,
    }))
  const adjust = actions.find((item) => item.id === 'operator.adjust')
  if (!mode && adjust) utilities.push({...adjust, icon: SlidersHorizontal})
  const operations = actions.filter(
    (item) =>
      !item.toolGroup &&
      !item.id.startsWith('object.') &&
      (!item.id.startsWith('select.') || item.id === 'select.xray') &&
      !item.id.startsWith('opening.'),
  )
  const editGroups = [
    operations.filter((item) => item.gesture || item.id === 'mesh.knife'),
    operations
      .filter((item) => !item.gesture && item.id !== 'mesh.knife')
      .map((item) => ({...item, checked: item.active})),
  ]
  const toggle = actions.find((item) => item.chord === 'Tab')
  return (
    <div className="cs-toolbar-tray" data-solid-tools="">
      <div className="cs-toolbar-group">
        <ToolbarBtn
          aria-keyshortcuts="Tab"
          tip={t(mode ? 'pg.modeling.objectMode' : 'pg.modeling.editMode')}
          hint={mode ? 'Tab · Esc' : 'Tab'}
          disabled={disabled || !toggle}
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
                disabled={disabled || !toggle}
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
                  disabled={disabled}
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
            disabled={disabled}
            name="modeling"
            icon={SquaresFour}
            label={t('pg.toolbar.modeling')}
            groups={[groups, sections, utilities]}
          />
        )}
        {mode && !tools.inspecting && operations.length > 0 && (
          <ToolMenu
            disabled={disabled}
            name="edit"
            icon={CubeFocus}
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
  onSearch,
  solidTools,
  onEnterPath,
  onEnterPose,
  sharedPose,
  sharedKeyPose,
  sharedPoseLibrary,
  onTogglePoseLibrary,
  onKeyPose,
  unkeyedPose,
  readOnly = false,
  gizmoMode,
  onSelectGizmoMode,
  renderMode,
  onSelectRenderMode,
  characterNamesVisible,
  onToggleCharacterNames,
  onToggleModelLibrary,
  onAddBox,
  onAddEditableMesh,
  onAddEmptyMesh,
  sharedCreation = false,
  sharedInsert,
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
  sharedTools,
  sharedModeEnabled,
  onCloseScene,
}: {
  onSearch?: () => void
  viewport?: ViewportPanelProps
  solidTools?: SolidTools
  onEnterPath?: () => void
  onEnterPose?: () => void
  sharedPose?: {fk: boolean; ik: boolean}
  sharedKeyPose?: boolean
  sharedPoseLibrary?: boolean
  onTogglePoseLibrary?: () => void
  onKeyPose?: () => void
  unkeyedPose?: boolean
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
  onAddEditableMesh?: () => void
  onAddEmptyMesh?: () => void
  sharedCreation?: boolean
  sharedInsert?: readonly string[]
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
  sharedTools?: React.ReactNode
  sharedModeEnabled?: (mode: GizmoMode) => boolean
  onCloseScene?: () => void
}) {
  const t = useT()
  const context = useInteractionSnapshot()
  const motionPaths = useMotionPathsVisible()
  const zh = getLanguage().startsWith('zh')
  const drawing = context.tool === 'path.draw'
  const pathAction = drawing ? 'path.finish' : 'path.draw'
  const editingDisabled = readOnly || context.busy
  const sharedPoseEnabled = !!sharedPose
  const poseEditingDisabled = context.busy || (readOnly && !sharedPoseEnabled)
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
  const poseSession = usePoseSession()
  const poseSessionKey = poseSession?.key
  const creationDisabled =
    context.busy ||
    (readOnly && !sharedCreation) ||
    libraryDisabled ||
    boxBusy ||
    !!poseSessionKey ||
    exporting
  const meshActions: MenuAction[] = []
  if (onAddEmptyMesh)
    meshActions.push({
      id: 'add.mesh',
      label: t('shared.structure.mesh'),
      icon: CubeTransparent,
      disabled:
        context.busy ||
        libraryDisabled ||
        boxBusy ||
        !!poseSessionKey ||
        exporting ||
        shotView,
      run: onAddEmptyMesh,
    })
  if (onAddEditableMesh)
    meshActions.push({
      id: 'add.editableMesh',
      label: t('pg.modeling.freeModel'),
      icon: CubeTransparent,
      disabled: creationDisabled || shotView,
      run: onAddEditableMesh,
    })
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
  const modelingActions: MenuAction[] = []
  for (const action of solidActions.actions) {
    const icon =
      action.id === 'tools.import'
        ? UploadSimple
        : action.id === 'opening.door'
          ? Door
          : action.id === 'opening.window'
            ? SquaresFour
            : undefined
    if (icon)
      modelingActions.push({
        ...action,
        icon,
        disabled: creationDisabled || shotView,
      })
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
  React.useLayoutEffect(() => {
    if (
      !poseSessionKey ||
      (readOnly && !sharedPoseEnabled) ||
      shotView ||
      exporting
    )
      return
    const modes = (['move', 'rotate'] as const).filter(
      (mode) => poseModes[mode],
    )
    const off = modes.map((mode) =>
      registerOperator({
        id: 'pose.' + mode,
        run: () => setPoseManipulatorMode(mode),
      }),
    )
    const clear = setInteractionContext(
      {additionalOperators: modes.map((mode) => 'pose.' + mode)},
      15,
    )
    return () => {
      off.forEach((dispose) => dispose())
      clear()
    }
  }, [
    poseSessionKey,
    poseModes.move,
    poseModes.rotate,
    readOnly,
    sharedPoseEnabled,
    shotView,
    exporting,
  ])
  const limits = useJointLimits()
  const sessionMode = usePoseEditMode()
  const editMode = poseSessionKey ? sessionMode : 'local'
  const choosePoseMode = (mode: typeof editMode) => {
    if (!poseSessionKey) onEnterPose?.()
    setPoseEditMode(mode)
  }
  const fullbodyAvailable = useFullbodyAvailable()
  const [poseMode, setPoseMode] = useState(getPoseManipulatorMode)
  useEffect(() => {
    setPoseMode(getPoseManipulatorMode())
    return onPoseManipulatorModeChange(setPoseMode)
  }, [])

  const selection = solidTools &&
    (!readOnly || solidTools.shared) &&
    !poseSessionKey &&
    context.mode !== 'path' &&
    !solidTools.request &&
    !solidTools.gesture && (
      <SolidModeButtons
        disabled={shotView || context.busy}
        tools={solidTools}
        {...solidActions}
      />
    )
  const pathEditing = context.mode === 'path'
  const meshToggle = solidActions.actions.find((item) => item.chord === 'Tab')
  const editing = pathEditing || !!solidTools?.mode
  const objectMode = !poseSessionKey && !editing
  const modes: MenuAction[] = [
    {
      id: 'mode.object',
      label: t('pg.modeling.objectMode'),
      icon: Cube,
      disabled: objectMode,
      run: () => {
        if (poseSessionKey) requestPoseExit()
        else if (pathEditing) invokeOperator('path.exit')
        else meshToggle?.run()
      },
    },
  ]
  if (poseSessionKey || onEnterPose) {
    modes.push({
      id: 'mode.pose',
      label: t('pg.posebar.mode'),
      icon: PersonSimple,
      disabled: !!poseSessionKey,
      run: () => onEnterPose?.(),
    })
  } else if (pathEditing || onEnterPath || meshToggle || editing) {
    modes.push({
      id: 'mode.edit',
      label: t('pg.modeling.editMode'),
      icon: pathEditing || onEnterPath ? Path : CubeFocus,
      chord: 'Tab',
      disabled: editing,
      run: onEnterPath ?? (() => meshToggle?.run()),
    })
  }
  const currentMode = objectMode ? modes[0] : modes[1]
  const showMode =
    modes.length > 1 &&
    (!meshToggle ||
      !!onEnterPath ||
      !!onEnterPose ||
      pathEditing ||
      !!poseSessionKey)
  const position = React.useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  React.useLayoutEffect(() => {
    if (!position.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) =>
      setCompact(entry.contentRect.width < 510),
    )
    observer.observe(position.current)
    return () => observer.disconnect()
  }, [])
  const searchDisabled =
    shotView ||
    context.busy ||
    boxBusy ||
    !!solidTools?.gesture ||
    !!solidTools?.inspecting ||
    !!solidTools?.request
  const cameraDisabled = !hasCamera || viewLocked || context.busy
  const toggleCamera = () => {
    if (context.operators.includes('camera.toggleView'))
      invokeOperator('camera.toggleView')
    else onToggleShotView()
  }
  const extras: MenuAction[] = []
  if (!poseSessionKey && (context.mode === 'object' || shotView))
    extras.push({
      id: 'display.motionPaths',
      label: zh ? '运动路径' : 'Motion Paths',
      icon: BezierCurve,
      hint: zh
        ? '选择有位置关键帧的模型。单击路径点跳转，拖动修改已打帧的轴，Esc 取消。'
        : 'Select a model with position keys. Click a point to seek, drag to move keyed axes, or press Esc to cancel.',
      checked: motionPaths,
      disabled: editingDisabled || shotView || exporting,
      run: () => setMotionPathsVisible(!motionPaths),
    })
  const roam = viewport?.freeRoam
  if (roam && !roam.active)
    extras.push({
      id: 'display.roam',
      label: t('pg.freeRoam.enter'),
      hint: t('pg.freeRoam.enterHint'),
      icon: PersonSimpleWalk,
      disabled: roam.disabled || shotView || context.busy,
      run: roam.onToggle,
    })
  if (compact) {
    extras.push({
      id: 'display.camera',
      label: t('pg.toolbar.cameraView'),
      icon: FrameCorners,
      disabled: cameraDisabled,
      run: toggleCamera,
      chord: 'Numpad 0',
    })
    if (onSearch)
      extras.push({
        id: 'display.search',
        label: t('pg.modeling.searchTools'),
        icon: MagnifyingGlass,
        disabled: searchDisabled,
        run: onSearch,
        chord: 'F3',
      })
  }
  const poseRow =
    poseSessionKey || onEnterPose || sharedKeyPose || sharedPoseLibrary
  const modeMenu = showMode && (
    <ToolMenu
      name="mode"
      finalFocus={() => viewport?.canvas ?? true}
      label={currentMode.label}
      icon={currentMode.icon ?? Cube}
      groups={[modes]}
      disabled={
        (readOnly && !solidTools?.shared && !onEnterPath && !pathEditing) ||
        context.busy ||
        shotView ||
        exporting ||
        drawing ||
        modes.length === 1 ||
        (pathEditing && !context.operators.includes('path.exit')) ||
        (!!solidTools?.mode && !meshToggle) ||
        !!solidTools?.gesture ||
        !!solidTools?.request
      }
    />
  )
  const toolbar = (settings?: React.ReactNode, panel?: React.ReactNode) => (
    <div ref={position} className="cs-toolbar-position">
      <div
        className="cs-toolbar-stack"
        data-compact={compact || undefined}
        data-host-actions={headerActions ? '' : undefined}
      >
        <ContextBar row="main" label={t('pg.toolbar.actions')}>
          <div className="cs-toolbar-tools" tabIndex={-1}>
            <div
              className="cs-toolbar-tray"
              role="group"
              aria-label={t('pg.toolbar.editing')}
            >
              {context.mode === 'path' && (
                <div className="cs-toolbar-group">
                  <ToolbarBtn
                    data-operator={pathAction}
                    tip={t('pg.pathEdit.draw')}
                    hint={t('pg.pathEdit.drawHint')}
                    aria-pressed={drawing}
                    className={drawing ? 'selected' : undefined}
                    disabled={!context.operators.includes(pathAction)}
                    onClick={() => invokeOperator(pathAction)}
                  >
                    <PencilSimple size={18} />
                  </ToolbarBtn>
                  {!drawing && (
                    <ToolbarBtn
                      data-operator="path.exit"
                      tip={t('pg.menu.exitEditPath')}
                      aria-keyshortcuts="Tab"
                      disabled={!context.operators.includes('path.exit')}
                      onClick={() => invokeOperator('path.exit')}
                    >
                      <Check size={18} />
                    </ToolbarBtn>
                  )}
                </div>
              )}
              {solidTools?.mode ? (
                <div className="cs-toolbar-group">
                  {GIZMO_MODES.map(({mode, gesture, tipKey, Icon}) => {
                    if (!gesture)
                      return (
                        <ToolbarBtn
                          key={mode}
                          tip={t(tipKey)}
                          disabled={
                            (readOnly && !solidTools.shared) ||
                            (context.busy && !solidTools.gesture)
                          }
                          aria-pressed={!solidTools.gesture}
                          className={
                            solidTools.gesture ? undefined : 'selected'
                          }
                          onClick={(event) => {
                            if (solidTools.gesture)
                              invokeOperator('mesh.cancel')
                            event.currentTarget.blur()
                            viewport?.canvas?.focus({preventScroll: true})
                          }}
                        >
                          <Icon size={18} />
                        </ToolbarBtn>
                      )
                    const command = transformOperators[gesture]
                    const action = solidActions.actions.find(
                      (item) => item.gesture === gesture,
                    )
                    return (
                      <ToolbarBtn
                        key={gesture}
                        data-quick-tool={command.id}
                        aria-keyshortcuts={command.chord}
                        tip={t('pg.modeling.' + command.label)}
                        hint={command.chord}
                        disabled={(readOnly && !solidTools.shared) || !action}
                        onClick={() => action && invokeOperator(action.id)}
                      >
                        <Icon size={18} />
                      </ToolbarBtn>
                    )
                  })}
                </div>
              ) : (
                !drawing && (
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
                          (sharedModeEnabled
                            ? context.busy || !sharedModeEnabled(mode)
                            : editingDisabled) ||
                          shotView ||
                          (!!poseSessionKey &&
                            (mode === 'translate'
                              ? !poseModes.move
                              : mode === 'rotate'
                                ? !poseModes.rotate
                                : true))
                        }
                        onClick={() => {
                          if (!poseSessionKey) {
                            const action = transformActions.find(
                              (item) => item.mode === mode,
                            )
                            if (action && context.operators.includes(action.id))
                              invokeOperator(action.id)
                            else onSelectGizmoMode(mode)
                          } else if (mode === 'translate')
                            invokeOperator('pose.move')
                          else if (mode === 'rotate')
                            invokeOperator('pose.rotate')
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
                )
              )}
              {settings}
              <div className="cs-toolbar-group">
                {!compact && onSearch && (
                  <ToolbarBtn
                    data-operator="search"
                    aria-keyshortcuts="F3"
                    tip={t('pg.modeling.searchTools')}
                    hint="F3"
                    disabled={searchDisabled}
                    onClick={onSearch}
                  >
                    <MagnifyingGlass size={18} />
                  </ToolbarBtn>
                )}
                <ToolMenu
                  name="add"
                  label={t('pg.toolbar.add')}
                  icon={Plus}
                  disabled={
                    context.busy ||
                    (readOnly &&
                      !sharedCreation &&
                      !onAddEmptyMesh &&
                      !sharedInsert?.length)
                  }
                  groups={[
                    readOnly
                      ? sceneActions.filter(
                          (action) => sharedInsert?.includes(action.id),
                        )
                      : sceneActions,
                    meshActions,
                    readOnly
                      ? modelingActions.filter((action) =>
                          action.id.startsWith('opening.'),
                        )
                      : modelingActions,
                  ]}
                  groupLabels={[
                    t('pg.toolbar.sceneObjects'),
                    t('pg.modeling.addMenu'),
                    t('pg.toolbar.modeling'),
                  ]}
                />
              </div>
              <div className="cs-toolbar-group">
                <ToolMenu
                  name="display"
                  label={
                    compact ? (zh ? '更多' : 'More') : t('pg.toolbar.render')
                  }
                  icon={compact ? DotsThree : Eye}
                  groups={[
                    [
                      {
                        id: 'display.manga',
                        label: t('pg.toolbar.render.manga'),
                        hint: t('pg.toolbar.render.manga.hint'),
                        icon: DotsNine,
                        checked: mangaEnabled,
                        run: () =>
                          onSelectRenderMode(
                            mangaEnabled ? 'original' : 'line',
                          ),
                      },
                      {
                        id: 'display.characterNames',
                        label: t('pg.toolbar.characterNames'),
                        icon: IdentificationBadge,
                        checked: characterNamesVisible,
                        run: onToggleCharacterNames,
                      },
                    ],
                    extras,
                  ]}
                />
                {!compact && (
                  <ToolbarBtn
                    onClick={toggleCamera}
                    disabled={cameraDisabled}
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
                )}
              </div>
            </div>
            {headerActions && (
              <div className="cs-toolbar-tray">{headerActions}</div>
            )}
          </div>
          <div
            className="cs-toolbar-tray cs-toolbar-output"
            role="group"
            aria-label={t('pg.toolbar.output')}
          >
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
                disabled={exportDisabled || context.busy}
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
            {sharedTools}
            {onCloseScene && (
              <ToolbarBtn
                onClick={onCloseScene}
                tip={t('pg.toolbar.closeScene')}
              >
                <SignOut size={18} />
              </ToolbarBtn>
            )}
          </div>
        </ContextBar>
        {poseRow && (
          <ContextBar row="selection" label={t('pg.posebar.mode')}>
            {modeMenu}
            <div
              className="cs-toolbar-tray cs-toolbar-pose-modes"
              role="group"
              aria-label={t('pg.posebar.mode')}
            >
              <ToolbarBtn
                tip={t('pg.posebar.local')}
                aria-pressed={editMode === 'local'}
                className={editMode === 'local' ? 'selected' : undefined}
                disabled={
                  poseEditingDisabled || shotView || sharedPose?.ik === false
                }
                onClick={() => choosePoseMode('local')}
              >
                <Crosshair size={18} aria-hidden="true" />
              </ToolbarBtn>
              <ToolbarBtn
                tip={t('pg.posebar.fullbody')}
                disabled={
                  poseEditingDisabled ||
                  sharedPose?.ik === false ||
                  shotView ||
                  (!!poseSessionKey && !fullbodyAvailable)
                }
                aria-pressed={editMode === 'fullbody'}
                className={editMode === 'fullbody' ? 'selected' : undefined}
                onClick={() => choosePoseMode('fullbody')}
              >
                <PersonSimple size={18} aria-hidden="true" />
              </ToolbarBtn>
              <ToolbarBtn
                tip={t('pg.posebar.fk')}
                disabled={
                  poseEditingDisabled ||
                  sharedPose?.fk === false ||
                  shotView ||
                  (!!poseSessionKey && !fullbodyAvailable)
                }
                aria-pressed={editMode === 'fk'}
                className={editMode === 'fk' ? 'selected' : undefined}
                onClick={() => choosePoseMode('fk')}
              >
                <Bone size={18} aria-hidden />
              </ToolbarBtn>
              {poseSessionKey && fullbodyAvailable && !sharedPose && (
                <>
                  <ToolbarBtn
                    tip={t('pg.posebar.limits')}
                    aria-pressed={limits}
                    className={limits ? 'selected' : undefined}
                    disabled={editingDisabled || shotView}
                    onClick={() =>
                      getPoseTools(poseSessionKey)?.setPoseSettings({
                        limits: !limits,
                      })
                    }
                  >
                    <Gauge size={18} aria-hidden />
                  </ToolbarBtn>
                  <ToolMenu
                    name="mirror-pose"
                    icon={FlipHorizontal}
                    label={t('pg.posebar.mirror')}
                    disabled={editingDisabled || shotView}
                    groups={[
                      (['swap', 'leftToRight', 'rightToLeft'] as const).map(
                        (direction) => ({
                          id: 'pose.mirror.' + direction,
                          label: t('pg.posebar.' + direction),
                          run: () =>
                            getPoseTools(poseSessionKey)?.mirrorPose(direction),
                        }),
                      ),
                    ]}
                  />
                </>
              )}
              {onTogglePoseLibrary && (
                <ToolbarBtn
                  tip={t('pg.lib.title.pose')}
                  disabled={
                    context.busy || (readOnly && !sharedPoseLibrary) || shotView
                  }
                  onClick={onTogglePoseLibrary}
                >
                  <Books size={18} aria-hidden />
                </ToolbarBtn>
              )}
              {(!poseSession || poseSession.target === 'scene') &&
                onKeyPose && (
                  <ToolbarBtn
                    tip={t('pg.pose.addKeyframe')}
                    disabled={
                      (readOnly && !sharedKeyPose) || shotView || context.busy
                    }
                    onClick={onKeyPose}
                  >
                    <Diamond size={18} aria-hidden />
                  </ToolbarBtn>
                )}
              {poseSessionKey && (
                <ToolbarBtn
                  tip={t(
                    poseSession?.target === 'draft'
                      ? 'pg.pose.cancelEdit'
                      : 'pg.posebar.exit',
                  )}
                  disabled={poseEditingDisabled || shotView}
                  onClick={() =>
                    poseSession?.target === 'draft'
                      ? requestPoseCancel()
                      : requestPoseExit()
                  }
                >
                  {poseSession?.target === 'draft' ? (
                    <X size={18} aria-hidden />
                  ) : (
                    <ArrowLeft size={18} aria-hidden />
                  )}
                </ToolbarBtn>
              )}
            </div>
          </ContextBar>
        )}
        {(selection || (!poseRow && showMode)) && (
          <ContextBar row="selection" label={t('pg.toolbar.modeling')}>
            {!poseRow && modeMenu}
            {selection}
          </ContextBar>
        )}
        {panel}
      </div>
    </div>
  )
  return (
    <>
      <ViewportPanel viewport={viewport} disabled={shotView || context.busy}>
        {toolbar}
      </ViewportPanel>
      {(viewport || shotView || drawing) && !exporting && !readOnly && (
        <ContextStatus unkeyedPose={unkeyedPose} />
      )}
    </>
  )
}
