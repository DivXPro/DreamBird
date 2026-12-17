import React, {useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {WorkbenchViewport} from './WorkbenchViewport'
import {resetWorkbench} from './session'
import {useWorkbench} from './useWorkbench'
import {setWorkbenchLocale} from './i18n'
import type {WorkbenchApi} from './agent/api'
import type {SceneObserver} from './collaboration'
import type {WorkbenchConfig, WorkbenchExport, WorkbenchHandle} from './config'

/** Snapshot supplied by the desktop host. Omit initialState for a new scene. */
export type WorkbenchDesktopScene = {
  projectId: string
  initialState?: unknown
}

/** Export payload suitable for a native IPC call. */
export type WorkbenchDesktopExport = {
  projectId: string
  kind: 'image' | 'video'
  fileName: string
  mimeType: string
  data: ArrayBuffer
}

/** Implement these callbacks in the host or forward them to its IPC client. */
export type WorkbenchDesktopHost = {
  saveScene(scene: {projectId: string; state: unknown}): void | Promise<void>
  saveExport(output: WorkbenchDesktopExport): void | Promise<void>
  sceneClosed(scene: {projectId: string}): void | Promise<void>
}

export type WorkbenchDesktopOptions = Pick<
  WorkbenchConfig,
  'assets' | 'storage' | 'modeling' | 'scene' | 'ui' | 'onError' | 'flows'
>

export type WorkbenchDesktop = {
  /** Available after openScene resolves. Keep this object in the WebView. */
  readonly api: WorkbenchApi | undefined
  /** Open the host's snapshot. Close the current scene before opening another. */
  openScene(scene: WorkbenchDesktopScene): Promise<void>
  closeScene(): Promise<void>
  isUserEditing(): boolean
  setReadOnly(readOnly: boolean): Promise<void>
  /** Keep the observer in the WebView. Closing this scene releases it. */
  openObserver(actorId: string): Promise<SceneObserver>
  getCommittedSceneState(): Promise<
    ReturnType<WorkbenchHandle['getCommittedSceneState']>
  >
  applySceneState(content: unknown): Promise<void>
  setLocale(locale: string): void
  /** Deliver a programmatic export result through the same path as the toolbar. */
  saveExport(output: WorkbenchExport): Promise<void>
  /** Close and release this handle. A failed save leaves the scene open. */
  dispose(): Promise<void>
}

type SceneControls = Pick<
  WorkbenchHandle,
  | 'api'
  | 'closeScene'
  | 'isUserEditing'
  | 'setReadOnly'
  | 'openObserver'
  | 'getCommittedSceneState'
  | 'applySceneState'
>

type OpeningScene = {
  projectId: string
  ready: Promise<SceneControls>
  controls?: SceneControls
}

function DesktopScene({
  config,
  onReady,
  onError,
}: {
  config: WorkbenchConfig
  onReady: (handle: SceneControls) => void
  onError: (error: unknown) => void
}) {
  const handle = useWorkbench(config)
  const {
    api,
    ready,
    error,
    closeScene,
    isUserEditing,
    setReadOnly,
    openObserver,
    getCommittedSceneState,
    applySceneState,
  } = handle
  useEffect(() => {
    if (error) onError(error)
    if (!ready) return
    let mounted = true
    void api.ready.then(
      () => {
        if (mounted)
          onReady({
            api,
            closeScene,
            isUserEditing,
            setReadOnly,
            openObserver,
            getCommittedSceneState,
            applySceneState,
          })
      },
      (cause) => {
        if (mounted) onError(cause)
      },
    )
    return () => {
      mounted = false
    }
  }, [
    api,
    ready,
    error,
    closeScene,
    isUserEditing,
    setReadOnly,
    openObserver,
    getCommittedSceneState,
    applySceneState,
    onReady,
    onError,
  ])
  return ready ? (
    <WorkbenchViewport {...handle.sceneProps} demoDracoDecoderPath="/draco/" />
  ) : null
}

/** Mount Workbench in a desktop WebView using only the host's local adapter. */
export function mountWorkbench(
  container: HTMLElement,
  host: WorkbenchDesktopHost,
  options: WorkbenchDesktopOptions = {},
): WorkbenchDesktop {
  let scene: OpeningScene | undefined
  let locale = options.ui?.locale
  let disposed = false
  let disposing: Promise<void> | undefined

  async function closeScene() {
    const opening = scene
    if (opening) await (await opening.ready).closeScene()
  }

  function getSceneControls(): Promise<SceneControls> {
    if (!scene) throw new Error('Workbench scene is not ready')
    return scene.ready
  }

  async function saveExport(
    projectId: string,
    {blob, kind, fileName, mimeType}: WorkbenchExport,
  ) {
    await host.saveExport({
      projectId,
      kind,
      fileName,
      mimeType,
      data: await blob.arrayBuffer(),
    })
  }

  return {
    get api() {
      return scene?.controls?.api
    },
    async openScene({projectId, initialState}) {
      if (disposed || disposing)
        throw new Error('Workbench desktop is disposed')
      if (scene)
        throw new Error(
          'Close the current Workbench scene before opening another',
        )
      let resolveReady!: (handle: SceneControls) => void
      let rejectReady!: (error: unknown) => void
      const opening: OpeningScene = {
        projectId,
        ready: new Promise((resolve, reject) => {
          resolveReady = resolve
          rejectReady = reject
        }),
      }
      const root = createRoot(container, {
        onUncaughtError(error) {
          rejectReady(error)
          if (opening.controls) console.error(error)
        },
      })
      scene = opening
      const config: WorkbenchConfig = {
        ...options,
        agent: undefined,
        sync: false,
        project: projectId,
        ui: {...options.ui, locale},
        state: {
          initialState,
          onStateChange: (state) => host.saveScene({projectId, state}),
        },
        async onSceneClosed(event) {
          root.unmount()
          scene = undefined
          await host.sceneClosed(event)
        },
        onSaveExport: (output) => saveExport(projectId, output),
      }
      root.render(
        <DesktopScene
          config={config}
          onReady={resolveReady}
          onError={rejectReady}
        />,
      )
      try {
        opening.controls = await opening.ready
        // An IPC language change can arrive while the initial scene is mounting.
        if (locale) setWorkbenchLocale(locale)
      } catch (error) {
        root.unmount()
        // Release a partially booted snapshot before accepting another one.
        await resetWorkbench().catch(() => {})
        scene = undefined
        throw error
      }
    },
    closeScene,
    isUserEditing() {
      return !!disposing || (scene?.controls?.isUserEditing() ?? true)
    },
    async setReadOnly(readOnly) {
      await (await getSceneControls()).setReadOnly(readOnly)
    },
    async openObserver(actorId) {
      return (await getSceneControls()).openObserver(actorId)
    },
    async getCommittedSceneState() {
      return (await getSceneControls()).getCommittedSceneState()
    },
    async applySceneState(content) {
      const controls = await getSceneControls()
      controls.applySceneState(content)
    },
    setLocale(nextLocale) {
      locale = nextLocale
      setWorkbenchLocale(nextLocale)
    },
    async saveExport(output) {
      if (!scene?.controls?.api) throw new Error('Workbench scene is not ready')
      await saveExport(scene.projectId, output)
    },
    dispose() {
      if (!disposing) {
        disposing = closeScene()
          .then(() => {
            disposed = true
          })
          .finally(() => {
            disposing = undefined
          })
      }
      return disposing
    },
  }
}
