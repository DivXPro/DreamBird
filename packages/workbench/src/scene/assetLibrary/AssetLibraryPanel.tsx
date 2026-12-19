import {hasBoneMapping} from '../collaboration/boneMapping'
import {mappingProject} from '../collaboration/mappingProject'
/**
 * 资产库框体:模型/路径/姿势/动作四种类型的选择面板,一个组件四个实例。
 *
 * 样式对齐 theatre 原生面板:骨架/标题栏配色取自 studio BasePanel
 * (panel-bg #282b2f、TitleBar #25272b),按钮复用 studio DetailPanelButton,
 * 卡片右键菜单复用 studio ContextMenu。--theatre-* 令牌定义在 studio 的
 * shadow DOM(:host),主文档不可见,一律带同值兜底——令牌将来全局化时
 * 自动接管(同 TopToolbar 的策略)。
 */
import React, {useCallback, useEffect, useRef, useState} from 'react'
import {Cube, Plus} from '@phosphor-icons/react'
import type {ProjectId} from '@dreamerbird/core'
import {DetailPanelButton} from '../../runtime'
import {useT} from '@dreamerbird/workbench/i18n'
import {CanvasContextMenu} from '../contextMenu'
import {countLibraryEntryUsage} from '../PlacementManager'
import {PATH_PRESETS} from '../pathPresets'
import type {PathPreset} from '../pathPresets'
import {PathPresetThumb} from '../PathPresetThumb'
import {poseEntryName} from '../poseNames'
import {
  useCancelUserEdit,
  useProjectReadOnly,
  useProjectUserEditing,
} from '../projectUserEditing'
import type {ProjectUserEditing} from '../projectUserEditing'
import {getLibrary, useLibraryEntries, useRigAliases} from './library'
import {planImport, executeImport, realImportDeps} from './importPipeline'
import type {ImportPlan} from './importPipeline'
import {backfillModelThumbnails} from './thumbnail'
import {useModelThumbUrl} from './useModelThumbUrl'
import type {AnimationEntry, ModelEntry, PoseEntry} from './types'
import {
  modelGroupOf,
  modelGroupOrder,
  modelPickerEntries,
} from './modelPickerEntries'
import {modelDisplayName, modelSourceName} from './modelNames'
import {
  AnimationAssetBrowser,
  AnimationAssetCard,
} from './AnimationAssetBrowser'
import {Checkbox} from '../ui/controls'
import {getUiConfig} from '../uiConfig'
import {AssetHealthPanel} from './AssetHealthPanel'
import {LocalAssetHealthPanel} from './LocalAssetHealthPanel'

export type AssetKind = 'model' | 'pose' | 'animation' | 'path'
type ModelGroup = (typeof modelGroupOrder)[number]

/** 框体标题:一个组件四个实例,按类型各显各的(key 见 ./i18n) */
const KIND_TITLE_KEYS: Record<AssetKind, string> = {
  model: 'pg.lib.title.model',
  pose: 'pg.lib.title.pose',
  animation: 'pg.lib.title.animation',
  path: 'pg.lib.title.path',
}

/** 多框体同开时贴左边缘按类型错开,避免完全重叠 */
const KIND_OFFSET: Record<AssetKind, number> = {
  model: 0,
  path: 16,
  pose: 32,
  animation: 48,
}

/** 卡片手势阈值:按下后移动超过 4px 算拖拽(沿用场景点选的拖拽判定惯例) */
const DRAG_THRESHOLD_PX = 4

// ---------------------------------------------------------------------------
// 样式(theatre 原生色系,var() 全部带同值兜底)

/** 面板骨架:对齐 studio BasePanel 的底色/文字/字体 */
/** 头部:照抄 studio 面板 TitleBar 的配色(#25272b + 黑色细分隔线) */
/** 头部小图标按钮:透明底,hover 用原生工具条按钮的 hover 色 */
/** filterRig 提示条:弱化处理,用文字弱化色 */
/** 姿势框体顶部工具行(抽帧存姿势) */
/** 姿势状态行(spec §6.2):来源 + 帧数居左,打帧/清除靠右 */
/** 卡片:面板色系,hover 用原生工具条按钮的 hover 色 */
/** 导入确认弹层:面板色系,盖在框体之上 */
/** 取消按钮:DetailPanelButton 的透明变体(teal 底让给主按钮) */
/** 头部图标:导入(箭头出托盘向上)/ 关闭。16×16、currentColor */
const ImportIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
    <path
      d="M8 10.5V4M4.8 7.2L8 4l3.2 3.2"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M2.5 11.5v1a1 1 0 001 1h9a1 1 0 001-1v-1"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
)

const CloseIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
    <path
      d="M4.5 4.5l7 7M11.5 4.5l-7 7"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
)

const BackIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
    <path
      d="m10 3-5 5 5 5"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

const SearchIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
    <circle cx="7" cy="7" r="4" stroke="currentColor" strokeWidth="1.25" />
    <path
      d="m10 10 3 3"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
    />
  </svg>
)

const ChevronRightIcon = () => (
  <svg
    aria-hidden="true"
    width="12"
    height="12"
    viewBox="0 0 12 12"
    fill="none"
  >
    <path
      d="m4.5 2.5 3.5 3.5-3.5 3.5"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

function KindIcon({kind}: {kind: 'model' | 'pose'}) {
  if (kind === 'model') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <path
          d="M2.4 4.2A1.2 1.2 0 0 1 3.6 3h3l1.2 1.5h4.6a1.2 1.2 0 0 1 1.2 1.2v5.9a1.2 1.2 0 0 1-1.2 1.2H3.6a1.2 1.2 0 0 1-1.2-1.2V4.2Z"
          strokeLinejoin="round"
        />
        <path d="M8 7v4M6 9h4" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
    >
      <circle cx="8" cy="3.2" r="1.8" />
      <path
        d="M8 5.2v4.2M8 6.5 4.8 8.8M8 6.5l3.2 2.3M8 9.4 5.6 13M8 9.4l2.5 3.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ModelGroupIcon({group}: {group: ModelGroup}) {
  if (group === 'characters') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <circle cx="8" cy="4" r="2.2" />
        <path
          d="M8 6.4v4.1M8 7.3 5 9.2M8 7.3l3 1.9M8 10.5 6 14M8 10.5l2 3.5"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  if (group === 'buildings') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <path d="M3 13.5h10M4 13.5V5l4-2 4 2v8.5M6.2 7.3h3.6M6.2 9.5h3.6M6.2 11.7h3.6" />
      </svg>
    )
  }
  if (group === 'buildingBlocks') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <path d="M2.2 5.2h11.6v6.3H2.2V5.2ZM2.2 8.4h11.6M5.9 5.2v3.2M10.1 8.4v3.1" />
      </svg>
    )
  }
  if (group === 'sceneBlocks') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <path d="m8 2 5 2.8v6.4L8 14l-5-2.8V4.8L8 2Z" strokeLinejoin="round" />
        <path d="m3 4.8 5 2.8 5-2.8M8 7.6V14" />
      </svg>
    )
  }
  if (group === 'props') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <path d="M5 3v6.5h6V3M4.3 9.5h7.4M5.3 9.5V13M10.7 9.5V13M6.2 6.2h3.6" />
      </svg>
    )
  }
  if (group === 'vehicles') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <circle cx="4" cy="10.5" r="2" />
        <circle cx="12" cy="10.5" r="2" />
        <path d="m4 10.5 2-4.5h3l2 4.5H4ZM9 6l2.1.2 1.4 4.3M2.8 6.6h2" />
      </svg>
    )
  }
  if (group === 'nature') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <path d="m8 2 3.2 4H9.5l2.8 3.6h-2.1L13 13H3l2.8-3.4H3.8L6.6 6H5L8 2ZM8 13v.9" />
      </svg>
    )
  }
  return <ImportIcon />
}

// ---------------------------------------------------------------------------

/**
 * 卡片手势:按下后移动超阈值 = 拖拽(onDragStart 触发一次),否则松开 = 点击。
 * 监听挂 window:拖出卡片后移动/松手照样生效。右键不走这里(另有 onContextMenu)。
 */
function useCardGesture<T>(
  editing: ProjectUserEditing,
  onClick: (item: T) => void,
  onDragStart?: (item: T) => void,
  sharedPlacement = false,
) {
  const gestureRef = useRef<{
    item: T
    x: number
    y: number
    dragging: boolean
  } | null>(null)
  const onClickRef = useRef(onClick)
  const onDragStartRef = useRef(onDragStart)
  onClickRef.current = onClick
  onDragStartRef.current = onDragStart
  const onCancel = useCallback(() => {
    gestureRef.current = null
  }, [])
  useCancelUserEdit(editing, onCancel)

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const gesture = gestureRef.current
      if (
        !gesture ||
        gesture.dragging ||
        (editing.readOnly && !sharedPlacement)
      )
        return
      if (
        Math.hypot(ev.clientX - gesture.x, ev.clientY - gesture.y) >
        DRAG_THRESHOLD_PX
      ) {
        const start = onDragStartRef.current
        if (!start) return
        gesture.dragging = true
        start(gesture.item)
      }
    }
    const onUp = (ev: PointerEvent) => {
      // 按住左键时再松右键/中键也会触发 pointerup:只认左键松手,
      // 其他键的 up 不清手势也不结算,等左键自己的 up
      if (ev.button !== 0) return
      const gesture = gestureRef.current
      onCancel()
      if (
        gesture &&
        !gesture.dragging &&
        (sharedPlacement || !editing.readOnly)
      )
        onClickRef.current(gesture.item)
    }
    // pointercancel/blur:手势被系统打断,清掉 gestureRef,否则陈旧手势
    // 会在下一次任意 pointerup 变成幻影放置
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onCancel)
    return () => {
      onCancel()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onCancel)
    }
  }, [editing, onCancel, sharedPlacement])

  return useCallback(
    (item: T) => (ev: React.PointerEvent) => {
      if (ev.button !== 0 || (editing.readOnly && !sharedPlacement)) return
      gestureRef.current = {item, x: ev.clientX, y: ev.clientY, dragging: false}
    },
    [editing, sharedPlacement],
  )
}

export function AssetLibraryPanel({
  projectId,
  kind,
  sharedPlacement = false,
  allowModel,
  assetEditor,
  healthEditor,
  onPlaceModel,
  onDragStartModel,
  activeModelId,
  onNewPath,
  onPlacePreset,
  onDragStartPreset,
  filterRig,
  targetModelId,
  targetBoneNames,
  onClose,
  onApplyAnimation,
  onApplyPose,
  sharedPose,
  sharedAnimation,
  canMirrorPose,
  onSavePose,
  canSavePose,
  applyDisabled,
  disabled,
  poseStatus,
  poseKeyframeCount,
  onWritePoseKeyframe,
  onClearPose,
}: {
  projectId?: ProjectId
  kind: AssetKind
  sharedPlacement?: boolean
  assetEditor?: import('../collaboration/sharedUi').SharedWorkbench
  healthEditor?: import('../collaboration/sharedUi').SharedWorkbench
  allowModel?: (entry: ModelEntry) => boolean
  onPlaceModel?: (entry: ModelEntry) => void
  onDragStartModel?: (entry: ModelEntry) => void
  activeModelId?: string
  onNewPath?: () => void
  onPlacePreset?: (preset: PathPreset) => void
  onDragStartPreset?: (preset: PathPreset) => void
  filterRig?: string
  targetModelId?: string
  targetBoneNames?: string[]
  onClose: () => void
  onApplyAnimation?: (entry: AnimationEntry) => void
  onApplyPose?: (entry: PoseEntry, mirrored: boolean) => void
  sharedPose?: boolean
  sharedAnimation?: boolean
  canMirrorPose?: boolean
  onSavePose?: () => void
  canSavePose?: boolean
  applyDisabled?: boolean
  disabled?: boolean
  /** 姿势状态行(spec §6.2):来源文案,由 App 用 poseStatusText 算好传入 */
  poseStatus?: string
  /** 姿势轨道关键帧数(命令式读取,随 App 重渲刷新) */
  poseKeyframeCount?: number
  onWritePoseKeyframe?: () => void
  onClearPose?: () => void
}) {
  const editing = useProjectUserEditing(projectId)
  const readOnly = useProjectReadOnly(editing)
  const canWrite = !readOnly && getLibrary().canWrite
  const models = useLibraryEntries('model') as ModelEntry[]
  const poses = useLibraryEntries('pose') as PoseEntry[]
  const [mirror, setMirror] = useState(false)
  const animations = useLibraryEntries('animation') as AnimationEntry[]
  const t = useT()
  const fileRef = useRef<HTMLInputElement>(null)
  const fileSelection = useRef<(() => boolean) | null>(null)
  const [draft, setDraft] = useState<{
    plan: ImportPlan
    canCommit: () => boolean
  } | null>(null)
  const plan = draft?.plan
  const [choices, setChoices] = useState<Array<'reuse' | 'keep'>>([])
  const [busy, setBusy] = useState(false)
  const [modelGroup, setModelGroup] = useState<ModelGroup | null>(null)
  const [directoryQuery, setDirectoryQuery] = useState('')
  const [modelQuery, setModelQuery] = useState('')
  const [poseQuery, setPoseQuery] = useState('')
  const [importError, setImportError] = useState(false)
  const [menu, setMenu] = useState<{x: number; y: number; id: string} | null>(
    null,
  )
  useCancelUserEdit(
    editing,
    useCallback(() => {
      fileSelection.current = null
      setDraft(null)
      setBusy(false)
      setMenu(null)
      setImportError(false)
    }, []),
  )
  // 缩略图懒加载抽到 useModelThumbUrl(注册制改造:宿主模型框体也用它)
  const {getThumbUrl: thumbUrl, dropThumbUrl} = useModelThumbUrl()

  const modelGesture = useCardGesture<ModelEntry>(
    editing,
    (entry) => onPlaceModel?.(entry),
    onDragStartModel,
    sharedPlacement,
  )
  const presetGesture = useCardGesture<PathPreset>(
    editing,
    (preset) => onPlacePreset?.(preset),
    (preset) => onDragStartPreset?.(preset),
    sharedPlacement,
  )

  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // 内置模型不再随框体播种(2026-10-10 目录化):StaticCatalogSource
  // 以只读目录并入聚合库,条目随 listEntries 自然在列

  const rigAliases = useRigAliases()
  /** 骨架标签文案:有别名显示别名,否则短哈希 */
  const rigLabel = (rig: string) =>
    rigAliases[rig] ?? (rig.length > 12 ? rig.slice(0, 11) + '…' : rig)
  const renameRig = (rig: string) => (ev: React.MouseEvent) => {
    ev.stopPropagation() // 标签在卡片内,不能触发卡片的放置/套用
    if (editing.readOnly) return
    const canFinish = editing.guard()
    const name = window
      .prompt(t('pg.lib.rigRenamePrompt'), rigAliases[rig] ?? '')
      ?.trim()
    if (name && canFinish())
      void getLibrary()
        .setRigAlias(rig, name)
        .catch((err) => console.warn('[assetLibrary] 设置骨架别名失败', err))
  }

  const openImport = () => {
    if (busy || (!assetEditor && (!canWrite || editing.readOnly))) return
    setImportError(false)
    fileSelection.current = assetEditor
      ? () => assetEditor.canEdit()
      : editing.guard()
    fileRef.current?.click()
  }

  const onPickFiles = async (files: FileList | null) => {
    const canCommit = fileSelection.current
    fileSelection.current = null
    if (!files?.length || !canCommit?.()) return
    setBusy(true)
    try {
      if (assetEditor) {
        await assetEditor.importModels(Array.from(files), {
          glbAsPose: kind === 'pose',
          targetRig: filterRig,
          targetBoneNames,
        })
        if (kind === 'model' && mountedRef.current) setModelGroup('imported')
        return
      }
      const p = await planImport(
        [...files],
        getLibrary(),
        realImportDeps(),
        t,
        {glbAsPose: kind === 'pose', targetRig: filterRig, targetBoneNames},
      )
      if (!mountedRef.current || !canCommit()) return
      setChoices(p.similar.map(() => 'reuse'))
      setDraft({plan: p, canCommit})
    } catch (error) {
      if (mountedRef.current && canCommit()) setImportError(true)
      console.error('[assetLibrary] Import planning failed', error)
    } finally {
      if (mountedRef.current && canCommit()) setBusy(false)
    }
  }

  const confirmImport = async () => {
    if (!draft?.canCommit()) return
    setBusy(true)
    try {
      const {plan} = draft
      await executeImport(plan, choices, getLibrary())
      if (
        kind === 'model' &&
        mountedRef.current &&
        draft.canCommit() &&
        plan.items.some(
          (item, index) =>
            item.type === 'model' &&
            !plan.similar.some(
              (match, choice) =>
                match.index === index && choices[choice] === 'reuse',
            ),
        )
      ) {
        setModelGroup('imported')
        setModelQuery('')
      }
      // 补缩略图:导入成功的 model 项逐个渲染
      void backfillModelThumbnails(plan.items, getLibrary()).catch((error) => {
        console.warn('[assetLibrary] Thumbnail generation failed', error)
      })
    } catch (error) {
      if (mountedRef.current && draft.canCommit()) setImportError(true)
      console.error('[assetLibrary] Import failed', error)
    } finally {
      if (mountedRef.current && draft.canCommit()) {
        setBusy(false)
        setDraft(null)
      }
    }
  }

  const removeEntry = async (id: string) => {
    if (editing.readOnly && !assetEditor) return
    const canFinish = assetEditor
      ? () => assetEditor.canEdit()
      : editing.guard()
    const base = assetEditor?.view().revision
    const entry = await getLibrary().getEntry(id)
    if (!entry || !mountedRef.current || !canFinish()) return
    const usage = countLibraryEntryUsage(id)
    const message =
      usage > 0
        ? t('pg.lib.delete.inUse', {name: entry.name, count: usage})
        : t('pg.lib.delete.unused', {name: entry.name})
    if (!window.confirm(message) || !canFinish()) return
    if (assetEditor) {
      await assetEditor.submitTarget(
        {uid: id, operation: 'delete_asset', args: []},
        base!,
      )
      return
    }
    await getLibrary().deleteEntryDeep(id)
    if (mountedRef.current) {
      dropThumbUrl(id)
    }
  }

  const renameEntry = async (id: string) => {
    if (editing.readOnly && !assetEditor) return
    const canFinish = assetEditor
      ? () => assetEditor.canEdit()
      : editing.guard()
    const base = assetEditor?.view().revision
    const entry = await getLibrary().getEntry(id)
    if (!entry || !mountedRef.current || !canFinish()) return
    const name = window.prompt(t('pg.lib.renamePrompt'), entry.name)?.trim()
    if (name && canFinish()) {
      if (assetEditor)
        await assetEditor.submitTarget(
          {uid: id, operation: 'rename_asset', args: [name]},
          base!,
        )
      else await getLibrary().renameEntry(id, name)
    }
  }

  const openEntryMenu = (id: string) => (event: React.MouseEvent) => {
    if (!assetEditor && (editing.readOnly || !getLibrary().canWrite)) return
    event.preventDefault()
    setMenu({x: event.clientX, y: event.clientY, id})
  }

  const renderModelCard = (entry: ModelEntry) => {
    if (allowModel && !allowModel(entry)) return null
    const url = thumbUrl(entry)
    const name = modelSourceName(entry.name)
    const label = modelDisplayName(entry, t)
    return (
      <button
        type="button"
        className="cs-asset-card cs-model-card"
        key={entry.id}
        data-placement-active={activeModelId === entry.id}
        data-disabled={disabled || (readOnly && !sharedPlacement)}
        aria-disabled={disabled || (readOnly && !sharedPlacement)}
        onPointerDown={
          disabled || (readOnly && !sharedPlacement)
            ? undefined
            : modelGesture(entry)
        }
        onClick={(event) => {
          if (
            event.detail === 0 &&
            !disabled &&
            (sharedPlacement || !editing.readOnly)
          )
            onPlaceModel?.(entry)
        }}
        onDragStart={(ev) => ev.preventDefault()}
        title={t('pg.lib.modelCardTitle')}
        onContextMenu={
          canWrite || (assetEditor && entry.blobId.startsWith('project:'))
            ? openEntryMenu(entry.id)
            : undefined
        }
      >
        <span className="cs-picker-preview">
          {url ? (
            <img src={url} alt="" draggable={false} />
          ) : (
            <Cube size={38} weight="light" aria-hidden="true" />
          )}
        </span>
        <span className="cs-picker-card-label" title={name}>
          {label}
        </span>
      </button>
    )
  }

  const sortBySelectedRig = <T extends {rig: string}>(list: T[]): T[] => {
    if (!filterRig) return list
    return [...list].sort((a, b) => {
      const aSame = a.rig === filterRig ? 1 : 0
      const bSame = b.rig === filterRig ? 1 : 0
      return bSame - aSame
    })
  }

  const mismatched = (entry: AnimationEntry | PoseEntry) =>
    Boolean(
      filterRig &&
        entry.rig !== filterRig &&
        !(
          targetModelId &&
          hasBoneMapping(mappingProject(getLibrary()), targetModelId, entry.id)
        ),
    )
  const renderPoseCard = (entry: PoseEntry) => {
    const rigMismatch = mismatched(entry)
    const cardDisabled =
      (readOnly && !sharedPose) ||
      disabled ||
      applyDisabled ||
      !onApplyPose ||
      rigMismatch
    const url = thumbUrl(entry)
    const label = poseEntryName(entry, t)
    return (
      <div
        className="cs-asset-card"
        key={entry.id}
        data-disabled={cardDisabled}
        onClick={
          cardDisabled
            ? undefined
            : () => {
                if (sharedPose || !editing.readOnly)
                  onApplyPose!(entry, !!canMirrorPose && mirror)
              }
        }
        onContextMenu={
          canWrite ||
          (assetEditor && /^(pose|animation)-[a-f0-9]{64}$/.test(entry.id))
            ? openEntryMenu(entry.id)
            : undefined
        }
      >
        <div className="cs-picker-preview">
          {url ? (
            <img src={url} alt="" draggable={false} />
          ) : (
            <KindIcon kind="pose" />
          )}
        </div>
        {/* 纯查看器模式隐藏改名入口(与导入/删除同套 canWrite 判别,
            终审 M-6):标签仍是纯展示,点击不再弹 prompt */}
        <div
          className="cs-asset-tag"
          style={canWrite ? {cursor: 'pointer'} : undefined}
          title={t('pg.lib.rigTitle', {rig: entry.rig})}
          onClick={canWrite ? renameRig(entry.rig) : undefined}
        >
          {rigLabel(entry.rig)}
          {rigMismatch && t('pg.lib.rigMismatch')}
        </div>
        <div className="cs-asset-label" title={label}>
          {label}
        </div>
      </div>
    )
  }

  const renderAnimationCard = (entry: AnimationEntry) => {
    const rigMismatch = mismatched(entry)
    return (
      <AnimationAssetCard
        key={entry.id}
        entry={entry}
        rigLabel={
          rigLabel(entry.rig) + (rigMismatch ? t('pg.lib.rigMismatch') : '')
        }
        disabled={
          (readOnly && !sharedAnimation) ||
          disabled ||
          applyDisabled ||
          !onApplyAnimation ||
          rigMismatch
        }
        onPick={() => {
          if (sharedAnimation || !editing.readOnly) onApplyAnimation?.(entry)
        }}
        onContextMenu={
          canWrite ||
          (assetEditor && /^(pose|animation)-[a-f0-9]{64}$/.test(entry.id))
            ? openEntryMenu(entry.id)
            : undefined
        }
        onRenameRig={canWrite ? renameRig(entry.rig) : undefined}
      />
    )
  }

  // 预设卡片:内置不可删改,无右键菜单、无骨架标签;动画缩略图即运镜轨迹
  const renderPresetCard = (preset: PathPreset) => (
    <div
      className="cs-asset-card"
      key={preset.id}
      data-disabled={disabled || (readOnly && !sharedPlacement)}
      onPointerDown={
        disabled || (readOnly && !sharedPlacement)
          ? undefined
          : presetGesture(preset)
      }
      onDragStart={(ev) => ev.preventDefault()}
      title={t('pg.lib.pathCardTitle')}
    >
      <div className="cs-asset-thumb" style={{fontSize: 0}}>
        <PathPresetThumb preset={preset} />
      </div>
      <div className="cs-asset-label">{t(`pg.pathPreset.${preset.id}`)}</div>
    </div>
  )

  const modelGroups = new Map<ReturnType<typeof modelGroupOf>, ModelEntry[]>()
  if (kind === 'model') {
    for (const entry of modelPickerEntries(models)) {
      if (allowModel && !allowModel(entry)) continue
      const group = modelGroupOf(entry)
      const entries = modelGroups.get(group)
      if (entries) entries.push(entry)
      else modelGroups.set(group, [entry])
    }
  }
  const modelMatches = (entry: ModelEntry, search: string) => {
    if (!search) return true
    const source = modelSourceName(entry.name).toLowerCase()
    return (
      source.includes(search) ||
      source.replace(/_/g, ' ').includes(search) ||
      modelDisplayName(entry, t).toLowerCase().includes(search)
    )
  }
  const directorySearch = directoryQuery.trim().toLowerCase()
  const visibleGroups = modelGroupOrder.filter((group) => {
    const entries = modelGroups.get(group)
    if (!entries && !(group === 'imported' && canWrite)) return false
    return (
      t(`pg.lib.modelGroup.${group}`).toLowerCase().includes(directorySearch) ||
      entries?.some((entry) => modelMatches(entry, directorySearch))
    )
  })
  const groupEntries = modelGroup ? modelGroups.get(modelGroup) ?? [] : []
  const visibleModels = groupEntries.filter((entry) =>
    modelMatches(entry, modelQuery.trim().toLowerCase()),
  )
  const visiblePoses = sortBySelectedRig(poses).filter((entry) => {
    const search = poseQuery.trim().toLowerCase()
    if (!search) return true
    return (
      entry.name.toLowerCase().includes(search) ||
      poseEntryName(entry, t).toLowerCase().includes(search)
    )
  })
  const isPicker = kind === 'model' || kind === 'pose'
  const modelResultsEmpty =
    kind === 'model' &&
    (modelGroup ? visibleModels.length === 0 : visibleGroups.length === 0)
  const query =
    kind === 'pose' ? poseQuery : modelGroup ? modelQuery : directoryQuery
  const setQuery =
    kind === 'pose'
      ? setPoseQuery
      : modelGroup
        ? setModelQuery
        : setDirectoryQuery
  const searchLabel = t(
    kind === 'pose'
      ? 'pg.picker.searchPoses'
      : modelGroup
        ? 'pg.picker.searchModels'
        : 'pg.picker.searchFolders',
  )
  const title = modelGroup
    ? t(`pg.lib.modelGroup.${modelGroup}`)
    : t(KIND_TITLE_KEYS[kind])

  return (
    <div
      className={`cs-asset-panel${
        isPicker ? ` cs-library-picker cs-library-picker-${kind}` : ''
      }`}
      style={{
        left: isPicker ? undefined : KIND_OFFSET[kind],
        zIndex: getUiConfig().zIndexBase,
      }}
      onKeyDown={
        isPicker
          ? (event) => {
              if (event.key !== 'Escape') return
              event.stopPropagation()
              if (plan && !busy) setDraft(null)
              if (!plan) onClose()
            }
          : undefined
      }
    >
      {/* 头部:类型标题 + 导入(路径框体没有;纯查看器模式隐藏)+ 关闭 */}
      <div className="cs-asset-head">
        {modelGroup && (
          <button
            type="button"
            className="cs-asset-head-button cs-picker-back"
            aria-label={t('pg.picker.back')}
            title={t('pg.picker.back')}
            onClick={() => setModelGroup(null)}
          >
            <BackIcon />
          </button>
        )}
        {isPicker && (
          <span className="cs-picker-icon" aria-hidden="true">
            <KindIcon kind={kind} />
          </span>
        )}
        <div className="cs-picker-title">
          <div className="cs-picker-title-row">
            <span className="cs-asset-head-title" title={title}>
              {title}
            </span>
            {kind === 'model' && (
              <span className="cs-picker-count">
                {modelGroup ? visibleModels.length : visibleGroups.length}
              </span>
            )}
          </div>
          {kind === 'model' && !modelGroup && (
            <span className="cs-picker-subtitle">
              {t('pg.picker.chooseFolder')}
            </span>
          )}
        </div>
        <div className="cs-asset-head-spacer" />
        {kind !== 'path' && (canWrite || assetEditor) && (
          <button
            type="button"
            className={`cs-asset-head-button${
              isPicker ? ' cs-picker-import' : ''
            }`}
            disabled={busy}
            onClick={openImport}
            title={t('pg.lib.import')}
          >
            <ImportIcon />
            {isPicker && t('pg.lib.import')}
          </button>
        )}
        <button
          className="cs-asset-head-button"
          onClick={onClose}
          title={t('pg.lib.close')}
        >
          <CloseIcon />
        </button>
      </div>

      {kind === 'model' &&
        (healthEditor ?? assetEditor ? (
          <AssetHealthPanel editor={(healthEditor ?? assetEditor)!} />
        ) : (
          <LocalAssetHealthPanel />
        ))}

      <input
        ref={fileRef}
        type="file"
        multiple
        disabled={!canWrite && !assetEditor}
        style={{display: 'none'}}
        onChange={(ev) => {
          void onPickFiles(ev.target.files)
          ev.target.value = ''
        }}
      />

      {importError && (
        <div className="cs-asset-hint-bar" role="alert">
          {t('pg.picker.importFailed')}
        </div>
      )}
      {isPicker && (
        <label className="cs-picker-search">
          <SearchIcon />
          <input
            type="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') event.stopPropagation()
            }}
          />
        </label>
      )}

      {/* filterRig 提示条:姿势/动作共用 */}
      {(kind === 'animation' || kind === 'pose') && filterRig && (
        <div className="cs-asset-hint-bar">{t('pg.lib.filterHint')}</div>
      )}

      {/* 姿势框体顶部工具行:抽帧存姿势(纯查看器模式隐藏) */}
      {kind === 'pose' && (canWrite || assetEditor) && (
        <div className="cs-asset-tool-row">
          <DetailPanelButton
            disabled={!canSavePose}
            onClick={() => {
              if (assetEditor || !editing.readOnly) void onSavePose?.()
            }}
            title={canSavePose ? undefined : t('pg.lib.savePoseDisabled')}
          >
            {t('pg.lib.savePose')}
          </DetailPanelButton>
        </div>
      )}

      {kind === 'pose' && canMirrorPose && (
        <label className="cs-asset-status-row">
          <Checkbox
            checked={mirror}
            onCheckedChange={setMirror}
            disabled={disabled || applyDisabled || (readOnly && !sharedPose)}
          />
          {t('pg.posebar.applyMirrored')}
        </label>
      )}

      {/* 姿势状态行(spec §6.2):来源 + 帧数 + 打帧/清除姿势 */}
      {kind === 'pose' && poseStatus !== undefined && (
        <div className="cs-asset-status-row">
          <span className="cs-asset-status-text">
            {poseStatus}
            {typeof poseKeyframeCount === 'number' &&
              ` · ${poseKeyframeCount} ${t('pg.pose.keyframesUnit')}`}
          </span>
          {onWritePoseKeyframe && (
            <DetailPanelButton
              className="cs-asset-overlay-action cs-asset-ghost-button"
              disabled={readOnly && !sharedPose}
              onClick={() => {
                if (sharedPose || !editing.readOnly) onWritePoseKeyframe()
              }}
            >
              {t('pg.pose.addKeyframe')}
            </DetailPanelButton>
          )}
          {onClearPose && (
            <DetailPanelButton
              className="cs-asset-overlay-action cs-asset-ghost-button"
              disabled={readOnly && !sharedPose}
              onClick={() => {
                if (sharedPose || !editing.readOnly) onClearPose()
              }}
            >
              {t('pg.pose.clear')}
            </DetailPanelButton>
          )}
        </div>
      )}

      {/* 卡片网格 */}
      {kind === 'animation' ? (
        <AnimationAssetBrowser
          entries={sortBySelectedRig(animations)}
          renderCard={renderAnimationCard}
        />
      ) : (
        <div className="cs-asset-grid" key={modelGroup ?? kind}>
          {kind === 'path' && onNewPath && (
            <button
              type="button"
              className="cs-asset-card"
              onClick={onNewPath}
              style={{color: 'inherit', font: 'inherit', padding: 0}}
              disabled={disabled || (readOnly && !sharedPlacement)}
              title={t('pg.pathEdit.drawHint')}
            >
              <span
                className="cs-asset-thumb"
                style={{display: 'grid', placeItems: 'center'}}
              >
                <Plus size={26} />
              </span>
              <span className="cs-asset-label">{t('pg.pathEdit.new')}</span>
            </button>
          )}
          {kind === 'model'
            ? modelGroup
              ? visibleModels.map(renderModelCard)
              : visibleGroups.map((group) => {
                  const name = t(`pg.lib.modelGroup.${group}`)
                  return (
                    <button
                      key={group}
                      type="button"
                      className="cs-model-folder"
                      title={name}
                      onClick={() => {
                        setModelGroup(group)
                        setModelQuery('')
                      }}
                    >
                      <span className="cs-picker-icon" aria-hidden="true">
                        <ModelGroupIcon group={group} />
                      </span>
                      <span className="cs-model-folder-label">
                        <strong>{name}</strong>
                        <small>
                          {t('pg.picker.modelCount', {
                            count: modelGroups.get(group)?.length ?? 0,
                          })}
                        </small>
                      </span>
                      <ChevronRightIcon />
                    </button>
                  )
                })
            : kind === 'pose'
              ? visiblePoses.map(renderPoseCard)
              : PATH_PRESETS.map(renderPresetCard)}
          {(modelResultsEmpty ||
            (kind === 'pose' && visiblePoses.length === 0)) && (
            <p className="cs-picker-empty" role="status">
              {t('pg.picker.noResults')}
            </p>
          )}
          {modelResultsEmpty && (query || modelGroup) && (
            <button
              type="button"
              className="cs-picker-reset"
              onClick={() => (query ? setQuery('') : setModelGroup(null))}
            >
              {t(query ? 'pg.picker.clearSearch' : 'pg.picker.back')}
            </button>
          )}
        </div>
      )}
      {kind === 'model' && modelGroup && !modelResultsEmpty && (
        <div className="cs-picker-footer">{t('pg.lib.modelCardTitle')}</div>
      )}

      {/* 确认清单弹层 */}
      {plan && canWrite && (
        <div className="cs-asset-overlay">
          <div className="cs-asset-overlay-title">{plan.summary}</div>

          {plan.items.some((i) => i.type === 'skip') && (
            <div
              className="cs-asset-muted-text"
              style={{
                maxHeight: 120,
                overflowY: 'auto',
                marginBottom: 12,
              }}
            >
              {plan.items
                .filter(
                  (i): i is {type: 'skip'; name: string; reason: string} =>
                    i.type === 'skip',
                )
                .map((i, idx) => (
                  <div key={idx} style={{marginBottom: 4}}>
                    {i.name}: {i.reason}
                  </div>
                ))}
            </div>
          )}

          {plan.similar.length > 0 && (
            <div style={{marginBottom: 12}}>
              <div className="cs-asset-muted-text" style={{marginBottom: 6}}>
                {t('pg.lib.similar.title')}
              </div>
              {plan.similar.map((s, idx) => (
                <div
                  className="cs-asset-similar-card"
                  key={`${s.index}-${s.existingName}`}
                >
                  <div
                    style={{
                      marginBottom: 4,
                      color:
                        'var(--cs-theme-text, var(--theatre-text-primary, #ffffff))',
                    }}
                  >
                    {t('pg.lib.similar.desc', {
                      newName: s.newName,
                      existingName: s.existingName,
                    })}
                  </div>
                  <label style={{marginRight: 16, cursor: 'pointer'}}>
                    <input
                      type="radio"
                      name={`similar-${idx}`}
                      checked={choices[idx] === 'reuse'}
                      onChange={() =>
                        setChoices((prev) => {
                          const next = [...prev]
                          next[idx] = 'reuse'
                          return next
                        })
                      }
                      style={{marginRight: 4}}
                    />
                    {t('pg.lib.similar.reuse')}
                  </label>
                  <label style={{cursor: 'pointer'}}>
                    <input
                      type="radio"
                      name={`similar-${idx}`}
                      checked={choices[idx] === 'keep'}
                      onChange={() =>
                        setChoices((prev) => {
                          const next = [...prev]
                          next[idx] = 'keep'
                          return next
                        })
                      }
                      style={{marginRight: 4}}
                    />
                    {t('pg.lib.similar.keep')}
                  </label>
                </div>
              ))}
            </div>
          )}

          <div style={{display: 'flex', gap: 10, justifyContent: 'flex-end'}}>
            <DetailPanelButton
              className="cs-asset-overlay-action cs-asset-ghost-button"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              {t('pg.lib.cancel')}
            </DetailPanelButton>
            <DetailPanelButton
              className="cs-asset-overlay-action cs-asset-confirm-button"
              disabled={busy}
              onClick={() => void confirmImport()}
            >
              {t('pg.lib.confirm')}
            </DetailPanelButton>
          </div>
        </div>
      )}

      {/* 卡片右键菜单:studio 原生 ContextMenu(点外/Esc 关闭由它处理)。
          纯查看器模式整体隐藏:菜单项全是写操作(重命名/删除) */}
      {menu && (canWrite || assetEditor) && (
        <CanvasContextMenu
          position={{x: menu.x, y: menu.y}}
          onClose={() => setMenu(null)}
          items={[
            {
              type: 'normal',
              label: t('pg.lib.ctx.rename'),
              callback: () => {
                void renameEntry(menu.id)
                setMenu(null)
              },
            },
            {
              type: 'normal',
              label: t('pg.lib.ctx.delete'),
              callback: () => {
                void removeEntry(menu.id)
                setMenu(null)
              },
            },
          ]}
        />
      )}
    </div>
  )
}
