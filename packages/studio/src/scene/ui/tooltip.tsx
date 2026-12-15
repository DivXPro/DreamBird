import React from 'react'
import {Tooltip as Primitive} from '@base-ui/react/tooltip'

export function Tooltip({
  children,
  content,
  side = 'bottom',
  container,
}: {
  container?: HTMLElement | null
  children: React.ReactElement
  content: React.ReactNode
  side?: Primitive.Positioner.Props['side']
}) {
  if (!content) return children
  return (
    <Primitive.Provider delay={350}>
      <Primitive.Root>
        <Primitive.Trigger render={children} />
        <Primitive.Portal container={container ?? undefined}>
          <Primitive.Positioner
            className="cs-ui-positioner"
            side={side}
            sideOffset={7}
            collisionPadding={8}
          >
            <Primitive.Popup
              className="cs-ui-tooltip"
              data-slot="tooltip-content"
            >
              {content}
            </Primitive.Popup>
          </Primitive.Positioner>
        </Primitive.Portal>
      </Primitive.Root>
    </Primitive.Provider>
  )
}
