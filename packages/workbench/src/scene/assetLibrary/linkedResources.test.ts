/** @jest-environment node */
import {createResourceUrlModifier} from './gltfResourceSet'

it('按模型所在目录解析同名贴图并按文件复用 URL', async () => {
  const model = new File(['{}'], 'scene/models/actor.gltf')
  const left = new File(['left'], 'scene/left/diffuse map.png')
  const right = new File(['right'], 'scene/right/diffuse map.png')
  const resources = createResourceUrlModifier([left, right], true, model)
  try {
    const resolve = (name: string) => resources.manager.resolveURL(name)
    const a = resolve('../left/diffuse%20map.png?version=2')
    const b = resolve('..\\right\\diffuse%20map.png')
    expect(await (await fetch(a)).text()).toBe('left')
    expect(await (await fetch(b)).text()).toBe('right')
    expect(resolve('../left/./diffuse map.png')).toBe(a)
    expect(() => resolve('diffuse map.png')).toThrow('Ambiguous')
    expect(() => resolve('https://example.org/diffuse.png')).toThrow()
  } finally {
    resources.dispose()
  }
})

it('没有目录信息时拒绝同名文件，避免最后选择的文件覆盖前一个', () => {
  const resources = createResourceUrlModifier(
    [new File(['a'], 'mesh.bin'), new File(['b'], 'mesh.bin')],
    true,
  )
  try {
    expect(() => resources.manager.resolveURL('data/mesh.bin')).toThrow(
      'Ambiguous',
    )
  } finally {
    resources.dispose()
  }
})
