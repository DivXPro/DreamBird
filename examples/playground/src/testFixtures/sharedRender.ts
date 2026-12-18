import {getIsolatedExportRenderContext} from '../../../../packages/workbench/src/scene/videoExport/exportRenderContext'
import {observationRoots} from '../../../../packages/workbench/src/scene/videoExport/observationRoots'
import {renderObservation} from '../../../../packages/workbench/src/scene/videoExport/observation'
import type {SharedRender} from '../../../../packages/workbench/src/scene/collaboration/protocol'
import {getFirstScreenGate} from '../../../../packages/workbench/src/scene/firstScreenGate'

export function ready() {
  const context = getIsolatedExportRenderContext()?.context
  if (!context || !getFirstScreenGate().fired) return false
  let roots = 0
  context.scene.traverse((node) => {
    if (observationRoots.has(node)) roots++
  })
  return roots > 0
}

export function capture({command, quality}: Required<SharedRender>) {
  const {scene, renderer} = getIsolatedExportRenderContext()!.context
  scene.updateMatrixWorld(true)
  const {pixels, width, height} = renderObservation(
    scene,
    renderer,
    command,
    quality,
  )
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  const image = context.createImageData(width, height)
  image.data.set(pixels)
  context.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}

declare global {
  interface Window {
    sharedRender: {ready: typeof ready; capture: typeof capture}
  }
}
window.sharedRender = {ready, capture}
