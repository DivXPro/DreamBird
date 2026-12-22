import React, {useCallback, useMemo, useRef, useState} from 'react'
import {
  useSharedUiEditing,
  type SharedUiEditing,
} from './collaboration/sharedUiEditing'
import {editPathPoints} from './collaboration/nativePath'
import {privateAPI, type ISheet} from '@dreamerbird/core'
import {useVal} from '@dreamerbird/react'
import {DetailPanelPortal} from '../runtime'
import ObjectDetails from '../panels/DetailPanel/ObjectDetails'
import {useT} from '@dreamerbird/workbench/i18n'
import {Check, MapPin, PencilSimple, Plus, Trash} from '@phosphor-icons/react'
import {usePathPointEntries} from './CameraPath'
import type {getPathMeta, PathMenuRequest} from './CameraPath'
import {
  insertPathPointDomain,
  setPathClosedDomain,
  setPathPointTimingDomain,
  updatePathPointDomain,
} from './agent/pathCommands'
import {CanvasContextMenu} from './contextMenu'
import {buildPathPointMenuItems} from './menuModel'
import {
  buildWorldPathCurve,
  effectiveUs,
  IDENTITY_PATH_TRANSFORM,
  isPathClosed,
  isPathPointTimingEditable,
  pathHandleType,
  parsePathPoints,
  serializePathPoints,
  withHandleType,
  withResetU,
} from './pathModel'
import type {PathHandleType, PathPointEntry, Vec3Like} from './pathModel'
import {
  type ProjectUserEditing,
  useCancelUserEdit,
  useProjectReadOnly,
  useProjectUserEditing,
} from './projectUserEditing'

type Path = ReturnType<typeof getPathMeta>
type InspectorProps = {
  sheet: ISheet
  path: Path | null
  drawing: boolean
  pointKey: string | null
  onDraw: () => void
  onFinish: () => void
  onAddPoint: () => void
  onDeleteSelected: () => void
  onSelectPoint: (key: string) => void
  onPinAtPlayhead: (u: number) => void
  progressKeyframes: readonly {position: number; value: number}[]
  menu?: Extract<PathMenuRequest, {target: 'point'}> & {onClose: () => void}
}

export function PathInspector(props: InspectorProps) {
  const {sheet, path, drawing, pointKey, onDraw, onFinish, onAddPoint} = props
  const t = useT()
  const editing = useProjectUserEditing(sheet.address.projectId)
  const readOnly = useProjectReadOnly(editing)
  const entries = usePathPointEntries(path)
  const closed = isPathClosed(entries)
  const index = entries.findIndex((entry) => entry.key === pointKey)
  const shared = useSharedUiEditing(
    readOnly ? path ?? undefined : undefined,
    'path',
  )
  const object = path && privateAPI(path)
  if (readOnly && !shared) return null

  return (
    <DetailPanelPortal
      title={path ?? t('pg.pathEdit.new')}
      subtitle={t(drawing ? 'pg.pathEdit.draw' : 'pg.menu.editPath')}
    >
      <div className="cs-path-inspector">
        <section>
          {drawing ? (
            <span role="status">{t('pg.pathEdit.drawHint')}</span>
          ) : (
            path && (
              <div className="cs-path-actions">
                <button type="button" onClick={onDraw}>
                  <PencilSimple aria-hidden size={15} />
                  {t('pg.pathEdit.draw')}
                </button>
                <button
                  type="button"
                  onClick={onAddPoint}
                  title={t('pg.pathEdit.appendHint')}
                >
                  <Plus aria-hidden size={15} />
                  {t('pg.pathEdit.add')}
                </button>
              </div>
            )
          )}
          <div className="cs-path-state">
            {!drawing && path && (
              <label>
                <input
                  type="checkbox"
                  checked={closed}
                  disabled={!closed && entries.length < (shared ? 3 : 2)}
                  onChange={() => {
                    if (shared?.ready())
                      void shared.submit(
                        [
                          {
                            object: path,
                            operation: 'path',
                            args: ['closed', !closed],
                          },
                        ],
                        shared.revision(),
                      )
                    else if (!shared && !editing.readOnly)
                      setPathClosedDomain(
                        sheet,
                        path.address.objectKey,
                        !closed,
                      )
                  }}
                />
                {t('pg.pathEdit.closed')}
              </label>
            )}
            <button type="button" className="cs-path-done" onClick={onFinish}>
              <Check aria-hidden size={15} />
              {t('pg.pathEdit.finish')}
            </button>
          </div>
        </section>
        {!drawing &&
          path &&
          (index >= 0 ? (
            <PointProperties
              {...props}
              key={pointKey}
              path={path}
              entries={entries}
              index={index}
              shared={shared}
              editing={editing}
            />
          ) : (
            <p>{t('pg.pathEdit.selectHint')}</p>
          ))}
      </div>
      {!drawing && object && <ObjectDetails objects={[object]} nativePath />}
    </DetailPanelPortal>
  )
}

function PointProperties({
  sheet,
  path,
  entries,
  index,
  editing,
  shared,
  menu,
  onDeleteSelected,
  onPinAtPlayhead,
  onSelectPoint,
  progressKeyframes,
}: InspectorProps & {
  path: Path
  shared?: SharedUiEditing
  entries: PathPointEntry[]
  index: number
  editing: ProjectUserEditing
}) {
  const t = useT()
  const entry = entries[index]!
  const key = entry.key
  const pathKey = path.address.objectKey
  const scale = useVal(path.props.scale) as Vec3Like
  const progress = useMemo(() => {
    const curve = buildWorldPathCurve(entries, {
      ...IDENTITY_PATH_TRANSFORM,
      scale,
    })
    return effectiveUs(entries, curve)[index] ?? 0
  }, [entries, index, scale])
  const times = progressKeyframes.filter(
    (frame) => Math.abs(frame.value - progress) < 5e-4,
  )
  const canInsert =
    entries.length > 1 && (index < entries.length - 1 || isPathClosed(entries))
  const editableTiming = isPathPointTimingEditable(entries, index)
  const canReset = editableTiming && entry.u !== undefined
  const submit = (args: unknown[]) => {
    if (
      !shared?.ready() ||
      !shared.accepts('path') ||
      serializePathPoints(parsePathPoints(path.value.points)) !==
        serializePathPoints(entries)
    )
      return
    return shared.submit(
      [{object: path, operation: 'path', args}],
      shared.revision(),
    )
  }
  const update = (patch: Parameters<typeof updatePathPointDomain>[3]) => {
    if (shared) {
      const {position, handleType, tilt} = patch
      if (position)
        void submit(['point', key, [position.x, position.y, position.z]])
      else if (handleType)
        void submit([
          'points',
          serializePathPoints(withHandleType(entries, key, handleType)),
        ])
      else if (tilt !== undefined) void submit(['tilt', key, tilt])
    } else if (!editing.readOnly)
      updatePathPointDomain(sheet, pathKey, key, patch)
  }
  const setHandleType = (handleType: PathHandleType) => update({handleType})
  const insert = () => {
    if (!canInsert) return
    if (shared) {
      const next = editPathPoints(entries, 'insert', key)
      if (next)
        void submit(['points', next.json])?.then((ok) => {
          if (ok && next.selected) onSelectPoint(next.selected)
        })
      return
    }
    if (editing.readOnly) return
    onSelectPoint(insertPathPointDomain(sheet, pathKey, key).pointKey)
  }
  const setTiming = (u: number | null) => {
    if (shared)
      void submit(
        u === null
          ? ['points', serializePathPoints(withResetU(entries, key))]
          : ['u', key, u],
      )
    else if (!editing.readOnly) setPathPointTimingDomain(sheet, pathKey, key, u)
  }
  const pin = () => onPinAtPlayhead(progress)
  const reset = () => setTiming(null)

  return (
    <section>
      <div className="cs-path-point-heading">
        <strong>{t('pg.pathEdit.point')}</strong>
        <span>{key}</span>
        {times.length > 0 && (
          <span>
            {t('pg.pathEdit.pinned', {
              times: times
                .map(({position}) => `t=${position.toFixed(2)}s`)
                .join(', '),
            })}
          </span>
        )}
        <button
          type="button"
          aria-label={t(
            entries.length === 1 ? 'pg.menu.deletePath' : 'pg.pathEdit.delete',
          )}
          title={t(
            entries.length === 1
              ? 'pg.menu.deletePath'
              : 'pg.pathEdit.deleteHint',
          )}
          onClick={onDeleteSelected}
        >
          <Trash aria-hidden size={15} />
        </button>
      </div>
      <div
        className="cs-path-coordinates"
        role="group"
        aria-label={t('pg.props.position')}
      >
        <span>{t('pg.props.position')}</span>
        <div>
          {(['x', 'y', 'z'] as const).map((axis) => (
            <NumberInput
              key={axis}
              editing={editing}
              shared={shared}
              label={axis.toUpperCase()}
              title={t('pg.pathEdit.pointCoordinates')}
              value={entry.position[axis]}
              step={0.1}
              onCommit={(v) =>
                update({position: {...entry.position, [axis]: v}})
              }
            />
          ))}
        </div>
      </div>
      <label className="cs-path-field">
        <span>{t('pg.pathEdit.handle')}</span>
        <select
          aria-label={t('pg.pathEdit.handle')}
          value={pathHandleType(entry)}
          onChange={(event) =>
            setHandleType(event.target.value as PathHandleType)
          }
        >
          {(['auto', 'aligned', 'free', 'vector'] as const).map((type) => (
            <option key={type} value={type}>
              {t(`pg.pathEdit.handle.${type}`)}
            </option>
          ))}
        </select>
      </label>
      <NumberInput
        editing={editing}
        shared={shared}
        label={t('pg.pathEdit.tilt')}
        value={((entry.tilt ?? 0) * 180) / Math.PI}
        step={1}
        onCommit={(degrees) => update({tilt: (degrees * Math.PI) / 180})}
      />
      <button type="button" disabled={!canInsert} onClick={insert}>
        {t('pg.pathEdit.insert')}
      </button>
      <div className="cs-path-timing">
        {editableTiming && (
          <div className="cs-path-progress">
            <NumberInput
              editing={editing}
              shared={shared}
              label={t('pg.pathEdit.progress')}
              title={t('pg.pathEdit.progressHint')}
              value={Math.round(progress * 1000) / 1000}
              step={0.01}
              onCommit={setTiming}
            />
            {canReset && (
              <button
                type="button"
                onClick={reset}
                title={t('pg.pathEdit.autoHint')}
              >
                {t('pg.pathEdit.auto')}
              </button>
            )}
          </div>
        )}
        <button type="button" onClick={pin} title={t('pg.pathEdit.pinHint')}>
          <MapPin aria-hidden size={15} />
          {t('pg.pathEdit.pin')}
        </button>
      </div>
      {menu?.pointKey === key && (
        <CanvasContextMenu
          position={menu}
          onClose={menu.onClose}
          items={buildPathPointMenuItems(
            {
              onMove: menu.onMove,
              onInsert: canInsert ? insert : undefined,
              handleType: pathHandleType(entry),
              onHandle: setHandleType,
              onPin: pin,
              onReset: canReset ? reset : undefined,
              lastPoint: entries.length === 1,
              onDelete: onDeleteSelected,
            },
            t,
          )}
        />
      )}
    </section>
  )
}

function NumberInput({
  editing,
  shared,
  label,
  title,
  value,
  step,
  onCommit,
}: {
  editing: ProjectUserEditing
  shared?: SharedUiEditing
  label: string
  title?: string
  value: number
  step: number
  onCommit: (v: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const guard = useRef<(() => boolean) | null>(null)
  const cancel = useCallback(() => {
    guard.current = null
    setDraft(null)
  }, [])
  useCancelUserEdit(editing, cancel)
  const formatted = String(Math.round(value * 1000) / 1000)
  const shown = draft ?? formatted
  const commit = () => {
    if (guard.current?.() && draft !== null) {
      const v = Number(draft)
      if (
        draft.trim() &&
        draft !== formatted &&
        Number.isFinite(v) &&
        v !== value
      )
        onCommit(v)
    }
    cancel()
  }
  return (
    <label className="cs-path-field" title={title}>
      <span>{label}</span>
      <input
        type="number"
        step={step}
        value={shown}
        onFocus={() => {
          if (shared) {
            if (!shared.ready()) return
            const base = shared.revision()
            guard.current = () =>
              shared.ready() &&
              shared.accepts('path') &&
              shared.revision() === base
          } else {
            if (editing.readOnly) return
            guard.current = editing.guard()
          }
          setDraft(shown)
        }}
        onChange={(e) => {
          if (guard.current?.()) setDraft(e.target.value)
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            cancel()
            e.currentTarget.blur()
          }
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
    </label>
  )
}
