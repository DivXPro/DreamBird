import React, {useState} from 'react'
import {fields} from './domainScene'
import {sequenceProperties} from './domainPipe'
import type {SharedWorkbench} from './sharedUi'

const labels: Record<string, string> = {
  position: '位置',
  rotation: '旋转',
  scale: '缩放',
  progress: '进度',
  fov: '视野',
  focalLength: '焦距',
  sensorWidth: '传感器宽度',
  sensorHeight: '传感器高度',
  pathProgress: '路径进度',
  pathOffset: '路径偏移',
  pathInfluence: '路径影响',
  pathRoll: '路径滚转',
}
export function TimelineKeyFields({
  shared,
  operation,
  zh,
  currentValues,
}: {
  shared: SharedWorkbench
  operation: string
  zh: boolean
  currentValues: unknown
}) {
  const properties =
    sequenceProperties[operation === 'camera' ? 'camera' : 'path']
  const [property, setProp] = useState(properties[0])
  const [newId] = useState(() => crypto.randomUUID())
  const seq = shared.studio.sceneProps.project.sheet('Scene').sequence
  const initial = property
    .split('.')
    .reduce<unknown>((v, p) => (fields(v) ? v[p] : undefined), currentValues)
  return (
    <>
      <input type="hidden" name="method" value="add_key" />
      <input type="hidden" name="key" value={newId} />
      <label>
        {zh ? '属性' : 'Property'}
        <select
          name="property"
          value={property}
          onChange={(e) => setProp(e.target.value)}
        >
          {properties.map((p) => (
            <option key={p} value={p}>
              {p
                .split('.')
                .map((part, i) =>
                  i ? part.toUpperCase() : zh ? labels[part] ?? part : part,
                )
                .join(' · ')}
            </option>
          ))}
        </select>
      </label>
      <label>
        {zh ? '时间（秒）' : 'Time (s)'}
        <input
          name="time"
          type="number"
          step="any"
          min="0"
          required
          defaultValue={seq.closestGridPosition(seq.position)}
        />
      </label>
      <label>
        {zh ? '数值' : 'Value'}
        <input
          key={property}
          name="value"
          type="number"
          step="any"
          required
          defaultValue={typeof initial === 'number' ? initial : 0}
        />
      </label>
    </>
  )
}
