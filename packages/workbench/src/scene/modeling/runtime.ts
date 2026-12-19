import {packEvaluation} from './evaluationBuffers'
import {separateImports, type ImportCache} from './importBytes'
import type {IProject} from '@dreamerbird/core'
import type {Viewport} from './DirectEdit'
import type {Scene} from 'three'
import type {FaceSelection} from './selection'
import type {SolidController} from './commands'
import {InvalidGeometry, modelingWorkerProtocol} from './kernel'
import {box, type Dimensions, type Shape} from './document'
import {
  editableBuffers,
  packEditableMesh,
  transferableBuffers,
} from './editableBuffers'
import type {Packet, GeometryRequest} from './kernel'

export type ModelingConfig = {
  /** Opt in to creating and editing native solids. Saved solids still render when disabled. */
  enabled?: boolean
  /** Optional host lease for a single Agent command while interactive edits are locked. */
  agentEditLease?: (project: IProject) => object | undefined
  /** Trusted host resources. Never resolved from saved scene data. */
  wasmUrl?: string
  workerFactory?: () => Worker
}
type Job = {
  request?: GeometryRequest
  shape: Shape
  target: object
  id: number
  size: Dimensions
  preview: boolean
  resolve: (mesh: Packet | undefined) => void
  reject: (error: Error) => void
}

// Per viewport. Target identity is per mount, so deletion and re-creation
// under the same placement key can never share work.
export class ModelingRuntime {
  readonly mounted = new Map<
    string,
    {
      scene: Scene
      controller: SolidController
      faces: FaceSelection
      viewport?: Viewport
    }
  >()
  private readonly mountListeners = new Set<() => void>()
  onMountChange = (notify: () => void) => {
    this.mountListeners.add(notify)
    return () => {
      this.mountListeners.delete(notify)
    }
  }
  mount(
    key: string,
    scene: Scene,
    controller: SolidController,
    faces: FaceSelection,
    viewport?: Viewport,
  ) {
    const binding = {scene, controller, faces, viewport}
    this.mounted.set(key, binding)
    this.mountListeners.forEach((notify) => notify())
    return () => {
      if (this.mounted.get(key) !== binding) return
      this.mounted.delete(key)
      this.mountListeners.forEach((notify) => notify())
    }
  }

  private worker?: Worker
  private readonly importCache: ImportCache = new WeakMap()
  private retained = new Set<string>()
  private serial = 0
  private active?: Job
  private queue: Job[] = []
  private timer?: ReturnType<typeof setTimeout>
  constructor(readonly config: ModelingConfig = {}) {}

  evaluate(
    target: object,
    size: Dimensions,
    preview = false,
    shape: Shape = box,
    request?: GeometryRequest,
  ) {
    this.cancel(target)
    return new Promise<Packet | undefined>((resolve, reject) => {
      this.queue.push({
        request,
        shape,
        target,
        size: {...size},
        preview,
        id: ++this.serial,
        resolve,
        reject,
      })
      this.pump()
    })
  }

  cancel(target: object) {
    if (this.active?.target === target) this.active.resolve(undefined)
    this.queue = this.queue.filter((job) => {
      if (job.target !== target) return true
      job.resolve(undefined)
      return false
    })
  }

  dispose(error?: Error) {
    clearTimeout(this.timer)
    this.worker?.terminate()
    this.worker = undefined
    this.retained.clear()
    if (this.active) this.queue.push(this.active)
    this.active = undefined
    for (const job of this.queue) {
      if (error) job.reject(error)
      else job.resolve(undefined)
    }
    this.queue = []
  }

  private pump() {
    if (this.active || !this.queue.length) return
    const exact = this.queue.findIndex((job) => !job.preview)
    const [job] = this.queue.splice(Math.max(0, exact), 1)
    this.active = job
    try {
      const cold = !this.worker
      if (!this.worker) {
        const worker =
          this.config.workerFactory?.() ??
          new Worker(new URL('./modeling.worker', import.meta.url), {
            type: 'module',
          })
        this.worker = worker
        worker.onmessage = ({data}) => {
          if (
            worker !== this.worker ||
            !this.active ||
            data?.id !== this.active.id
          )
            return
          if (data.protocol === modelingWorkerProtocol && data.invalid) {
            clearTimeout(this.timer)
            this.active.reject(
              new InvalidGeometry(data.crossing, data.effectId, data.detail),
            )
            this.active = undefined
            this.pump()
            return
          }
          if (data.protocol !== modelingWorkerProtocol || !data.mesh) {
            this.dispose(new Error(data.error || 'Invalid modeling reply'))
            return
          }
          clearTimeout(this.timer)
          this.retained = new Set(data.retained ?? [])
          this.active.resolve(data.mesh)
          this.active = undefined
          this.pump()
        }
        worker.onerror = worker.onmessageerror = () => {
          if (this.worker === worker)
            this.dispose(new Error('Modeling worker failed'))
        }
      }
      const url =
        this.config.wasmUrl ?? new URL('./kernel.wasm', import.meta.url).href
      this.timer = setTimeout(
        () => this.dispose(new Error('Modeling timed out')),
        cold ? 30000 : 15000,
      )
      const editableMesh =
        job.shape.editable && packEditableMesh(job.shape.editable)
      const {
        shape: original,
        imports,
        reuse,
      } = separateImports(job.shape, this.retained, this.importCache)
      const {shape, geometry, buffers} = packEvaluation(original)
      const message = {
        id: job.id,
        protocol: modelingWorkerProtocol,
        shape: editableMesh ? {...shape, editable: undefined} : shape,
        ...(editableMesh ? {editableMesh} : {}),
        ...(reuse.length ? {reuse} : {}),
        ...(imports.size ? {imports} : {}),
        ...(buffers.length ? {geometry} : {}),
        ...(job.request ? {request: job.request} : {}),
        url,
        size: job.size,
      }
      const transfer = transferableBuffers([
        ...(editableMesh ? editableBuffers(editableMesh) : []),
        ...imports.values(),
        ...buffers,
      ])
      if (transfer.length) this.worker.postMessage(message, transfer)
      else this.worker.postMessage(message)
    } catch (error) {
      this.dispose(new Error(String(error)))
    }
  }
}
