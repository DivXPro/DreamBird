import type {IExtension} from '@dreamerbird/core'
import theatre from '@dreamerbird/core'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import '@dreamerbird/core'
import {extensionButton} from '../useExtensionButton'

const ext1: IExtension = {
  id: '@dreamerbird/hello-world-extension',
  toolbars: {},
  panes: [],
}

void startWorkbench({usePersistentStorage: false})

let currentStep = -1

extensionButton(
  'Forward',
  () => {
    if (currentStep < steps.length - 1) {
      currentStep++
      steps[currentStep]()
    }
  },
  '>',
)

const steps = [
  function step0() {
    const studio = theatre.getWorkbenchSync()!
    studio.extend(
      {
        ...ext1,
        panes: [
          {
            class: 'pane1',
            mount: ({paneId, node}) => {
              const el = document.createElement('div')
              el.innerHTML = 'pane1-config1'
              node.appendChild(el)
              return function unmount() {
                node.removeChild(el)
                console.log('unmount pane1-config1')
              }
            },
          },
        ],
      },

      {reconfigure: true},
    )
    studio.createPane('pane1')
  },
  function step1() {
    const studio = theatre.getWorkbenchSync()!
    studio.extend(
      {
        ...ext1,
        panes: [
          {
            class: 'pane1',
            mount: ({paneId, node}) => {
              const el = document.createElement('div')
              el.innerHTML = 'pane1-config2'
              node.appendChild(el)
              return function unmount() {
                node.removeChild(el)
                console.log('unmount pane1-config2')
              }
            },
          },
        ],
      },

      {reconfigure: true},
    )
  },
  function step2() {
    const studio = theatre.getWorkbenchSync()!
    studio.extend(
      {
        ...ext1,
        panes: [],
      },

      {reconfigure: true},
    )
  },
  function step3() {
    steps[1]()
  },
]
