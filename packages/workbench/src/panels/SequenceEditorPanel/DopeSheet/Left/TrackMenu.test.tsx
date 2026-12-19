/** @jest-environment jsdom */
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {TrackMenu} from './TrackMenu'
import {setProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'

test('shared actions remain available in a read-only project', async () => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    DOMRect: globalThis.DOMRect ?? {
      fromRect({x = 0, y = 0, width = 0, height = 0}: DOMRectInit = {}) {
        return {
          x,
          y,
          width,
          height,
          top: y,
          left: x,
          right: x + width,
          bottom: y + height,
        }
      },
    },
  })
  const projectId = 'track-menu-shared-test'
  const shared = jest.fn()
  const local = jest.fn()
  setProjectReadOnly(projectId, true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = ReactDOM.createRoot(container)
  try {
    await act(async () =>
      root.render(
        <TrackMenu
          projectId={projectId}
          label="Track"
          groups={[
            [
              {label: 'Shared', run: shared, shared: true},
              {label: 'Local', run: local},
            ],
          ]}
        >
          <div>Track</div>
        </TrackMenu>,
      ),
    )
    await act(async () =>
      container.firstElementChild!.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
        }),
      ),
    )
    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    )
    expect(items.map((item) => item.textContent)).toEqual(['Shared'])
    await act(async () => items[0].click())
    expect(shared).toHaveBeenCalledTimes(1)
    expect(local).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    setProjectReadOnly(projectId, false)
  }
})
