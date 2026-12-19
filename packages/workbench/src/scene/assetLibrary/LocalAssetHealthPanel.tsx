import React, {useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {getLibrary} from './library'
import {hashBytes} from './hash'
import {validatePoseJson} from './classify'
import {geometryId} from '../modeling/geometryId'
import type {AssetCode} from '../collaboration/assetValidation'

import {
  hasLocalDigest,
  localBlobFailure,
  type LocalBinary,
} from './localBlobHealth'

type LocalIssue = {name: string; code: AssetCode; repair?: LocalBinary}

/** Check legacy library assets on demand; retry repeats the actual load. */
export function LocalAssetHealthPanel() {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issues, setIssues] = useState<LocalIssue[] | undefined>()
  const [error, setError] = useState<string>()
  const scan = async () => {
    setError(undefined)
    setBusy(true)
    try {
      const library = getLibrary()
      const entries = await library.listEntries()
      const failures: LocalIssue[] = []
      // Bound concurrent blob reads. The built-in catalog can include hundreds
      // of clips; keep only a few decoded files resident during inspection.
      const queue = entries.values()
      async function worker() {
        for (const entry of queue) {
          const {name} = entry
          try {
            if (entry.kind === 'pose') {
              if (!validatePoseJson(entry))
                failures.push({name, code: 'INVALID_POSE'})
              continue
            }
            const store = library.localStoreFor(entry.id)
            if (store) {
              const code = await localBlobFailure(
                entry,
                await store.readBlob(entry.blobId),
              )
              if (code)
                failures.push({
                  name,
                  code,
                  repair:
                    hasLocalDigest(entry) &&
                    ['MISSING', 'INVALID_BYTES', 'DIGEST_MISMATCH'].includes(
                      code,
                    )
                      ? entry
                      : undefined,
                })
              continue
            }
            const url = await library.getBlobUrl(entry.blobId)
            const response = await fetch(url)
            if (!response.ok) throw new Error('Missing asset')
            const blob = await response.blob()
            if (!blob.size) {
              failures.push({name, code: 'INVALID_BYTES'})
              continue
            }
            if (!/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/.test(entry.contentHash))
              continue
            const bytes = new Uint8Array(await blob.arrayBuffer())
            const digest =
              entry.contentHash.length === 16
                ? hashBytes(bytes)
                : geometryId(bytes)
            if (digest !== entry.contentHash)
              failures.push({name, code: 'DIGEST_MISMATCH'})
          } catch {
            failures.push({
              name,
              code: entry.kind === 'pose' ? 'INVALID_POSE' : 'MISSING',
            })
          }
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()])
      setIssues(failures)
    } catch (_) {
      setIssues([{name: t('pg.assetHealth.failed'), code: 'MISSING'}])
    } finally {
      setBusy(false)
    }
  }
  const restore = async (entry: LocalBinary, file: File) => {
    setError(undefined)
    setBusy(true)
    try {
      const code = await getLibrary().restoreLocalBlob(entry, file)
      if (code) setError(entry.name + ' — ' + t(`pg.assetHealth.code.${code}`))
      else await scan()
    } catch {
      setError(t('pg.assetHealth.failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      className="cs-asset-hint-bar"
      aria-label={t('pg.assetHealth.title')}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          if (!open && !issues) void scan()
        }}
      >
        {t('pg.assetHealth.title')}
      </button>
      {open && (
        <div>
          {issues?.length === 0 && <p>{t('pg.assetHealth.healthy')}</p>}
          {issues?.map(({name, code, repair}, index) => (
            <p key={`${name}:${index}`}>
              {name} — {t(`pg.assetHealth.code.${code}`)}
              {repair && (
                <label>
                  {t('pg.assetHealth.restoreGlb')}
                  <input
                    type="file"
                    accept=".glb"
                    disabled={busy}
                    aria-label={t('pg.assetHealth.restoreGlb') + ' — ' + name}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0]
                      event.currentTarget.value = ''
                      if (file) void restore(repair, file)
                    }}
                  />
                </label>
              )}
            </p>
          ))}
          {error && <p role="alert">{error}</p>}
          <button type="button" disabled={busy} onClick={() => void scan()}>
            {t('pg.assetHealth.action.retry')}
          </button>
        </div>
      )}
    </section>
  )
}
