import {applyTransition, transitionInputs} from './transitionStructure'
import {Quaternion, Vector3} from 'three'
import type {AnimationClip, Object3D} from 'three'
import {sampleActionEditorChannels} from '../actionEditor/keys'
import type {BonePose} from '../animationStrips/composer'
import {
  editableActionFor,
  sourceTimeAt,
  stripEndMs,
  type AnimationStrip,
  type AnimationTracks,
} from '../animationStrips/model'
import {createStripSampler} from '../animationStrips/sampler'
import {analyzeRootMotion, parentMatrix} from '../rootMotion/analyze'
import {analyzeFootContacts, type FootContacts} from '../rootMotion/contacts'

const up = new Vector3(0, 1, 0)
const supports = (feet: FootContacts | undefined, ms: number) =>
  (['left', 'right'] as const).filter(
    (side) =>
      feet?.[side].contacts.some((c) => c.startMs <= ms && ms <= c.endMs),
  )

function poseDistance(a: BonePose, b: BonePose, root: string) {
  let sum = 0,
    count = 0
  for (const [name, pose] of a) {
    const other = b.get(name)
    if (name === root || !pose.quaternion || !other?.quaternion) continue
    sum += pose.quaternion.angleTo(other.quaternion) ** 2
    count++
  }
  return sum / Math.max(1, count)
}

/** Compute against detached bone samples. No mutation of the rig, clips or document. */
export function planTransition(
  model: Object3D,
  document: AnimationTracks,
  clipFor: (assetId: string) => AnimationClip | undefined,
  options: Record<string, unknown>,
) {
  const plan = transitionInputs(document, options)
  const {
    fromStripId,
    toStripId,
    out,
    cycle,
    blendMs,
    startMs,
    endMs,
    phaseWindowMs,
  } = plan
  const incoming = {...plan.incoming}
  const a = clipFor(out.assetId),
    b = clipFor(incoming.assetId)
  if (!a || !b) throw new Error('Animation clips are not ready')
  const outgoingRoot = analyzeRootMotion(model, a, out)
  if (!outgoingRoot) throw new Error('Cannot resolve outgoing root bone')
  const root = outgoingRoot.boneName
  const sourceMs = sourceTimeAt(out, startMs)
  const feetA = analyzeFootContacts(model, a, out)
  const feetB = analyzeFootContacts(model, b, incoming)
  const planted = supports(feetA, sourceMs)
  const sampler = createStripSampler(model)
  function sample(clip: AnimationClip, strip: AnimationStrip, ms: number) {
    const pose = new Map(sampler.sample(clip, ms / 1000))
    const action = editableActionFor(document, strip)
    if (action) {
      const bones = sampleActionEditorChannels(action.channels, ms).bones
      for (const [name, bone] of Object.entries(bones)) {
        if (bone)
          pose.set(name, {
            position: new Vector3().copy(bone.position),
            quaternion: new Quaternion().copy(bone.quaternion),
          })
      }
    }
    return pose
  }
  try {
    const previous = sample(a, out, sourceMs)
    const window = Math.min(phaseWindowMs, (cycle - blendMs) / 2)
    const steps = Math.min(120, Math.ceil((window * 60) / 1000))
    let cost = Infinity,
      phaseMs = 0
    // Prefer the same supporting leg, then minimize rotation differences.
    // Equal scores keep the earliest candidate and preserve source duration.
    for (let i = 0; i <= steps; i++) {
      const offset = (i * window) / Math.max(1, steps)
      const ms = incoming.sourceInMs + offset
      const support = supports(feetB, ms)
      const mismatch =
        feetA && feetB
          ? planted.filter((side) => !support.includes(side)).length +
            support.filter((side) => !planted.includes(side)).length
          : 0
      const score =
        poseDistance(previous, sample(b, incoming, ms), root) +
        mismatch * Math.PI ** 2
      if (score < cost) {
        cost = score
        phaseMs = offset
      }
    }
    incoming.startMs = startMs
    incoming.sourceInMs += phaseMs
    const next = sample(b, incoming, incoming.sourceInMs)
    const incomingRoot = analyzeRootMotion(model, b, incoming)
    const bone = model.getObjectByName(root)
    const p = previous.get(root),
      q = next.get(root)
    if (
      !incomingRoot ||
      incomingRoot.boneName !== root ||
      !p ||
      !q ||
      !bone ||
      incomingRoot.hasPosition !== outgoingRoot.hasPosition ||
      incomingRoot.hasRotation !== outgoingRoot.hasRotation
    )
      throw new Error('Root channels do not match')
    outgoingRoot.correct(p.position, p.quaternion, sourceMs)
    incomingRoot.correct(q.position, q.quaternion, incoming.sourceInMs)
    const basis = parentMatrix(model, bone)
    let yaw = 0
    if (p.quaternion && q.quaternion && incomingRoot.hasRotation) {
      const localUp = up.clone().transformDirection(basis.clone().invert())
      if (basis.determinant() < 0) localUp.negate()
      const delta = p.quaternion.multiply(q.quaternion.invert())
      const twist = new Vector3(delta.x, delta.y, delta.z).dot(localUp)
      const angle = 2 * Math.atan2(twist, delta.w)
      yaw = Math.atan2(Math.sin(angle), Math.cos(angle))
    }
    const offset =
      p.position && q.position && incomingRoot.hasPosition
        ? p.position
            .applyMatrix4(basis)
            .sub(q.position.applyMatrix4(basis).applyAxisAngle(up, yaw))
        : new Vector3()
    const {x, y, z} = offset
    incoming.rootAlignment = {x, y, z, yaw}

    const {raw} = applyTransition(
      document,
      plan,
      phaseMs,
      incoming.rootAlignment,
    )
    const contacts = supports(feetB, incoming.sourceInMs)
    return {
      raw,
      result: {
        fromStripId,
        toStripId,
        startMs,
        endMs,
        blendMs,
        phaseMs,
        incomingEndMs: stripEndMs(incoming),
        rootBone: root,
        offset: incoming.rootAlignment,
        matchedFeet: planted.filter((side) => contacts.includes(side)),
      },
    }
  } finally {
    sampler.dispose()
  }
}
