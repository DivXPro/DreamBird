/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node"]}
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {TextDecoder, TextEncoder} from 'node:util'
import type {ObjectAddressKey} from '@dreamerbird/core/types/public'

beforeAll(() => {
  Object.assign(globalThis, {
    TextDecoder,
    TextEncoder,
    IS_REACT_ACT_ENVIRONMENT: true,
  })
})

test('the property control removes an exact key before a nearby grid key', async () => {
  const {__private, types} = await import('@dreamerbird/core')
  const {setupTestSheet} = await import(
    '@dreamerbird/workbench/integration-tests/testUtils'
  )
  const {encodePathToProp} = await import('@dreamerbird/utils/pathToProp')
  const {useEditingToolsForSimplePropInDetailsPanel} = await import(
    './useEditingToolsForSimpleProp'
  )
  const {asSequenceTrackId, asKeyframeId} = __private.ids
  const trackId = asSequenceTrackId('track')
  const gridKey = asKeyframeId('grid')
  const exactKey = asKeyframeId('exact')
  const {obj, objPublicAPI, ticker} = await setupTestSheet({
    staticOverrides: {byObject: {}},
    sequence: {
      type: 'PositionalSequence',
      subUnitsPerUnit: 30,
      tracksByObject: {
        ['obj' as ObjectAddressKey]: {
          trackIdByPropPath: {[encodePathToProp(['position', 'x'])]: trackId},
          trackData: {
            [trackId]: {
              type: 'BasicKeyframedTrack',
              keyframes: __private.keyframeUtils.fromArray([
                {
                  id: gridKey,
                  position: 1,
                  value: 7,
                  connectedRight: true,
                  handles: [0.5, 1, 0.5, 0],
                },
                {
                  id: exactKey,
                  position: 1.01,
                  value: 8,
                  connectedRight: true,
                  handles: [0.5, 1, 0.5, 0],
                },
              ]),
            },
          },
        },
      },
    },
  })
  const pointer = objPublicAPI.props.position.x
  const sequence = objPublicAPI.sheet.sequence
  const propConfig = types.number(0)

  function PropertyControl() {
    return useEditingToolsForSimplePropInDetailsPanel(
      pointer,
      obj,
      propConfig,
      'Position X',
    ).controlIndicators
  }

  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    sequence.position = 1.01
    await act(async () => root.render(<PropertyControl />))
    const button = container.querySelector('button')!
    expect(button.getAttribute('data-keyframe-state')).toBe('on')

    await act(async () => {
      button.click()
      ticker.tick()
    })
    expect(sequence.position).toBe(1.01)
    expect(sequence.getKeyframes(pointer)).toMatchObject([
      {id: gridKey, position: 1, value: 7},
    ])
    expect(button.getAttribute('data-keyframe-state')).toBe('on')

    await act(async () => {
      button.click()
      ticker.tick()
    })
    expect(sequence.position).toBe(1)
    expect(sequence.getKeyframes(pointer)).toEqual([])
    expect(button.getAttribute('data-keyframe-state')).toBe('off')
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})
