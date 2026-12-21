import {featurePickBox} from '../boxSelectPicking'
import {registerBody, operands, resolveLinks, hasLinks} from './topology'
import {faceSelection, type FaceSelection} from './selection'
import {useThree, useFrame} from '@react-three/fiber'
import {registerSolid} from './output'
import React, {useContext, useLayoutEffect, useRef} from 'react'
import {types as t, type ISheetObject} from '@dreamerbird/core'
import type {Group, Mesh, MeshStandardMaterial} from 'three'
import {Box3, Box3Helper, Vector3} from 'three'
import {registerEditorOnly} from '../editorOnly'
import {translate} from '@dreamerbird/workbench/i18n'
import {registerDetailSection} from '../../runtime'
import {getFirstScreenGate} from '../firstScreenGate'
import {bindMesh} from './mesh'
import {bindSolid} from './commands'
import {SolidInspector} from './inspector'
import {initialSize, validSize} from './document'
import type {Seed} from './commands'
import type {ModelingRuntime} from './runtime'

export const ModelingContext = React.createContext<ModelingRuntime | undefined>(
  undefined,
)
export const modelingProps = {
  modelingDocument: t.string('', {hidden: true}),
  modelingParams: t.compound(initialSize, {hidden: true}),
}

export function useSolidBinding(
  obj: ISheetObject<any> | undefined,
  group: Group,
  invalidate: () => void,
  validSource: boolean,
  seed?: Seed,
  uid?: string,
) {
  const scene = useThree((state) => state.scene)
  const get = useThree((state) => state.get)
  const runtime = useContext(ModelingContext)
  const initial = useRef(seed)
  const sync = useRef<(() => void) | undefined>(undefined)
  useFrame(() => {
    const refresh = sync.current
    // Placement transforms run in other frame callbacks.
    if (refresh) queueMicrotask(refresh)
  })
  const picker = useRef<FaceSelection | undefined>(undefined)
  useLayoutEffect(() => {
    if (!obj || !runtime) return
    const mesh = group.children[0] as Mesh
    const gate = getFirstScreenGate()
    const faces = faceSelection(mesh, invalidate)
    picker.current = faces
    const controller = bindSolid(
      obj,
      runtime,
      (packet) => {
        faces.stop()
        bindMesh(mesh, packet)
        mesh.visible = true
        invalidate()
      },
      () => gate.settle(obj.address.objectKey),
      validSource,
      initial.current,
      (shape, materialize) => resolveLinks(scene, mesh, shape, materialize),
    )
    let removeMarker: (() => void) | undefined
    const updateMarker = () => {
      removeMarker?.()
      removeMarker = undefined
      const status = controller.read().status
      sync.current = hasLinks(controller.read().shape)
        ? controller.syncLinks
        : undefined
      if (status !== 'ready') faces.stop()
      if (
        status === 'unsupported' ||
        (status === 'failed' && !controller.packet())
      ) {
        const size = obj.value.modelingParams
        const {
          width: w,
          height: h,
          depth: d,
        } = validSize(size) ? size : initialSize
        const marker = new Box3Helper(
          new Box3(
            new Vector3(-w / 2, 0, -d / 2),
            new Vector3(w / 2, h, d / 2),
          ),
          0xff874a,
        )
        const unregisterMarker = registerEditorOnly(marker)
        mesh.visible = false
        group.add(marker)
        removeMarker = () => {
          unregisterMarker()
          group.remove(marker)
          marker.dispose()
        }
        invalidate()
      }
    }
    updateMarker()
    const unsubscribe = controller.subscribe(updateMarker)
    const key = obj.address.objectKey
    const id = JSON.stringify([key, uid ?? ''])
    const removeCheck = registerSolid(scene, key, {controller, mesh, id})
    initial.current = undefined
    const removeBody = registerBody(scene, {
      mesh,
      key: obj.address.objectKey,
      ready: controller.available,
      shape: () => controller.read().shape,
      id,
    })
    const viewport = {
      pickLinked: (selection: FaceSelection, x: number, y: number) => {
        const {gl, camera} = get()
        const {rect, radius} = featurePickBox(
          x,
          y,
          selection.read()?.mode === 'face',
        )
        return selection.pickLinked(gl, scene, camera, rect, radius)
      },
      operands: (includePending?: boolean) =>
        operands(scene, mesh, includePending),
      canvas: get().gl.domElement,
      mesh,
      camera: () => get().camera,
    }
    const unmount = runtime.mount(key, scene, controller, faces, viewport)
    const unregister = registerDetailSection(obj, {
      layout: 'sections',
      canCopy: controller.isExact,
      canPaste: controller.canPaste,
      // Shared paste has no local write. The authority checks tracks and ownership.
      canPasteShared: () => controller.editable && controller.isExact(),
      title: () =>
        translate(
          controller.read().shape.kind === 'profile'
            ? 'pg.modeling.profile'
            : controller.read().shape.kind === 'mesh'
              ? 'pg.modeling.mesh.base'
              : 'pg.modeling.box',
        ),
      Editor: () => (
        <SolidInspector
          controller={controller}
          faces={faces}
          viewport={viewport}
        />
      ),
    })
    return () => {
      sync.current = undefined
      picker.current = undefined
      faces.stop()
      removeBody()
      removeCheck()
      unmount()
      unsubscribe()
      removeMarker?.()
      unregister()
      controller.dispose()
    }
  }, [obj, group, invalidate, runtime, validSource, scene, get, uid])
  return picker
}
export function disposeSolid(group: Group) {
  const mesh = group.children[0] as Mesh
  mesh.geometry.dispose()
  ;(mesh.material as MeshStandardMaterial).dispose()
}
