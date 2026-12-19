import {
  mappingProject,
  useMappingVersion,
} from '../collaboration/mappingProject'
import {mappedClip} from '../collaboration/boneMapping'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {PendingPoseMarkers} from '../animationTools/PendingPoseMarkers'
import {bakeLabel} from '../animationTools/bakeLabel'
import {getWorkbenchSync, onChange, val} from '@dreamerbird/core'
import type {ISheetObject} from '@dreamerbird/core'
import {useVal} from '@dreamerbird/react'
import {
  getSequenceEditorView,
  registerAdditionalSequenceRows,
  registerSequenceEditorView,
  type AdditionalSequenceRow,
} from '../../runtime'
import {translate} from '@dreamerbird/workbench/i18n'
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {type Group, AnimationClip} from 'three'
import {
  ActionEditorInspector,
  ActionEditorTimeline,
  type ActionEditorProps,
} from '../actionEditor/ActionEditor'
import type {ActionEditorObjectValues} from '../actionEditor/keys'
import type {ActionEditorSession} from '../actionEditor/session'
import {useCancelUserEdit, useProjectUserEditing} from '../projectUserEditing'
import {AgentApiError} from '../agent/errors'
import {animationClipForModel} from '../assetLibrary/animationClipForModel'
import {createGLTFLoader} from '../assetLibrary/gltfLoader'
import {getLibrary} from '../assetLibrary/library'
import {rigIdOf} from '../assetLibrary/rig'
import {prefetchLibPoses, resolveLibPoseBones} from '../poseMode/poseLibResolve'
import {collectLibPoseIdsForProps} from '../poseMode/poseTrack'
import {
  getPoseSession,
  requestPoseCancel,
  requestPoseExit,
  usePoseSession,
} from '../poseMode/poseSession'
import {resolveControlSpec} from '../poseMode/controlSpec'
import {
  samplePropertyStrips,
  sampleObjectActions,
  toBonePose,
} from './actionSampling'
import {
  createStripActionSession,
  readActionStrip,
  registerActionSessionSource,
} from './actionSession'
import {
  type TrackPathWarning,
  AnimationStripHeader,
  AddAnimationTrackControl,
  transformMenu,
  AnimationStripToolbar,
  AnimationStripTrack,
} from './AnimationStripRow'
import {beginActionDraftPose} from './actionPose'
import {
  getAnimationStripSnapshot,
  registerAnimationStripExport,
} from './exportSession'
import type {AnimationStripSnapshot} from './exportSession'
import {
  findAnimationStrip,
  hasSkeletalStripLayer,
  bakedAt,
  bakedPosePrefix,
  inlineObjectActionId,
  objectChannelsFor,
  parseAnimationTracks,
  playableTracks,
  stripEndMs,
} from './model'
import type {AnimationStrip, AnimationTrack} from './model'
import {hasRootTravel} from './rootTravel'
import {applyAnimationStripFrame, createStripSampler} from './sampler'
import type {AnimationTracksObject} from './storage'
import {
  animationObjectAddressKey,
  registerAnimationStripActionOpener,
  selectAnimationStrip,
} from './stripSelection'
import {renderAnimationStripSidebar} from './AnimationStripSidebar'
import {
  evaluateCharacterPathAt,
  type CharacterPathEvaluation,
  getCharacterPathChannels,
  validateCharacterPathForExport,
} from '../characterPaths'
import {migratedPathTrack} from '../characterPaths/migration'
import {characterPathSequenceRows} from '../characterPaths/CharacterPathTrackRow'
import type {CharacterPathTrackObject} from '../characterPaths/storage'

import {parseCharacterPathTimeline} from '../characterPaths/timeline'
import {readFollowPathInfluence} from '../followPath'
import {analyzeFootContacts} from '../rootMotion/contacts'
import type {PlacementSource} from '../rootMotion/placementSample'
import {prepareFootPass, type FootPass} from '../rootMotion/feet'
import {registerRootMotionInfo} from '../rootMotion/registry'
import {evaluateRootMotion, type RootMotionFrame} from '../rootMotion/evaluate'
import {analyzeRootMotion} from '../rootMotion/analyze'
import {
  summarizeStrip,
  inspectFrame,
  hasStripTravel,
} from '../rootMotion/inspectFrame'
import {diagnosticCodesFor, type DiagnosticCode} from '../rootMotion/inspection'
import {playbackState, exportStrips} from '../rootMotion/playback'

type AnimationStripFrame = {
  properties?: ReturnType<typeof samplePropertyStrips>
  placement?: PlacementSource
  feet?: FootPass
  path?: CharacterPathEvaluation
  motion?: RootMotionFrame
  bakedPose?: boolean
  hasLayer: boolean
  sampleObject(): ActionEditorObjectValues | undefined
  apply(applyBase: () => void, applyOverlays?: () => void): boolean
}

const emptyFrame: AnimationStripFrame = {
  hasLayer: false,
  sampleObject: () => undefined,
  apply: () => false,
}

type ClipResource =
  | {status: 'loading'; promise: Promise<AnimationClip>}
  | {status: 'ready'; clip: AnimationClip; name: string}
  | {status: 'error'; error: unknown}

function DockedActionTimeline({
  placementKey,
  session,
  poseEditing,
}: Pick<ActionEditorProps, 'session' | 'poseEditing'> & {
  placementKey: string
}) {
  const pose = usePoseSession()
  return (
    <ActionEditorTimeline
      session={session}
      poseEditing={poseEditing}
      locked={pose?.key === placementKey && pose.target === 'draft'}
    />
  )
}

function DockedActionInspector({
  placementKey,
  ...props
}: ActionEditorProps & {placementKey: string}) {
  const pose = usePoseSession()
  return (
    <ActionEditorInspector
      {...props}
      viewportControls={
        pose?.key === placementKey && pose.target === 'draft'
          ? {record: () => requestPoseExit('save'), cancel: requestPoseCancel}
          : undefined
      }
    />
  )
}

export function useAnimationStrips(
  object: AnimationTracksObject | undefined,
  instance: Group,
  libraryEntryId: string | undefined,
  invalidate: () => void,
  placementKey: string,
  supportsPathOrientation: boolean,
  modelScale = 1,
  migratedTrack?: string,
) {
  const editing = useProjectUserEditing(object?.address?.projectId)
  const config = useVal(object?.props.animationTracks) ?? ''
  const [statuses, setStatuses] = useState<
    ReadonlyMap<string, ClipResource['status']>
  >(() => new Map())
  const [rig, setRig] = useState<string | null>(null)
  const sampler = useMemo(() => createStripSampler(instance), [instance])
  const mappingVersion = useMappingVersion(libraryEntryId)
  const resources = useMemo(
    () => new Map<string, ClipResource>(),
    [sampler, object, mappingVersion],
  )
  const state = useMemo(() => parseAnimationTracks(config), [config])
  const pathObject = object as ISheetObject<any> | undefined
  const animationId =
    (useVal(pathObject?.props.animation) as string | undefined) ?? ''
  const settings =
    (useVal(pathObject?.props.animationRootMotion) as string | undefined) ?? ''
  const influence = readFollowPathInfluence(
    useVal(pathObject?.props.characterPathInfluence) as number | undefined,
  )
  const playback = useMemo(() => {
    const entry = resources.get(animationId)
    return entry?.status === 'ready'
      ? playbackState(state, animationId, settings, entry.clip.duration)
      : state
  }, [state, statuses, resources, animationId, settings])
  useLayoutEffect(() => {
    if (!object) return
    return registerRootMotionInfo(
      object,
      (strip) => {
        const resource = resources.get(strip.assetId)
        if (resource?.status !== 'ready') return
        return summarizeStrip(
          instance,
          resource.clip,
          strip,
          modelScale * Math.abs((object.value as any).scale?.x ?? 1),
        )
      },
      (strip, timeMs) => {
        const latest = val(object.props.animationTracks)
        return inspectFrame(
          {
            object,
            objectId: 'model:' + placementKey,
            model: instance,
            resource: resources.get(strip.assetId),
            modelScale,
            supportsOrientation: supportsPathOrientation,
            migratedTrack,
            state: latest === config ? state : parseAnimationTracks(latest),
          },
          strip,
          timeMs,
        )
      },
    )
  }, [
    object,
    resources,
    statuses,
    instance,
    modelScale,
    migratedTrack,
    supportsPathOrientation,
    placementKey,
    state,
    config,
  ])
  const orient = useVal(pathObject?.props.characterPathOrient) as
    | boolean
    | undefined
  const modelOrient = useVal(pathObject?.props.characterPathModelOrient) as
    | boolean
    | undefined
  const rawPath = useVal(pathObject?.props.characterPathClips) as
    | string
    | undefined
  const pathClips = migratedTrack ?? rawPath
  const {position: pathBound, rotation: pathOrient} = getCharacterPathChannels(
    {
      characterPathOrient: orient,
      characterPathModelOrient: modelOrient,
      characterPathClips: pathClips,
    },
    supportsPathOrientation,
  )
  useEffect(() => {
    if (object) invalidate()
  }, [
    object,
    invalidate,
    pathClips,
    orient,
    modelOrient,
    supportsPathOrientation,
  ])
  const followsPlayhead = playback.kind !== 'legacy' || Boolean(pathClips)
  useEffect(() => {
    if (!object || !followsPlayhead) return
    invalidate()
    return onChange(object.sheet.sequence.pointer.position, () => invalidate())
  }, [object, followsPlayhead, invalidate])
  const previousSampler = useRef<typeof sampler | null>(null)
  const [editorError, setEditorError] = useState('')
  const editorRef = useRef<{
    strip: AnimationStrip
    session: ActionEditorSession
    enterPose?: () => void
  } | null>(null)
  const cancelEditor = useCallback(() => {
    editorRef.current?.session.exit()
    setEditorError('')
  }, [])
  useCancelUserEdit(editing, cancelEditor)

  const modelRig = useMemo(() => {
    const instanceRig = rigIdOf(instance)
    return async () => {
      if (instanceRig === 'static') return null
      if (libraryEntryId) {
        const entry = await getLibrary().getEntry(libraryEntryId)
        if (entry?.kind === 'model') return entry.rig
      }
      return instanceRig
    }
  }, [instance, libraryEntryId])

  useEffect(() => {
    let mounted = true
    setRig(null)
    void modelRig().then(
      (rigId) => {
        if (mounted) setRig(rigId)
      },
      () => {
        if (mounted && sampler.hasBones) setRig(rigIdOf(instance))
      },
    )
    return () => {
      mounted = false
    }
  }, [modelRig, sampler, instance])

  const stateForConfig = (latest: string) =>
    latest === config ? state : parseAnimationTracks(latest)
  const readState = () =>
    stateForConfig(object ? val(object.props.animationTracks) : '')

  const load = useMemo(() => {
    const report = () => {
      setStatuses(
        new Map([...resources].map(([id, entry]) => [id, entry.status])),
      )
      invalidate()
    }
    return (assetId: string): Promise<AnimationClip> => {
      const previous = resources.get(assetId)
      if (previous?.status === 'ready') return Promise.resolve(previous.clip)
      if (previous?.status === 'loading') return previous.promise
      if (previous?.status === 'error') return Promise.reject(previous.error)
      // Inline skeletal actions carry their complete pose as editable keys.
      // The empty clip supplies duration and bind-pose fallback to the editor.
      if (assetId.startsWith(bakedPosePrefix)) {
        const duration = Number(assetId.slice(bakedPosePrefix.length)) / 1000
        if (!Number.isFinite(duration) || duration <= 0)
          return Promise.reject(new Error('Invalid baked animation duration'))
        const clip = new AnimationClip(assetId, duration, [])
        resources.set(assetId, {status: 'ready', clip, name: bakeLabel()})
        report()
        return Promise.resolve(clip)
      }
      const library = getLibrary()
      let name = ''
      const promise = (async () => {
        const [entry, targetRig] = await Promise.all([
          library.getEntry(assetId),
          modelRig(),
        ])
        const mapped = libraryEntryId
          ? mappedClip(mappingProject(library), libraryEntryId, assetId)
          : undefined
        if (
          entry?.kind !== 'animation' ||
          targetRig === null ||
          (!mapped && entry.rig !== targetRig)
        ) {
          throw new Error('Animation asset is missing or incompatible')
        }
        const clip =
          mapped ??
          animationClipForModel(
            await createGLTFLoader().loadAsync(
              await library.getBlobUrl(entry.blobId),
            ),
            instance,
          )
        if (!clip) throw new Error('Animation asset contains no clip')
        name = entry.name
        sampler.prepare(clip)
        return clip
      })()
      resources.set(assetId, {status: 'loading', promise})
      report()
      void promise.then(
        (clip) => {
          const current = resources.get(assetId)
          if (current?.status !== 'loading' || current.promise !== promise)
            return
          resources.set(assetId, {status: 'ready', clip, name})
          report()
        },
        (error: unknown) => {
          const current = resources.get(assetId)
          if (current?.status !== 'loading' || current.promise !== promise)
            return
          resources.set(assetId, {status: 'error', error})
          report()
        },
      )
      return promise
    }
  }, [invalidate, instance, modelRig, resources, sampler, libraryEntryId])

  useLayoutEffect(() => {
    if (!object) return
    return registerActionSessionSource(object, {
      sampler,
      load,
      getClip: (assetId) => {
        const resource = resources.get(assetId)
        if (resource?.status === 'ready') return resource
      },
      isEditing: (stripId, sharedActionId) => {
        const current = editorRef.current?.strip
        return (
          current?.id === stripId ||
          (sharedActionId !== undefined &&
            current !== undefined &&
            readActionStrip(object, current.id)?.strip.actionId ===
              sharedActionId)
        )
      },
    })
  }, [object, load, resources, sampler])

  useEffect(() => () => sampler.dispose(), [sampler])
  useEffect(() => () => resources.clear(), [resources])
  useEffect(
    () => () => {
      const editor = editorRef.current
      editorRef.current = null
      editor?.session.exit()
    },
    [object],
  )
  useEffect(() => {
    const active = hasSkeletalStripLayer(playback)
    if (!active && previousSampler.current === sampler) {
      sampler.resetBase()
    }
    previousSampler.current = active ? sampler : null
  }, [playback, sampler])

  useEffect(() => {
    if (!object || state.kind !== 'tracks') return
    invalidate()
    const ids = new Set(
      state.document.tracks.flatMap((track) =>
        track.kind === 'object'
          ? []
          : track.strips.map((strip) => strip.assetId),
      ),
    )
    for (const assetId of ids) void load(assetId).catch(() => {})
    const unsubscribe = getLibrary().subscribe(() => {
      for (const assetId of ids) {
        resources.delete(assetId)
        void load(assetId).catch(() => {})
      }
    })
    return unsubscribe
  }, [object, state, invalidate, load, resources])

  function openAction(strip: AnimationStrip) {
    if (!object || editorRef.current || getPoseSession()) return
    const editor = sharedUiEditing(object)
    if (
      editor
        ? !strip.actionId || !editor.ready() || !editor.accepts('action_key')
        : editing.readOnly
    )
      return
    const shared = editor && {editor, base: editor.revision()}
    const canApply = shared
      ? () =>
          shared.editor.ready() &&
          shared.editor.revision() === shared.base &&
          shared.editor.accepts('action_key')
      : editing.guard()
    const sequence = object.sheet.sequence
    if (getSequenceEditorView(sequence)) return
    const found = readActionStrip(object, strip.id)
    if (!found) return
    const isObject = found.track.kind === 'object'
    const resource = isObject ? undefined : resources.get(found.strip.assetId)
    const ready = resource?.status === 'ready' ? resource : undefined
    if (!isObject && !ready) {
      setEditorError(
        translate(
          resource?.status === 'error'
            ? 'pg.strips.assetError'
            : 'pg.strips.loading',
        ),
      )
      return
    }
    setEditorError('')
    const poseEditing = Boolean(ready && resolveControlSpec(instance))
    const session = createStripActionSession({
      object,
      found,
      skeletalSource: ready && {...ready, sampler},
      shared,
      live: shared
        ? undefined
        : {
            history: (direction) => {
              if (canApply()) getWorkbenchSync()?.[direction]()
            },
          },
      canApply,
      onClose: () => {
        const pose = getPoseSession()
        if (pose?.key === placementKey && pose.target === 'draft')
          requestPoseCancel()
        sequence.position = session.getSnapshot().entry.sceneTimeMs / 1000
        if (editorRef.current?.session === session && !editing.readOnly) {
          const current = readState()
          if (
            current.kind === 'tracks' &&
            findAnimationStrip(current.document, strip.id)
          ) {
            const studio = getWorkbenchSync()
            if (studio && !studio.selection.includes(object))
              studio.setSelection([object])
            selectAnimationStrip(object.address, strip.id)
          }
        }
        editorRef.current = null
        unsubscribe?.()
        closeView?.()
        invalidate()
      },
    })
    const enterPose = poseEditing
      ? () => {
          if (!canApply() || session.getSnapshot().submitting) return
          beginActionDraftPose(
            placementKey,
            session,
            sampler,
            invalidate,
            shared ? canApply : undefined,
          )
        }
      : undefined
    const unsubscribe = session.subscribe(invalidate)
    const closeView = registerSequenceEditorView(sequence, {
      timeline: (
        <DockedActionTimeline
          session={session}
          placementKey={placementKey}
          poseEditing={poseEditing}
        />
      ),
      sidebar: (
        <DockedActionInspector
          session={session}
          placementKey={placementKey}
          onRequestBoneGizmo={enterPose}
        />
      ),
    })
    if (!closeView) {
      session.exit()
      return
    }
    sequence.pause()
    editorRef.current = {strip: found.strip, session, enterPose}
    invalidate()
  }

  const openActionRef = useRef(openAction)
  openActionRef.current = openAction
  useEffect(() => {
    if (!object) return
    return registerAnimationStripActionOpener(
      animationObjectAddressKey(object.address),
      (strip) => openActionRef.current(strip),
    )
  }, [object])

  // Binding validation stops at the first problem. The timeline needs every
  // affected track, including later strips on the same track.
  function* trackPathWarnings(
    track: AnimationTrack,
    orient: boolean,
    binding = false,
  ): Generator<TrackPathWarning> {
    const timeline = parseCharacterPathTimeline(pathClips)
    const paths = timeline.kind === 'clips' ? timeline.document.clips : []
    for (const strip of track.strips) {
      if (strip.influence === 0) continue
      const overlaps =
        binding ||
        (pathBound &&
          influence > 0 &&
          (paths[0]?.startMs ?? 0) < stripEndMs(strip))
      const settings = strip.rootMotion
      const corrects =
        settings &&
        settings.mode !== 'original' &&
        settings.horizontal !== 'preserve'
      if (!overlaps && (!settings || settings.mode === 'original')) continue
      if (binding && corrects) continue
      if (track.kind === 'object') {
        const channels = objectChannelsFor(strip)
        if (
          channels.includes('position') ||
          (orient && channels.includes('quaternion'))
        ) {
          yield {
            key: 'pg.strips.pathObjectConflict',
            stripId: strip.id,
            vars: {
              start: (strip.startMs / 1000).toFixed(2),
              end: (stripEndMs(strip) / 1000).toFixed(2),
            },
          }
        }
        continue
      }
      const resource = resources.get(strip.assetId)
      const clip = resource?.status === 'ready' ? resource.clip : undefined
      const analysis = clip && analyzeRootMotion(instance, clip, strip)
      const hasTravel =
        overlaps &&
        !!clip &&
        (!corrects || !analysis) &&
        hasStripTravel(instance, clip, strip, analysis)
      const vars = {name: clip?.name || strip.assetId}
      if (binding) {
        if (!clip) yield {stripId: strip.id, key: 'pg.strips.pathCheckSource'}
        else if (hasTravel)
          yield {stripId: strip.id, key: 'pg.strips.pathRootConflict', vars}
        continue
      }
      const feet = settings?.footPlacement
      const hasLegs = !!(
        feet &&
        feet.mode !== 'off' &&
        clip &&
        analyzeFootContacts(instance, clip, strip)
      )
      const values = object?.value as Record<string, any> | undefined
      const scale = modelScale * Math.abs(values?.scale?.x ?? 1)
      // A path holds its last point until the next clip begins.
      const samples =
        overlaps && object && analysis && corrects
          ? paths
              .filter(
                (entry, index) =>
                  entry.startMs < stripEndMs(strip) &&
                  (paths[index + 1]?.startMs ?? Infinity) > strip.startMs,
              )
              .map((entry) =>
                evaluateCharacterPathAt(
                  object.sheet,
                  {...values, characterPathClips: pathClips},
                  Math.max(strip.startMs, entry.startMs),
                  undefined,
                  supportsPathOrientation,
                ),
              )
          : []
      const codes = new Set<DiagnosticCode>()
      for (const path of samples.length ? samples : [undefined]) {
        for (const code of diagnosticCodesFor({
          strip,
          status: resource?.status ?? 'loading',
          analysis,
          path,
          scale,
          hasTravel,
          hasLegs,
          overlaps,
          hasPath: pathBound,
        }))
          codes.add(code)
      }
      for (const code of codes) {
        if (code === 'LOADING' && !overlaps) continue
        const key: TrackPathWarning['key'] =
          code === 'PATH_CONFLICT'
            ? 'pg.strips.pathRootConflict'
            : code === 'SPEED_MISMATCH'
              ? 'pg.rootMotion.speedMismatch'
              : code === 'ROOT_UNRESOLVED'
                ? 'pg.rootMotion.unresolved'
                : code === 'LOADING'
                  ? 'pg.strips.pathCheckSource'
                  : `pg.rootMotion.diagnostic.${code}`
        yield {key, vars, stripId: strip.id}
      }
    }
  }

  const readPathConflict = (
    orient: boolean,
    legacyClip?: AnimationClip | null,
  ): string | undefined => {
    const latest = readState()
    if (latest.kind === 'invalid') return translate('pg.strips.unreadable')
    const tracks =
      latest.kind === 'tracks' ? playableTracks(latest.document) : []
    for (const track of tracks) {
      for (const {key, vars} of trackPathWarnings(track, orient, true)) {
        return translate(key, vars)
      }
    }
    if (
      !hasSkeletalStripLayer(latest) &&
      legacyClip &&
      hasRootTravel(instance, legacyClip)
    ) {
      return translate('pg.strips.pathRootConflict', {
        name: legacyClip.name,
      })
    }
    return undefined
  }

  useEffect(() => {
    if (!object) return
    return registerAdditionalSequenceRows(object, () => {
      const latest = parseAnimationTracks(val(object.props.animationTracks))
      const actor = object as ISheetObject<any>
      const rows: AdditionalSequenceRow[] = [
        ...characterPathSequenceRows(
          actor as CharacterPathTrackObject,
          supportsPathOrientation,
        ),
        {
          id: 'animation-track-tools',
          countsAsTrack: latest.kind === 'invalid',
          isHeaderVisible: () =>
            latest.kind === 'invalid' || Boolean(editorError),
          propertyActions: (path) => transformMenu(object, path),
          renderToolbar: () => (
            <AddAnimationTrackControl
              key={animationObjectAddressKey(object.address)}
              object={object}
              rig={rig}
              targetModelId={libraryEntryId}
              canAddBone={rig !== null}
              canAddPath
              supportsOrientation={supportsPathOrientation}
            />
          ),
          renderObjectOverlay: (layout) =>
            rig && <PendingPoseMarkers object={actor} layout={layout} />,
          renderObjectHeader: (header) => (
            <AddAnimationTrackControl
              header={header}
              rig={rig}
              targetModelId={libraryEntryId}
              object={object}
              canAddBone={rig !== null}
              canAddPath
              supportsOrientation={supportsPathOrientation}
            />
          ),
          renderSidebar: () => renderAnimationStripSidebar(object, latest),
          renderHeader: () => (
            <AnimationStripToolbar object={object} status={editorError} />
          ),
          renderTrack: () =>
            editorError ? <span role="alert">{editorError}</span> : null,
        },
      ]
      if (latest.kind !== 'tracks') return rows
      const enabled = new Set(playableTracks(latest.document))
      for (const track of latest.document.tracks) {
        // Check motion once per row resolution, not on every header render.
        const pathWarnings = enabled.has(track)
          ? [...trackPathWarnings(track, pathOrient)]
          : []
        rows.push({
          id: track.id,
          renderHeader: () => (
            <AnimationStripHeader
              object={object}
              rig={rig}
              targetModelId={libraryEntryId}
              trackId={track.id}
              trackKind={track.kind}
              pathWarnings={pathWarnings}
            />
          ),
          renderTrack: (layout) => (
            <AnimationStripTrack
              object={object}
              layout={layout}
              statuses={statuses}
              trackId={track.id}
              trackKind={track.kind}
              onEditAction={openAction}
            />
          ),
        })
      }
      return rows
    })
  }, [
    object,
    rig,
    libraryEntryId,
    statuses,
    editorError,
    editing,
    state,
    instance,
    pathBound,
    pathClips,
    influence,
    modelScale,
    pathOrient,
    supportsPathOrientation,
  ])

  useEffect(() => {
    if (!object) return
    return registerAnimationStripExport(
      object,
      async (startMs, endMs, signal) => {
        let snapshotState = parseAnimationTracks(
          val(object.props.animationTracks),
        )
        const clips = new Map<string, AnimationClip>()
        const fail = (
          message: string,
          assetId?: string,
          stripId?: string,
          details?: Record<string, unknown>,
        ) =>
          new AgentApiError(
            'RESOURCE_LOAD_FAILED',
            `${object.address.objectKey}${
              stripId ? ' / ' + stripId : ''
            }: ${message}`,
            {
              details: {
                objectKey: object.address.objectKey,
                assetId,
                stripId,
                ...details,
              },
            },
          )
        if (snapshotState.kind === 'invalid')
          throw fail('Unreadable animation tracks')
        const values = object.value as Record<string, any>
        const characterPathClips =
          migratedPathTrack(object) ?? values.characterPathClips ?? ''
        if (
          values.animation &&
          values.animationRootMotion &&
          !hasSkeletalStripLayer(snapshotState)
        ) {
          try {
            const clip = await load(values.animation)
            snapshotState = playbackState(
              snapshotState,
              values.animation,
              values.animationRootMotion,
              clip.duration,
            )
          } catch {
            throw fail(
              `Animation asset unavailable: ${values.animation}`,
              values.animation,
              'implicit-action',
            )
          }
        }
        let pathStartMs = startMs
        const snapshot: AnimationStripSnapshot = {
          state: snapshotState,
          clips,
          characterPathClips,
          validatePaths(fromMs) {
            const pathError = validateCharacterPathForExport(
              object.sheet,
              {...values, characterPathClips},
              {startMs: Math.min(fromMs, pathStartMs), endMs},
            )
            if (pathError)
              throw fail(
                pathError.message,
                pathError.pathId,
                pathError.clipId,
                pathError,
              )
          },
        }
        const needed = exportStrips(snapshotState, startMs, endMs).filter(
          (strip) => strip.assetId !== inlineObjectActionId,
        )
        const assets = new Map<string, AnimationStrip[]>()
        for (const strip of needed) {
          const strips = assets.get(strip.assetId) ?? []
          strips.push(strip)
          assets.set(strip.assetId, strips)
        }
        const poseIds = collectLibPoseIdsForProps(object, [
          'pose',
          'defaultPose',
          'gestureL',
          'gestureR',
        ])
        await Promise.all([
          ...[...assets].map(async ([assetId, strips]) => {
            let clip: AnimationClip
            try {
              clip = await load(assetId)
            } catch {
              throw fail(
                `Animation asset unavailable: ${assetId}`,
                assetId,
                strips[0]!.id,
              )
            }
            const invalid = strips.find(
              (strip) => strip.sourceOutMs > clip.duration * 1000 + 0.001,
            )
            if (invalid)
              throw fail(
                `Animation source range exceeds clip duration: ${assetId}`,
                assetId,
                invalid.id,
              )
            if (!signal.aborted) clips.set(assetId, clip)
          }),
          prefetchLibPoses(poseIds, invalidate).then(() => {
            if (signal.aborted) return
            for (const id of poseIds) {
              if (!resolveLibPoseBones(id))
                throw fail(`Pose asset unavailable: ${id}`, id)
            }
          }),
        ])
        if (signal.aborted) return snapshot
        for (const strip of needed) {
          const settings = strip.rootMotion
          const clip = clips.get(strip.assetId)
          if (!clip || !settings || settings.mode === 'original') continue
          const completed = stripEndMs(strip) <= startMs
          const timeMs = completed
            ? strip.startMs
            : Math.max(startMs, strip.startMs)
          const inspection = inspectFrame(
            {
              object,
              objectId: 'model:' + placementKey,
              model: instance,
              modelScale,
              supportsOrientation: supportsPathOrientation,
              migratedTrack: characterPathClips,
              state: snapshotState,
              resource: {status: 'ready', clip},
            },
            strip,
            timeMs,
          )
          for (const warning of inspection.diagnostics) {
            if (warning.severity === 'warning')
              (snapshot.warnings ??= []).push(warning)
          }
          if (completed) continue

          // A synchronized gait accumulates path travel from strip start.
          // Missing roots and zero strides use the manual preview fallback.
          const sync = settings.synchronization
          const analysis = inspection.analysis
          if (
            (sync === 'speed' || sync === 'distance') &&
            analysis &&
            analysis.distance > 0 &&
            analysis.speed > 0
          )
            pathStartMs = Math.min(pathStartMs, strip.startMs)

          const feet = settings.footPlacement
          const contacts = analysis?.footPlacement
          if (
            feet?.mode !== 'lock' ||
            feet.strength === 0 ||
            !contacts ||
            !(contacts.leftContacts || contacts.rightContacts)
          )
            continue
          pathStartMs = Math.min(pathStartMs, strip.startMs)
          if (feet.surface === 'scene' && feet.lockSpace === 'surface')
            snapshot.supportStartMs = Math.min(
              snapshot.supportStartMs ?? startMs,
              strip.startMs,
            )
        }
        return snapshot
      },
    )
  }, [
    object,
    load,
    invalidate,
    instance,
    placementKey,
    modelScale,
    supportsPathOrientation,
  ])

  return {
    state,
    load,
    hasBones: sampler.hasBones,
    readyForBake() {
      if (!object) return false
      const latest = val(object.props.animationTracks)
      const current = latest === config ? playback : stateForConfig(latest)
      if (
        current.kind === 'tracks' &&
        playableTracks(current.document).some(
          (track) =>
            track.kind !== 'object' &&
            track.strips.some(
              (strip) => resources.get(strip.assetId)?.status !== 'ready',
            ),
        )
      )
        return false
      const ids = collectLibPoseIdsForProps(object, [
        'pose',
        'defaultPose',
        'gestureL',
        'gestureR',
      ])
      return [...ids].every((id) => !!resolveLibPoseBones(id))
    },
    pathConflict: readPathConflict,
    enterActionPose() {
      const editor = editorRef.current
      if (!editor?.session.boneNames.length) return false
      // Even a stale skeletal draft owns this double click. Never fall
      // through to editing the scene pose at a different time.
      editor.enterPose?.()
      return true
    },
    frameAt(
      timeMs: number,
      exporting: boolean,
      latestConfig: string,
      hasTransformKeys = false,
    ): AnimationStripFrame {
      const snapshot =
        exporting && object ? getAnimationStripSnapshot(object) : undefined
      const frameState =
        snapshot?.state ??
        (latestConfig === config ? playback : stateForConfig(latestConfig))
      const values = object?.value as Record<string, any> | undefined
      const baked = bakedAt(frameState, timeMs)
      const raw =
        snapshot?.characterPathClips ??
        migratedTrack ??
        values?.characterPathClips
      const path =
        object &&
        !baked.object &&
        raw &&
        readFollowPathInfluence(values?.characterPathInfluence) > 0
          ? evaluateCharacterPathAt(
              object.sheet,
              {...values, characterPathClips: raw},
              timeMs,
              undefined,
              supportsPathOrientation,
            )
          : undefined
      const clipFor = (id: string) => {
        if (snapshot) return snapshot.clips.get(id)
        const resource = resources.get(id)
        return resource?.status === 'ready' ? resource.clip : undefined
      }
      const editor = exporting ? undefined : editorRef.current?.session
      const legacy =
        frameState.kind === 'legacy' && !editor?.objectChannels.length
      // Static supports already have the correct matrix at every touchdown.
      if (legacy && !hasTransformKeys && !raw) return emptyFrame
      const placement: PlacementSource = {
        model: instance,
        object,
        values:
          values && values.characterPathClips === raw
            ? values
            : {...values, characterPathClips: raw},
        supportsOrientation: supportsPathOrientation,
        modelScale,
        state: frameState,
        clipFor,
      }
      if (legacy) return {...emptyFrame, path, placement}
      const properties = samplePropertyStrips(
        frameState,
        timeMs,
        object,
        values ?? {},
      )
      const hasLayer = hasSkeletalStripLayer(frameState)
      const motion =
        !baked.object && frameState.kind === 'tracks'
          ? evaluateRootMotion(
              instance,
              frameState.document,
              clipFor,
              timeMs,
              path,
              modelScale * Math.abs(properties.values.scale?.x ?? 1),
            )
          : undefined
      return {
        properties,
        path,
        motion,
        bakedPose: baked.pose,
        placement,
        feet:
          !baked.pose &&
          motion?.footOwner?.rootMotion?.footPlacement &&
          frameState.kind === 'tracks' &&
          !editor
            ? prepareFootPass({...placement, motion, timeMs, path, exporting})
            : undefined,
        hasLayer,
        sampleObject() {
          if (!editor?.objectChannels.length) {
            return sampleObjectActions(
              frameState,
              timeMs,
              object,
              properties.values,
            )
          }
          const values = editor.getSnapshot().values.object
          return {
            position: editor.objectChannels.includes('position')
              ? values.position
              : undefined,
            quaternion: editor.objectChannels.includes('quaternion')
              ? values.quaternion
              : undefined,
            scale: editor.objectChannels.includes('scale')
              ? values.scale
              : undefined,
          }
        },
        apply(applyBase: () => void, applyOverlays?: () => void) {
          if (!hasLayer) return false
          applyAnimationStripFrame(
            sampler,
            frameState,
            clipFor,
            timeMs,
            applyBase,
            applyOverlays,
            motion,
          )
          return true
        },
      }
    },
    previewBones() {
      const action = editorRef.current?.session
      if (!action?.boneNames.length) return false
      const current = action.getSnapshot()
      const pose = toBonePose(current.values.bones)
      const strip = editorRef.current?.strip
      if (strip?.rootMotion && strip.rootMotion.mode !== 'original') {
        const resource = resources.get(strip.assetId)
        if (resource?.status === 'ready') {
          const analysis = analyzeRootMotion(instance, resource.clip, strip)
          const bone = analysis && pose.get(analysis.boneName)
          if (bone)
            analysis?.correct(
              bone.position,
              bone.quaternion,
              current.localTimeMs,
            )
        }
      }
      sampler.applyPose(pose)
      return true
    },
    hasLayer() {
      return hasSkeletalStripLayer(playback)
    },
  }
}
