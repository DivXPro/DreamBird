import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {AlertDialog} from '@base-ui/react/alert-dialog'
import {Collapsible} from '@base-ui/react/collapsible'
import {Input} from '@base-ui/react/input'
import {Popover} from '@base-ui/react/popover'
import {Button} from './ui/button'
import type {WorkbenchHandle} from '@dreamerbird/workbench'
import {PlaygroundStats} from './PlaygroundStats'
import {createPlaygroundScene} from './playgroundScene'
import {
  parsePlaygroundProject,
  serializePlaygroundProject,
  type PlaygroundStore,
} from './playgroundStore'
import messages from './hostMessages.json'

const noSubscription = () => () => {}
const remote = () => undefined

export function PlaygroundMenu({
  studio,
  store,
  locale,
  onReload,
  download,
}: {
  studio: WorkbenchHandle
  store?: PlaygroundStore
  locale: string
  onReload(): void
  download(file: {blob: Blob; fileName: string}): void
}) {
  const t = messages[locale as keyof typeof messages] ?? messages.en
  const status = useSyncExternalStore(
    store?.onStatus ?? noSubscription,
    store?.getStatus ?? remote,
  )
  const saved = status === 'error' ? t.failed : status && t[status]
  const file = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<{content: unknown}>()
  const cancel = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const show = () => setOpen(true)
  const dismiss = () => {
    setOpen(false)
    setError('')
  }

  function saveCopy() {
    if (studio.hasTemporaryChanges()) {
      show()
      setError(t.pending)
      return
    }
    // A committed snapshot remains downloadable even if another tab won the
    // IndexedDB revision race. Never require a successful autosave for rescue.
    try {
      const json = serializePlaygroundProject(studio.getCommittedSceneState())
      download({
        blob: new Blob([json], {type: 'application/json'}),
        fileName: 'Playground.dreambird.json',
      })
      dismiss()
    } catch (reason) {
      show()
      setError(String(reason))
    }
  }

  async function requestReplace(source?: File | 'starter') {
    if (!store || busy) return
    setBusy(true)
    setError('')
    try {
      let content: unknown
      if (source === 'starter') content = createPlaygroundScene()
      else if (source) {
        try {
          content = parsePlaygroundProject(await source.text())
        } catch {
          show()
          setError(t.invalid)
          return
        }
      }
      if (studio.hasTemporaryChanges()) {
        show()
        setError(t.pending)
        return
      }
      show()
      setPending({content})
    } catch (reason) {
      show()
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function replace() {
    if (!pending || !store || busy) return
    setPending(undefined)
    if (studio.hasTemporaryChanges()) {
      setError(t.pending)
      return
    }
    setBusy(true)
    let locked = false
    try {
      // Lock edits and drain queued writes before changing the local revision.
      // App tears down this session before booting the replacement.
      locked = true
      await studio.setReadOnly(true)
      await store.replace(pending.content)
      onReload()
    } catch (reason) {
      if (locked) await studio.setReadOnly(false)
      show()
      setError(store.getStatus() === 'error' ? t.failed : String(reason))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (busy || pending || event.defaultPrevented || event.isComposing) return
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey)
        return
      if (
        event
          .composedPath()
          .some(
            (el) =>
              el instanceof HTMLElement &&
              (el.isContentEditable ||
                el.matches(
                  'input,textarea,select,[role="dialog"]:not(.pg-panel)',
                )),
          )
      )
        return
      const key = event.key.toLowerCase()
      if (key !== 's' && !(key === 'o' && store)) return
      event.preventDefault()
      event.stopPropagation()
      if (key === 's') saveCopy()
      else file.current?.click()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
  return (
    <>
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          if (!busy && !pending) next ? show() : dismiss()
        }}
      >
        <Popover.Trigger
          data-slot="popover-trigger"
          data-testid="playground-project"
          className={'cs-toolbar-button pg-project' + (open ? ' selected' : '')}
          aria-label={t.project}
          aria-description={saved || undefined}
        >
          <svg
            viewBox="0 0 24 24"
            width="19"
            height="19"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
            fill="none"
            aria-hidden="true"
          >
            <path d="M3 18V5a1 1 0 0 1 1-1h5l3 3h7a1 1 0 0 1 1 1v3M3 18l3-7h16l-3 8H4z" />
          </svg>
          {status && <i data-save={status} />}
        </Popover.Trigger>
        <Input
          type="file"
          ref={file}
          hidden
          accept=".json,application/json"
          onChange={(event) => {
            const next = event.target.files?.[0]
            event.target.value = ''
            if (next) void requestReplace(next)
          }}
        />
        <Popover.Portal>
          <Popover.Positioner
            className="cs-ui-positioner"
            align="end"
            sideOffset={8}
            collisionPadding={8}
          >
            <Popover.Popup
              className="pg-panel cs-ui-popup"
              data-slot="popover-content"
              aria-label={t.project}
            >
              <header>
                <strong>{t.webTitle}</strong>
                {saved && (
                  <span role="status" data-save={status}>
                    {saved}
                  </span>
                )}
              </header>
              {store && (
                <>
                  <Button disabled={busy} onClick={() => void requestReplace()}>
                    {t.newProject}
                  </Button>
                  <Button disabled={busy} onClick={() => file.current?.click()}>
                    {t.openLocal}
                    <kbd>{mod}O</kbd>
                  </Button>
                </>
              )}
              <Button disabled={busy} onClick={saveCopy}>
                {t.download}
                <kbd>{mod}S</kbd>
              </Button>
              {store && (
                <Button
                  disabled={busy}
                  onClick={() => void requestReplace('starter')}
                >
                  {t.reset}
                  <span className="pg-starter">Courier 01</span>
                </Button>
              )}
              <small>{t.assets}</small>
              {error && <div role="alert">{error}</div>}
              <Collapsible.Root data-slot="collapsible">
                <Collapsible.Trigger>{t.stats}</Collapsible.Trigger>
                <Collapsible.Panel>
                  <PlaygroundStats api={studio.api} locale={locale} />
                </Collapsible.Panel>
              </Collapsible.Root>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <AlertDialog.Root
        open={!!pending}
        onOpenChange={(next) => {
          if (!next) setPending(undefined)
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="pg-confirm-backdrop" />
          <AlertDialog.Popup
            className="pg-confirm"
            data-slot="alert-dialog-content"
            initialFocus={cancel}
          >
            <AlertDialog.Title>{t.replace}</AlertDialog.Title>
            <AlertDialog.Description>{t.confirm}</AlertDialog.Description>
            <footer>
              <AlertDialog.Close render={<Button ref={cancel} />}>
                {t.cancel}
              </AlertDialog.Close>
              <Button data-confirm="" onClick={() => void replace()}>
                {t.replace}
              </Button>
            </footer>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  )
}
