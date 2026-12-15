// packages/workbench/src/scene/poseMode/PosePickerFrame.tsx
/**
 * 内置姿势选择框体(2026-10-01):左侧停靠卡片框,与模型选择框体同形态
 * (视觉常量对齐 AssetLibraryPanel)。这是 PosePickerProps 的参考实现——
 * 宿主经 pickerRegistry 注册自己的组件后,本框体整体被替换。
 *
 * 纯选择语义:第一卡永远「T 姿势」(绑定/默认),往下是同骨架族库预设
 * (异族置灰);当前值高亮;管理功能(删除/保存姿势)留在资产库姿势页,
 * 不进本框。选项带 thumbUrl 时整框切两列网格卡(2026-10-05 起手势条目
 * 挂 QBX 预览图),全无图时维持单列名称行。
 *
 * 本组件经 portal 渲染在普通 DOM，使用 Workbench 预编译样式。
 *
 * Esc 分层:容器自己的 onKeyDown 关框并 stopPropagation——焦点在框内时
 * Esc 只关框,不触发姿势模式退出/其他全局 Esc 语义;焦点在框外时 Esc
 * 维持既有语义(姿势模式退出等),框不关。
 */
import React, {useState} from 'react'
import {Check, MagnifyingGlass, Person, X} from '@phosphor-icons/react'
import {useI18n} from '@dreamerbird/workbench/i18n'
import {getUiConfig} from '../uiConfig'
import type {PosePack} from '../assetLibrary/types'

/**
 * 框体的宽松 props:姿势(PosePickerProps)与手势(GestureOption 组装)
 * 都结构满足——key 放宽为 string,标题可覆盖(手势框传「选择左手势」)。
 */
export const poseCategories = [
  'common',
  'action',
  'combat',
  'sport',
  'interaction',
] as const
export type PoseCategory = (typeof poseCategories)[number]

export type PickerFrameOption = {
  key: string
  label: string
  disabled?: boolean
  hint?: string
  thumbUrl?: string
  category?: PoseCategory
  pack?: PosePack
}

export type PickerFrameProps = {
  options: PickerFrameOption[]
  current: string
  onPick: (key: string) => void
  onClose: () => void
  /** 标题覆盖;缺省「姿势来源」 */
  title?: string
}

export function PosePickerFrame({
  options,
  current,
  onPick,
  onClose,
  title,
}: PickerFrameProps): React.ReactElement {
  const {t} = useI18n()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<PoseCategory | ''>('')
  const categories = options.some((option) => option.pack)
    ? []
    : poseCategories.filter((value) =>
        options.some((option) => option.category === value),
      )
  const activeCategory =
    category && categories.includes(category) ? category : ''
  const search = query.trim().toLowerCase()
  const visibleOptions = options.filter(
    (option) =>
      (!activeCategory || option.category === activeCategory) &&
      option.label.toLowerCase().includes(search),
  )
  const groups = new Map<
    string,
    {pack?: PosePack; options: PickerFrameOption[]}
  >()
  for (const option of visibleOptions) {
    const pack = option.pack
    const key = pack
      ? JSON.stringify([pack.id, pack.version, pack.category.id])
      : ''
    let group = groups.get(key)
    if (!group) {
      group = {pack, options: []}
      groups.set(key, group)
    }
    group.options.push(option)
  }
  const currentLabel = options.find((option) => option.key === current)?.label
  const searchLabel = t('pg.picker.searchPoses')
  return (
    <div
      data-testid="PosePickerFrame"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
      className="cs-asset-panel cs-library-picker cs-pose-picker"
      style={{zIndex: getUiConfig().zIndexBase}}
    >
      <div className="cs-asset-head">
        <span className="cs-picker-icon" aria-hidden="true">
          <Person size={18} />
        </span>
        <div className="cs-picker-title">
          <div className="cs-picker-title-row">
            <span className="cs-asset-head-title">
              {title ?? t('pg.pose.selectorTitle')}
            </span>
            <span className="cs-picker-count">{visibleOptions.length}</span>
          </div>
          {currentLabel && (
            <span className="cs-picker-subtitle">{currentLabel}</span>
          )}
        </div>
        <button
          type="button"
          className="cs-asset-head-button cs-pose-picker-close"
          aria-label={t('pg.pose.selectorClose')}
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <label className="cs-picker-search">
        <MagnifyingGlass size={14} aria-hidden="true" />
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
      {categories.length > 0 && (
        <div className="cs-picker-filters">
          {(['', ...categories] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={value === activeCategory}
              onClick={() => setCategory(value)}
            >
              {t(`pg.picker.category.${value || 'all'}`)}
            </button>
          ))}
        </div>
      )}
      <div className="cs-asset-grid cs-pose-options">
        {[...groups.entries()].map(([key, group]) => (
          <React.Fragment key={key}>
            {group.pack && (
              <div style={{gridColumn: '1 / -1', padding: '8px 4px 2px'}}>
                <strong>{group.pack.name}</strong>
                <div>{group.pack.category.name}</div>
              </div>
            )}
            {group.options.map((opt) => {
              const isCurrent = opt.key === current
              return (
                <button
                  type="button"
                  key={opt.key}
                  className="cs-pose-option"
                  data-pose-option={opt.key}
                  data-current={isCurrent ? '' : undefined}
                  data-disabled={opt.disabled ? '' : undefined}
                  aria-pressed={isCurrent}
                  disabled={opt.disabled}
                  title={opt.hint?.trim() || opt.label}
                  onClick={() => onPick(opt.key)}
                >
                  <span className="cs-picker-preview">
                    {opt.thumbUrl ? (
                      <img src={opt.thumbUrl} alt="" draggable={false} />
                    ) : (
                      <Person size={38} weight="light" aria-hidden="true" />
                    )}
                  </span>
                  {isCurrent && (
                    <span className="cs-picker-current" aria-hidden="true">
                      <Check size={12} weight="bold" />
                    </span>
                  )}
                  <span className="cs-picker-card-label">
                    {opt.label}
                    {opt.hint && (
                      <span className="cs-pose-option-hint">
                        {opt.hint.trim()}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </React.Fragment>
        ))}
        {visibleOptions.length === 0 && (
          <p className="cs-picker-empty" role="status">
            {t('pg.picker.noResults')}
          </p>
        )}
      </div>
      <div className="cs-picker-footer">
        {t('pg.picker.poseHint')}
        <kbd>Esc</kbd>
      </div>
    </div>
  )
}

export default PosePickerFrame
