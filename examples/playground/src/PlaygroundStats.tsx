import React, {useEffect, useState} from 'react'
import type {WorkbenchApi} from '@dreamerbird/workbench'

type Inspection = Awaited<ReturnType<WorkbenchApi['modeling']['inspect']>>
type Capabilities = Awaited<
  ReturnType<WorkbenchApi['modeling']['capabilities']>
>

const labels: Record<string, string[]> = {
  en: [
    'Browser RAF rate',
    'JS heap',
    'Modeling kernel',
    'Selection',
    'Select a modeling object',
    'Topology',
    'Vertices',
    'Edges',
    'Faces',
    'Triangles',
    'Modifiers',
    'Warnings',
    'Unavailable',
    'Read-only',
  ],
  'zh-CN': [
    '浏览器 RAF 频率',
    'JS 堆内存',
    '建模内核',
    '选中对象',
    '请选择建模对象',
    '拓扑',
    '顶点',
    '边',
    '面',
    '三角形',
    '修改器',
    '警告',
    '不可用',
    '只读',
  ],
  ja: [
    'ブラウザー RAF レート',
    'JS ヒープ',
    'モデリングカーネル',
    '選択',
    'モデリングオブジェクトを選択',
    'トポロジー',
    '頂点',
    '辺',
    '面',
    '三角形',
    'モディファイアー',
    '警告',
    '利用不可',
    '読み取り専用',
  ],
  ko: [
    '브라우저 RAF 속도',
    'JS 힙',
    '모델링 커널',
    '선택',
    '모델링 객체 선택',
    '토폴로지',
    '정점',
    '모서리',
    '면',
    '삼각형',
    '수정자',
    '경고',
    '사용 불가',
    '읽기 전용',
  ],
  ru: [
    'Частота RAF браузера',
    'Куча JS',
    'Ядро моделирования',
    'Выбор',
    'Выберите объект моделирования',
    'Топология',
    'Вершины',
    'Рёбра',
    'Грани',
    'Треугольники',
    'Модификаторы',
    'Предупреждения',
    'Недоступно',
    'Только чтение',
  ],
  de: [
    'Browser-RAF-Rate',
    'JS-Heap',
    'Modellierungskern',
    'Auswahl',
    'Modellierungsobjekt auswählen',
    'Topologie',
    'Eckpunkte',
    'Kanten',
    'Flächen',
    'Dreiecke',
    'Modifikatoren',
    'Warnungen',
    'Nicht verfügbar',
    'Schreibgeschützt',
  ],
  es: [
    'Frecuencia RAF del navegador',
    'Memoria JS',
    'Motor de modelado',
    'Selección',
    'Selecciona un objeto de modelado',
    'Topología',
    'Vértices',
    'Aristas',
    'Caras',
    'Triángulos',
    'Modificadores',
    'Advertencias',
    'No disponible',
    'Solo lectura',
  ],
  pt: [
    'Taxa RAF do navegador',
    'Memória JS',
    'Motor de modelagem',
    'Seleção',
    'Selecione um objeto de modelagem',
    'Topologia',
    'Vértices',
    'Arestas',
    'Faces',
    'Triângulos',
    'Modificadores',
    'Avisos',
    'Indisponível',
    'Somente leitura',
  ],
  fr: [
    'Fréquence RAF du navigateur',
    'Tas JS',
    'Moteur de modélisation',
    'Sélection',
    'Sélectionnez un objet de modélisation',
    'Topologie',
    'Sommets',
    'Arêtes',
    'Faces',
    'Triangles',
    'Modificateurs',
    'Avertissements',
    'Indisponible',
    'Lecture seule',
  ],
}

/** Mounted on demand; all queries are read-only and polling stops on unmount. */
export function PlaygroundStats({
  api,
  locale,
}: {
  api: WorkbenchApi
  locale: string
}) {
  const t = labels[locale] ?? labels.en
  const [fps, setFps] = useState<number>()
  const [heap, setHeap] = useState<number>()
  const [capabilities, setCapabilities] = useState<Capabilities>()
  const [selection, setSelection] = useState<string>()
  const [inspection, setInspection] = useState<Inspection>()

  useEffect(() => {
    let active = true
    let frame = 0
    let count = 0
    let start = performance.now()
    const tick = (now: number) => {
      count++
      if (now - start >= 1000) {
        setFps(Math.round((count * 1000) / (now - start)))
        const memory = (
          performance as Performance & {memory?: {usedJSHeapSize: number}}
        ).memory
        setHeap(memory?.usedJSHeapSize)
        count = 0
        start = now
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    void api.modeling
      .capabilities()
      .then((value) => {
        if (active) setCapabilities(value)
      })
      .catch(() => {})
    let busy = false
    const refresh = async () => {
      if (busy) return
      busy = true
      try {
        const {objectIds} = await api.selection.get()
        const id = objectIds.length === 1 ? objectIds[0] : undefined
        let result: Inspection | undefined
        if (id) {
          try {
            result = await api.modeling.inspect({objectId: id, limit: 1})
          } catch {
            /* Non-modeling selection. */
          }
        }
        if (active) {
          setSelection(id)
          setInspection(result)
        }
      } catch {
        if (active) {
          setSelection(undefined)
          setInspection(undefined)
        }
      } finally {
        busy = false
      }
    }
    void refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => {
      active = false
      cancelAnimationFrame(frame)
      clearInterval(timer)
    }
  }, [api])

  const row = (label: string, value: string | number) => (
    <div style={{display: 'flex', justifyContent: 'space-between', gap: 12}}>
      <span>{label}</span>
      <span style={{textAlign: 'right', overflowWrap: 'anywhere'}}>
        {value}
      </span>
    </div>
  )
  return (
    <div style={{display: 'grid', gap: 6, padding: 12, fontSize: 12}}>
      {row(t[0], fps === undefined ? '—' : `${fps} fps`)}
      {heap !== undefined && row(t[1], `${(heap / 1048576).toFixed(1)} MiB`)}
      {row(
        t[2],
        capabilities
          ? `${capabilities.backend}${
              capabilities.readOnlyReason
                ? ` · ${t[13]} (${capabilities.readOnlyReason})`
                : ''
            }`
          : t[12],
      )}
      {row(t[3], selection ?? '—')}
      {inspection ? (
        <>
          <strong>{t[5]}</strong>
          {row(t[6], inspection.stats.vertices.toLocaleString(locale))}
          {row(t[7], inspection.stats.edges.toLocaleString(locale))}
          {row(t[8], inspection.stats.faces.toLocaleString(locale))}
          {row(t[9], inspection.stats.triangles.toLocaleString(locale))}
          {row(t[10], inspection.modifiers.length)}
          {row(t[11], inspection.warnings.length)}
          {inspection.warnings.map((warning, index) => (
            <div key={index} style={{overflowWrap: 'anywhere'}}>
              {warning}
            </div>
          ))}
        </>
      ) : (
        <span style={{opacity: 0.7}}>{t[4]}</span>
      )}
    </div>
  )
}
