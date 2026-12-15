const keys = [
  'connectedOnly',
  'falloff',
  'falloff.smooth',
  'falloff.linear',
  'falloff.constant',
  'sharedPivotRequired',
] as const

const rows: Record<string, readonly string[] & {length: typeof keys.length}> = {
  en: [
    'Connected only',
    'Falloff',
    'Smooth',
    'Linear',
    'Constant',
    'Choose a shared pivot or turn off proportional editing.',
  ],
  'zh-CN': [
    '仅相连元素',
    '衰减方式',
    '平滑',
    '线性',
    '恒定',
    '请选择共用轴心，或关闭衰减编辑。',
  ],
  de: [
    'Nur verbundene Elemente',
    'Abnahme',
    'Glatt',
    'Linear',
    'Konstant',
    'Gemeinsamen Drehpunkt wählen oder proportionale Bearbeitung ausschalten.',
  ],
  es: [
    'Solo conectados',
    'Atenuación',
    'Suave',
    'Lineal',
    'Constante',
    'Elige un pivote común o desactiva la edición proporcional.',
  ],
  fr: [
    'Éléments connectés uniquement',
    'Atténuation',
    'Douce',
    'Linéaire',
    'Constante',
    'Choisissez un pivot commun ou désactivez l’édition proportionnelle.',
  ],
  ja: [
    '接続のみ',
    '減衰',
    'スムーズ',
    'リニア',
    '一定',
    '共通のピボットを選択するか、プロポーショナル編集をオフにしてください。',
  ],
  ko: [
    '연결된 요소만',
    '감쇠',
    '부드럽게',
    '선형',
    '일정',
    '공통 피벗을 선택하거나 비례 편집을 끄세요.',
  ],
  pt: [
    'Apenas conectados',
    'Atenuação',
    'Suave',
    'Linear',
    'Constante',
    'Escolha um pivô comum ou desative a edição proporcional.',
  ],
  ru: [
    'Только связанные',
    'Затухание',
    'Плавное',
    'Линейное',
    'Постоянное',
    'Выберите общую опорную точку или выключите пропорциональное редактирование.',
  ],
}
export const proportionalMessages = Object.fromEntries(
  Object.entries(rows).map(([locale, row]) => [
    locale,
    Object.fromEntries(keys.map((k, i) => ['pg.modeling.' + k, row[i]])),
  ]),
)
