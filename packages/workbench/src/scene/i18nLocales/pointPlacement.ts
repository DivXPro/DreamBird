const keys = [
  'drawPoints',
  'connectPoints',
  'pointSnap',
  'pointHelp',
  'freeModel',
  'freeHelp',
] as const
const rows: Record<string, readonly string[] & {length: typeof keys.length}> = {
  en: [
    'Draw vertices',
    'Connect consecutive vertices',
    'Snap to vertices and a 1 cm grid',
    'Click to place · Backspace to undo · Enter to finish · Esc to cancel',
    'Free modeling',
    'Click to draw · First point or F to fill · Enter to finish · Esc to cancel',
  ],
  'zh-CN': [
    '连续落点',
    '依次连接顶点',
    '吸附到顶点和 1 厘米网格',
    '单击落点 · Backspace 撤回一点 · Enter 完成 · Esc 取消',
    '自由建模',
    '单击落点 · 点击起点或 F 成面 · Enter 完成 · Esc 取消',
  ],
  de: [
    'Eckpunkte zeichnen',
    'Aufeinanderfolgende Eckpunkte verbinden',
    'An Eckpunkten und am 1-cm-Raster einrasten',
    'Klick zum Setzen · Rücktaste zum Rückgängigmachen · Eingabe zum Abschließen · Esc zum Abbrechen',
    'Freies Modellieren',
    'Klick setzt Punkt · Startpunkt oder F füllt · Enter fertig · Esc abbrechen',
  ],
  es: [
    'Dibujar vértices',
    'Conectar vértices consecutivos',
    'Ajustar a los vértices y a una cuadrícula de 1 cm',
    'Clic para colocar · Retroceso para deshacer · Intro para terminar · Esc para cancelar',
    'Modelado libre',
    'Clic para dibujar · Inicio o F para rellenar · Enter finalizar · Esc cancelar',
  ],
  fr: [
    'Tracer des sommets',
    'Relier les sommets consécutifs',
    'Accrocher aux sommets et à une grille de 1 cm',
    'Clic pour placer · Retour arrière pour retirer · Entrée pour terminer · Échap pour annuler',
    'Modélisation libre',
    'Clic pour tracer · Départ ou F pour remplir · Entrée terminer · Échap annuler',
  ],
  ja: [
    '頂点を連続配置',
    '頂点を順につなぐ',
    '頂点と 1 cm グリッドにスナップ',
    'クリックで配置 · Backspace で一つ戻る · Enter で完了 · Esc でキャンセル',
    '自由モデリング',
    'クリックで配置 · 始点または F で面を作成 · Enter で確定 · Esc で取消',
  ],
  ko: [
    '정점 연속 배치',
    '정점을 순서대로 연결',
    '정점과 1cm 격자에 스냅',
    '클릭하여 배치 · Backspace로 한 점 취소 · Enter로 완료 · Esc로 취소',
    '자유 모델링',
    '클릭으로 점 추가 · 시작점 또는 F로 면 생성 · Enter 완료 · Esc 취소',
  ],
  pt: [
    'Desenhar vértices',
    'Ligar vértices consecutivos',
    'Ajustar aos vértices e à grade de 1 cm',
    'Clique para posicionar · Backspace para desfazer · Enter para concluir · Esc para cancelar',
    'Modelagem livre',
    'Clique para desenhar · Início ou F para preencher · Enter concluir · Esc cancelar',
  ],
  ru: [
    'Рисовать вершины',
    'Соединять вершины по порядку',
    'Привязка к вершинам и сетке с шагом 1 см',
    'Щелчок для размещения · Backspace удаляет точку · Enter завершает · Esc отменяет',
    'Свободное моделирование',
    'Щелчок — точка · Начало или F — грань · Enter — готово · Esc — отмена',
  ],
}

export const pointPlacementMessages = Object.fromEntries(
  Object.entries(rows).map(([locale, row]) => [
    locale,
    Object.fromEntries(keys.map((k, i) => ['pg.modeling.' + k, row[i]])),
  ]),
)
