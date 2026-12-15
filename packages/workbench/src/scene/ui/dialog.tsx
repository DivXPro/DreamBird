import React from 'react'
import {Dialog} from '@base-ui/react/dialog'

// A draft owns its lifetime. Dismissal must go through its rollback handler.
export function ModelDialog({
  onDismiss,
  onKeyDown,
  focusInput,
  dismissOnOutside,
  finalFocus,
  ref,
  ...props
}: React.ComponentPropsWithRef<'div'> & {
  onDismiss?: () => void
  focusInput?: boolean
  dismissOnOutside?: boolean
  finalFocus?: () => boolean
}) {
  const popup = React.useRef<HTMLDivElement>(null)
  const mergeRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      popup.current = node
      if (typeof ref === 'function') return ref(node)
      if (ref) ref.current = node
    },
    [ref],
  )
  return (
    <Dialog.Root
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) onDismiss?.()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          className="cs-model-backdrop"
          onPointerDown={dismissOnOutside ? onDismiss : undefined}
        />
        <Dialog.Popup
          data-slot="dialog-content"
          data-model-dialog=""
          {...props}
          ref={mergeRef}
          finalFocus={finalFocus}
          initialFocus={() => {
            const input = focusInput && popup.current?.querySelector('input')
            if (input) {
              input.select()
              return input
            }
            return popup.current ?? false
          }}
          onKeyDown={(event) => {
            if (!event.currentTarget.contains(event.target as Node)) return
            onKeyDown?.(event)
          }}
          onContextMenu={(event) => {
            if (props.onContextMenu) return props.onContextMenu(event)
            if (
              !onDismiss ||
              event.defaultPrevented ||
              (event.target as Element).closest(
                'input,textarea,[role=combobox],[contenteditable=true]',
              )
            )
              return
            event.preventDefault()
            event.stopPropagation()
            onDismiss()
          }}
        />
      </Dialog.Portal>
    </Dialog.Root>
  )
}
