/*
 * @jest-environment jsdom
 */
import '../i18n'
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {EditableTopologyActions} from './EditableTopologyActions'
import {ModelPanel} from './ModelPanel'
import type {Mode} from './topology'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

test.each([
  [
    'fill',
    'vertex',
    [1, 4],
    'Connect vertices',
    {op: 'connect', vertices: [1, 4]},
  ],
  ['fill', 'edge', [3, 9, 6], 'Fill', {op: 'fill', edges: [3, 9, 6]}],
  [
    'delete',
    'face',
    [15],
    'Delete faces, keep edges',
    {op: 'delete', mode: 'onlyFaces', selection: {faces: [15]}},
  ],
  [
    'delete',
    'edge',
    [4],
    'Delete only edges and faces',
    {op: 'delete', mode: 'onlyEdgesAndFaces', selection: {edges: [4]}},
  ],
  [
    'merge',
    'vertex',
    [7, 2],
    'Merge by distance',
    {op: 'merge', vertices: [7, 2], distance: 0.001},
  ],
] as const)(
  'limits the %s toolbar for %s selection to relevant actions',
  async (intent, mode, ids, label, command) => {
    const root = ReactDOM.createRoot(document.createElement('div'))
    const run = jest.fn()
    try {
      await act(async () =>
        root.render(
          <ModelPanel aria-label="Mesh" dock="toolbar">
            <EditableTopologyActions
              intent={intent}
              source={{mode: mode as Mode, ids: [...ids]}}
              busy={false}
              run={run}
              startDrawing={() => {}}
            />
          </ModelPanel>,
        ),
      )
      const bar = document.querySelector('.cs-context-bar')!
      expect(bar.querySelector('[data-draw-points]')).toBeNull()
      expect(bar.querySelector('input[aria-label="X"]')).toBeNull()
      expect(bar.querySelectorAll('button').length).toBeLessThanOrEqual(3)
      const target = bar.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`,
      )
      expect(target).not.toBeNull()
      await act(async () => target!.click())
      expect(run).toHaveBeenCalledWith(command)
      expect(run).toHaveBeenCalledTimes(1)
    } finally {
      await act(async () => root.unmount())
    }
  },
)
