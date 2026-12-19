/**
 * 姿势属性编辑器(2026-10-01 属性面板姿势行 + 框体注册制):经 core 的
 * editor 配置项 + studio 自定义编辑器注册表,替换 pose 属性在详情面板里
 * 的值区域。
 *
 * 行内显示 = poseDisplayText 三态:T 姿势(空值/绑定)/ 预设名称(库)/
 * 自定义姿势(双击模型进姿势模式摆的,或选预设后又改过)。点值区域开
 * 左侧停靠的姿势选择框(不再是 select 式弹框):T 姿势 + 同骨架族库
 * 预设(异族置灰)——框体就是纯姿势列表,自定义不设选项,只能编辑产生。
 *
 * 框体注册制:pickerRegistry 的 'pose' 槽位注册了宿主组件就用宿主的
 * (props = 组装好的 options/current + onPick/onClose 回调),没注册用内置
 * PosePickerFrame。库管开/关与数据,宿主组件只画 UI、调回调完成选择。
 *
 * 写入走 editingTools.permanentlySetValue(theatre 原生通道):有轨道写帧、
 * 无轨道写静态,撤销/打帧与内置属性完全一致。
 *
 * 数据自给自足(面板与 playground 是两棵 React 树,不依赖闭包注入):
 * t 来自 studio 树的 i18n provider;库条目来自模块级库单例的订阅;骨架
 * 族经 obj → placement → 模型库条目异步解析,解析不出则不过滤全可点。
 *
 * 框体经 createPortal 挂到 document.body:属性面板在 shadow DOM 里,停靠
 * 框要盖全画布必须脱离 shadow 根(React context 穿 portal 保留,i18n 照常)。
 */
import React, {useContext, useEffect, useMemo, useState} from 'react'
import {createPortal} from 'react-dom'
import {val} from '@dreamerbird/core'
import {privateAPI, type PropTypeConfig_AllSimples} from '@dreamerbird/core'
import {usePrism} from '@dreamerbird/react'
import {useI18n} from '@dreamerbird/workbench/i18n'
import {
  PopoverAutoCloseLock,
  type ISimplePropEditorReactProps,
} from '../../runtime'
import type {ISheetObject} from '@dreamerbird/core'
import {
  useProjectReadOnly,
  useProjectUserEditing,
  useUserEditDialog,
} from '../projectUserEditing'
import {getLibrary} from '../assetLibrary/library'
import {useResolvedPoseEntries} from './useResolvedPoseEntries'
import {useModelThumbUrl} from '../assetLibrary/useModelThumbUrl'
import {
  getPlacementEntryForObject,
  getPlacementInstanceForObject,
} from '../PlacementManager'
import {
  evaluateStrips,
  hasSkeletalStripLayer,
  parseAnimationTracks,
} from '../animationStrips/model'
import {buildPoseOptions} from './poseOptions'
import {poseDisplayText} from './poseDisplayText'
import {poseEntryName} from '../poseNames'
import {resolvePlacementPreset} from '../placementPoseProps'
import {capturePose} from '../assetLibrary/pose'
import {serializeCustomPose, serializeLibPose} from './poseValue'
import {isHandPoseEntry} from '../gestureProps'
import {getRegisteredPicker} from '../pickerRegistry'
import {PosePickerFrame} from './PosePickerFrame'
import {getUiConfig} from '../uiConfig'
import {resolveControlSpec} from './controlSpec'
import {ContactEditor} from '../animationTools/ContactEditor'
import {Button} from '../ui/controls'
import {Record as RecordIcon} from '@phosphor-icons/react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../ui/dropdown-menu'
import {autoKey, pendingPoses} from '../animationTools/autoKey'
import {
  getAutoKey,
  setAutoKey,
  subscribeAutoKey,
} from '../animationTools/autoKeyState'
import {determinePoseFrameMode, getScenePoseCoverage} from './poseFrame'
import {useSharedDialogGuard} from '../collaboration/useSharedDialogGuard'
import {useSharedUiEditing} from '../collaboration/sharedUiEditing'
import {enterPoseSession, usePoseSession} from './poseSession'
import {
  getPoseKeyframePositions,
  resolveDefaultPose,
  writeDefaultPose,
  poseKeyEdit,
  writePoseKeyframe,
  readPoseAdjustment,
} from './poseTrack'

type EditorProps = ISimplePropEditorReactProps<PropTypeConfig_AllSimples>

// 注册表组件按 AllSimples 声明(注册表对任意 simple 类型开放);
// pose 属性实为 string,值在使用处收窄
const PosePropEditor: React.FC<EditorProps & {isDefaultPose?: boolean}> = ({
  editingTools,
  value,
  obj,
  isDefaultPose,
}) => {
  const {t} = useI18n()
  const poseEntries = useResolvedPoseEntries((value as string) ?? '')
  // 内置姿势由 StaticCatalogSource 目录提供(2026-10-10 去播种),无需触发
  const userEditing = useProjectUserEditing(obj?.address?.projectId)
  const sharedDefault = useSharedUiEditing(
    isDefaultPose ? obj?.publicApi : undefined,
    'pose_default',
  )
  const editing = useSharedDialogGuard(
    userEditing,
    sharedDefault,
    'pose_default',
  )
  const readOnly = useProjectReadOnly(editing)
  const picker = useUserEditDialog(editing)
  // 值区域 hover 态:对齐 BasicStringInput(静态透明无边框,hover 出底出边)
  // 停靠框打开期间持父弹框锁:本编辑器也会渲染在时间轴帧弹框里,帧弹框
  // 有「挪远/点外部自动关」;停靠框 portal 到 body 不在其 DOM 内,不持锁
  // 的话鼠标一移向停靠框帧弹框就先关,本组件连同停靠框一起被卸载——
  // 颜色选择器的二级弹框赖同一机制存活。属性面板场景拿到默认空锁,零影响
  const parentPopoverLock = useContext(PopoverAutoCloseLock)
  useEffect(() => {
    if (!picker.open) return
    const held = parentPopoverLock.takeFocus()
    return () => held.releaseFocus()
  }, [picker.open, parentPopoverLock])
  // 编辑器所属对象的骨架族(obj → placement → 模型库条目),用于过滤异族预设;
  // 条目本体也留一份——「T 姿势」项的缩略图就用模型自己的图(模型图就是
  // 按绑定/T 姿势渲染的,语义正好)
  const [rig, setRig] = useState<string | undefined>(undefined)
  const [modelEntry, setModelEntry] = useState<
    {id: string; thumbnailId?: string} | undefined
  >(undefined)
  useEffect(() => {
    let cancelled = false
    const entry = obj ? getPlacementEntryForObject(obj.publicApi) : undefined
    if (!entry?.libraryEntryId) {
      setRig(undefined)
      setModelEntry(undefined)
      return
    }
    void getLibrary()
      .getEntry(entry.libraryEntryId)
      .then((libEntry) => {
        if (cancelled) return
        setRig(libEntry?.rig)
        setModelEntry(
          libEntry && 'thumbnailId' in libEntry
            ? {id: libEntry.id, thumbnailId: libEntry.thumbnailId}
            : undefined,
        )
      })
    return () => {
      cancelled = true
    }
  }, [obj])

  const poseJson = (value as string) ?? ''
  // 姿势框回归纯身体姿势(2026-10-05):纯手势条目(全是手指骨)挪去
  // 左手势/右手势选择框;显示文本仍查全表(旧值引用了手势条目也显名)
  const bodyPoseEntries = useMemo(
    () => poseEntries.filter((e) => !isHandPoseEntry(e)),
    [poseEntries],
  )
  // 缩略图懒加载(条目带 thumbnailId 时给选择框选项配图)
  const {getThumbUrl} = useModelThumbUrl()
  // 显示名:种子条目查 i18n 词典(纯姿势名),用户自存姿势回退条目名原文
  const nameOf = (e: {id: string; name: string}) => poseEntryName(e, t)
  const {options, current} = buildPoseOptions({
    poseJson,
    libEntries: bodyPoseEntries,
    selectedRig: rig,
    thumbUrlOf: getThumbUrl,
    bindThumbUrl: modelEntry ? getThumbUrl(modelEntry) : undefined,
    nameOf,
    t,
  })

  // 选后不关框(2026-10-05 与用户对齐):框留着可连续换姿势看效果,
  // 高亮随值刷新;关闭走 ✕/Esc
  const handlePick = (key: string): void => {
    if (!picker.canApply()) return
    if (sharedDefault && obj) {
      const entry = bodyPoseEntries.find((e) => e.id === key.slice(4))
      const instance = getPlacementInstanceForObject(obj.publicApi)?.instance
      const bones =
        instance &&
        entry &&
        entry.rig === rig &&
        resolvePlacementPreset(instance, entry, false)
      if (key !== 'bind' && !bones) return
      void sharedDefault.submit(
        [
          {
            object: obj.publicApi,
            operation: 'pose_default',
            args: [bones ? serializeCustomPose(bones) : ''],
          },
        ],
        sharedDefault.revision(),
      )
      picker.close()
      return
    }
    editingTools.permanentlySetValue(
      key === 'bind' ? '' : serializeLibPose(key.slice(4)),
    )
  }

  // 每次开框现读注册表:宿主注册/注销无需订阅,下一次开框即生效
  const Picker = getRegisteredPicker('pose') ?? PosePickerFrame
  const displayText = poseDisplayText({
    poseJson,
    libEntries: poseEntries,
    nameOf,
    t,
  })

  return (
    <>
      {isDefaultPose ? (
        <button
          type="button"
          className="cs-picker-trigger"
          title={displayText}
          aria-label={t('pg.props.defaultPose')}
          aria-haspopup="dialog"
          aria-expanded={picker.open}
          aria-disabled={readOnly}
          disabled={readOnly}
          onClick={picker.show}
        >
          <span className="cs-picker-label">{displayText}</span>
          <svg aria-hidden="true" viewBox="0 0 12 12" width="12" height="12">
            <path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" />
          </svg>
        </button>
      ) : (
        <div
          data-testid="PosePropValue"
          title={displayText}
          aria-disabled={readOnly}
          onClick={picker.show}
          className="cs-pose-value"
        >
          {displayText}
        </div>
      )}
      {picker.open &&
        !readOnly &&
        createPortal(
          <Picker
            options={options}
            current={current}
            onPick={handlePick}
            onClose={picker.close}
          />,
          // 宿主可配 portal 容器(ui.portalContainer),缺省挂 document.body
          getUiConfig().portalContainer ?? document.body,
        )}
    </>
  )
}

export default PosePropEditor

function usePoseEditorPlacement(object?: ISheetObject<any>) {
  const placement = object && getPlacementInstanceForObject(object)
  const instance = placement?.instance
  const supported = useMemo(
    () => !!instance && resolveControlSpec(instance) !== null,
    [instance],
  )
  return {key: placement?.entry.key, instance, supported}
}

function isSkeletalAnimationAt(object: ISheetObject<any>, position: number) {
  const state = parseAnimationTracks(
    (val(object.props.animationTracks) as string) ?? '',
  )
  if (!hasSkeletalStripLayer(state)) return !!val(object.props.animation)
  if (state.kind !== 'tracks') return false
  const tracks = state.document.tracks.filter(
    (track) => track.kind !== 'object',
  )
  return evaluateStrips({...state.document, tracks}, position * 1000).length > 0
}

export function DefaultPosePropEditor(props: EditorProps): React.ReactElement {
  const {t} = useI18n()
  const object = props.obj?.publicApi
  const userEditing = useProjectUserEditing(object?.address?.projectId)
  const readOnly = useProjectReadOnly(userEditing)
  const sharedDefault = useSharedUiEditing(object, 'pose_default')
  const placement = usePoseEditorPlacement(object)
  const session = usePoseSession()
  const editing = session?.target === 'scene' && session.key === placement.key
  const value = usePrism(
    () => (object ? resolveDefaultPose(object) : props.value),
    [object, props.value],
  )
  const driven = usePrism(() => {
    if (!object || !editing) return false
    const position = val(object.sheet.sequence.pointer.position)
    return (
      getPoseKeyframePositions(object).length > 0 ||
      isSkeletalAnimationAt(object, position)
    )
  }, [object, editing])
  if (editing) {
    return (
      <div className="cs-pose-pose-row">
        <button
          className="cs-pose-pose-row-button"
          type="button"
          disabled={readOnly && !sharedDefault}
          onClick={() => {
            if (sharedDefault && object && placement.instance) {
              if (
                sharedDefault.ready() &&
                sharedDefault.accepts('pose_default')
              )
                void sharedDefault.submit(
                  [
                    {
                      object,
                      operation: 'pose_default',
                      args: [
                        serializeCustomPose(capturePose(placement.instance)),
                      ],
                    },
                  ],
                  sharedDefault.revision(),
                )
              return
            }
            if (!userEditing.readOnly && object && placement.instance)
              writeDefaultPose(
                object,
                serializeCustomPose(capturePose(placement.instance)),
              )
          }}
        >
          {t('pg.pose.saveDefault')}
        </button>
        {driven && (
          <span
            className="cs-pose-pose-status"
            role="status"
            title={t('pg.pose.animationDriven')}
          >
            {t('pg.pose.animationDriven')}
          </span>
        )}
      </div>
    )
  }
  return (
    <div className="cs-pose-pose-row">
      <PosePropEditor
        {...props}
        isDefaultPose
        value={value}
        editingTools={{
          ...props.editingTools,
          permanentlySetValue: (next) => {
            if (object && typeof next === 'string')
              writeDefaultPose(object, next)
          },
        }}
      />
      {placement.supported && placement.key && object && (
        <ContactEditor key={placement.key} id={placement.key} object={object} />
      )}
    </div>
  )
}

const coverageLabels = {
  none: 'pg.pose.firstSceneKey',
  key: 'pg.pose.sceneKey',
  between: 'pg.pose.sceneBetween',
  'hold-before': 'pg.pose.sceneHoldBefore',
  'hold-after': 'pg.pose.sceneHoldAfter',
} as const

export function ScenePosePropEditor(
  props: EditorProps & {keyframePosition?: number},
): React.ReactElement {
  if (!('type' in props.editingTools) && props.keyframePosition === undefined) {
    return <PosePropEditor {...props} />
  }
  return <ScenePoseRow {...props} />
}

function ScenePoseRow({
  obj,
  keyframePosition,
}: EditorProps & {keyframePosition?: number}): React.ReactElement {
  const {t, language} = useI18n()
  const [auto, setAuto] = useState(getAutoKey)
  useEffect(() => subscribeAutoKey(() => setAuto(getAutoKey())), [])
  const object = obj?.publicApi
  const sharedFk = useSharedUiEditing(object, 'fk')
  const sharedIk = useSharedUiEditing(object, 'ik')
  const sharedKey = useSharedUiEditing(object, 'pose_key')
  const sharedDiscard = useSharedUiEditing(object, 'pose_discard')
  const sharedPose = sharedFk ?? sharedIk
  const userEditing = useProjectUserEditing(object?.address?.projectId)
  const readOnly = useProjectReadOnly(userEditing)
  const placement = usePoseEditorPlacement(object)
  const session = usePoseSession()
  const pending = usePrism(() => {
    if (!object) return []
    val(object.props.poseAdjustments)
    return Object.keys(pendingPoses(object))
      .map(Number)
      .sort((a, b) => a - b)
  }, [object])
  const trigger = (action: string, position?: number) => {
    if (object && action === 'keyAll' && sharedKey) {
      if (!sharedKey.ready() || !sharedKey.accepts('pose_key')) return
      const edits = pendingPoses(object)
      void sharedKey.submit(
        pending.map((at) => poseKeyEdit(object, edits[at], at)),
        sharedKey.revision(),
      )
    } else if (object && action === 'discard' && sharedDiscard) {
      if (!sharedDiscard.ready() || !sharedDiscard.accepts('pose_discard'))
        return
      void sharedDiscard.submit(
        [{object, operation: 'pose_discard', args: []}],
        sharedDiscard.revision(),
      )
    } else if (placement.key && (!userEditing.readOnly || action === 'jump'))
      autoKey(placement.key, {action, position}, false)
  }
  const zh = language.startsWith('zh')
  const {coverage, label, adjusted} = usePrism(() => {
    if (!object) return {coverage: 'none' as const, label: '', adjusted: false}
    const sequence = object.sheet.sequence
    const keyframes = getPoseKeyframePositions(object)
    const {position} = determinePoseFrameMode(
      keyframes,
      keyframePosition ?? val(sequence.pointer.position),
      (time) => sequence.closestGridPosition(time),
    )
    return {
      adjusted: !!readPoseAdjustment(
        val(object.props.poseAdjustments) as string,
        position,
      ),
      coverage: getScenePoseCoverage(keyframes, position),
      label: privateAPI(sequence).positionFormatter.formatForPlayhead(position),
    }
  }, [object, keyframePosition])
  const editing =
    !!placement.key &&
    session?.key === placement.key &&
    (session.target ?? 'scene') === 'scene'
  const isKey = coverage === 'key'
  const action = t(
    isKey || (sharedPose && !sharedKey)
      ? 'pg.pose.editFrame'
      : 'pg.pose.addKeyframe',
  )
  const status = t(adjusted ? 'pg.pose.unkeyed' : coverageLabels[coverage])
  const title =
    adjusted || coverage === 'none'
      ? status
      : `${status} · ${t('pg.pose.sceneOverridesAnimation')}`
  return (
    <div className="cs-pose-pose-row">
      <button
        className="cs-pose-pose-row-button"
        type="button"
        data-testid="ScenePoseDiamond"
        disabled={
          (readOnly && !sharedPose && !sharedKey) ||
          !placement.supported ||
          (editing && (isKey || (!!sharedPose && !sharedKey))) ||
          session?.target === 'draft'
        }
        aria-label={action}
        title={action}
        onClick={() => {
          if (
            (userEditing.readOnly &&
              !sharedPose?.accepts('fk') &&
              !sharedPose?.accepts('ik') &&
              !sharedKey?.accepts('pose_key')) ||
            !object ||
            !placement.key ||
            !placement.instance
          )
            return
          if (sharedKey && !isKey) {
            if (sharedKey.ready() && sharedKey.accepts('pose_key'))
              void sharedKey.submit(
                [
                  poseKeyEdit(
                    object,
                    serializeCustomPose(capturePose(placement.instance)),
                    keyframePosition,
                  ),
                ],
                sharedKey.revision(),
              )
          } else if (sharedPose || sharedKey || isKey)
            enterPoseSession(placement.key, 'scene', keyframePosition)
          else
            writePoseKeyframe(
              object,
              serializeCustomPose(capturePose(placement.instance)),
            )
        }}
      >
        {isKey || (sharedPose && !sharedKey) ? '◆' : '◇'}
      </button>
      <Button
        className="cs-pose-pose-row-button"
        disabled={readOnly}
        aria-pressed={auto}
        aria-label={zh ? '自动插帧' : 'Auto Key'}
        title={zh ? '自动为姿势插帧' : 'Auto Key poses'}
        onClick={() => setAutoKey(!auto)}
      >
        <RecordIcon
          size={14}
          weight={auto ? 'fill' : 'regular'}
          color={auto ? 'var(--theatre-ui-danger, #ef7777)' : 'currentColor'}
        />
      </Button>
      {!!pending.length && object && (
        <DropdownMenu>
          <DropdownMenuTrigger
            className="cs-pose-pose-row-button"
            aria-label={zh ? '未插帧的姿势' : 'Pending poses'}
          >
            ◇ {pending.length}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={readOnly && !sharedKey}
              onClick={() => trigger('keyAll')}
            >
              {zh ? '全部插帧' : 'Key all poses'}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={readOnly && !sharedDiscard}
              onClick={() => trigger('discard')}
            >
              {zh ? '丢弃未插帧的姿势' : 'Discard pending poses'}
            </DropdownMenuItem>
            {pending.map((position) => (
              <DropdownMenuItem
                key={position}
                onClick={() => trigger('jump', position)}
              >
                ◇{' '}
                {privateAPI(
                  object.sheet.sequence,
                ).positionFormatter.formatForPlayhead(position)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <span
        className="cs-pose-pose-status"
        data-coverage={coverage}
        data-adjusted={adjusted || undefined}
        title={title}
        aria-label={title}
      >
        {label && `${label} · `}
        {status}
      </span>
    </div>
  )
}
