import {useLayoutEffect} from 'react'
import {setInteractionContext} from '@dreamerbird/workbench/interaction'

type Region = 'timeline' | 'inspector'

/** Non-focusable tracks prevent the browser's default focus change on drag.
 * Keep their shortcut scope until focus or a press moves outside the panel. */
export function usePanelInteraction(panel: HTMLElement | null, region: Region) {
  useLayoutEffect(() => {
    if (!panel) return
    panel.dataset.interactionRegion = region
    let release: (() => void) | undefined
    // A finished path or modifier replaces the inspector body. Browsers do
    // not reliably fire focusout when the focused button is removed.
    let source: Element | null = null
    const watch = new MutationObserver(() => {
      if (source && !panel.contains(source)) leave()
    })
    function leave() {
      watch.disconnect()
      source = null
      release?.()
      release = undefined
    }
    function enter() {
      release ??= setInteractionContext(
        {mode: region, region, operators: []},
        40,
      )
    }
    function update(event: Event) {
      const path = event.composedPath()
      if (!path.includes(panel!)) return leave()
      enter()
      if (region === 'inspector') {
        source =
          path.find(
            (el): el is HTMLElement =>
              el instanceof HTMLElement &&
              el.matches(
                'input,button,textarea,select,[role=button],[role=combobox]',
              ),
          ) ?? null
        if (source) watch.observe(panel!, {childList: true, subtree: true})
        else watch.disconnect()
      }
    }
    const root = panel.getRootNode()
    if (
      (root instanceof ShadowRoot || root instanceof Document) &&
      panel.contains(root.activeElement)
    )
      enter()
    // Focus changes inside a shadow root may never reach the window.
    if (root instanceof ShadowRoot)
      root.addEventListener('focusin', update, true)
    window.addEventListener('focusin', update, true)
    window.addEventListener('pointerdown', update, true)
    window.addEventListener('mousedown', update, true)
    window.addEventListener('blur', leave)
    return () => {
      if (root instanceof ShadowRoot)
        root.removeEventListener('focusin', update, true)
      window.removeEventListener('focusin', update, true)
      window.removeEventListener('pointerdown', update, true)
      window.removeEventListener('mousedown', update, true)
      window.removeEventListener('blur', leave)
      delete panel.dataset.interactionRegion
      leave()
    }
  }, [panel, region])
}
