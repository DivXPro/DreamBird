/** @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {PortalContext} from '../../runtime'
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
jest.mock('./index', () => ({
  CHARACTER_PATH_EDITOR: 'characterPathBinding',
  readScenePaths: () => [{pathKey: 'Replacement Path'}],
  readCharacterPathChoices: () => [{pathKey: 'Replacement Path'}],
  setCharacterPathBinding: (...args: unknown[]) => mockCommit(...args),
}))

test('keeps the picker open when creating a single clip conflicts with root motion', async () => {
  const {CharacterPathEditor} =
    require('./CharacterPathEditor') as typeof import('./CharacterPathEditor')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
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
    expect(menu.textContent).not.toContain('Unbind')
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

test('shows only the clip count and track shortcut for a populated path track', async () => {
  const {CharacterPathEditor} =
    require('./CharacterPathEditor') as typeof import('./CharacterPathEditor')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const character = {
    address: {objectKey: 'Character'},
    props: {characterPathOrient: true},
    sheet: {},
    value: {
      characterPathClips: JSON.stringify({
        version: 1,
        clips: [
          {
            id: 'c',
            pathId: 'p',
            pathKey: 'Path',
            startMs: 0,
            endMs: 5000,
            startProgress: 0,
            endProgress: 100,
            orient: null,
          },
        ],
      }),
    },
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
    expect(host.querySelector('button')?.textContent).toBe('Path track (1)')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
