/**
 * 菜单项/面板动作的纯构建层:所有右键菜单、下拉菜单、面板动作区的内容
 * 都在这里组装成数据,组件层(App/TopToolbar/各右键挂载点)只负责渲染
 * 和接回调。纯函数,单测直接断言结构。
 *
 * 文案一律经 t() 取(缺省 = 全局单例当前语言):测试注入固定词典的 t
 * 即可断言任何语言;词条见 ./i18n.ts。
 */
import type {OutlineMenuItem} from '@dreamerbird/core'
import type {ContextMenuItem} from '../runtime'
import type {TFunction} from '@dreamerbird/workbench/i18n'
import {translate} from '@dreamerbird/workbench/i18n'
import type {PathHandleType} from './pathModel'
import type {GizmoMode} from './PlacementManager'

type MenuT = TFunction

/** 右键相机(视锥/机身):镜头视角入口 + 删除(真删:注册表移除+持久数据清理) */
export function buildCameraMenuItems(
  opts: {
    onViewShot: () => void
    onDeleteCamera?: () => void
  },
  t: MenuT = translate,
): ContextMenuItem[] {
  return [
    {type: 'normal', label: t('pg.menu.viewShot'), callback: opts.onViewShot},
    ...(opts.onDeleteCamera
      ? [
          {type: 'separator'} as const,
          {
            type: 'normal' as const,
            key: 'delete',
            label: t('pg.menu.deleteCamera'),
            callback: opts.onDeleteCamera,
          },
        ]
      : []),
  ]
}

export function buildPathPointMenuItems(
  opts: {
    onMove: (event: React.MouseEvent) => void
    onInsert?: () => void
    handleType: PathHandleType
    onHandle: (type: PathHandleType) => void
    onPin?: () => void
    onReset?: () => void
    lastPoint: boolean
    onDelete: () => void
  },
  t: MenuT,
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    {
      type: 'normal',
      label: t('pg.gizmo.translate') + ' (G)',
      callback: opts.onMove,
    },
  ]
  if (opts.onInsert)
    items.push({
      type: 'normal',
      label: t('pg.pathEdit.insert'),
      callback: opts.onInsert,
    })
  items.push({type: 'separator'})
  for (const type of ['auto', 'aligned', 'free', 'vector'] as const) {
    items.push({
      type: 'normal',
      label: `${t('pg.pathEdit.handle')} · ${t(`pg.pathEdit.handle.${type}`)}`,
      selection: {type: 'radio', checked: type === opts.handleType},
      callback: () => opts.onHandle(type),
    })
  }
  if (opts.onPin || opts.onReset) items.push({type: 'separator'})
  if (opts.onPin)
    items.push({
      type: 'normal',
      label: t('pg.pathEdit.pin'),
      callback: opts.onPin,
    })
  if (opts.onReset)
    items.push({
      type: 'normal',
      label: t('pg.pathEdit.progress') + ' · ' + t('pg.pathEdit.auto'),
      callback: opts.onReset,
    })
  items.push(
    {type: 'separator'},
    {
      type: 'normal',
      key: 'delete',
      label: t(opts.lastPoint ? 'pg.menu.deletePath' : 'pg.pathEdit.delete'),
      callback: opts.onDelete,
    },
  )
  return items
}

export function buildPathMenuItems(
  opts: {
    metaKey: string
    editing: boolean
    onToggleEdit: () => void
    canDelete?: boolean
    segment?: {
      onInsert: () => void
      onAppend: () => void
      closed: boolean
      onToggleClosed: () => void
    }
    onDelete: () => void
    /** 提供时出「绑定到活动相机」(无活动相机/已绑给活动相机时调用方不传) */
    onBindToActiveCamera?: () => void
  },
  t: MenuT = translate,
): ContextMenuItem[] {
  const actions: ContextMenuItem[] = []
  if (opts.editing && opts.segment) {
    actions.push(
      {
        type: 'normal',
        label: t('pg.pathEdit.insert'),
        callback: opts.segment.onInsert,
      },
      {
        type: 'normal',
        label: t('pg.pathEdit.add'),
        callback: opts.segment.onAppend,
      },
      {
        type: 'normal',
        label: t('pg.pathEdit.closed'),
        selection: {type: 'checkbox', checked: opts.segment.closed},
        callback: opts.segment.onToggleClosed,
      },
      {type: 'separator'},
    )
  }
  return [
    ...actions,
    {
      type: 'normal',
      label: opts.editing ? t('pg.menu.exitEditPath') : t('pg.menu.editPath'),
      callback: () => opts.onToggleEdit(),
    },
    ...(opts.onBindToActiveCamera
      ? [
          {
            type: 'normal',
            label: t('pg.menu.bindCamera'),
            callback: opts.onBindToActiveCamera,
          } as ContextMenuItem,
        ]
      : []),
    {type: 'separator'},
    {
      type: 'normal',
      key: 'delete',
      label: t('pg.menu.deletePath'),
      ...(opts.canDelete === false
        ? {enabled: false}
        : {callback: () => opts.onDelete()}),
    },
  ]
}

const GIZMO_MODE_KEYS: Record<GizmoMode, string> = {
  select: 'pg.gizmo.select',
  translate: 'pg.gizmo.translate',
  rotate: 'pg.gizmo.rotate',
  scale: 'pg.gizmo.scale',
}

export function buildObjectMenuItems(
  opts: {
    mode: GizmoMode
    onSelectMode: (mode: GizmoMode) => void
    canSelectMode?: (mode: GizmoMode) => boolean
    canDelete?: boolean
    onExportModel?: () => void
    onDelete: () => void
    /** 提供时菜单顶部出「摆姿势」(双击已选人形模型的入口同款) */
    onPoseMode?: () => void
    /** 骨架不支持人形控制点映射时置灰(callback 不传,原因拼进 label) */
    poseModeEnabled?: boolean
    poseModeHint?: string
    /** 提供时菜单顶部出「改变姿势」(右键库来源模型时由 App 传入) */
    onChangePose?: () => void
    /** 提供时出「清除姿势」(删轨道+回默认;有骨骼的模型由 App 传入) */
    onClearPose?: () => void
    /** 提供时菜单顶部出「添加片段」 */
    onAddAnimationClip?: () => void
    onAddAnimationTrack?: () => void
  },
  t: MenuT = translate,
): ContextMenuItem[] {
  const modes: Array<GizmoMode> = ['select', 'translate', 'rotate', 'scale']
  const applyItems: ContextMenuItem[] = []
  if (opts.onExportModel) {
    applyItems.push({
      type: 'normal',
      label: t('pg.modeling.recipeOutput'),
      callback: opts.onExportModel,
    })
  }
  if (opts.onPoseMode) {
    const enabled = opts.poseModeEnabled !== false
    applyItems.push({
      type: 'normal',
      // 置灰时把原因拼进 label(ContextMenuItem 没有 tooltip 字段)
      label: enabled
        ? t('pg.menu.poseMode')
        : `${t('pg.menu.poseMode')}(${opts.poseModeHint ?? ''})`,
      enabled,
      callback: enabled ? opts.onPoseMode : undefined,
    } as ContextMenuItem)
  }
  if (opts.onChangePose) {
    applyItems.push({
      type: 'normal',
      label: t('pg.menu.changePose'),
      callback: opts.onChangePose,
    } as ContextMenuItem)
  }
  if (opts.onClearPose) {
    applyItems.push({
      type: 'normal',
      label: t('pg.menu.clearPose'),
      callback: opts.onClearPose,
    } as ContextMenuItem)
  }
  if (opts.onAddAnimationClip) {
    applyItems.push({
      type: 'normal',
      label: t('pg.strips.addClip'),
      callback: opts.onAddAnimationClip,
    } as ContextMenuItem)
  }
  if (opts.onAddAnimationTrack) {
    applyItems.push({
      type: 'normal',
      label: t('pg.strips.addTrack'),
      callback: opts.onAddAnimationTrack,
    })
  }
  if (applyItems.length > 0) applyItems.push({type: 'separator'})
  return [
    ...applyItems,
    ...modes.map(
      (m): ContextMenuItem => ({
        type: 'normal',
        label: t(GIZMO_MODE_KEYS[m]),
        selection: {type: 'radio', checked: m === opts.mode},
        ...(opts.canSelectMode && !opts.canSelectMode(m)
          ? {enabled: false}
          : {callback: () => opts.onSelectMode(m)}),
      }),
    ),
    {type: 'separator'},
    {
      type: 'normal',
      key: 'delete',
      label: t('pg.menu.delete'),
      ...(opts.canDelete === false
        ? {enabled: false}
        : {callback: opts.onDelete}),
    },
  ]
}

export function buildExportMenuItems<S extends {label: string}>(
  sinks: readonly S[],
  onPick: (sink: S) => void,
): ContextMenuItem[] {
  return sinks.map((sink) => ({
    type: 'normal',
    label: sink.label,
    callback: () => onPick(sink),
  }))
}

/** 右键锚点:仅「删除」一项;真删由 App 的回调实现(对象传给
 * removeAnchor 做 forgetObject + 注册表移除,对齐相机) */
export function buildAnchorMenuItems(
  opts: {
    onDeleteAnchor: () => void
  },
  t: MenuT = translate,
): ContextMenuItem[] {
  return [
    {
      type: 'normal',
      key: 'delete',
      label: t('pg.menu.deleteAnchor'),
      callback: opts.onDeleteAnchor,
    },
  ]
}

export function mergeCanvasMenuItems(
  items: ContextMenuItem[],
  extensions: readonly Omit<OutlineMenuItem, 'role'>[],
): ContextMenuItem[] {
  if (!extensions.length) return items
  const index = items.findIndex(
    (item) => item.type === 'normal' && item.key === 'delete',
  )
  const result = index < 0 ? [...items] : items.slice(0, index)
  if (result.length && result[result.length - 1].type !== 'separator')
    result.push({type: 'separator'})
  for (const {label, enabled, onSelect} of extensions)
    result.push({type: 'normal', label, enabled, callback: onSelect})
  if (index >= 0) result.push({type: 'separator'}, ...items.slice(index))
  return result
}
