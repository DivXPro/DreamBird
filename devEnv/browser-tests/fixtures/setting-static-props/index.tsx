import theatre from '@dreamerbird/core'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import {getProject} from '@dreamerbird/core'

void startWorkbench({usePersistentStorage: false})

const project = getProject('sample project')
const sheet = project.sheet('sample sheet')
const obj = sheet.object('sample object', {
  position: {
    x: 0,
    y: 0,
  },
})

if (new URLSearchParams(location.search).has('selectObject')) {
  void project.ready.then(() => theatre.getWorkbenchSync()!.setSelection([obj]))
}
