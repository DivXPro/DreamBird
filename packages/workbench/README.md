# DreamBird Workbench

`@dreamerbird/workbench` provides a 3D viewport, modeling tools, a timeline and camera controls. It shares project state with `@dreamerbird/core`. Use matching builds with React 19, React DOM 19, React Three Fiber 9 and Three.js ≥ 0.185.

```tsx
import {useWorkbench, WorkbenchViewport} from '@dreamerbird/workbench'

export function Editor() {
  const {ready, error, sceneProps} = useWorkbench({
    project: 'Flight',
    modeling: {enabled: true},
  })
  if (error) return <p role="alert">{error.message}</p>
  if (!ready) return null
  return <WorkbenchViewport {...sceneProps} />
}
```

Importing the module leaves initialization to the host. Mount one workspace per page. The handle exposes `api`, `flushState()` and `getCommittedSceneState()`. Check `hasTemporaryChanges()` before replacing a project.

- Use `mountWorkbench` for an imperative desktop host.
- For an animation-only editor, call `await startWorkbench()` from `@dreamerbird/workbench/animation` before calling Core's `getWorkbench()`.
- For offline rendering, see [still and video capture](SCENE.md).

Licensed under [Apache-2.0](LICENSE). See [third-party notices](NOTICE.scene.md) for assets and dependencies.
