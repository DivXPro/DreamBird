// packages/workbench/src/scene/poseMode/poseSession.ts
/**
 * 姿势会话:哪个模型正在摆姿势(placementKey),全局唯一。
 * App 管进入/退出的触发;PoseModeRig 订阅退出请求,负责提交骨骼写回。
 * 双击空白退出的判定需要两处共享状态:模型双击的 timeStamp 去重、
 * PoseModeRig 注册的命中测试(控制球/被摆模型不算空白)。
 */
import {useEffect, useState, useSyncExternalStore} from 'react'
import type {Group} from 'three'
import type {createFullbodyControls} from './fullbodyControls'
import type {PoseBones} from './poseOverride'

export type {PoseFrameMode} from './poseFrame'
import type {PoseFrameMode} from './poseFrame'

export type PoseSessionTarget = 'static' | 'scene'
export type DraftPoseSessionOptions = {
  onCapture: (bones: PoseBones) => void
  applyPreview?: (instance: Group) => void
  onCancel?: () => void
}
export type PoseSession =
  | {key: string; target?: PoseSessionTarget; position?: number}
  | {key: string; target: 'draft'; draft: DraftPoseSessionOptions}
type PoseExitAction = 'save' | 'cancel'
type PoseExitListener = (key: string, action?: PoseExitAction) => void
export type PoseEditMode = 'local' | 'fullbody' | 'fk'

type PoseTools = Pick<
  ReturnType<typeof createFullbodyControls>,
  'setPoseSettings' | 'mirrorPose' | 'applyPreset'
>
let tools: PoseTools | undefined
let jointLimits = false
const limitListeners = new Set<() => void>()

export function setPoseTools(owner: PoseSession, next?: PoseTools) {
  if (owner === session) tools = next
}

export function getPoseTools(key: string) {
  return key === session?.key ? tools : undefined
}

export function setJointLimits(value: boolean) {
  if (value === jointLimits) return
  jointLimits = value
  for (const listener of limitListeners) listener()
}

export function getJointLimits() {
  return jointLimits
}

function subscribeJointLimits(listener: () => void) {
  limitListeners.add(listener)
  return () => {
    limitListeners.delete(listener)
  }
}

export function useJointLimits() {
  return useSyncExternalStore(
    subscribeJointLimits,
    getJointLimits,
    getJointLimits,
  )
}

let editMode: PoseEditMode = 'local'
const editModeListeners = new Set<(mode: PoseEditMode) => void>()
let fullbodyAvailable = true
const capabilityListeners = new Set<(available: boolean) => void>()

export function setFullbodyAvailable(available: boolean): void {
  fullbodyAvailable = available
  if (!available) setPoseEditMode('local')
  for (const listener of capabilityListeners) listener(available)
}

export function useFullbodyAvailable(): boolean {
  const [available, setAvailable] = useState(fullbodyAvailable)
  useEffect(() => {
    setAvailable(fullbodyAvailable)
    capabilityListeners.add(setAvailable)
    return () => {
      capabilityListeners.delete(setAvailable)
    }
  }, [])
  return available
}

export function getPoseEditMode(): PoseEditMode {
  return editMode
}

export function setPoseEditMode(mode: PoseEditMode): void {
  if (editMode === mode) return
  editMode = mode
  for (const listener of editModeListeners) listener(mode)
}

export function onPoseEditModeChange(
  listener: (mode: PoseEditMode) => void,
): () => void {
  editModeListeners.add(listener)
  return () => {
    editModeListeners.delete(listener)
  }
}

export function usePoseEditMode(): PoseEditMode {
  const [mode, setMode] = useState(getPoseEditMode)
  useEffect(() => {
    setMode(getPoseEditMode())
    return onPoseEditModeChange(setMode)
  }, [])
  return mode
}

let session: PoseSession | null = null
// 会话的帧信息(帧模式判定结果):进会话时由 PoseModeRig 写入,随会话生灭
let sessionFrame: PoseFrameMode | null = null
const changeListeners = new Set<(s: PoseSession | null) => void>()
const exitListeners = new Set<PoseExitListener>()

export function getPoseSession(): PoseSession | null {
  return session
}

export function usePoseSession(): PoseSession | null {
  const [current, setCurrent] = useState(getPoseSession)
  useEffect(() => {
    setCurrent(getPoseSession())
    return onPoseSessionChange(setCurrent)
  }, [])
  return current
}

export function onPoseSessionChange(
  cb: (s: PoseSession | null) => void,
): () => void {
  changeListeners.add(cb)
  return () => {
    changeListeners.delete(cb)
  }
}

/** PoseModeRig 订阅:外部请求退出时回调(提交 + clearPoseSession) */
export function onPoseExitRequested(cb: PoseExitListener): () => void {
  exitListeners.add(cb)
  return () => {
    exitListeners.delete(cb)
  }
}

function emitChange() {
  for (const cb of changeListeners) cb(session)
}

/** 请求退出当前会话;监听者没清会话时兜底清掉,防状态卡死。
 *  try/finally:监听抛异常(如 capturePose 失败)也兜底清理,异常照常上抛 */
export function requestPoseExit(action?: PoseExitAction): void {
  const ending = session
  if (!ending) return
  // 先快照 key:监听者可能在回调里清会话,循环里再读 session.key 会崩
  const key = ending.key
  try {
    const listeners = [...exitListeners]
    for (const cb of listeners) {
      if (session !== ending) break
      if (action) cb(key, action)
      else cb(key)
    }
  } finally {
    if (session === ending) clearPoseSession()
  }
}

export function requestPoseSave(): void {
  requestPoseExit('save')
}

export function requestPoseCancel(): void {
  requestPoseExit('cancel')
}

/** 会话唯一:已在摆别的模型时,先按退出流程提交旧会话再开新的 */
export function enterPoseSession(
  key: string,
  target?: PoseSessionTarget,
  position?: number,
): void {
  const currentTarget = session?.target ?? 'scene'
  const nextTarget = target ?? 'scene'
  if (
    session?.key === key &&
    currentTarget === nextTarget &&
    (position === undefined || position === sessionFrame?.position)
  )
    return
  startPoseSession(
    target === 'scene' && position !== undefined
      ? {key, target, position}
      : target
        ? {key, target}
        : {key},
  )
}

export function enterDraftPoseSession(
  key: string,
  draft: DraftPoseSessionOptions,
): void {
  startPoseSession({key, target: 'draft', draft})
}

function startPoseSession(next: PoseSession): void {
  if (session) requestPoseExit()
  setPoseEditMode('local')
  setJointLimits(false)
  setFullbodyAvailable(true)
  session = next
  sessionFrame = null // 帧信息由新会话的 Rig 挂载后写入
  selectionModes = BOTH_MODES // 选中支持集同理(新会话从无限制造起)
  emitChange()
}

// —— 退出提交的脏标记 ——

/** 会话脏标记:用户在会话里按下过指针(可能拖了控制点)即为脏。
 *  退出提交门控读它:空进空出不写 poseOverride、不产生幻影撤销步
 *  (对齐 modalGrab 的 moved 语义)。
 *  threeIK 的 isDragging 只能覆盖完整帧间隙的拖动;同帧间隙内按下-拖-松
 *  (帧没跑、骨骼没动)也会被这里的按下事件记脏——多提交无害,漏提交才是 bug。 */
let poseDirty = false

/** PoseModeRig 的 canvas pointerdown 监听调用:按下即记脏(见上)。
 *  无会话不记:清会话后、监听卸载前的窗口期按下不污染下一个会话 */
export function markPoseDirty(): void {
  if (!session) return
  poseDirty = true
}

/** 退出提交门控读;clearPoseSession 时已随会话清零 */
export function isPoseDirty(): boolean {
  return poseDirty
}

/** PoseModeRig 卸载清理用:按键清会话——只清自己的。
 *  A→B 直接切换时 enterPoseSession('B') 先同步落 session,A 的 rig 后卸载,
 *  无条件的 clearPoseSession 会把 B 的新会话抹掉(切换坍塌) */
export function clearPoseSessionIfCurrent(key: string): void {
  if (session?.key === key) clearPoseSession()
}

export function clearPoseSession(): void {
  if (!session) return
  session = null
  tools = undefined
  sessionFrame = null
  selectionModes = BOTH_MODES
  poseDirty = false
  emitChange()
}

// —— 会话帧信息(帧上=编辑该帧/帧间=新建帧,spec §8.1)——

/** 记录当前会话的帧信息;非当前会话 key 忽略(A→B 切换防护,同 clearPoseSessionIfCurrent) */
export function setPoseSessionFrame(key: string, frame: PoseFrameMode): void {
  if (
    !session ||
    session.key !== key ||
    session.target === 'static' ||
    session.target === 'draft'
  )
    return
  sessionFrame = frame
  emitChange()
}

export function getPoseSessionFrame(): PoseFrameMode | null {
  return session ? sessionFrame : null
}

/** React 订阅hook:会话的帧模式,无会话为 null(与 usePoseSessionKey 同构) */
export function usePoseFrameMode(): PoseFrameMode | null {
  const [frame, setFrame] = useState<PoseFrameMode | null>(
    getPoseSessionFrame(),
  )
  useEffect(() => {
    // 先回读再订阅:帧信息由 Rig 的挂载 effect 写入,订阅者(浮动小条)
    // 与 Rig 同渲染批时,Rig 的通知先于本订阅注册——不回读就永远停在
    // 初值 null(浮条帧文案缺失)。usePoseSessionKey 无此问题:会话本身
    // 在触发渲染的事件里就已建立,useState 初值即正确。
    setFrame(getPoseSessionFrame())
    return onPoseSessionChange(() => setFrame(getPoseSessionFrame()))
  }, [])
  return frame
}

// —— 操纵器模式(姿势会话内 G/R 键 / 浮动小条按钮共用)——

export type PoseManipulatorMode = 'move' | 'rotate'

/** 记住偏好:不随 clearPoseSession 清零,下次进入沿用上次的(Maya 习惯) */
let manipulatorMode: PoseManipulatorMode = 'move'
const modeListeners = new Set<(m: PoseManipulatorMode) => void>()

export function getPoseManipulatorMode(): PoseManipulatorMode {
  return manipulatorMode
}

export function setPoseManipulatorMode(m: PoseManipulatorMode): void {
  if (m === manipulatorMode) return
  manipulatorMode = m
  for (const cb of modeListeners) cb(m)
}

/** PoseModeRig 订阅(转发 threeIK)与浮动小条订阅(高亮当前模式) */
export function onPoseManipulatorModeChange(
  cb: (m: PoseManipulatorMode) => void,
): () => void {
  modeListeners.add(cb)
  return () => {
    modeListeners.delete(cb)
  }
}

// —— 选中目标的模式支持集(单模式点:按钮禁用 + 自动切换)——

export type PoseModeSupport = {move: boolean; rotate: boolean}

const BOTH_MODES: PoseModeSupport = {move: true, rotate: true}

/** 当前选中目标支持的模式;无选中/双通道=BOTH。随会话生灭(enter/clear 复位) */
let selectionModes: PoseModeSupport = BOTH_MODES

/** PoseModeRig 轮询 threeIK 选中态后写入;值没变不发通知(轮询每帧跑) */
export function setPoseSelectionModes(m: PoseModeSupport): void {
  if (m.move === selectionModes.move && m.rotate === selectionModes.rotate)
    return
  selectionModes = m
  emitChange()
}

export function getPoseSelectionModes(): PoseModeSupport {
  return selectionModes
}

/** React 订阅hook:选中目标的模式支持集(订阅先回读,同 usePoseFrameMode) */
export function usePoseSelectionModes(): PoseModeSupport {
  const [modes, setModes] = useState<PoseModeSupport>(() =>
    getPoseSelectionModes(),
  )
  useEffect(() => {
    setModes(getPoseSelectionModes())
    return onPoseSessionChange(() => setModes(getPoseSelectionModes()))
  }, [])
  return modes
}

/** React 订阅hook:会话命中的 placementKey,无会话为 null */
export function usePoseSessionKey(): string | null {
  const [key, setKey] = useState<string | null>(getPoseSession()?.key ?? null)
  useEffect(() => onPoseSessionChange((s) => setKey(s?.key ?? null)), [])
  return key
}

// —— 双击空白退出判定的共享状态 ——

let lastModelDblClickAt = -1

/** 模型的 onDoubleClick 第一件事就是记录 timeStamp:落在模型上的双击不算空白 */
export function noteModelDoubleClick(timeStamp: number): void {
  lastModelDblClickAt = timeStamp
}

export function isModelDoubleClick(timeStamp: number): boolean {
  return timeStamp === lastModelDblClickAt
}

let hitTester: ((ev: {clientX: number; clientY: number}) => boolean) | null =
  null

/** PoseModeRig 注册/注销命中测试(被摆模型 + 控制球) */
export function setPoseHitTester(
  fn: ((ev: {clientX: number; clientY: number}) => boolean) | null,
): void {
  hitTester = fn
}

export function poseHitTest(ev: {clientX: number; clientY: number}): boolean {
  return hitTester?.(ev) ?? false
}
