import {LoadingManager} from 'three'

function relativePath(path: string) {
  const parts: string[] = []
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.length) return undefined
      parts.pop()
    } else parts.push(part)
  }
  return parts.join('/')
}

export function createResourceUrlModifier(
  files: File[],
  offline = false,
  model?: File,
) {
  const urls = new Map<File, string>()
  const byName = new Map<string, File[]>()
  for (const file of files) {
    const name = file.name.split(/[\\/]/).pop()!
    const candidates = byName.get(name) ?? []
    candidates.push(file)
    byName.set(name, candidates)
  }
  const path = (model?.webkitRelativePath || model?.name || '').replaceAll(
    '\\',
    '/',
  )
  const base = path.slice(0, path.lastIndexOf('/') + 1)
  const manager = new LoadingManager()
  manager.setURLModifier((url) => {
    if (offline && /^(?:https?:|\/\/)/i.test(url))
      throw new Error('External resource unavailable')
    if (/^(blob:|data:|https?:)/.test(url)) return url
    const uri = decodeURIComponent(url.split(/[?#]/, 1)[0]).replaceAll(
      '\\',
      '/',
    )
    const name = uri.split('/').pop()!
    const candidates = byName.get(name) ?? []
    const expected = relativePath(base + uri)
    const matches = candidates.filter((file) => {
      const local = file.webkitRelativePath || file.name
      return expected && relativePath(local) === expected
    })
    if (matches.length > 1 || (!matches.length && candidates.length > 1))
      throw new Error(`Ambiguous model resource: ${name}`)
    const file = matches[0] ?? candidates[0]
    if (!file) throw new Error(`GLTF 外部资源缺失: ${name}`)
    let objectUrl = urls.get(file)
    if (!objectUrl) {
      objectUrl = URL.createObjectURL(file)
      urls.set(file, objectUrl)
    }
    return objectUrl
  })
  return {
    manager,
    dispose() {
      urls.forEach((url) => URL.revokeObjectURL(url))
      urls.clear()
    },
  }
}
