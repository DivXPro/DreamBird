import {
  findAnimationStrip,
  parseAnimationTracks,
  playableTracks,
  stripEndMs,
  type AnimationStrip,
  type AnimationTracks,
} from '../animationStrips/model'

function transitionStrip(strip: AnimationStrip): AnimationStrip {
  return {
    ...strip,
    rootMotion:
      !strip.rootMotion || strip.rootMotion.mode === 'original'
        ? {...strip.rootMotion, mode: 'apply', rotation: 'extract'}
        : strip.rootMotion,
  }
}

// Both the local sampler and the authority validate against their own document.
export function transitionInputs(
  document: AnimationTracks,
  options: Record<string, unknown>,
) {
  const {fromStripId, toStripId, phaseWindowMs = 350} = options
  if (typeof fromStripId !== 'string' || typeof toStripId !== 'string')
    throw new Error('Expected fromStripId and toStripId')
  const from = findAnimationStrip(document, fromStripId)
  const to = findAnimationStrip(document, toStripId)
  const tracks = playableTracks(document)
  if (
    !from ||
    !to ||
    from.strip.startMs >= to.strip.startMs ||
    [from, to].some(
      ({strip, track}) =>
        !tracks.includes(track) ||
        track.kind === 'object' ||
        track.blend === 'additive' ||
        (track.influence ?? 1) !== 1 ||
        (strip.influence ?? 1) !== 1 ||
        (strip.mask ?? 'full') !== 'full',
    )
  )
    throw new Error('Select two consecutive active full-body replace strips')
  const out = transitionStrip(from.strip)
  const incoming = transitionStrip(to.strip)
  delete incoming.rootAlignment
  const endMs = stripEndMs(out)
  const cycle = incoming.sourceOutMs - incoming.sourceInMs
  const overlap = endMs - incoming.startMs
  const blendMs =
    options.blendMs ??
    (overlap > 0
      ? overlap
      : Math.min(200, cycle / 3, (endMs - out.startMs) / 3))
  if (
    typeof blendMs !== 'number' ||
    !Number.isFinite(blendMs) ||
    blendMs <= 0 ||
    blendMs >= cycle ||
    endMs - blendMs <= out.startMs + (out.blendInMs ?? 0) ||
    typeof phaseWindowMs !== 'number' ||
    !Number.isFinite(phaseWindowMs) ||
    phaseWindowMs < 0
  )
    throw new Error('Invalid transition duration or phase search window')
  const startMs = endMs - blendMs
  if (
    tracks.some(
      (track) =>
        track.kind !== 'object' &&
        track.strips.some(
          (s) =>
            s !== from.strip &&
            s !== to.strip &&
            s.influence !== 0 &&
            s.startMs < Math.max(endMs, to.strip.startMs) &&
            stripEndMs(s) > startMs,
        ),
    )
  )
    throw new Error('Another strip intersects this transition')

  return {
    fromStripId,
    toStripId,
    from,
    to,
    tracks,
    out,
    incoming,
    cycle,
    blendMs,
    startMs,
    endMs,
    phaseWindowMs,
  }
}

export function applyTransition(
  document: AnimationTracks,
  plan: ReturnType<typeof transitionInputs>,
  phaseMs: number,
  offset: NonNullable<AnimationStrip['rootAlignment']>,
) {
  const {from, to, toStripId, tracks, cycle, startMs, blendMs} = plan
  if (
    !Number.isFinite(phaseMs) ||
    phaseMs < 0 ||
    phaseMs > (cycle - blendMs) / 2 + 1e-6 ||
    ![offset.x, offset.y, offset.z, offset.yaw].every(Number.isFinite) ||
    Math.abs(offset.yaw) > Math.PI
  )
    throw new Error('Invalid transition phase or offset')
  const out = {...plan.out}
  const incoming = {
    ...plan.incoming,
    startMs,
    sourceInMs: plan.incoming.sourceInMs + phaseMs,
    rootAlignment: offset,
  }
  // Only the upper layer fades, so the bind pose never leaks through.
  const split = from.track === to.track
  const incomingAbove =
    split || tracks.indexOf(from.track) < tracks.indexOf(to.track)
  out.blendOutMs = incomingAbove ? 0 : blendMs
  incoming.blendInMs = incomingAbove ? blendMs : 0
  const updated = document.tracks.map((track) => {
    if (track !== from.track && track !== to.track) return track
    const strips = track.strips
      .filter((s) => !split || s !== to.strip)
      .map((s) => (s === from.strip ? out : s === to.strip ? incoming : s))
      .sort((a, b) => a.startMs - b.startMs)
    return {...track, strips}
  })
  if (split) {
    let id = 'transition-' + toStripId
    while (updated.some((t) => t.id === id)) id += '-'
    updated.splice(document.tracks.indexOf(from.track) + 1, 0, {
      ...to.track,
      id,
      strips: [incoming],
    })
  }
  const raw = JSON.stringify({...document, version: 2, tracks: updated})
  if (parseAnimationTracks(raw).kind !== 'tracks')
    throw new Error('The alignment conflicts with other strips')

  return {
    raw,
    created: split
      ? updated[document.tracks.indexOf(from.track) + 1].id
      : undefined,
    incomingEndMs: stripEndMs(incoming),
  }
}
