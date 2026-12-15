import type {TFunction} from '@dreamerbird/workbench/i18n'
import {modelCatalogName} from './modelPickerEntries'
import type {ModelEntry} from './types'

export function modelSourceName(name: string): string {
  return name.replace(/\.(glb|gltf|fbx)(?=\s*(?:\(\d+\))?$)/i, '')
}

function modularDimensions(value: string): string {
  return value.replace(/^_/, '0_').replace(/_/g, '.').replace(/x/g, '×')
}

function modelNameParts(
  pack: string,
  asset: string,
  t: TFunction,
): [term: string, detail?: string] {
  if (pack === 'LowPoly Modular') {
    const box = /^Box_([\dx]+)_-_(Base|Half)(?:_Bevel(?:_(\d+))?)?$/.exec(asset)
    if (box) {
      const [, dimensions, base, bevelSize] = box
      const bevel = asset.includes('_Bevel') ? '_Bevel' : ''
      const size = modularDimensions(dimensions!)
      return [
        `Box_${base}${bevel}`,
        bevelSize ? `${size} · ${bevelSize}` : size,
      ]
    }

    const wall = /^Wall_(\d+)(?:_(.+))?$/.exec(asset.replace(/_+$/, ''))
    if (wall) return [wall[2] ? `Wall_${wall[2]}` : 'Wall', wall[1]]

    const modular = /^(.*?)_([\dx_]+)$/.exec(asset)
    return modular ? [modular[1]!, modularDimensions(modular[2]!)] : [asset]
  }

  if (pack.startsWith('MangaKa ')) {
    const numbered = /^(.+?)_?(\d+)$/.exec(asset)
    return numbered ? [numbered[1]!, numbered[2]] : [asset]
  }

  const measured = /^(.+) (\d+)m$/.exec(asset)
  return measured
    ? [measured[1]!, t('pg.modelName.meters', {value: measured[2]!})]
    : [asset]
}

export function modelDisplayName(
  entry: Pick<ModelEntry, 'contentHash' | 'name'>,
  t: TFunction,
): string {
  const sourceName = modelSourceName(entry.name)
  if (modelCatalogName(entry) !== sourceName) return sourceName

  const [pack, asset] = sourceName.split(' - ', 2)
  if (!pack || !asset) return sourceName
  const [term, detail] = modelNameParts(pack, asset, t)
  const key = `pg.modelName.${term}`
  const translated = t(key)
  if (translated === key) return asset.replace(/_+/g, ' ')
  return detail
    ? t('pg.modelName.withDetail', {name: translated, detail})
    : translated
}
