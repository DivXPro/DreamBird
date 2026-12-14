/** R3F labels are registered with Studio before host overrides are applied. */
import {messages as ja} from './i18nLocales/ja'
import {messages as ko} from './i18nLocales/ko'
import {messages as ru} from './i18nLocales/ru'
import {messages as de} from './i18nLocales/de'
import {messages as es} from './i18nLocales/es'
import {messages as pt} from './i18nLocales/pt'
import {messages as fr} from './i18nLocales/fr'

export const r3fPropsEn = {
  // 通用变换(所有可编辑对象)
  'r3f.props.position': 'Position',
  'r3f.props.rotation': 'Rotation',
  'r3f.props.scale': 'Scale',
  // 相机
  'r3f.props.fov': 'FOV',
  'r3f.props.zoom': 'Zoom',
  'r3f.props.near': 'Near',
  'r3f.props.far': 'Far',
  // 灯光
  'r3f.props.intensity': 'Intensity',
  'r3f.props.distance': 'Distance',
  'r3f.props.decay': 'Decay',
  'r3f.props.color': 'Color',
  'r3f.props.angle': 'Angle',
  'r3f.props.penumbra': 'Penumbra',
  'r3f.props.groundColor': 'Ground Color',
  // 雾
  'r3f.props.fogColor': 'Fog Color',
  'r3f.props.fogNear': 'Fog Near',
  'r3f.props.fogFar': 'Fog Far',
  // 快照编辑器相机(sheet 对象,属性面板可见)
  'r3f.props.transform': 'Transform',
  'r3f.props.target': 'Target',
  'r3f.props.lens': 'Lens',
  'r3f.props.focus': 'Focus',
  'r3f.props.filmGauge': 'Film Gauge',
  'r3f.props.filmOffset': 'Film Offset',
} as const

export const r3fPropsZhCN: Record<keyof typeof r3fPropsEn, string> = {
  'r3f.props.position': '位置',
  'r3f.props.rotation': '旋转',
  'r3f.props.scale': '缩放',
  'r3f.props.fov': '视野',
  'r3f.props.zoom': '变焦',
  'r3f.props.near': '近裁剪面',
  'r3f.props.far': '远裁剪面',
  'r3f.props.intensity': '强度',
  'r3f.props.distance': '距离',
  'r3f.props.decay': '衰减',
  'r3f.props.color': '颜色',
  'r3f.props.angle': '锥角',
  'r3f.props.penumbra': '半影',
  'r3f.props.groundColor': '地面颜色',
  'r3f.props.fogColor': '雾颜色',
  'r3f.props.fogNear': '雾起始距离',
  'r3f.props.fogFar': '雾结束距离',
  'r3f.props.transform': '变换',
  'r3f.props.target': '目标点',
  'r3f.props.lens': '镜头',
  'r3f.props.focus': '对焦距离',
  'r3f.props.filmGauge': '胶片规格',
  'r3f.props.filmOffset': '胶片偏移',
}

export const r3fEditorEn = {
  'r3f.editor.viewport': 'Viewport Config',
  'r3f.editor.showAxes': 'Axes',
  'r3f.editor.showGrid': 'Grid',
  'r3f.editor.showOverlayIcons': 'Overlay Icons',
  'r3f.editor.shading': 'Shading',
  'r3f.editor.referenceWindow': 'Reference Window',
  'r3f.editor.transformControls': 'Transform Controls',
  'r3f.editor.mode': 'Mode',
  'r3f.editor.space': 'Space',
} as const

export const r3fEditorZhCN: Record<keyof typeof r3fEditorEn, string> = {
  'r3f.editor.viewport': '视口配置',
  'r3f.editor.showAxes': '坐标轴',
  'r3f.editor.showGrid': '网格',
  'r3f.editor.showOverlayIcons': '叠加图标',
  'r3f.editor.shading': '着色',
  'r3f.editor.referenceWindow': '参考窗口',
  'r3f.editor.transformControls': '变换控制',
  'r3f.editor.mode': '模式',
  'r3f.editor.space': '空间',
}

export const r3fMessages: Record<
  string,
  Record<keyof typeof r3fPropsEn | keyof typeof r3fEditorEn, string>
> = {
  en: {...r3fPropsEn, ...r3fEditorEn},
  'zh-CN': {...r3fPropsZhCN, ...r3fEditorZhCN},
  ja,
  ko,
  ru,
  de,
  es,
  pt,
  fr,
}
