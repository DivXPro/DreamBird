import React, {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {Matrix4, type Vector3} from 'three'
import {PathDrawRig} from '../PathDrawRig'
import {beginInteraction} from '../interaction'
import {
  composePathMatrix,
  nextPointKey,
  serializePathPoints,
} from '../pathModel'
import {readScene} from './domainScene'
import {pathPoints, pathTransform} from './domainPath'
import type {SharedWorkbench} from './sharedUi'

export function SharedPathDrawRig({shared}: {shared: SharedWorkbench}) {
  const view = useSyncExternalStore(shared.subscribe, shared.view)
  const draft = view.drawingPath
  const valid =
    draft &&
    draft.base === view.revision &&
    view.online &&
    shared.acceptsTarget(draft.uid, draft.create ? 'path_create' : 'path')
  useLayoutEffect(() => {
    if (draft && !valid) shared.drawPath()
  }, [draft, valid, shared])
  useLayoutEffect(
    () => () => {
      if (shared.view().drawingPath) shared.drawPath()
    },
    [shared],
  )
  return valid ? (
    <Drawing
      shared={shared}
      uid={draft.uid}
      base={draft.base}
      key={draft.uid}
    />
  ) : null
}

function Drawing({
  shared,
  uid,
  base,
}: {
  shared: SharedWorkbench
  uid: string
  base: number
}) {
  const [points, setPoints] = useState<Vector3[]>([])
  const pending = useRef<Vector3[]>([])
  const add = useCallback((point: Vector3) => {
    pending.current = [...pending.current, point.clone()]
    setPoints(pending.current)
  }, [])
  const cancel = useCallback(() => shared.drawPath(), [shared])
  const finish = useCallback(() => {
    const {snapshot, drawingPath} = shared.view()
    cancel()
    if (
      !pending.current.length ||
      snapshot?.revision !== base ||
      drawingPath?.uid !== uid
    )
      return
    const props = drawingPath.create
      ? {}
      : readScene(snapshot.state).objects[uid.slice('path:'.length)] ?? {}
    const entries = pathPoints(props.points)
    const matrix = composePathMatrix(pathTransform(props), new Matrix4())
    if (!matrix.determinant()) return
    matrix.invert()
    for (const point of pending.current) {
      const {x, y, z} = point.clone().applyMatrix4(matrix)
      entries.push({key: nextPointKey(entries), position: {x, y, z}})
    }
    void shared.submitTarget(
      drawingPath.create
        ? {
            uid,
            operation: 'path_create',
            args: [crypto.randomUUID(), serializePathPoints(entries)],
          }
        : {
            uid,
            operation: 'path',
            args: ['points', serializePathPoints(entries)],
          },
      base,
    )
  }, [shared, uid, base, cancel])
  useLayoutEffect(() => {
    const owner = beginInteraction({
      mode: 'path',
      tool: 'path.draw',
      region: 'viewport',
      cancel,
      confirm: finish,
    })
    if (!owner) cancel()
    return owner?.end
  }, [cancel, finish])
  return (
    <>
      <PathDrawRig onPoint={add} onCancel={cancel} onFinish={finish} />
      {points.map((point, i) => (
        <mesh key={i} position={point} renderOrder={10000}>
          <sphereGeometry args={[0.035, 10, 8]} />
          <meshBasicMaterial
            color="#ffb338"
            depthTest={false}
            depthWrite={false}
          />
        </mesh>
      ))}
    </>
  )
}
