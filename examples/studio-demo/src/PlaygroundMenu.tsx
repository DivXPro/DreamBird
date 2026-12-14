import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {createPortal} from 'react-dom'
import type {StudioHandle} from '@dreamerbird/studio'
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
  studio: StudioHandle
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
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [anchor, setAnchor] = useState<DOMRect>()
  const [busy, setBusy] = useState(false)
  const [stats, setStats] = useState(false)
  const [error, setError] = useState('')
  const show = () => setAnchor(trigger.current?.getBoundingClientRect())
  const dismiss = () => {
    setAnchor(undefined)
    setStats(false)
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
        fileName: 'Playground.theatre.json',
      })
      dismiss()
    } catch (reason) {
      show()
      setError(String(reason))
    }
  }

  async function replace(source?: File | 'starter') {
    if (!store || busy) return
    setBusy(true)
    setError('')
    let locked = false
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
      if (!window.confirm(t.confirm)) return
      // Lock edits and drain queued writes before changing the local revision.
      // App tears down this session before booting the replacement.
      locked = true
      await studio.setReadOnly(true)
      await store.replace(content)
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
      if (busy || event.defaultPrevented || event.isComposing) return
      if (anchor && event.key === 'Escape') {
        event.stopPropagation()
        dismiss()
        trigger.current?.focus()
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey)
        return
      if (
        event
          .composedPath()
          .some(
            (el) =>
              el instanceof HTMLElement &&
              (el.isContentEditable ||
                el.matches('input,textarea,select,[role="dialog"]')),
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
    function outside(event: PointerEvent) {
      if (!anchor || busy) return
      const path = event.composedPath()
      if (!path.includes(panel.current!) && !path.includes(trigger.current!))
        dismiss()
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', dismiss)
    }
  })

  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
  return (
    <>
      <button
        type="button"
        ref={trigger}
        data-testid="playground-project"
        className={'cs-toolbar-button pg-project' + (anchor ? ' selected' : '')}
        aria-label={t.project}
        title={[t.project, saved].filter(Boolean).join(' · ')}
        aria-expanded={!!anchor}
        onClick={() => (anchor ? dismiss() : show())}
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
      </button>
      <input
        type="file"
        ref={file}
        hidden
        accept=".json,application/json"
        onChange={(event) => {
          const next = event.target.files?.[0]
          event.target.value = ''
          if (next) void replace(next)
        }}
      />
      {anchor &&
        createPortal(
          <div
            className="pg-panel"
            ref={panel}
            role="region"
            aria-label={t.project}
            style={{
              top: anchor.bottom + 10,
              right: Math.max(
                8,
                Math.min(
                  window.innerWidth - 316,
                  window.innerWidth - anchor.right,
                ),
              ),
            }}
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
                <button disabled={busy} onClick={() => void replace()}>
                  {t.newProject}
                </button>
                <button disabled={busy} onClick={() => file.current?.click()}>
                  {t.openLocal}
                  <kbd>{mod}O</kbd>
                </button>
              </>
            )}
            <button disabled={busy} onClick={saveCopy}>
              {t.download}
              <kbd>{mod}S</kbd>
            </button>
            {store && (
              <button disabled={busy} onClick={() => void replace('starter')}>
                {t.reset}
              </button>
            )}
            <small>{t.assets}</small>
            {error && <div role="alert">{error}</div>}
            <details
              onToggle={(event) => {
                const details = event.currentTarget
                setStats(details.open)
              }}
            >
              <summary>{t.stats}</summary>
              {stats && <PlaygroundStats api={studio.api} locale={locale} />}
            </details>
          </div>,
          document.body,
        )}
    </>
  )
}
