import React, {useState} from 'react'
import {Button} from '../ui/controls'
import type {SharedWorkbench} from './sharedUi'
import type {SceneIndex} from './domainScene'
import {
  runtimeCatalog,
  listRuntime,
  type RuntimeCommand,
} from './runtimeExtensions'

export function RuntimePanel({
  shared,
  view,
  target,
  disabled,
  zh,
}: {
  shared: SharedWorkbench
  view: ReturnType<SharedWorkbench['view']>
  target?: string
  disabled: boolean
  zh: boolean
}) {
  const [instance, setInstance] = useState(() => crypto.randomUUID())
  const [selected, select] = useState('')
  const [revision, setRevision] = useState<number>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const catalog = view.status?.access.runtimeCatalog ?? runtimeCatalog()
  const manifest =
    catalog.find((m) => m.id + '@' + m.version === selected) ??
    (!selected ? catalog[0] : undefined)
  const state = view.snapshot?.state as SceneIndex['project'] | undefined
  const duration = state?.sheetsById?.Scene?.sequence?.length ?? 0
  const records = listRuntime(state, catalog)
  const stale = revision !== undefined && revision !== view.revision
  const allowed = (id: string) =>
    !busy &&
    !disabled &&
    shared.acceptsTarget('runtime:' + id, 'runtime_extension')
  async function submit(id: string, payload: RuntimeCommand) {
    setBusy(true)
    setError(false)
    try {
      if (
        !(await shared.submitTarget(
          {
            uid: 'runtime:' + id,
            operation: 'runtime_extension',
            args: [JSON.stringify(payload)],
          },
          revision ?? view.revision,
        ))
      )
        setError(true)
      else {
        setRevision(undefined)
        setInstance(crypto.randomUUID())
      }
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  if (!target && !records.length) return null
  return (
    <details data-runtime-panel="" data-testid="runtime-panel">
      <summary>
        {zh ? '运行时扩展' : 'Runtime extensions'} ({records.length})
      </summary>
      {target && manifest && (
        <form
          key={instance + manifest.id + manifest.version}
          style={{display: 'grid', gap: 4}}
          onChange={() => setRevision(revision ?? view.revision)}
          onSubmit={(e) => {
            e.preventDefault()
            if (stale || !allowed(instance)) return
            const data = new FormData(e.currentTarget)
            const number = (name: string) => Number(data.get(name))
            void submit(instance, {
              action: 'run',
              extension: manifest.id,
              version: manifest.version,
              target,
              inputs: Object.fromEntries(
                Object.keys(manifest.inputs).map((key) => [
                  key,
                  number('input:' + key),
                ]),
              ),
              seed: number('seed'),
              fps: number('fps'),
              start: number('start'),
              end: number('end'),
            })
          }}
        >
          <select
            className="cs-ui-input"
            aria-label={zh ? '扩展' : 'Extension'}
            value={manifest.id + '@' + manifest.version}
            onChange={(e) => select(e.target.value)}
          >
            {catalog.map((m) => (
              <option key={m.id + '@' + m.version}>
                {m.id + '@' + m.version}
              </option>
            ))}
          </select>
          <code>
            {manifest.mode} · {manifest.property}
          </code>
          {Object.entries(manifest.inputs).map(([key, input]) => (
            <label
              style={{display: 'flex', justifyContent: 'space-between'}}
              key={key}
            >
              {key}{' '}
              <input
                className="cs-ui-input"
                type="number"
                name={'input:' + key}
                min={input.min}
                max={input.max}
                step="any"
                required
                defaultValue={input.default}
              />
            </label>
          ))}
          {(
            [
              ['start', zh ? '开始 (秒)' : 'Start (s)', 0, 0, duration],
              [
                'end',
                zh ? '结束 (秒)' : 'End (s)',
                Math.min(1, duration),
                0,
                duration,
              ],
              ['fps', 'FPS', 24, 1, 120],
              ['seed', zh ? '随机种子' : 'Seed', 1, 0, 4294967295],
            ] as const
          ).map(([name, label, value, min, max]) => (
            <label
              style={{display: 'flex', justifyContent: 'space-between'}}
              key={name}
            >
              {label}{' '}
              <input
                className="cs-ui-input"
                name={name}
                type="number"
                required
                min={min}
                max={max}
                step={name === 'start' || name === 'end' ? 'any' : 1}
                defaultValue={value}
              />
            </label>
          ))}
          <button
            className="cs-ui-button"
            data-slot="button"
            data-testid="runtime-run"
            type="submit"
            disabled={stale || !allowed(instance) || !duration}
          >
            {zh ? '运行' : 'Run'}
          </button>
        </form>
      )}
      {stale && (
        <Button
          onClick={() => {
            setRevision(undefined)
            setInstance(crypto.randomUUID())
            select('')
          }}
        >
          {zh ? '场景已更新，重新加载' : 'Scene changed. Reload'}
        </Button>
      )}
      {error && (
        <div role="alert">
          {zh
            ? '操作失败，请检查权限、时间范围或轨道冲突'
            : 'Check permissions, time range and track conflicts'}
        </div>
      )}
      {records.map((r) => (
        <section key={r.instanceId} data-testid="runtime-instance">
          <code>
            {r.extension}@{r.version} · {r.target} · {r.property} · {r.start}–
            {r.end}s
          </code>
          {r.missing &&
            (zh
              ? '扩展缺失，使用已保存采样'
              : 'Extension missing. Using saved samples')}
          {r.baked ? (
            zh ? (
              '已烘焙'
            ) : (
              'Baked'
            )
          ) : (
            <>
              <Button
                disabled={stale || !allowed(r.instanceId)}
                onClick={() =>
                  void submit(r.instanceId, {
                    action: r.enabled ? 'pause' : 'replay',
                  })
                }
              >
                {r.enabled ? (zh ? '暂停' : 'Pause') : zh ? '回放' : 'Replay'}
              </Button>
              {r.enabled && r.mode !== 'visual-only' && (
                <Button
                  disabled={stale || !allowed(r.instanceId)}
                  onClick={() => void submit(r.instanceId, {action: 'bake'})}
                >
                  {zh ? '烘焙' : 'Bake'}
                </Button>
              )}
            </>
          )}
          <Button
            disabled={stale || !allowed(r.instanceId)}
            onClick={() => void submit(r.instanceId, {action: 'remove'})}
          >
            {zh ? '移除' : 'Remove'}
          </Button>
        </section>
      ))}
    </details>
  )
}
