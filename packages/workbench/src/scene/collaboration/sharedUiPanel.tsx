import React, {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import {Vector3} from 'three'
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  Eye,
  EyeSlash,
  LockSimple,
  Robot,
  SignOut,
  TreeStructure,
  User,
  Users,
} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/workbench/i18n'
import {getGizmoTargets} from '../PlacementManager'
import {Button} from '../ui/controls'
import {SharedStructure} from './SharedStructure'
import type {SharedWorkbench} from './sharedUi'

type Props = {shared: SharedWorkbench; onLeave?: () => void}

function color(session: string) {
  let index = 0
  for (const c of session) index = (index * 31 + c.charCodeAt(0)) % 359
  return 'hsl(' + index + ' 72% 66%)'
}

export function SharedMarkers({shared}: Props) {
  const canvas = useThree((state) => state.gl.domElement)
  const camera = useThree((state) => state.camera)
  const invalidate = useThree((state) => state.invalidate)
  const state = useSyncExternalStore(shared.subscribe, shared.view)
  const nodes = useRef<HTMLElement[]>([])
  useLayoutEffect(() => {
    const read = () => {
      const rect = canvas.getBoundingClientRect()
      const objects = new Map(
        getGizmoTargets().flatMap(([obj, node]) =>
          obj.address.projectId ===
            shared.studio.sceneProps.project.address.projectId &&
          obj.address.sheetId === 'Scene'
            ? [[String(obj.address.objectKey), node] as const]
            : [],
        ),
      )
      return shared.view().targets.flatMap(({key, uid}) => {
        const node = objects.get(key)
        if (!node?.visible || !node.parent) return []
        const p = node.getWorldPosition(new Vector3()).project(camera)
        if (p.z < -1 || p.z > 1) return []
        return [
          {
            key,
            uid,
            x: rect.left + ((1 + p.x) * rect.width) / 2,
            y: rect.top + ((1 - p.y) * rect.height) / 2,
            position: node.position.toArray(),
          },
        ]
      })
    }
    return shared.setViewport(read)
  }, [canvas, camera, shared])
  useLayoutEffect(() => {
    const root = canvas.closest('.cs-editor')
    nodes.current = Array.from(
      root?.querySelectorAll<HTMLElement>('[data-shared-selection]') ?? [],
    )
    invalidate()
  }, [canvas, state, invalidate])
  useFrame(() => {
    if (!nodes.current.length) return
    const points = new Map(shared.viewport().map((point) => [point.uid, point]))
    const rect = canvas.getBoundingClientRect()
    for (const element of nodes.current) {
      const p = points.get(element.dataset.sharedSelection!)
      element.hidden =
        !p ||
        p.x < rect.left ||
        p.x > rect.right ||
        p.y < rect.top ||
        p.y > rect.bottom
      if (p)
        element.style.transform =
          'translate(' +
          (p.x - rect.left) +
          'px,' +
          (p.y - rect.top) +
          'px) translate(-50%,-150%)'
    }
  })
  return null
}

function peerList({status, targets}: ReturnType<SharedWorkbench['view']>) {
  const labels = new Map(targets.map(({uid, key}) => [uid, key]))
  return (status?.peers ?? []).map((peer) => {
    const reserved = status!.leases
      .filter((lease) => lease.session === peer.session)
      .flatMap((lease) => lease.targets ?? [])
    const locked = new Set(reserved)
    const selection = new Set([...peer.selection, ...locked])
    const resources = Array.from(selection, (uid) => labels.get(uid) ?? uid)
    return {...peer, locked, selection, resources}
  })
}

export function SharedLabels({shared}: Props) {
  const t = useT()
  const view = useSyncExternalStore(shared.subscribe, shared.view)
  const {status, visible, targets} = view
  const peers = peerList(view)
  return (
    <>
      {visible &&
        targets.map((target) => {
          const people = peers.filter(
            (p) => p.session !== status?.self && p.selection.has(target.uid),
          )
          if (!people.length) return null
          return (
            <div
              key={target.uid}
              className="cs-shared-label"
              data-shared-selection={target.uid}
              hidden
            >
              {people.map((p) => (
                <span key={p.session} style={{borderColor: color(p.session)}}>
                  {p.locked.has(target.uid) && (
                    <LockSimple size={12} aria-label={t('shared.occupied')} />
                  )}
                  {p.id}
                </span>
              ))}
            </div>
          )
        })}
    </>
  )
}

function draftMessage(code: string, reason: unknown) {
  if (code === 'OFFLINE') return 'shared.offline'
  if (
    code === 'INVALID' &&
    (reason === 'modelUnavailable' ||
      reason === 'modelDamaged' ||
      reason === 'objectNameConflict' ||
      reason === 'resourceConflict')
  )
    return 'shared.' + reason
  return 'shared.' + code
}

function panelStatus(view: ReturnType<SharedWorkbench['view']>) {
  const error = view.error?.code ?? view.issue
  if (view.pending) return 'pending'
  if (error === 'DENIED' || error === 'DISABLED') return error
  if (!view.online) return 'offline'
  if (view.issue || error) return view.issue ?? error
  if (view.lease) return 'editing'
  if (view.editing) return 'acquiring'
  if (view.status?.canEdit === false) return 'readOnly'
  return 'online'
}

export function SharedPanel({shared, onLeave}: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [structureOpen, setStructureOpen] = useState(false)
  const view = useSyncExternalStore(shared.subscribe, shared.view)
  const {status, visible, revision, drafts} = view
  const peers = peerList(view)
  const code = panelStatus(view)
  const disabled =
    !view.online || view.editing || !!view.pending || !!view.lease
  const alert = !!(view.pending || view.issue || view.error || !view.online)
  const canEdit = shared.canEdit()
  return (
    <>
      <div
        className="cs-shared"
        data-shared-status={code}
        data-revision={revision}
        data-warning={alert}
      >
        <div className="cs-shared-tools">
          <Button
            aria-expanded={open}
            title={t('shared.peers')}
            aria-label={t('shared.peers')}
            onClick={() => setOpen(!open)}
          >
            <Users size={16} />
            {peers.length}
            <span role="status">
              {t('shared.' + (code === 'OFFLINE' ? 'offline' : code))}
            </span>
          </Button>
          <Button
            title={t('shared.visibility')}
            aria-label={t('shared.visibility')}
            aria-pressed={visible}
            onClick={shared.toggle}
          >
            {visible ? <Eye size={16} /> : <EyeSlash size={16} />}
          </Button>
          <Button
            aria-expanded={structureOpen}
            title={t('shared.structure')}
            aria-label={t('shared.structure')}
            data-testid="shared-structure-toggle"
            onClick={() => setStructureOpen(!structureOpen)}
          >
            <TreeStructure size={16} />
          </Button>
          <Button
            title={t('shared.undo')}
            aria-label={t('shared.undo')}
            disabled={disabled || !canEdit}
            onClick={() => shared.history(false)}
          >
            <ArrowCounterClockwise size={16} />
          </Button>
          <Button
            title={t('shared.redo')}
            aria-label={t('shared.redo')}
            disabled={disabled || !canEdit}
            onClick={() => shared.history(true)}
          >
            <ArrowClockwise size={16} />
          </Button>
          {view.receipt?.reversible === false && !alert && (
            <span data-history-boundary="" role="note">
              {t('shared.BOUNDARY')}
            </span>
          )}
          {alert && (
            <Button
              disabled={view.editing}
              data-shared-action="recover"
              onClick={() => void shared.recover()}
            >
              {t(view.pending ? 'shared.confirmPending' : 'shared.retry')}
            </Button>
          )}
          {drafts.length > 0 && !open && (
            <Button data-shared-action="draft" onClick={() => setOpen(true)}>
              {t('shared.draft')}
            </Button>
          )}
          {onLeave && (
            <Button
              title={t('shared.leave')}
              aria-label={t('shared.leave')}
              data-shared-action="leave"
              disabled={
                view.editing ||
                !!view.pending ||
                !!view.lease ||
                drafts.length > 0
              }
              onClick={onLeave}
            >
              <SignOut size={16} />
            </Button>
          )}
        </div>
        {structureOpen && (
          <SharedStructure shared={shared} view={view} disabled={disabled} />
        )}
        {open && (
          <div className="cs-shared-details">
            {peers.map((peer) => {
              const resource = peer.resources.join(', ')
              const action = ['position', 'rotate', 'scale'].includes(
                peer.action,
              )
                ? t('shared.' + peer.action)
                : peer.action
              return (
                <div
                  key={peer.session}
                  data-shared-peer={peer.session}
                  style={{borderColor: color(peer.session)}}
                >
                  {peer.type === 'agent' ? (
                    <Robot size={15} />
                  ) : (
                    <User size={15} />
                  )}
                  <strong>
                    {peer.id}
                    {peer.session === status?.self && ' · ' + t('shared.you')}
                  </strong>
                  {peer.locked.size > 0 && (
                    <LockSimple size={13} aria-label={t('shared.occupied')} />
                  )}
                  <span>
                    {[action, resource].filter(Boolean).join(' · ') ||
                      t('shared.online')}
                  </span>
                </div>
              )
            })}
            {view.pending &&
              !drafts.some(({requestId}) => requestId === view.pending) && (
                <section>
                  <strong>{t('shared.pending')}</strong>
                  <code>{view.pending}</code>
                </section>
              )}
            {drafts.map((draft) => (
              <section key={draft.id}>
                <strong>
                  {t('shared.draft')} · r{draft.base}
                  {draft.code &&
                    !draft.requestId &&
                    ' · ' + t(draftMessage(draft.code, draft.reason))}
                </strong>
                {draft.requestId && <code>{draft.requestId}</code>}
                {draft.edits.map((e) => (
                  <code key={e.uid}>
                    {view.targets.find((target) => target.uid === e.uid)?.key ??
                      e.uid}{' '}
                    · {e.source}
                  </code>
                ))}
                {!view.pending && (
                  <div className="cs-shared-draft-actions">
                    <Button
                      data-shared-action="retry-draft"
                      disabled={
                        disabled || !canEdit || draft.code === 'CONFLICT'
                      }
                      onClick={() => void shared.retryDraft(draft.id)}
                    >
                      {t('shared.retryDraft')}
                    </Button>
                    <Button
                      disabled={view.editing}
                      data-shared-action="discard-draft"
                      onClick={() => shared.discardDraft(draft.id)}
                    >
                      {t('shared.discardDraft')}
                    </Button>
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
