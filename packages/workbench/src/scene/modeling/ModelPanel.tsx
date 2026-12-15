import {ModelToolbar} from './ModelToolbar'
import React, {useLayoutEffect, useRef} from 'react'
import {createPortal} from 'react-dom'
import {useT} from '@dreamerbird/workbench/i18n'
import {Disclosure} from '../ui/controls'
import {activeModelPanel} from '../viewportKeymap'

type Dock = 'viewport' | 'toolbar' | 'last'

export function LastOperation({children}: {children: React.ReactNode}) {
  const t = useT()
  return (
    <Disclosure
      className="cs-last-operation"
      defaultOpen
      label={
        <>
          <span>{t('pg.modeling.adjustLast')}</span>
          <kbd>F9</kbd>
        </>
      }
    >
      {children}
    </Disclosure>
  )
}

// Keep only the drawing surface over the scene. Its events bubble through the
// owning tool, so one tool owns keyboard input and cancellation.
export function CreationCanvas({
  bounds,
  children,
}: {
  bounds?: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
  children: React.ReactNode
}) {
  return createPortal(
    <div
      className="cs-sketch"
      data-creation-canvas
      data-viewport={bounds ? true : undefined}
      tabIndex={-1}
      onPointerDownCapture={(e) => e.currentTarget.focus({preventScroll: true})}
      style={
        bounds && {
          left: bounds.left,
          top: bounds.top,
          width: bounds.width,
          height: bounds.height,
        }
      }
    >
      {children}
    </div>,
    document.querySelector('.cs-editor') ?? document.body,
  )
}

function ownsEvent(panel: HTMLElement, target: EventTarget) {
  return (
    target instanceof Element &&
    (panel.contains(target) || !!target.closest('[data-creation-canvas]'))
  )
}

// A tool can be launched from the shadow inspector or from the canvas. Keep the
// same React owner (including its preview/rollback effects) throughout a session.
export function ModelPanel({
  dock,
  focusInput,
  onDismiss,
  onKeyDown,
  onContextMenu,
  ref,
  children,
  ...props
}: React.ComponentPropsWithRef<'div'> & {
  dock: Dock
  focusInput?: boolean
  onDismiss?: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const scene = document.querySelector<HTMLElement>('.cs-editor')
  const host = scene || document.body
  React.useImperativeHandle(ref, () => panel.current!, [host])
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss

  useLayoutEffect(() => {
    const el = panel.current!
    const root = el.getRootNode() as Document | ShadowRoot
    const previous = root.activeElement
    const input = focusInput && el.querySelector('input')
    if (input) input.select()
    else el.focus({preventScroll: true})
    // Focus is free to leave the panel. Escape on the canvas still rolls back
    // the innermost tool, but never closes a select and its editor together.
    const escape = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        e.isComposing ||
        !dismiss.current ||
        el !== activeModelPanel() ||
        document.querySelector('.cs-ui-popup[data-open]') ||
        (!ownsEvent(el, e.composedPath()[0]) &&
          e
            .composedPath()
            .some(
              (n) =>
                n instanceof Element &&
                n.matches(
                  'input,textarea,[role=combobox],[role=listbox],[data-model-panel],[role=dialog]',
                ),
            ))
      )
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      dismiss.current()
    }
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('keydown', escape, true)
      if (
        el.contains(root.activeElement) &&
        previous instanceof HTMLElement &&
        previous.isConnected
      )
        previous.focus({preventScroll: true})
    }
  }, [host, focusInput])

  return createPortal(
    <div
      {...props}
      ref={panel}
      role="region"
      tabIndex={-1}
      data-model-panel={dock}
      onKeyDown={(e) => {
        if (!ownsEvent(e.currentTarget, e.target)) return
        if (
          e.key === 'Escape' &&
          e.currentTarget.querySelector('.cs-context-options[data-open]')
        )
          return
        if (
          e.key === 'F9' &&
          !e.nativeEvent.isComposing &&
          !e.defaultPrevented
        ) {
          const toggle = e.currentTarget.querySelector<HTMLButtonElement>(
            '.cs-last-operation > .cs-model-heading',
          )
          if (toggle) {
            e.preventDefault()
            e.stopPropagation()
            if (!e.repeat) {
              toggle.focus({preventScroll: true})
              toggle.click()
            }
            return
          }
        }
        if (
          e.key === 'Escape' &&
          !e.defaultPrevented &&
          !e.nativeEvent.isComposing &&
          onDismiss
        ) {
          e.preventDefault()
          e.stopPropagation()
          onDismiss()
          return
        }
        onKeyDown?.(e)
        if (
          dock === 'toolbar' &&
          !e.defaultPrevented &&
          !e.nativeEvent.isComposing &&
          !e.repeat &&
          e.key === 'Enter' &&
          !(e.target as Element).closest(
            'button,textarea,form,[role=slider],[role=checkbox],[role=radio],[role=combobox],[contenteditable=true]',
          )
        ) {
          const apply = e.currentTarget.querySelector<HTMLButtonElement>(
            '.cs-context-bar [data-primary]:enabled',
          )
          if (apply) {
            e.preventDefault()
            e.stopPropagation()
            apply.click()
          }
        }
      }}
      onContextMenu={(e) => {
        if (!ownsEvent(e.currentTarget, e.target)) return
        if (onContextMenu) return onContextMenu(e)
        if (
          !onDismiss ||
          e.defaultPrevented ||
          (e.target as Element).closest(
            'input,textarea,[role=combobox],[contenteditable=true]',
          )
        )
          return
        e.preventDefault()
        e.stopPropagation()
        onDismiss()
      }}
    >
      {dock === 'last' ? (
        <LastOperation>{children}</LastOperation>
      ) : dock === 'toolbar' ? (
        <ModelToolbar label={props['aria-label'] ?? ''}>
          {children}
        </ModelToolbar>
      ) : (
        children
      )}
    </div>,
    host,
  )
}
