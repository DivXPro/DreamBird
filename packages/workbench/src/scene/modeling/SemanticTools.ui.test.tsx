/* @jest-environment jsdom */
import '../i18n'
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {SemanticTools} from './SemanticTools'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

test('previews semantic matches and rejects a stale selection', async () => {
  let revision = 'one'
  const packet = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
    triangleToFace: new Uint32Array([42]),
    edgeEndpoints: new Uint32Array(),
    editable: {},
  }
  const shape = {kind: 'box'}
  const controller = {
    packet: () => packet,
    read: () => ({shape}),
    revision: () => revision,
  } as any
  const faces = {resume: jest.fn(), selectElementIds: jest.fn()} as any
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = ReactDOM.createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SemanticTools
          controller={controller}
          faces={faces}
          readOnly={false}
        />,
      ),
    )
    const button = (text: string) =>
      Array.from(host.querySelectorAll('button')).find(
        (b) => b.textContent?.includes(text),
      )!
    const section = host.querySelector(
      'details[data-property-section="semantic"]',
    ) as HTMLDetailsElement
    expect(section.open).toBe(false)
    await act(async () =>
      section
        .querySelector('summary')!
        .dispatchEvent(
          new MouseEvent('click', {bubbles: true, cancelable: true}),
        ),
    )
    expect(section.open).toBe(true)
    await act(async () => button('Preview matches').click())
    expect(host.textContent).toContain('box: face-42 (#42)')
    await act(async () => button('Select matches').click())
    expect(faces.resume).toHaveBeenCalledWith('face', [1], false)
    faces.resume.mockClear()
    revision = 'two'
    await act(async () => button('Select matches').click())
    expect(faces.resume).not.toHaveBeenCalled()
    expect(host.textContent).toContain('model changed')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
