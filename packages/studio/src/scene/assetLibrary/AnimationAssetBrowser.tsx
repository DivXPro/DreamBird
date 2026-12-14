import {useT} from '@dreamerbird/studio/i18n'
import React, {useState} from 'react'
import {Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import type {AnimationEntry} from './types'

export function AnimationAssetBrowser({
  entries,
  renderCard,
  searchRef,
}: {
  entries: readonly AnimationEntry[]
  renderCard: (entry: AnimationEntry) => React.ReactNode
  searchRef?: React.Ref<HTMLInputElement>
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [pack, setPack] = useState('')
  const [collapsedPacks, setCollapsedPacks] = useState<Set<string>>(
    () => new Set(),
  )
  const packs = [
    ...new Set(entries.flatMap((entry) => entry.packs ?? [])),
  ].sort((left, right) => left.localeCompare(right))
  const selectedPack = packs.includes(pack) ? pack : ''
  const search = query.trim().toLowerCase()
  const groups = new Map<string, AnimationEntry[]>()
  for (const entry of entries) {
    if (selectedPack && !entry.packs?.includes(selectedPack)) continue
    if (
      search &&
      ![
        entry.name,
        ...(entry.packs ?? []),
        ...(entry.aliases?.map((alias) => alias.name) ?? []),
      ].some((name) => name.toLowerCase().includes(search))
    )
      continue
    const groupName = selectedPack || entry.packs?.[0] || ''
    const group = groups.get(groupName)
    if (group) group.push(entry)
    else groups.set(groupName, [entry])
  }
  return (
    <>
      <div className="cs-asset-animation-filters">
        <Input
          ref={searchRef}
          type="search"
          aria-label={t('pg.lib.animationSearch')}
          placeholder={t('pg.lib.animationSearch')}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') event.stopPropagation()
          }}
        />
        {packs.length > 0 && (
          <Select
            aria-label={t('pg.lib.animationPack')}
            value={selectedPack ? `pack:${selectedPack}` : 'all'}
            onValueChange={(value) =>
              setPack(value === 'all' ? '' : value.slice(5))
            }
          >
            <SelectItem value="all">{t('pg.lib.animationAllPacks')}</SelectItem>
            {packs.map((option) => (
              <SelectItem key={option} value={`pack:${option}`}>
                {option}
              </SelectItem>
            ))}
          </Select>
        )}
      </div>
      <div className="cs-asset-grid">
        {[...groups].map(([groupName, group]) => {
          const expanded = Boolean(
            selectedPack || search || !collapsedPacks.has(groupName),
          )
          const label = groupName || t('pg.lib.animationUngrouped')
          return (
            <React.Fragment key={groupName}>
              {!selectedPack && (
                <h3 className="cs-asset-pack-heading">
                  {search ? (
                    label
                  ) : (
                    <button
                      className="cs-asset-pack-toggle"
                      type="button"
                      aria-expanded={expanded}
                      onClick={() =>
                        setCollapsedPacks((previous) => {
                          const next = new Set(previous)
                          if (next.has(groupName)) next.delete(groupName)
                          else next.add(groupName)
                          return next
                        })
                      }
                    >
                      {label}
                    </button>
                  )}
                </h3>
              )}
              {expanded && group.map(renderCard)}
            </React.Fragment>
          )
        })}
        {search && groups.size === 0 && (
          <p className="cs-asset-pack-heading" role="status">
            {t('pg.lib.animationNoResults')}
          </p>
        )}
      </div>
    </>
  )
}

export function animationAssetLabel(entry: AnimationEntry): string {
  const pack = entry.packs?.[0]
  const prefix = `Mixamo ${pack} - `
  return pack && entry.name.startsWith(prefix)
    ? entry.name.slice(prefix.length)
    : entry.name
}

export function AnimationAssetCard({
  entry,
  rigLabel,
  disabled,
  onPick,
  onContextMenu,
  onRenameRig,
}: {
  entry: AnimationEntry
  rigLabel?: string
  disabled?: boolean
  onPick: () => void
  onContextMenu?: React.MouseEventHandler
  onRenameRig?: React.MouseEventHandler
}) {
  const t = useT()
  const rigTitle = t('pg.lib.rigTitle', {rig: entry.rig})
  const rigName =
    rigLabel ??
    (entry.rig.length > 12 ? entry.rig.slice(0, 11) + '…' : entry.rig)
  return (
    <div
      className="cs-asset-card"
      data-disabled={Boolean(disabled)}
      onContextMenu={onContextMenu}
    >
      <div className="cs-asset-thumb" aria-hidden="true">
        🎬
      </div>
      <div className="cs-asset-label" title={entry.name}>
        {animationAssetLabel(entry)}
      </div>
      <div className="cs-asset-animation-duration">
        {entry.duration.toFixed(2)}s
      </div>
      <button
        className="cs-asset-animation-pick"
        type="button"
        aria-label={entry.name}
        title={entry.name}
        disabled={disabled}
        onClick={onPick}
      />
      {onRenameRig ? (
        <button
          className="cs-asset-tag cs-asset-animation-rig"
          type="button"
          title={rigTitle}
          onClick={onRenameRig}
        >
          {rigName}
        </button>
      ) : (
        <span className="cs-asset-tag" title={rigTitle}>
          {rigName}
        </span>
      )}
    </div>
  )
}
