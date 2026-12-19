import React, {useState, useSyncExternalStore} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import type {SharedWorkbench} from '../collaboration/sharedUi'
import {scanAssetHealth} from '../collaboration/assetHealth'
import {
  previewBoneMapping,
  canRemoveBoneMapping,
} from '../collaboration/boneMapping'
import {projectAssets} from '../collaboration/domainAssets'

/** Project asset diagnostics and explicit skeleton mapping. */
export function AssetHealthPanel({editor}: {editor: SharedWorkbench}) {
  const view = useSyncExternalStore(editor.subscribe, editor.view, editor.view)
  const t = useT()
  const state = view.snapshot?.state
  const issues = React.useMemo(() => scanAssetHealth(state), [state])
  const quarantined = new Set(issues.map((issue) => issue.id))
  const assets = projectAssets(state).filter(
    ({entry}) => !quarantined.has(entry.id),
  )
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState('')
  const [source, setSource] = useState('')
  const [draft, setDraft] = useState<{
    version: number
    revision: number
    overrides: Record<string, string>
  }>()
  const [selected, setSelected] = useState('')
  const [replacement, setReplacement] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  let preview: ReturnType<typeof previewBoneMapping> | undefined
  try {
    if (open && target && source)
      preview = previewBoneMapping(state, target, source, draft?.overrides)
  } catch (_) {
    // Invalid or incomplete skeletons are surfaced as an unavailable preview.
  }
  const stale =
    draft &&
    (draft.version !== preview?.version || draft.revision !== view.revision)
  const pending = new Set([
    ...(preview?.ambiguous ?? []),
    ...(preview?.unresolved ?? []),
  ])
  const current =
    preview?.source.bones.find((b) => b.id === selected) ??
    preview?.source.bones.find((b) => pending.has(b.id)) ??
    preview?.source.bones[0]
  const taken = new Set(
    Object.entries(preview?.overrides ?? {})
      .filter(([from]) => from !== current?.id)
      .map(([, to]) => to),
  )
  const submit = async (
    id: string,
    operation: 'repair_asset' | 'map_bones',
    payload: object,
  ) => {
    setError('')
    setBusy(true)
    try {
      const result = await editor.submitTarget(
        {uid: `asset:${id}`, operation, args: [JSON.stringify(payload)]},
        view.revision,
      )
      if (!result) setError(t('pg.assetHealth.failed'))
      else if (operation === 'map_bones') setDraft(undefined)
    } catch (_) {
      setError(t('pg.assetHealth.failed'))
    } finally {
      setBusy(false)
    }
  }
  const models = assets.filter((a) => a.entry.kind === 'model')
  const sources = assets.filter(
    (a) => a.entry.kind === 'pose' || a.entry.kind === 'animation',
  )
  return (
    <section
      className="cs-asset-hint-bar"
      aria-label={t('pg.assetHealth.title')}
    >
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
        {t('pg.assetHealth.title')} ({issues.length})
      </button>
      {open && (
        <div>
          {issues.length === 0 && <p>{t('pg.assetHealth.healthy')}</p>}
          {issues.map((issue, index) => (
            <div key={`${issue.id}:${issue.code}:${index}`}>
              <strong>{issue.id}</strong> —{' '}
              {t(`pg.assetHealth.code.${issue.code}`)}
              {issue.references.length > 0 && (
                <p>
                  {t('pg.assetHealth.references')}:{' '}
                  {issue.references.join(', ')}
                </p>
              )}
              {issue.actions.map((action) =>
                action === 'replace' ? (
                  <span key={action}>
                    <select
                      aria-label={t('pg.assetHealth.replacement')}
                      value={replacement[issue.id] ?? ''}
                      onChange={(e) =>
                        setReplacement({
                          ...replacement,
                          [issue.id]: e.target.value,
                        })
                      }
                    >
                      <option value="">
                        {t('pg.assetHealth.replacement')}
                      </option>
                      {models
                        .filter((a) => a.entry.id !== issue.id)
                        .map((a) => (
                          <option key={a.entry.id} value={a.entry.id}>
                            {a.entry.name}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={
                        busy || !editor.canEdit() || !replacement[issue.id]
                      }
                      onClick={() =>
                        void submit(issue.id, 'repair_asset', {
                          action,
                          replacementId: replacement[issue.id],
                        })
                      }
                    >
                      {t('pg.assetHealth.action.replace')}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    key={action}
                    disabled={busy || !editor.canEdit()}
                    onClick={() =>
                      void submit(issue.id, 'repair_asset', {action})
                    }
                  >
                    {t(`pg.assetHealth.action.${action}`)}
                  </button>
                ),
              )}
            </div>
          ))}
          <h3>{t('pg.assetHealth.mapping')}</h3>
          <label>
            {t('pg.assetHealth.target')}{' '}
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value)
                setDraft(undefined)
                setSelected('')
              }}
            >
              <option value="">—</option>
              {models.map((a) => (
                <option key={a.entry.id} value={a.entry.id}>
                  {a.entry.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('pg.assetHealth.source')}{' '}
            <select
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                setDraft(undefined)
                setSelected('')
              }}
            >
              <option value="">—</option>
              {sources.map((a) => (
                <option key={a.entry.id} value={a.entry.id}>
                  {a.entry.name}
                </option>
              ))}
            </select>
          </label>
          {target && source && !preview && (
            <p>{t('pg.assetHealth.noSkeleton')}</p>
          )}
          {preview && (
            <div>
              {current && (
                <>
                  <label>
                    {t('pg.assetHealth.sourceJoint')}
                    <select
                      disabled={busy}
                      value={current.id}
                      onChange={(e) => setSelected(e.target.value)}
                    >
                      {preview.source.bones.map((b) => (
                        <option key={b.id} value={b.id}>
                          {pending.has(b.id) ? '⚠ ' : ''}
                          {b.path} (#{b.node})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t('pg.assetHealth.targetJoint')}
                    <select
                      disabled={busy || !!stale}
                      value={
                        preview.overrides[current.id] ??
                        preview.pairs[current.id] ??
                        ''
                      }
                      onChange={(e) => {
                        setSelected(current.id)
                        setDraft({
                          version: preview!.version,
                          revision: view.revision,
                          overrides: {
                            ...preview!.overrides,
                            [current.id]: e.target.value,
                          },
                        })
                      }}
                    >
                      <option value="">{t('pg.assetHealth.unmapped')}</option>
                      {preview.target.bones.map((b) => (
                        <option
                          key={b.id}
                          value={b.id}
                          disabled={taken.has(b.id)}
                        >
                          {b.path} (#{b.node})
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {stale && (
                <p role="alert">{t('pg.assetHealth.mappingChanged')}</p>
              )}
              {draft && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDraft(undefined)}
                >
                  {t('pg.assetHealth.reloadMapping')}
                </button>
              )}
              {preview.version > 0 && (
                <button
                  type="button"
                  disabled={
                    busy ||
                    !!stale ||
                    !editor.canEdit() ||
                    !canRemoveBoneMapping(state, target, source)
                  }
                  onClick={() =>
                    void submit(target, 'map_bones', {
                      sourceId: source,
                      version: preview!.version,
                      remove: true,
                    })
                  }
                >
                  {t('pg.assetHealth.removeMapping')}
                </button>
              )}
              <p>
                {t('pg.assetHealth.unresolved')}: {preview.unresolved.length};{' '}
                {t('pg.assetHealth.ambiguous')}: {preview.ambiguous.length}
              </p>
              <button
                type="button"
                disabled={
                  busy ||
                  !editor.canEdit() ||
                  !!stale ||
                  !!preview.unresolved.length ||
                  !!preview.ambiguous.length
                }
                onClick={() =>
                  void submit(target, 'map_bones', {
                    sourceId: source,
                    overrides: preview!.overrides,
                    version: preview!.version,
                  })
                }
              >
                {t('pg.assetHealth.saveMapping')}
              </button>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </section>
  )
}
