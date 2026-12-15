import {
  mountWorkbench,
  type WorkbenchDesktopHost,
  type WorkbenchDesktopScene,
} from '@dreamerbird/workbench'
import hostMessages from './hostMessages.json'

type HostTheme = 'light' | 'dark'
type HostLocale = keyof typeof hostMessages

type DesktopCommand =
  | {type: 'open' | 'close' | 'quit'}
  | {type: 'theme'; theme: HostTheme}

type DesktopIpc = WorkbenchDesktopHost & {
  loadScene(): Promise<
    WorkbenchDesktopScene & {locale: HostLocale; theme: HostTheme}
  >
  finishQuit(): void
  onCommand(listener: (command: DesktopCommand) => void): () => void
}

declare global {
  interface Window {
    workbenchDesktop: DesktopIpc
  }
}

const host = window.workbenchDesktop
const home = document.querySelector<HTMLElement>('#home')!
const openButton = document.querySelector<HTMLButtonElement>('#open')!
const notice = document.querySelector<HTMLElement>('#error')!

function showError(error: unknown) {
  notice.textContent = error instanceof Error ? error.message : String(error)
  notice.hidden = false
}

const editor = mountWorkbench(
  document.querySelector<HTMLElement>('#editor')!,
  {
    saveScene: (scene) => host.saveScene(scene),
    saveExport: (output) => host.saveExport(output),
    async sceneClosed(scene) {
      home.hidden = false
      await host.sceneClosed(scene)
    },
  },
  {
    storage: {namespace: 'camera-host-desktop'},
    modeling: {enabled: true},
    assets: {baseUrl: 'app://camera-studio/catalog/'},
    onError: ({message}) => showError(message),
  },
)

let opening: Promise<void> | undefined

function openScene(): Promise<void> {
  if (editor.api) return Promise.resolve()
  if (opening) return opening
  notice.hidden = true
  openButton.disabled = true
  opening = host
    .loadScene()
    .then(({locale, theme, ...scene}) => {
      const messages = hostMessages[locale]
      document.documentElement.lang = locale
      document.title = messages.desktopTitle
      document.body.dataset.theme ??= theme
      openButton.textContent = messages.openLocal
      editor.setLocale(locale)
      return editor.openScene(scene)
    })
    .then(() => {
      home.hidden = true
    })
    .finally(() => {
      openButton.disabled = false
      opening = undefined
    })
  return opening
}

async function handleCommand(command: DesktopCommand) {
  switch (command.type) {
    case 'open':
      await openScene()
      break
    case 'close':
      await opening
      await editor.closeScene()
      break
    case 'theme':
      document.body.dataset.theme = command.theme
      break
    case 'quit':
      await opening?.catch(() => {})
      await editor.dispose()
      host.finishQuit()
      break
  }
}

if (host) {
  openButton.addEventListener('click', () => {
    void openScene().catch(showError)
  })
  const unsubscribe = host.onCommand((command) => {
    void handleCommand(command).catch(showError)
  })
  window.addEventListener('pagehide', unsubscribe, {once: true})
  void openScene().catch(showError)
} else {
  openButton.disabled = true
  showError('请从 Electron 桌面示例启动此页面。')
}
