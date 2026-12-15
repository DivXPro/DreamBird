# DreamBird Core

`@dreamerbird/core` evaluates keyframes and plays saved projects. Use the same project, sheet and object identifiers as the authoring host.

```ts
import {getProject} from '@dreamerbird/core'
import state from './flight.dreambird.json'

const project = getProject('Flight', {state})
const sheet = project.sheet('Scene')
const light = sheet.object('Key Light', {position: {x: 0, y: 11, z: 7}})
const unsubscribe = light.onValuesChange(({position}) => {
  console.log(position.x)
})
await project.ready
await sheet.sequence.play()
unsubscribe()
```

To edit a scene, use a matching build of `@dreamerbird/workbench`. For an animation-only editor, call `startWorkbench()` from `@dreamerbird/workbench/animation` before calling `getWorkbench()` from Core.

[API report](etc/core.api.md) · [Apache-2.0](LICENSE)
