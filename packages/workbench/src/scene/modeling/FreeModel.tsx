import React, {useLayoutEffect, useRef, useState} from 'react'
import {Matrix4, type Camera} from 'three'
import {PointPlacement} from './PointPlacement'
import {
  type EditableCommand,
  editTopology,
  emptyTopology,
  topologyShape,
} from './editable'
import {initialSize, type Offset, type Solid} from './document'
import type {ModelingConfig} from './runtime'

// Keep the draft outside scene history until there is geometry to place.
export function FreeModel({
  camera,
  canvas,
  config,
  submit,
  close,
}: {
  camera: Camera
  canvas: HTMLCanvasElement
  config?: ModelingConfig
  submit: (
    solid: Solid,
    origin: Offset,
    active: () => boolean,
    mode: 'vertex' | 'face',
    commands: EditableCommand[],
  ) => Promise<boolean>
  close: () => void
}) {
  const [mesh] = useState(emptyTopology)
  const [world] = useState(() => ({matrixWorld: new Matrix4()}))
  const job = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => () => job.current?.abort(), [])
  return (
    <PointPlacement
      free
      mesh={mesh}
      viewport={{canvas, camera: () => camera, mesh: world}}
      busy={busy}
      committing={false}
      failed={failed}
      dismiss={() => {
        job.current?.abort()
        close()
      }}
      submit={async (commands) => {
        if (job.current || !commands.length) return
        const request = new AbortController()
        job.current = request
        const active = () => !request.signal.aborted
        setBusy(true)
        setFailed(false)
        try {
          const result = await editTopology(mesh, commands, mesh.generation, {
            wasmUrl: config?.wasmUrl,
            workerFactory: config?.workerFactory,
            signal: request.signal,
          })
          if (!active()) return
          // Keep the object pivot at the first click without shifting the drawing.
          const [x, y, z] = result.mesh.vertices[0].position
          for (const v of result.mesh.vertices) {
            const [a, b, c] = v.position
            v.position = [a - x, b - y, c - z]
          }
          const ok = await submit(
            {shape: topologyShape(result.mesh), size: initialSize},
            {x, y, z},
            active,
            result.mesh.faces.length ? 'face' : 'vertex',
            commands,
          )
          if (!active()) return
          if (ok) close()
          else setFailed(true)
        } catch {
          if (active()) setFailed(true)
        } finally {
          job.current = null
          if (active()) setBusy(false)
        }
      }}
    />
  )
}
