import theatre from '@dreamerbird/core'
import {startStudio} from '@dreamerbird/studio/animation'
import {getProject} from '@dreamerbird/core'

void startStudio({usePersistentStorage: false})

const project = getProject('sample project')
const sheet = project.sheet('sample sheet')
const obj = sheet.object('sample object', {
  position: {
    x: 0,
    y: 0,
  },
})

if (new URLSearchParams(location.search).has('selectObject')) {
  void project.ready.then(() => theatre.getStudioSync()!.setSelection([obj]))
}
