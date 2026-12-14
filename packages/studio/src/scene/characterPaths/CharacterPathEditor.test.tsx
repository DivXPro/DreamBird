/** @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {PortalContext} from '@dreamerbird/studio/runtime'
import '../i18n'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@dreamerbird/react', () => ({
  usePrism: (read: () => unknown) => read(),
  useVal: (value: unknown) => value,
}))

jest.mock('../CameraPath', () => ({
  pathObjectName: (key: string) => key,
}))

const mockCommit = jest.fn()
const mockEvaluate = jest.fn()
jest.mock('./index', () => ({
  CHARACTER_PATH_EDITOR: 'characterPathBinding',
  evaluateCharacterPath: () => mockEvaluate(),
  readScenePaths: () => [{pathKey: 'Replacement Path'}],
  readCharacterPathChoices: () => [{pathKey: 'Replacement Path'}],
  setCharacterPathBinding: (...args: unknown[]) => mockCommit(...args),
}))

test('selects a replacement directly and keeps a rejected binding open', async () => {
  const {CharacterPathEditor} =
    require('./CharacterPathEditor') as typeof import('./CharacterPathEditor')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mockEvaluate.mockReturnValue({
    status: 'missing',
    pathId: 'Deleted Path: id',
    pathKey: 'Deleted Path',
  })
  mockCommit.mockReturnValue({
    ok: false,
    message: 'Walk strip uses root motion',
  })
  const character = {
    address: {objectKey: 'Character'},
    props: {},
    sheet: {},
    value: {},
  }
  try {
    await act(async () => {
      root.render(
        <PortalContext.Provider value={host}>
          <CharacterPathEditor
            {...({
              editingTools: {type: 'Default'},
              obj: {address: character.address, publicApi: character},
              propConfig: {},
              value: '',
            } as any)}
          />
        </PortalContext.Provider>,
      )
    })
    await act(async () => host.querySelector('button')?.click())
    const menu = host.querySelector('[role=menu]')!
    expect(menu.textContent).toContain('The bound path is missing')
    expect(menu.textContent).toContain('Unbind')
    expect(menu.textContent).not.toContain('Orient along path')
    expect(menu.querySelector('select')).toBeNull()
    const replacement = [
      ...menu.querySelectorAll<HTMLButtonElement>('button'),
    ].find((button) => button.textContent?.includes('Replacement Path'))!
    await act(async () => replacement.click())
    expect(mockCommit).toHaveBeenCalledWith(character, {
      pathKey: 'Replacement Path',
    })
    expect(host.querySelector('[role=alert]')?.textContent).toBe(
      'Walk strip uses root motion',
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

test('shows only the path binding control in the detail panel', async () => {
  const {CharacterPathEditor} =
    require('./CharacterPathEditor') as typeof import('./CharacterPathEditor')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mockEvaluate.mockReturnValue({
    status: 'active',
    pathId: 'Pos Path: id',
    pathKey: 'Pos Path',
    progress: 50,
    distance: 2.5,
    totalLength: 5,
  })
  const character = {
    address: {objectKey: 'Character'},
    props: {characterPathOrient: true},
    sheet: {},
    value: {characterPathId: 'Pos Path: id', characterPathProgress: 50},
  }
  try {
    await act(async () => {
      root.render(
        <CharacterPathEditor
          {...({
            editingTools: {type: 'Sequenced'},
            obj: {address: {objectKey: 'Character'}, publicApi: character},
            propConfig: {},
            value: 50,
          } as any)}
        />,
      )
    })
    expect(host.querySelector('input')).toBeNull()
    expect(host.textContent).toContain('Pos Path')
    expect(host.textContent).not.toContain('2.50')
    expect(host.textContent).not.toContain('5.00')
    expect(
      host.querySelector('[aria-label="Character path settings"]'),
    ).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
