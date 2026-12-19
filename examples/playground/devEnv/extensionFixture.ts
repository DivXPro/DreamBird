import {getWorkbenchSync} from '@dreamerbird/core'

// Loaded by Playwright into the existing Vite page, never installed by the host.
export function installLightMenu() {
  const studio = getWorkbenchSync(true)!
  studio.extend({
    id: 'test-light-transaction',
    outlineObjectMenu(object) {
      if (object.address.objectKey !== 'Key Light') return
      return {
        items: [
          {
            type: 'normal',
            label: 'Change key light',
            onSelect() {
              studio.transaction(({set}) => {
                set(object.props.intensity, 2.125)
                set(object.props.position.x, 6)
              })
            },
          },
        ],
      }
    },
  })
}
installLightMenu()
