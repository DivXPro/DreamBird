import {useT} from '@dreamerbird/studio/i18n'
import React, {useEffect, useRef, useState} from 'react'
import {
  getCachedMotionSummary,
  loadMotionSummary,
  subscribeMotionSummaries,
} from './motionSummaryCache'
import {Button, Input} from '../ui/controls'
import {Tooltip} from '../ui/tooltip'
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
  const [horizontal, setHorizontal] = useState(false)
  const [, refresh] = useState(0)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchAttempted, setBatchAttempted] = useState<Set<string>>(
    () => new Set(),
  )
  const batchController = useRef<AbortController | null>(null)
  useEffect(() => () => batchController.current?.abort(), [])
  useEffect(() => subscribeMotionSummaries(() => refresh((n) => n + 1)), [])
  const [collapsedPacks, setCollapsedPacks] = useState<Set<string>>(
    () => new Set(),
  )
  const packs = [
    ...new Set(entries.flatMap((entry) => entry.packs ?? [])),
  ].sort((left, right) => left.localeCompare(right))
  const selectedPack = packs.includes(pack) ? pack : ''
  const search = query.trim().toLowerCase()
  const groups = new Map<string, AnimationEntry[]>()
  const pending: AnimationEntry[] = []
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
    if (horizontal && !getCachedMotionSummary(entry)?.horizontal) {
      if (!getCachedMotionSummary(entry)) pending.push(entry)
      continue
    }
    const groupName = selectedPack || entry.packs?.[0] || ''
    const group = groups.get(groupName)
    if (group) group.push(entry)
    else groups.set(groupName, [entry])
  }
  const untried = pending.filter((entry) => !batchAttempted.has(entry.id))
  const batch = (untried.length ? untried : pending).slice(0, 5)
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
        <Select
          aria-label={t('pg.motion.filter')}
          value={horizontal ? 'moving' : 'all'}
          onValueChange={(value) => setHorizontal(value === 'moving')}
        >
          <SelectItem value="all">{t('pg.motion.all')}</SelectItem>
          <SelectItem value="moving">{t('pg.motion.filter')}</SelectItem>
        </Select>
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
      {horizontal && pending.length > 0 && (
        <Button
          disabled={batchBusy}
          onClick={() => {
            const controller = new AbortController()
            batchController.current = controller
            setBatchBusy(true)
            void Promise.allSettled(
              batch.map((entry) => loadMotionSummary(entry, controller.signal)),
            ).then(() => {
              if (!controller.signal.aborted) {
                setBatchBusy(false)
                setBatchAttempted((previous) => {
                  const next = untried.length
                    ? new Set(previous)
                    : new Set<string>()
                  batch.forEach((entry) => next.add(entry.id))
                  return next
                })
              }
            })
          }}
        >
          {batchBusy
            ? t('pg.motion.analyzing')
            : t('pg.motion.analyzePending', {
                count: batch.length,
              })}
        </Button>
      )}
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
  const cardRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [, refresh] = useState(0)
  useEffect(() => subscribeMotionSummaries(() => refresh((n) => n + 1)), [])
  useEffect(() => {
    const node = cardRef.current
    if (!node) return
    if (typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([item]) =>
      setVisible(item.isIntersecting),
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible || getCachedMotionSummary(entry)) return
    let cancelled = false
    const controller = new AbortController()
    setFailed(false)
    void loadMotionSummary(entry, controller.signal).catch(() => {
      if (!cancelled) setFailed(true)
    })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [visible, entry, attempt])
  const summary = getCachedMotionSummary(entry)
  const motionLabel = t(
    `pg.motion.${
      summary
        ? summary.status === 'ready'
          ? summary.kind
          : summary.status
        : failed
          ? 'failed'
          : 'unknown'
    }`,
  )
  const detail = [
    motionLabel,
    t('pg.motion.source', {name: entry.name, rig: entry.rig}),
    summary && summary.status !== 'ready'
      ? t(`pg.motion.${summary.status}`)
      : '',
    summary?.boneName,
    summary?.distance !== undefined
      ? t('pg.motion.distance', {distance: summary.distance.toFixed(2)})
      : '',
    summary?.yaw !== undefined
      ? t('pg.motion.yaw', {angle: ((summary.yaw * 180) / Math.PI).toFixed(1)})
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const rigTitle = t('pg.lib.rigTitle', {rig: entry.rig})
  const rigName =
    rigLabel ??
    (entry.rig.length > 12 ? entry.rig.slice(0, 11) + '…' : entry.rig)
  return (
    <div
      ref={cardRef}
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
      <Button
        className="cs-asset-animation-pick"
        type="button"
        aria-label={entry.name}
        disabled={disabled}
        onClick={onPick}
      />
      <Tooltip content={detail} container={cardRef.current?.closest('dialog')}>
        <span
          className="cs-asset-tag cs-asset-motion"
          tabIndex={0}
          aria-label={detail}
        >
          {motionLabel}
        </span>
      </Tooltip>
      {failed && (
        <Button
          className="cs-asset-motion-retry"
          onClick={() => setAttempt((n) => n + 1)}
        >
          {t('pg.motion.retry')}
        </Button>
      )}
      {onRenameRig ? (
        <Button
          className="cs-asset-tag cs-asset-animation-rig"
          type="button"
          title={rigTitle}
          onClick={onRenameRig}
        >
          {rigName}
        </Button>
      ) : (
        <span className="cs-asset-tag" title={rigTitle}>
          {rigName}
        </span>
      )}
    </div>
  )
}
