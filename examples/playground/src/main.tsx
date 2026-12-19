import {playgroundRuntime} from './playgroundRuntime'
import {textureAssets} from './textureAssets'
import {FullbodySolver} from '@dreamerbird/threeik/fullbody'
/** Web Playground. Keep the editor and its document owned by one Workbench session. */
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {Button} from './ui/button'
import ReactDOM from 'react-dom/client'
import {getLanguage, onLanguageChange} from '@dreamerbird/workbench/i18n'
import {
  connectSharedWorkbench,
  type SharedWorkbench,
  useWorkbench,
  WorkbenchViewport,
  loadSceneSyncState,
  resetWorkbench,
  setWorkbenchLocale,
  type WorkbenchError,
  type WorkbenchExport,
  type SceneSyncAdapter,
  type SceneSyncState,
} from '@dreamerbird/workbench'
import {
  createSharedClient,
  createLocalEditClient,
  configureSharedIK,
  configureSharedModeling,
  sharedHttp,
  type SharedClient,
} from '@dreamerbird/workbench/collaboration'
import {createDemoSceneSyncAdapter} from './sceneSync'
import {bridgeConfigFromEnv} from './agentBridge'
import hostMessages from './hostMessages.json'
import {createPlaygroundScene} from './playgroundScene'
import {createPlaygroundStore, type PlaygroundStore} from './playgroundStore'
import {PlaygroundMenu} from './PlaygroundMenu'
import './host-nav.css'

const agentBridge = bridgeConfigFromEnv()

// 资产和场景状态各自保存，重新打开页面仍可放置同一资产。
// Keep the existing asset namespace so saved scenes can resolve their models.
const assetStorage = {namespace: 'camera-host-demo'}

async function loadSceneState() {
  const url = import.meta.env.VITE_STUDIO_STATE_URL
  const store = url ? undefined : createPlaygroundStore(createPlaygroundScene)
  const adapter = store ?? createDemoSceneSyncAdapter(url!)
  return {
    store,
    adapter,
    sync: await loadSceneSyncState(adapter, {throttleMs: 0}),
  }
}

function saveExport({
  blob,
  fileName,
}: Pick<WorkbenchExport, 'blob' | 'fileName'>) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  try {
    link.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

type SyncPhase =
  | 'idle'
  | 'remote'
  | 'reloading'
  | 'updated'
  | 'conflict'
  | 'error'

function getHostMessages(locale: string): typeof hostMessages.en {
  return hostMessages[locale as keyof typeof hostMessages] ?? hostMessages.en
}

/** 宿主自己的错误提示组件:模块只上告结构化错误,不规定 UI 形态 */
function HostErrorToast({
  error,
  onClose,
  messages,
}: {
  error: WorkbenchError
  onClose: () => void
  messages: typeof hostMessages.en
}) {
  return (
    <div
      role="alert"
      style={{
        position: 'fixed',
        top: 56,
        right: 16,
        zIndex: 2000, // 高过模块停靠框基准(1000),由宿主自己掌握层级
        maxWidth: 360,
        padding: '10px 12px',
        borderRadius: 6,
        background: 'var(--studio-host-error-background, #3b2323)',
        border: '1px solid var(--studio-host-error-border, #8a4b4b)',
        color: 'var(--studio-host-error-text, #ffd7d7)',
        font: '13px/1.5 system-ui, sans-serif',
        boxShadow: '0 8px 24px rgba(0,0,0,.35)',
      }}
    >
      <strong style={{display: 'block', marginBottom: 4}}>
        {messages[error.source]} ({error.code})
      </strong>
      {error.message}
      <Button
        type="button"
        onClick={onClose}
        style={{
          float: 'right',
          marginLeft: 12,
          border: 0,
          background: 'transparent',
          color: 'inherit',
          cursor: 'pointer',
        }}
      >
        {messages.close}
      </Button>
    </div>
  )
}

type WorkbenchControls = {
  ready: boolean
  flushState(): Promise<void>
  hasTemporaryChanges(): boolean
}

function Welcome({children}: {children?: React.ReactNode}) {
  return (
    <main className="pg-brand" aria-busy={children ? undefined : true}>
      <img src="./playground.svg" alt="" width="64" height="64" />
      <div>
        DreamBird <span>Playground</span>
      </div>
      {children}
    </main>
  )
}

function WorkbenchRoute({
  store,
  onReload,
  sync,
  phase,
  controlsRef,
  onReady,
  onSceneClosed,
  locale,
}: {
  store?: PlaygroundStore
  onReload: () => void
  sync: SceneSyncState
  phase: SyncPhase
  controlsRef: {current: WorkbenchControls | undefined}
  onReady: () => void
  onSceneClosed: () => void
  locale: string
}) {
  const messages = getHostMessages(locale)
  const [notice, setNotice] = useState<WorkbenchError | null>(null)
  const studio = useWorkbench({
    project: 'Space',
    scene: {includeDemoModel: false},
    ui: {projectName: 'DreamBird Workbench'},
    modeling: {enabled: true},
    storage: assetStorage,
    state: sync,
    // Production bundles relocate JS chunks. Keep catalog URLs independent.
    assets: import.meta.env.PROD
      ? {baseUrl: new URL('./catalog/', document.baseURI).href}
      : undefined,
    sync: false,
    onError: setNotice,
    onSceneClosed,
    onSaveExport: saveExport,
    // 桥接配置缺失时是 undefined:浏览器默认不连桥接(spec §4/§10.4)。
    // 桥接模式下同时挂 window.__workbenchApi(exposeGlobal):端到端
    // 验收用它扮演「另一个写入者」制造 revision 冲突;不连桥接时不挂
    ...(agentBridge ? {agent: {bridge: agentBridge, exposeGlobal: true}} : {}),
  })

  const {ready, error, sceneProps, flushState, hasTemporaryChanges} = studio
  useEffect(() => {
    const controls: WorkbenchControls = {ready, flushState, hasTemporaryChanges}
    controlsRef.current = controls
    return () => {
      if (controlsRef.current === controls) controlsRef.current = undefined
    }
  }, [controlsRef, ready, flushState, hasTemporaryChanges])

  // 等 controls 先就位,父组件收到 ready 后才能安全地 flush/检查脏状态。
  useEffect(() => {
    if (ready) onReady()
  }, [ready, onReady])

  if (error)
    return (
      <Welcome>
        <p role="alert">{error.message}</p>
      </Welcome>
    )
  if (!ready) return <Welcome />
  return (
    <>
      {notice && (
        <HostErrorToast
          error={notice}
          onClose={() => setNotice(null)}
          messages={messages}
        />
      )}
      <WorkbenchViewport
        {...sceneProps}
        headerActions={
          <PlaygroundMenu
            studio={studio}
            locale={locale}
            store={store}
            onReload={onReload}
            download={saveExport}
          />
        }
      />
      <span className="studio-host-nav__status" role="status">
        {phase === 'idle' ? '' : messages[phase]}
      </span>
    </>
  )
}

function App({
  store,
  adapter,
  initialSync,
}: {
  store?: PlaygroundStore
  adapter: SceneSyncAdapter
  initialSync: SceneSyncState
}) {
  const [sync, setSync] = useState(initialSync)
  const [generation, setGeneration] = useState(0)
  const [phase, setPhase] = useState<SyncPhase>('idle')
  const [workbenchReady, setWorkbenchReady] = useState(false)
  const [sceneClosed, setSceneClosed] = useState(false)
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState<string>()
  const locale = useSyncExternalStore(onLanguageChange, getLanguage)
  const messages = getHostMessages(locale)
  const [remoteRevision, setRemoteRevision] = useState<string>()
  const controlsRef = useRef<WorkbenchControls | undefined>(undefined)
  const handledRevision = useRef<string | undefined>(undefined)
  const onWorkbenchReady = useCallback(() => setWorkbenchReady(true), [])
  const onSceneClosed = useCallback(() => {
    setSceneClosed(true)
    setWorkbenchReady(false)
    setPhase('idle')
  }, [])
  useEffect(() => {
    document.documentElement.lang = locale
    document.title = messages.webTitle
  }, [locale, messages.webTitle])
  const openScene = async () => {
    setOpening(true)
    setOpenError(undefined)
    try {
      setSync(await loadSceneSyncState(adapter, {throttleMs: 0}))
      handledRevision.current = remoteRevision
      setGeneration((value) => value + 1)
      setSceneClosed(false)
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : String(error))
    } finally {
      setOpening(false)
    }
  }

  useEffect(() => {
    const subscribe = adapter.subscribe
    if (!subscribe) return
    return subscribe(setRemoteRevision)
  }, [adapter])

  // 收到远端版本后先 flush 本页的尾部保存，再判断是否有未保存编辑。
  // 空闲页直接进入 reloading；有编辑只提示，绝不覆盖当前场景。
  useEffect(() => {
    if (!remoteRevision || sceneClosed) return
    if (remoteRevision === handledRevision.current) return
    if (phase === 'reloading') return
    const controls = controlsRef.current
    if (!workbenchReady || !controls?.ready) {
      setPhase('remote')
      return
    }

    let cancelled = false
    void (async () => {
      try {
        await controls.flushState()
      } catch {
        if (cancelled) return
        handledRevision.current = remoteRevision
        setPhase('conflict')
        return
      }
      if (cancelled) return
      if (sync.hasUnsavedChanges() || controls.hasTemporaryChanges()) {
        handledRevision.current = remoteRevision
        setPhase('conflict')
        return
      }
      handledRevision.current = remoteRevision
      setWorkbenchReady(false)
      setPhase('reloading')
    })()
    return () => {
      cancelled = true
    }
  }, [remoteRevision, sceneClosed, sync, phase, workbenchReady])

  // WorkbenchRoute 已因 phase=reloading 卸载，消费者计数归零后再 reset，
  // 然后用新快照重新 boot 一个同 id 项目。
  useEffect(() => {
    if (phase !== 'reloading') return
    let cancelled = false
    void (async () => {
      try {
        await resetWorkbench()
        const next = await loadSceneSyncState(adapter, {throttleMs: 0})
        if (cancelled) return
        setSync(next)
        setGeneration((value) => value + 1)
        setPhase('updated')
      } catch (error) {
        if (cancelled) return
        console.error('[dreambird-playground] 加载最新场景失败', error)
        // reset 已拆掉旧会话：用旧快照重新挂载，至少不让页面空着。
        setGeneration((value) => value + 1)
        setPhase('error')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [phase, adapter])

  useEffect(() => {
    if (phase !== 'updated') return
    const timer = window.setTimeout(() => setPhase('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [phase])

  if (sceneClosed) {
    return (
      <Welcome>
        <Button type="button" onClick={openScene} disabled={opening}>
          {opening ? messages.opening : messages.open}
        </Button>
        {openError && <p role="alert">{openError}</p>}
      </Welcome>
    )
  }

  return (
    <div>
      {phase === 'reloading' ? (
        <div
          style={{
            padding: 24,
            color: 'var(--studio-host-text, #9aa0a6)',
            font: '13px/1.5 system-ui, sans-serif',
          }}
        >
          {messages.reloading}
        </div>
      ) : (
        <WorkbenchRoute
          key={generation}
          store={store}
          onReload={() => {
            setWorkbenchReady(false)
            setPhase('reloading')
          }}
          sync={sync}
          phase={phase}
          controlsRef={controlsRef}
          onReady={onWorkbenchReady}
          onSceneClosed={onSceneClosed}
          locale={locale}
        />
      )}
    </div>
  )
}

function SharedRoute({
  textures,
  client,
  initialState,
}: {
  textures: Awaited<ReturnType<typeof textureAssets>>
  client: SharedClient
  initialState: unknown
}) {
  const studio = useWorkbench({
    project: 'Space',
    scene: {includeDemoModel: false},
    modeling: {enabled: true},
    ui: {projectName: 'DreamBird Workbench'},
    state: {initialState},
    sync: false,
    storage: false,
    assets: import.meta.env.PROD
      ? {baseUrl: new URL('./catalog/', document.baseURI).href}
      : undefined,
  })
  const [editor, setEditor] = useState<SharedWorkbench>()
  const [error, setError] = useState<Error>()
  const handle = useRef(studio)
  handle.current = studio
  useEffect(() => {
    if (!studio.ready) return
    let cancelled = false
    let active: SharedWorkbench | undefined
    const host = window as Window & {__shared?: SharedWorkbench}
    void connectSharedWorkbench(handle.current, client, textures).then(
      (connection) => {
        if (cancelled) return void connection.close()
        active = connection
        if (import.meta.env.DEV) host.__shared = connection
        setEditor(connection)
      },
      (error: Error) => {
        if (cancelled) return
        void client.close()
        setError(error)
      },
    )
    return () => {
      cancelled = true
      if (active) void active.close()
      if (host.__shared === active) delete host.__shared
    }
  }, [client, studio.ready, textures])
  useEffect(() => {
    function onPageHide(event: PageTransitionEvent) {
      if (!event.persisted) void (editor ?? client).close()
    }
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [client, editor])
  useEffect(() => () => void client.close(), [client])
  if (studio.error || error)
    return (
      <Welcome>
        <p role="alert">{(studio.error ?? error)?.message}</p>
      </Welcome>
    )
  if (!editor) return <Welcome />
  return (
    <WorkbenchViewport
      {...studio.sceneProps}
      collaboration={editor}
      onCloseScene={() => {
        const url = new URL(window.location.href)
        url.searchParams.delete('collaboration')
        void editor.close().then(() => window.location.assign(url))
      }}
    />
  )
}

async function openShared(token: string) {
  const localStore =
    token === 'local'
      ? await (
          await import('./localGeometryStore')
        ).localGeometryStore(undefined, true)
      : undefined
  const textures = await textureAssets(token, localStore?.textures)
  localStore?.bindRegistrations(textures)
  const client = localStore
    ? await openLocalEditor(localStore, textures.ids, textures.files)
    : createSharedClient({
        transport: sharedHttp('/collaboration', token),
        pollMs: 500,
      })
  const result = await client.join()
  const snapshot = client.view().snapshot
  if (!result.ok || !snapshot) {
    await client.close()
    throw new Error(result.ok ? 'Missing scene' : result.message)
  }
  return (
    <SharedRoute
      textures={textures}
      client={client}
      initialState={snapshot.state}
    />
  )
}

async function openLocalEditor(
  store: Awaited<
    ReturnType<typeof import('./localGeometryStore').localGeometryStore>
  >,
  textures: Set<string>,
  files: Set<string>,
) {
  const {jointScene} = await import('./editScene')
  const {browserEditCatalog} = await import('./browserEditCatalog')
  const {registeredModels, animationCatalog, modelSlots, prepareEdit} =
    await browserEditCatalog()
  const url = new URL(
    '../../../packages/workbench/src/scene/modeling/kernel.wasm',
    import.meta.url,
  )
  const {instance} = await WebAssembly.instantiate(
    await (await fetch(url)).arrayBuffer(),
  )
  configureSharedIK(FullbodySolver)
  configureSharedModeling(instance)
  return createLocalEditClient({
    prepareEdit,
    scene: 'playground',
    actorId: 'local',
    state: jointScene(),
    domainContext: {
      runtime: playgroundRuntime(),
      assetRecovery: store.assetRecovery,
      textures,
      files,
      models: registeredModels,
      animationCatalog,
      modelSlots,
    },
    ...store,
  })
}

// 以宿主页面声明的语言为初值。宿主运行时可调用同一个 API 更新语言。
setWorkbenchLocale(document.documentElement.lang || 'en')
const root = ReactDOM.createRoot(document.getElementById('root')!)
const actor = new URLSearchParams(location.search).get('collaboration')
const app =
  actor === 'alice' || actor === 'bob' || actor === 'local'
    ? openShared(actor)
    : loadSceneState().then(({adapter, sync, store}) => (
        <App store={store} adapter={adapter} initialSync={sync} />
      ))
void app.then(
  (element) => root.render(element),
  (error: Error) =>
    root.render(
      <Welcome>
        <p role="alert">{error.message}</p>
      </Welcome>,
    ),
)
