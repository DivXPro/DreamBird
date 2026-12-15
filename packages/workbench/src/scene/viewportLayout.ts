import {activeModelPanel} from './viewportKeymap'
import {useEffect, useMemo, useState} from 'react'
import type {RefObject} from 'react'

const STUDIO_HOST_ID = 'theatrejs-studio-root'
const SEQUENCE_PANEL_SELECTOR = '[data-panel-id="sequenceEditor"]'
const DETAIL_PANEL_SELECTOR = '.cs-studio-inspector'
const OUTLINE_PANEL_SELECTOR = '.cs-studio-outline'
const GAP_PX = 12
// Keep the toolbar breakpoint independent of panel visibility. Allow for the
// maximum inspector width (layout.css), its outer inset and the gap on each side.
const CENTERED_TOOLS_MIN_WIDTH = 570 + 2 * (344 + 2 * GAP_PX)
const SHELF_WIDTH = 34 // 24px button, padding and border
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
  shelfBeside: boolean,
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
      leftPanel && overlaps(leftPanel, top)
        ? leftPanel.right + (shelfBeside ? GAP_PX + SHELF_WIDTH : 0)
        : viewport.left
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
  stackBottom: number,
): CameraFrame | null {
  const {width, height} = viewport
  if (width <= 0 || height <= 0) return null
  const top = stackBottom ? stackBottom + 56 : Math.min(56, height / 4)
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

/** Measure Workbench panels relative to the camera viewport, including embedded hosts. */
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
    let toolFooter: HTMLElement | null = null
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

      const toolOwner = scene && activeModelPanel(scene)
      const toolHeader = toolOwner?.querySelector<HTMLElement>(
        ':scope > .cs-context-position > .cs-context-bar',
      )
      // A live preview owns input until it is committed or cancelled.
      // Keep the global row in place without exposing its commands to Tab.
      const globalRow = scene?.querySelector<HTMLElement>('.cs-toolbar-stack')
      if (globalRow) globalRow.inert = !!toolHeader
      const nextToolbar = toolHeader ?? globalRow ?? null
      const nextFooter =
        scene?.querySelector<HTMLElement>(
          ':scope > [data-model-panel="last"], :scope > [data-model-panel] > :is(.cs-sketch-base, .cs-last-operation)',
        ) ?? null
      if (nextFooter !== toolFooter) {
        if (toolFooter) resize.unobserve(toolFooter)
        toolFooter = nextFooter
        if (toolFooter) resize.observe(toolFooter)
      }
      if (toolbar !== nextToolbar) {
        if (toolbar) resize.unobserve(toolbar)
        toolbar = nextToolbar
        if (toolbar) resize.observe(toolbar)
      }

      const viewport = scene?.getBoundingClientRect()
      const timelineRect = timeline?.getBoundingClientRect()
      const detailRect = details?.getBoundingClientRect()
      const outlineRect = outline?.getBoundingClientRect()
      const stack = shadow
        ?.querySelector('.cs-stacked-panels .cs-side-panels')
        ?.getBoundingClientRect()
      const stackBottom =
        stack?.height && viewport ? stack.bottom - viewport.top + GAP_PX : 0
      const shelfBeside = !!(
        stack?.height &&
        viewport &&
        viewport.right - stack.right >= SHELF_WIDTH + 2 * GAP_PX
      )
      const narrow =
        !!stack || (!!viewport && viewport.width < CENTERED_TOOLS_MIN_WIDTH)
      scene?.toggleAttribute('data-tools-compact', narrow)
      const header = toolbar?.getBoundingClientRect()
      const headerBottom =
        header?.height && viewport ? header.bottom - viewport.top + GAP_PX : 0
      if (scene && viewport && studioHost) {
        const offset = Math.max(
          0,
          viewport.top - studioHost.getBoundingClientRect().top,
        )
        // Narrow workspaces share horizontal space between tool rows and
        // Workbench's shadow panels. Reserve only the rows actually in use.
        if (narrow && headerBottom) {
          studioHost.style.setProperty(
            '--cs-tool-header-bottom',
            offset + headerBottom + 'px',
          )
        } else studioHost.style.removeProperty('--cs-tool-header-bottom')
        const foot =
          narrow && toolFooter ? toolFooter.getBoundingClientRect() : null
        if (foot) {
          studioHost.style.setProperty(
            '--cs-tool-footer-top',
            offset + foot.top - viewport.top - GAP_PX + 'px',
          )
        } else studioHost.style.removeProperty('--cs-tool-footer-top')
        const top = `${offset}px`
        if (studioHost.style.getPropertyValue('--theatre-studio-top') !== top) {
          studioHost.style.setProperty('--theatre-studio-top', top)
        }
      }
      const inspectorCollapsed = !!details?.querySelector(
        '[data-cs-inspector-collapsed]',
      )
      if (scene && viewport) {
        scene.style.setProperty('--cs-toolbar-bottom', headerBottom + 'px')
        scene.style.setProperty('--cs-viewport-height', viewport.height + 'px')
        const compact =
          !outlineRect?.height ||
          !!outline?.querySelector('.cs-studio-outline-content[hidden]')
        scene.toggleAttribute('data-outline-compact', compact)
        const pickerTop = Math.max(
          viewport.top + Math.max(64, headerBottom),
          compact ? (outlineRect?.bottom ?? 0) + GAP_PX : 0,
        )
        const labelLeft =
          !stack && outlineRect?.height
            ? Math.max(GAP_PX, outlineRect.right - viewport.left + GAP_PX)
            : GAP_PX
        const rightInset =
          !stack && detailRect?.height && !inspectorCollapsed
            ? Math.max(0, viewport.right - detailRect.left)
            : 0
        const bottomInset = timelineRect?.height
          ? Math.max(0, viewport.bottom - timelineRect.top)
          : 0
        // Camera controls use the space below a stacked panel.
        // Only the vertical tool shelf can use the gap beside it.
        if (stack?.height) {
          scene.style.setProperty('--cs-stack-bottom', stackBottom + 'px')

          scene.style.setProperty(
            '--cs-shelf-left',
            (shelfBeside ? stack.right - viewport.left + GAP_PX : GAP_PX) +
              'px',
          )
          scene.style.setProperty(
            '--cs-shelf-top',
            (shelfBeside ? headerBottom : stackBottom) + 'px',
          )
        } else {
          scene.style.removeProperty('--cs-stack-bottom')
          scene.style.removeProperty('--cs-shelf-left')
          scene.style.removeProperty('--cs-shelf-top')
        }
        scene.style.setProperty('--cs-tools-right', rightInset + GAP_PX + 'px')
        scene.style.setProperty(
          '--cs-tools-bottom',
          bottomInset + GAP_PX + 'px',
        )
        scene.style.setProperty('--cs-camera-label-left', `${labelLeft}px`)
        scene.style.setProperty('--cs-model-picker-top', `${pickerTop}px`)
      }
      const frame = viewport
        ? fitCameraFrame(
            viewport,
            stackBottom ? undefined : outlineRect,
            stackBottom ? undefined : detailRect,
            timelineRect,
            stackBottom,
          )
        : null
      const gizmo = viewport
        ? findGizmoLayout(
            viewport,
            stack ?? outlineRect,
            stack ? undefined : detailRect,
            timelineRect,
            header,
            inspectorCollapsed,
            shelfBeside,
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
      studioHost?.style.removeProperty('--cs-tool-header-bottom')
      studioHost?.style.removeProperty('--cs-tool-footer-top')
      scene?.style.removeProperty('--cs-toolbar-bottom')
      scene?.style.removeProperty('--cs-viewport-height')
      scene?.removeAttribute('data-tools-compact')
      scene?.removeAttribute('data-outline-compact')
      scene?.style.removeProperty('--cs-tools-right')
      scene?.style.removeProperty('--cs-tools-bottom')
      scene?.style.removeProperty('--cs-shelf-left')
      scene?.style.removeProperty('--cs-stack-bottom')
      scene?.style.removeProperty('--cs-shelf-top')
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
