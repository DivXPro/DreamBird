import {meshEditMessages} from './meshEdit'

test('editable topology labels match their actions', () => {
  expect(meshEditMessages.en).toMatchObject({
    'pg.modeling.mesh.connect': 'Connect vertices',
    'pg.modeling.mesh.onlyFaces': 'Delete faces, keep edges',
    'pg.modeling.mesh.duplicateElements': 'Duplicate selection',
    'pg.modeling.mesh.extrudeVector': 'Extrude by vector',
    'pg.modeling.mesh.onlyEdgesAndFaces': 'Delete only edges and faces',
    'pg.modeling.mesh.cleanLoose': 'Clean loose elements',
  })
  expect(meshEditMessages['zh-CN']).toMatchObject({
    'pg.modeling.mesh.connect': '连接顶点',
    'pg.modeling.mesh.onlyFaces': '仅删除面，保留边',
    'pg.modeling.mesh.extrudeVector': '按向量挤出',
    'pg.modeling.mesh.cleanLoose': '清理孤立元素',
  })
})
