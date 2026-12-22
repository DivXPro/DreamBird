import React, {useMemo, useState} from 'react'
import {
  buildWorldPathCurve,
  effectiveUs,
  extendPathPoint,
  isPathClosed,
  isPathPointTimingEditable,
  nextPointKey,
  parsePathPoints,
  serializePathPoints,
  withoutPoint,
  withResetU,
  type PathPointEntry,
  type Vec3Like,
} from '../pathModel'
import {Button} from '../ui/controls'
import {pathTransform} from './domainPath'
import {readScene} from './domainScene'
import type {SharedWorkbench} from './sharedUi'

const axes = ['x', 'y', 'z'] as const
type Coordinates = Record<(typeof axes)[number], string>
type PointRow = {point: PathPointEntry; coordinates: Coordinates}

function coordinateDraft(value?: Vec3Like): Coordinates {
  return {
    x: value ? String(value.x) : '',
    y: value ? String(value.y) : '',
    z: value ? String(value.z) : '',
  }
}

function coordinateValue({x, y, z}: Coordinates): Vec3Like {
  return {x: Number(x), y: Number(y), z: Number(z)}
}

function CoordinateFields({
  name,
  position,
  label,
  optional,
}: {
  name: string
  position?: Vec3Like
  label?: string
  optional?: boolean
}) {
  const [draft, setDraft] = useState(() => coordinateDraft(position))
  const active = axes.some((axis) => draft[axis] !== '')
  return (
    <div className="cs-shared-coordinates">
      <input
        type="hidden"
        name={name}
        value={active ? axes.map((axis) => draft[axis]).join(',') : ''}
      />
      {axes.map((axis) => (
        <label key={axis}>
          {axis.toUpperCase()}
          <input
            className="cs-ui-input"
            aria-label={label && `${label} ${axis.toUpperCase()}`}
            type="number"
            step="any"
            required={!optional || active}
            value={draft[axis]}
            onChange={(event) =>
              setDraft({...draft, [axis]: event.target.value})
            }
          />
        </label>
      ))}
    </div>
  )
}

function PathRows({
  points,
  zh,
  onEdit,
}: {
  points: PathPointEntry[]
  zh: boolean
  onEdit: () => void
}) {
  const [rows, setRows] = useState<PointRow[]>(() =>
    points.map((point) => ({
      point,
      coordinates: coordinateDraft(point.position),
    })),
  )
  const entries = rows.map(({point, coordinates}) => ({
    ...point,
    position: coordinateValue(coordinates),
  }))
  const canRemove = rows.length > (isPathClosed(entries) ? 3 : 0)

  function add() {
    const previousEnd = entries.at(-1)
    const point = {
      key: nextPointKey([...points, ...entries]),
      position: previousEnd ? extendPathPoint(entries) : {x: 0, y: 0, z: 0},
    }
    onEdit()
    setRows([
      ...rows.map((row) =>
        previousEnd && row.point.key === previousEnd.key && row.point.u === 1
          ? {...row, point: withResetU([row.point], row.point.key)[0]!}
          : row,
      ),
      {point, coordinates: coordinateDraft(point.position)},
    ])
  }

  function remove(key: string) {
    const remaining = rows.filter(({point}) => point.key !== key)
    let next = withoutPoint(
      rows.map(({point}) => point),
      key,
    )
    const first = next[0]
    const last = next.at(-1)
    if (first?.u !== undefined && first.u !== 0)
      next = withResetU(next, first.key)
    if (last && last !== first && !isPathClosed(next) && last.u !== 1)
      next = withResetU(next, last.key)
    onEdit()
    setRows(remaining.map((row, index) => ({...row, point: next[index]!})))
  }

  return (
    <>
      <input type="hidden" name="property" value="points" />
      <input type="hidden" name="points" value={serializePathPoints(entries)} />
      {rows.length > 0 && (
        <table className="cs-shared-point-table">
          <thead>
            <tr>
              <th scope="col">{zh ? '控制点' : 'Point'}</th>
              {axes.map((axis) => (
                <th scope="col" key={axis}>
                  {axis.toUpperCase()}
                </th>
              ))}
              <th scope="col">{zh ? '操作' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({point, coordinates}, index) => (
              <tr key={point.key}>
                <th scope="row">{point.key}</th>
                {axes.map((axis) => (
                  <td key={axis}>
                    <label>
                      <input
                        className="cs-ui-input"
                        aria-label={`${point.key} ${axis.toUpperCase()}`}
                        type="number"
                        step="any"
                        required
                        value={coordinates[axis]}
                        onChange={(event) => {
                          const value = event.target.value
                          setRows((current) =>
                            current.map((row, i) =>
                              i === index
                                ? {
                                    ...row,
                                    coordinates: {
                                      ...row.coordinates,
                                      [axis]: value,
                                    },
                                  }
                                : row,
                            ),
                          )
                        }}
                      />
                    </label>
                  </td>
                ))}
                <td>
                  <Button
                    type="button"
                    aria-label={
                      zh ? `删除 ${point.key}` : `Remove ${point.key}`
                    }
                    disabled={!canRemove}
                    onClick={() => remove(point.key)}
                  >
                    {zh ? '删除' : 'Remove'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Button type="button" disabled={rows.length >= 256} onClick={add}>
        {zh ? '添加控制点' : 'Add point'}
      </Button>
    </>
  )
}

function TiltField({tilt, zh}: {tilt: number; zh: boolean}) {
  const [degrees, setDegrees] = useState(String((tilt * 180) / Math.PI))
  return (
    <label>
      {zh ? '倾斜角（度）' : 'Tilt (°)'}
      <input
        className="cs-ui-input"
        type="number"
        step="any"
        required
        value={degrees}
        onChange={(event) => setDegrees(event.target.value)}
      />
      <input
        type="hidden"
        name="value"
        value={(Number(degrees) * Math.PI) / 180}
      />
    </label>
  )
}

function PathPointFields({
  points,
  props,
  property,
  zh,
}: {
  points: PathPointEntry[]
  props: Record<string, unknown>
  property: string
  zh: boolean
}) {
  const [field, setField] = useState(property)
  const [selection, setSelection] = useState('')
  const matching = points.filter(
    (_, index) => field !== 'u' || isPathPointTimingEditable(points, index),
  )
  const selected = matching.find(({key}) => key === selection) ?? matching[0]
  const index = selected ? points.indexOf(selected) : -1
  const progress = useMemo(() => {
    if (field !== 'u') return undefined
    const curve = buildWorldPathCurve(points, pathTransform(props))
    return effectiveUs(points, curve)
  }, [field, points, props])
  return (
    <>
      {property === 'u' ? (
        <label>
          {zh ? '属性' : 'Property'}
          <select
            className="cs-ui-input"
            name="property"
            value={field}
            onChange={(event) => setField(event.target.value)}
          >
            <option value="u">{zh ? '进度' : 'Progress'}</option>
            <option value="tilt">{zh ? '倾斜' : 'Tilt'}</option>
          </select>
        </label>
      ) : (
        <input type="hidden" name="property" value={property} />
      )}
      <label>
        {zh ? '控制点' : 'Point'}
        <select
          className="cs-ui-input"
          name="id"
          required
          value={selected?.key ?? ''}
          onChange={(event) => setSelection(event.target.value)}
        >
          {!matching.length && (
            <option value="">
              {zh ? '无可编辑控制点' : 'No editable points'}
            </option>
          )}
          {matching.map(({key}) => (
            <option key={key}>{key}</option>
          ))}
        </select>
      </label>
      {selected &&
        (field === 'point' ? (
          <CoordinateFields
            key={selected.key}
            name="point"
            position={selected.position}
          />
        ) : field === 'tilt' ? (
          <TiltField key={selected.key} tilt={selected.tilt ?? 0} zh={zh} />
        ) : (
          <label key={selected.key}>
            {zh ? '进度' : 'Progress'}
            <input
              className="cs-ui-input"
              name="value"
              type="number"
              step="any"
              required
              min={0}
              max={1}
              defaultValue={progress?.[index]}
            />
          </label>
        ))}
    </>
  )
}

function IkFields({ids, zh}: {ids: string[]; zh: boolean}) {
  const [primary, setPrimary] = useState(ids[0] ?? '')
  const [mode, setMode] = useState('local')
  const additional = ids.filter((id) => id !== primary)
  return (
    <>
      <label>
        {zh ? '求解模式' : 'Solver'}
        <select
          className="cs-ui-input"
          name="mode"
          value={mode}
          onChange={(event) => setMode(event.target.value)}
        >
          <option value="local">{zh ? '局部' : 'Local'}</option>
          <option value="fullbody">{zh ? '全身' : 'Full body'}</option>
        </select>
      </label>
      <label>
        {zh ? '控制点' : 'Control point'}
        <select
          className="cs-ui-input"
          name="id"
          required
          value={primary}
          onChange={(event) => setPrimary(event.target.value)}
        >
          {!ids.length && (
            <option value="">
              {zh ? '无可用控制点' : 'No control points'}
            </option>
          )}
          {ids.map((id) => (
            <option key={id}>{id}</option>
          ))}
        </select>
      </label>
      {primary && <CoordinateFields key={primary} name="target" />}
      {mode === 'fullbody' && additional.length > 0 && (
        <details onInvalid={(event) => (event.currentTarget.open = true)}>
          <summary>
            {zh ? '附加全身目标' : 'Additional full body targets'}
          </summary>
          {additional.map((id) => (
            <div role="group" aria-label={id} key={id}>
              <span>{id}</span>
              <CoordinateFields name={`ik:${id}`} label={id} optional />
            </div>
          ))}
        </details>
      )}
    </>
  )
}

export function PointFields({
  shared,
  uid,
  operation,
  property,
  zh,
  onEdit,
}: {
  shared: SharedWorkbench
  uid: string
  operation: string
  property: string
  zh: boolean
  onEdit: () => void
}) {
  const state = shared.view().snapshot?.state
  const index = useMemo(() => (state ? readScene(state) : undefined), [state])
  const item = index?.items.get(uid)
  const target = shared.view().targets.find((t) => t.uid === uid)
  const props = target ? index?.objects[target.key] : undefined
  const rawPoints = props?.points
  const points = useMemo(
    () => parsePathPoints(typeof rawPoints === 'string' ? rawPoints : '[]'),
    [rawPoints],
  )
  if (operation === 'ik')
    return <IkFields ids={Object.keys(item?.entry.rig?.points ?? {})} zh={zh} />
  if (property === 'points') return <PathRows {...{points, zh, onEdit}} />
  if (property === 'closed')
    return (
      <>
        <input type="hidden" name="property" value="closed" />
        <label>
          {zh ? '闭合' : 'Closed'}
          <select
            className="cs-ui-input"
            name="closed"
            defaultValue={String(isPathClosed(points))}
          >
            <option value="true" disabled={points.length < 3}>
              {zh ? '是' : 'Yes'}
            </option>
            <option value="false">{zh ? '否' : 'No'}</option>
          </select>
        </label>
      </>
    )
  return <PathPointFields {...{points, property, zh}} props={props ?? {}} />
}
