import React, {useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {StudioViewport} from './StudioViewport'
import {resetStudio} from './session'
import {useStudio} from './useStudio'
import {setStudioLocale} from './i18n'
import type {StudioApi} from './agent/api'
import type {StudioConfig, StudioExport, StudioHandle} from './config'

/** Snapshot supplied by the desktop host. Omit initialState for a new scene. */
export type StudioDesktopScene = {
  projectId: string
  initialState?: unknown
}

/** Export payload suitable for a native IPC call. */
export type StudioDesktopExport = {
  projectId: string
  kind: 'image' | 'video'
  fileName: string
  mimeType: string
  data: ArrayBuffer
}

/** Implement these callbacks in the host or forward them to its IPC client. */
export type StudioDesktopHost = {
  saveScene(scene: {projectId: string; state: unknown}): void | Promise<void>
  saveExport(output: StudioDesktopExport): void | Promise<void>
  sceneClosed(scene: {projectId: string}): void | Promise<void>
}

export type StudioDesktopOptions = Pick<
  StudioConfig,
  'assets' | 'storage' | 'modeling' | 'scene' | 'ui' | 'onError' | 'flows'
>

export type StudioDesktop = {
  /** Available after openScene resolves. Keep this object in the WebView. */
  readonly api: StudioApi | undefined
  /** Open the host's snapshot. Close the current scene before opening another. */
  openScene(scene: StudioDesktopScene): Promise<void>
  closeScene(): Promise<void>
  setReadOnly(readOnly: boolean): Promise<void>
  getCommittedSceneState(): Promise<
    ReturnType<StudioHandle['getCommittedSceneState']>
  >
  applySceneState(content: unknown): Promise<void>
  setLocale(locale: string): void
  /** Deliver a programmatic export result through the same path as the toolbar. */
  saveExport(output: StudioExport): Promise<void>
  /** Close and release this handle. A failed save leaves the scene open. */
  dispose(): Promise<void>
}

type SceneControls = Pick<
  StudioHandle,
  | 'api'
  | 'closeScene'
  | 'setReadOnly'
  | 'getCommittedSceneState'
  | 'applySceneState'
>

type OpeningScene = {
  projectId: string
  ready: Promise<SceneControls>
  api?: StudioApi
}

function DesktopScene({
  config,
  onReady,
  onError,
}: {
  config: StudioConfig
  onReady: (handle: SceneControls) => void
  onError: (error: unknown) => void
}) {
  const handle = useStudio(config)
  const {
    api,
    ready,
    error,
    closeScene,
    setReadOnly,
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
            setReadOnly,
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
    setReadOnly,
    getCommittedSceneState,
    applySceneState,
    onReady,
    onError,
  ])
  return ready ? (
    <StudioViewport {...handle.sceneProps} demoDracoDecoderPath="/draco/" />
  ) : null
}

/** Mount Studio in a desktop WebView using only the host's local adapter. */
export function mountStudio(
  container: HTMLElement,
  host: StudioDesktopHost,
  options: StudioDesktopOptions = {},
): StudioDesktop {
  let scene: OpeningScene | undefined
  let locale = options.ui?.locale
  let disposed = false
  let disposing: Promise<void> | undefined

  async function closeScene() {
    const opening = scene
    if (opening) await (await opening.ready).closeScene()
  }

  function getSceneControls(): Promise<SceneControls> {
    if (!scene) throw new Error('Studio scene is not ready')
    return scene.ready
  }

  async function saveExport(
    projectId: string,
    {blob, kind, fileName, mimeType}: StudioExport,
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
      return scene?.api
    },
    async openScene({projectId, initialState}) {
      if (disposed || disposing) throw new Error('Studio desktop is disposed')
      if (scene)
        throw new Error('Close the current Studio scene before opening another')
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
          if (opening.api) console.error(error)
        },
      })
      scene = opening
      const config: StudioConfig = {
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
        opening.api = (await opening.ready).api
        // An IPC language change can arrive while the initial scene is mounting.
        if (locale) setStudioLocale(locale)
      } catch (error) {
        root.unmount()
        // Release a partially booted snapshot before accepting another one.
        await resetStudio().catch(() => {})
        scene = undefined
        throw error
      }
    },
    closeScene,
    async setReadOnly(readOnly) {
      await (await getSceneControls()).setReadOnly(readOnly)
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
      setStudioLocale(nextLocale)
    },
    async saveExport(output) {
      if (!scene?.api) throw new Error('Studio scene is not ready')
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
