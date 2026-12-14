import {useEffect, useMemo, useState} from 'react'
import type {RefObject} from 'react'

const STUDIO_HOST_ID = 'theatrejs-studio-root'
const SEQUENCE_PANEL_SELECTOR = '[data-panel-id="sequenceEditor"]'
const DETAIL_PANEL_SELECTOR = '[data-testid="DetailPanel-Object"]'
const OUTLINE_PANEL_SELECTOR = '.cs-studio-outline'
const GAP_PX = 12
// The navigation gizmo can extend 52px from its center on hover.
const GIZMO_INSET = 52 + GAP_PX
const GIZMO_TOP = 70
export type GizmoLayout = {right: number; top: number}
const DEFAULT_GIZMO_LAYOUT: GizmoLayout = {right: GIZMO_INSET, top: GIZMO_TOP}

function findGizmoLayout(
  viewport: DOMRect,
  left: DOMRect | undefined,
  right: DOMRect | undefined,
  timeline: DOMRect | undefined,
  toolbar: DOMRect | undefined,
  inspectorCollapsed: boolean,
): GizmoLayout | null {
  function visible(rect: DOMRect | undefined) {
    return rect &&
      rect.width > 0 &&
      rect.height > 0 &&
      rect.left < viewport.right &&
      rect.right > viewport.left &&
      rect.top < viewport.bottom &&
      rect.bottom > viewport.top
      ? rect
      : undefined
  }

  const leftPanel = visible(left)
  const rightPanel = visible(right)
  const topBar = visible(toolbar)
  const bottom = visible(timeline)?.top ?? viewport.bottom
  const initialTop =
    inspectorCollapsed && rightPanel
      ? rightPanel.bottom + GIZMO_INSET
      : viewport.top + GIZMO_TOP
  const tops = [initialTop]
  for (const panel of [leftPanel, rightPanel, topBar]) {
    if (panel) tops.push(Math.max(initialTop, panel.bottom + GIZMO_INSET))
  }

  function overlaps(rect: DOMRect, top: number) {
    return rect.top < top + GIZMO_INSET && rect.bottom > top - GIZMO_INSET
  }

  for (const top of tops.sort((a, b) => a - b)) {
    if (top + GIZMO_INSET > bottom) continue
    const leftEdge =
      leftPanel && overlaps(leftPanel, top) ? leftPanel.right : viewport.left
    const rightEdge =
      rightPanel && overlaps(rightPanel, top) ? rightPanel.left : viewport.right
    const gizmoLeft = rightEdge - 2 * GIZMO_INSET
    if (gizmoLeft < leftEdge) continue
    if (
      topBar &&
      overlaps(topBar, top) &&
      topBar.right > gizmoLeft &&
      topBar.left < rightEdge
    ) {
      continue
    }
    return {
      right: viewport.right - rightEdge + GIZMO_INSET,
      top: top - viewport.top,
    }
  }

  return null
}

export const CAMERA_FRAME_ASPECT = 16 / 9

export type CameraFrame = {
  left: number
  top: number
  width: number
  height: number
}

function fitCameraFrame(
  viewport: DOMRect,
  outline: DOMRect | undefined,
  inspector: DOMRect | undefined,
  timeline: DOMRect | undefined,
): CameraFrame | null {
  const {width, height} = viewport
  if (width <= 0 || height <= 0) return null
  const top = Math.min(56, height / 4)
  const bottom = timeline?.height
    ? Math.min(height, timeline.top - viewport.top)
    : height
  const centerY = (top + bottom) / 2
  const left = outline?.height ? Math.max(0, outline.right - viewport.left) : 0
  const right = inspector?.height
    ? Math.min(width, inspector.left - viewport.left)
    : width
  const span = right - left
  const narrow = span < Math.min(220, width / 2)
  const centerX = narrow ? width / 2 : (left + right) / 2
  const frameWidth = Math.max(
    1,
    Math.min(
      width * 0.46,
      Math.max(1, bottom - top) * 0.64 * CAMERA_FRAME_ASPECT,
      (narrow ? width : span) * 0.86,
    ),
  )
  const frameHeight = frameWidth / CAMERA_FRAME_ASPECT
  return {
    left: centerX - frameWidth / 2,
    top: centerY - frameHeight / 2,
    width: frameWidth,
    height: frameHeight,
  }
}

/** Measure Studio panels relative to the camera viewport, including embedded hosts. */
export function useViewportLayout(
  sceneRef: RefObject<HTMLDivElement | null>,
  cameraView: boolean,
) {
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    const scene = sceneRef.current
    if (!cameraView || !scene) return
    const onWheel = (event: WheelEvent) => {
      if (!(event.target instanceof HTMLCanvasElement) || !event.deltaY) return
      event.preventDefault()
      const delta = event.deltaMode === 0 ? event.deltaY : event.deltaY * 32
      setZoom((value) =>
        Math.min(2, Math.max(0.4, value * Math.exp(-delta / 800))),
      )
    }
    scene.addEventListener('wheel', onWheel, {passive: false})
    return () => scene.removeEventListener('wheel', onWheel)
  }, [sceneRef, cameraView])

  const [layout, setLayout] = useState({
    frame: null as CameraFrame | null,
    gizmo: DEFAULT_GIZMO_LAYOUT as GizmoLayout | null,
  })

  useEffect(() => {
    let shadow: ShadowRoot | null = null
    let studioHost: HTMLElement | null = null
    let timeline: HTMLElement | null = null
    let details: HTMLElement | null = null
    let outline: HTMLElement | null = null
    let toolbar: HTMLElement | null = null
    const scene = sceneRef.current
    const resize = new ResizeObserver(compute)
    const panelMutations = new MutationObserver(compute)
    const hostMutations = new MutationObserver(connect)

    function connect() {
      const host = document.getElementById(STUDIO_HOST_ID)
      const root = host?.shadowRoot
      if (!root) return
      studioHost = host
      shadow = root
      hostMutations.disconnect()
      panelMutations.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'hidden', 'data-cs-inspector-collapsed'],
      })
      compute()
    }

    function compute() {
      const nextTimeline =
        shadow?.querySelector<HTMLElement>(SEQUENCE_PANEL_SELECTOR) ?? null
      const nextDetails =
        shadow?.querySelector<HTMLElement>(DETAIL_PANEL_SELECTOR) ?? null
      const nextOutline =
        shadow?.querySelector<HTMLElement>(OUTLINE_PANEL_SELECTOR) ?? null
      if (
        timeline !== nextTimeline ||
        details !== nextDetails ||
        outline !== nextOutline
      ) {
        if (timeline) resize.unobserve(timeline)
        if (details) resize.unobserve(details)
        if (outline) resize.unobserve(outline)
        timeline = nextTimeline
        details = nextDetails
        outline = nextOutline
        if (timeline) resize.observe(timeline)
        if (details) resize.observe(details)
        if (outline) resize.observe(outline)
      }

      const nextToolbar =
        scene?.querySelector<HTMLElement>('.cs-toolbar-bar') ?? null
      if (toolbar !== nextToolbar) {
        if (toolbar) resize.unobserve(toolbar)
        toolbar = nextToolbar
        if (toolbar) resize.observe(toolbar)
      }

      const viewport = scene?.getBoundingClientRect()
      if (viewport && studioHost) {
        const offset = Math.max(
          0,
          viewport.top - studioHost.getBoundingClientRect().top,
        )
        const top = `${offset}px`
        if (studioHost.style.getPropertyValue('--theatre-studio-top') !== top) {
          studioHost.style.setProperty('--theatre-studio-top', top)
        }
      }
      const timelineRect = timeline?.getBoundingClientRect()
      const detailRect = details?.getBoundingClientRect()
      const outlineRect = outline?.getBoundingClientRect()
      const inspectorCollapsed = !!details?.querySelector(
        '[data-cs-inspector-collapsed]',
      )
      if (scene && viewport) {
        const compact =
          !outlineRect?.height ||
          !!outline?.querySelector('.cs-studio-outline-content[hidden]')
        scene.toggleAttribute('data-outline-compact', compact)
        const pickerTop = Math.max(
          viewport.top + 64,
          compact ? (outlineRect?.bottom ?? 0) + GAP_PX : 0,
        )
        const labelLeft = outlineRect?.height
          ? Math.max(GAP_PX, outlineRect.right - viewport.left + GAP_PX)
          : GAP_PX
        const rightInset =
          detailRect?.height && !inspectorCollapsed
            ? Math.max(0, viewport.right - detailRect.left)
            : 0
        const bottomInset = timelineRect?.height
          ? Math.max(0, viewport.bottom - timelineRect.top)
          : 0
        scene.style.setProperty('--cs-tools-right', rightInset + GAP_PX + 'px')
        scene.style.setProperty(
          '--cs-tools-bottom',
          bottomInset + GAP_PX + 'px',
        )
        scene.style.setProperty('--cs-camera-label-left', `${labelLeft}px`)
        scene.style.setProperty('--cs-model-picker-top', `${pickerTop}px`)
      }
      const frame = viewport
        ? fitCameraFrame(viewport, outlineRect, detailRect, timelineRect)
        : null
      const gizmo = viewport
        ? findGizmoLayout(
            viewport,
            outlineRect,
            detailRect,
            timelineRect,
            toolbar?.getBoundingClientRect(),
            inspectorCollapsed,
          )
        : DEFAULT_GIZMO_LAYOUT
      setLayout((prev) =>
        prev.frame?.left === frame?.left &&
        prev.frame?.top === frame?.top &&
        prev.frame?.width === frame?.width &&
        prev.frame?.height === frame?.height &&
        prev.gizmo?.right === gizmo?.right &&
        prev.gizmo?.top === gizmo?.top
          ? prev
          : {frame, gizmo},
      )
    }

    if (scene) {
      resize.observe(scene)
      panelMutations.observe(scene, {childList: true})
    }
    hostMutations.observe(document.body, {subtree: true, childList: true})
    connect()
    compute()
    window.addEventListener('resize', compute)
    window.addEventListener('scroll', compute, true)
    return () => {
      resize.disconnect()
      panelMutations.disconnect()
      hostMutations.disconnect()
      studioHost?.style.removeProperty('--theatre-studio-top')
      scene?.removeAttribute('data-outline-compact')
      scene?.style.removeProperty('--cs-tools-right')
      scene?.style.removeProperty('--cs-tools-bottom')
      scene?.style.removeProperty('--cs-camera-label-left')
      scene?.style.removeProperty('--cs-model-picker-top')
      window.removeEventListener('resize', compute)
      window.removeEventListener('scroll', compute, true)
    }
  }, [sceneRef])

  const frame = useMemo(() => {
    const rect = layout.frame
    if (!rect || zoom === 1) return rect
    return {
      left: rect.left + (rect.width * (1 - zoom)) / 2,
      top: rect.top + (rect.height * (1 - zoom)) / 2,
      width: rect.width * zoom,
      height: rect.height * zoom,
    }
  }, [layout.frame, zoom])
  return {frame, gizmo: layout.gizmo}
}
