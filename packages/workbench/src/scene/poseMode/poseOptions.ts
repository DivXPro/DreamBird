/**
 * 姿势选择弹框的选项组装(属性面板姿势行),纯函数便于单测。
 * 语义(2026-10-01 与用户对齐):弹框 = 纯姿势列表——「T 姿势」
 * (绑定/默认)永远第一项,往下是库预设(骨架族过滤置灰);自定义
 * 姿势不是弹框选项,只能双击模型进姿势模式编辑产生,但 current
 * 会如实报 'custom'(列表里无对应高亮项)。当前值引用已删除的
 * 库条目时追加置灰缺失项如实显示。
 */
import type {PoseEntry, PosePack} from '../assetLibrary/types'
import type {PoseCategory} from './PosePickerFrame'
import {parsePoseValue} from './poseValue'

export type PoseOptionKey = 'bind' | `lib:${string}`
/** 当前状态:custom 没有对应弹框选项,仅作状态上报 */
export type PoseCurrentKey = PoseOptionKey | 'custom'

export type PoseOption = {
  key: PoseOptionKey
  label: string
  disabled?: boolean
  hint?: string
  category?: PoseCategory
  pack?: PosePack
  /** 缩略图 URL(条目带 thumbnailId 且解析完成时由调用方注入) */
  thumbUrl?: string
}

function poseCategory(id: string): PoseCategory | undefined {
  if (!id.startsWith('seed-pose-')) return undefined
  const name = id.slice('seed-pose-'.length)
  if (/^dpl-combat-/.test(name)) return 'combat'
  if (/^dpl-(exercise|pool|sporting|yoga)-/.test(name)) return 'sport'
  if (
    /^(dpl-(couples|socializing|celebration-hug)-|wave-|point-|bow$)/.test(name)
  )
    return 'interaction'
  if (
    /^(dpl-(sitting|standing|pinups)-|stand-|arms-akimbo$|think$|sit-|squat$|kneel$)/.test(
      name,
    )
  )
    return 'common'
  return 'action'
}

export function buildPoseOptions(args: {
  /** 当前 pose 属性值(JSON 字符串,''=绑定/T 姿势) */
  poseJson: string
  libEntries: Pick<PoseEntry, 'id' | 'name' | 'rig' | 'thumbnailId' | 'pack'>[]
  /** 当前选中模型的骨架族;缺省=不过滤 */
  selectedRig?: string
  /** 缩略图 URL 解析(懒加载 hook 的 getThumbUrl);缺省=无图 */
  thumbUrlOf?: (entry: {id: string; thumbnailId?: string}) => string | undefined
  /** 「T 姿势」项的缩略图(2026-10-05):调用方传当前选中模型自己的
      缩略图——模型图就是按绑定/T 姿势渲染的,语义正好 */
  bindThumbUrl?: string
  /** 显示名解析(poseEntryName:种子条目查 i18n 词典);缺省=条目名原文 */
  nameOf?: (entry: {id: string; name: string}) => string
  t: (k: string) => string
}): {options: PoseOption[]; current: PoseCurrentKey} {
  const {
    poseJson,
    libEntries,
    selectedRig,
    thumbUrlOf,
    bindThumbUrl,
    nameOf,
    t,
  } = args
  const currentValue = parsePoseValue(poseJson)
  const current: PoseCurrentKey = !currentValue
    ? 'bind'
    : currentValue.kind === 'custom'
      ? 'custom'
      : `lib:${currentValue.id}`

  const options: PoseOption[] = [
    {
      key: 'bind',
      label: t('pg.pose.tPose'),
      category: 'common',
      ...(bindThumbUrl ? {thumbUrl: bindThumbUrl} : {}),
    },
  ]

  for (const entry of libEntries) {
    const rigMismatch = selectedRig !== undefined && entry.rig !== selectedRig
    const thumbUrl = thumbUrlOf?.(entry)
    options.push({
      key: `lib:${entry.id}`,
      label: nameOf?.(entry) ?? entry.name,
      category: poseCategory(entry.id),
      ...(entry.pack ? {pack: entry.pack} : {}),
      disabled: rigMismatch || undefined,
      hint: rigMismatch ? t('pg.lib.rigMismatch') : undefined,
      ...(thumbUrl ? {thumbUrl} : {}),
    })
  }
  // 当前值引用的库条目已不在库里(被删/多端缺条目):追加置灰缺失项
  if (
    currentValue?.kind === 'lib' &&
    !libEntries.some((e) => e.id === currentValue.id)
  ) {
    options.push({
      key: `lib:${currentValue.id}`,
      label: currentValue.id,
      disabled: true,
      hint: t('pg.pose.libMissing'),
    })
  }

  return {options, current}
}
