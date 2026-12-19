import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import {registerDetailSection} from '@dreamerbird/workbench/propEditors/detailSections'
import {
  registerOutlineEditing,
  setProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'
import {Atom} from '@dreamerbird/dataverse'
import {
  canPasteSnapshot,
  copySheetObject,
  pasteSnapshot,
  pasteSheetObject,
  readObjectClipboard,
  snapshotSheetObject,
} from './clipboard'
import type {SheetObjectPropTypeConfig} from '@dreamerbird/core/types/public'

const staticConfig = {
  type: 'compound',
  props: {
    fov: {type: 'number'},
    pos: {
      type: 'compound',
      props: {
        x: {type: 'number'},
        y: {type: 'number'},
        z: {type: 'number'},
      },
    },
  },
} as unknown as SheetObjectPropTypeConfig

function makeObject(values: {
  fov: number
  pos: {x: number; y: number; z: number}
}) {
  const atom = new Atom(values)
  return {
    propsP: atom.pointer,
    template: {staticConfig},
  } as unknown as SheetObject
}

describe('对象剪贴板', () => {
  it('snapshotSheetObject 快照顶层静态值 + 指纹', () => {
    const snap = snapshotSheetObject(
      makeObject({fov: 50, pos: {x: 1, y: 2, z: 3}}),
    )
    expect(snap.values).toEqual({fov: 50, pos: {x: 1, y: 2, z: 3}})
    expect(typeof snap.fingerprint).toBe('string')
  })

  it('copySheetObject 写入模块剪贴板,readObjectClipboard 读回', () => {
    const obj = makeObject({fov: 70, pos: {x: 0, y: 0, z: 0}})
    copySheetObject(obj)
    expect(readObjectClipboard()?.values.fov).toBe(70)
  })

  it('canPasteSnapshot:剪贴板空或指纹不匹配则禁粘', () => {
    const target = makeObject({fov: 1, pos: {x: 0, y: 0, z: 0}})
    expect(canPasteSnapshot(target, undefined)).toBe(false)
    const otherConfig = {
      type: 'compound',
      props: {other: {type: 'number'}},
    } as unknown as SheetObjectPropTypeConfig
    const otherAtom = new Atom({other: 1})
    const foreign = {
      propsP: otherAtom.pointer,
      template: {staticConfig: otherConfig},
    } as any
    const snap = snapshotSheetObject(foreign)
    expect(canPasteSnapshot(target, snap)).toBe(false)
    expect(canPasteSnapshot(target, snapshotSheetObject(target))).toBe(true)
  })

  it('pasteSnapshot 逐个顶层键写入(setProp 收集调用)', () => {
    const target = makeObject({fov: 1, pos: {x: 0, y: 0, z: 0}})
    const snap = snapshotSheetObject(
      makeObject({fov: 90, pos: {x: 4, y: 5, z: 6}}),
    )
    const calls: Array<[unknown, unknown]> = []
    pasteSnapshot((p, v) => calls.push([p, v]), target, snap)
    expect(calls).toHaveLength(2)
    expect(calls[0]![1]).toEqual(90)
    expect(calls[1]![1]).toEqual({x: 4, y: 5, z: 6})
  })
})

test('native paste rechecks the current controller and cannot overwrite an unmounted or locked target', () => {
  const obj = Object.assign(makeObject({fov: 1, pos: {x: 0, y: 0, z: 0}}), {
    publicApi: {},
  })
  const snap = snapshotSheetObject(obj)
  snap.values.modelingDocument = '{}'
  expect(canPasteSnapshot(obj, snap)).toBe(false)
  let allowed = true
  const unregister = registerDetailSection(obj.publicApi, {
    title: () => '',
    Editor: () => null,
    canPaste: () => allowed,
    canCopy: () => allowed,
  })
  try {
    expect(canPasteSnapshot(obj, snap)).toBe(true)
    copySheetObject(obj)
    expect(readObjectClipboard()).toBeDefined()
    allowed = false
    expect(canPasteSnapshot(obj, snap)).toBe(false)
    copySheetObject(obj)
    expect(readObjectClipboard()).toBeUndefined()
  } finally {
    unregister()
  }
  expect(canPasteSnapshot(obj, snap)).toBe(false)
})

test('shared paste sends only source identity and rechecks the session, revision and controller', () => {
  const projectId = 'outline-copy'
  const obj = (objectKey: string) =>
    Object.assign(makeObject({fov: 1, pos: {x: 0, y: 0, z: 0}}), {
      publicApi: {},
      address: {
        projectId,
        sheetId: 'Scene',
        sheetInstanceId: 'default',
        objectKey,
      },
    })
  const a = obj('a'),
    b = obj('b')
  const submit = jest.fn(async () => true)
  let revision = 7,
    exact = true,
    allowed = true
  const editor = {
    sheetInstanceId: 'default',
    ready: () => true,
    revision: () => revision,
    target: (key: string) => ({uid: key, operations: ['paste_object']}),
    accepts: () => allowed,
    submit,
    subscribe: () => () => {},
  }
  const off = registerDetailSection(b.publicApi, {
    title: () => '',
    Editor: () => null,
    canPaste: () => false,
    canPasteShared: () => exact,
  })
  let close = registerOutlineEditing(projectId, editor)
  setProjectReadOnly(projectId, true)
  try {
    copySheetObject(a)
    expect(readObjectClipboard()?.values).toEqual({})
    expect(canPasteSnapshot(b)).toBe(true)
    expect(pasteSheetObject(b)).toBe(true)
    expect(submit).toHaveBeenCalledWith(
      [{uid: 'b', operation: 'paste_object', args: ['a']}],
      7,
    )
    exact = false
    expect(pasteSheetObject(b)).toBe(false)
    exact = true
    allowed = false
    expect(pasteSheetObject(b)).toBe(false)
    allowed = true
    revision++
    expect(pasteSheetObject(b)).toBe(false)
    copySheetObject(a)
    close()
    close = registerOutlineEditing(projectId, {...editor})
    expect(pasteSheetObject(b)).toBe(false)
    copySheetObject(a)
    off()
    expect(pasteSheetObject(b)).toBe(false)
    expect(submit).toHaveBeenCalledTimes(1)
  } finally {
    setProjectReadOnly(projectId, false)
    off()
    close()
  }
  expect(canPasteSnapshot(b)).toBe(false)
})

test('shared model snapshots send only source identity and playhead positions', () => {
  const projectId = 'snapshot'
  let seconds = 2
  const object = (objectKey: string) =>
    Object.assign(makeObject({fov: 1, pos: {x: 0, y: 0, z: 0}}), {
      publicApi: {},
      address: {
        projectId,
        sheetId: 'Scene',
        sheetInstanceId: 'default',
        objectKey,
      },
      sheet: {
        getSequence: () => ({
          position: seconds,
          positionSnappedToGrid: Math.round(seconds),
        }),
      },
    })
  const submit = jest.fn(async () => true)
  const close = registerOutlineEditing(projectId, {
    sheetInstanceId: 'default',
    ready: () => true,
    revision: () => 3,
    target: (uid) => ({uid, operations: ['paste_snapshot']}),
    accepts: () => true,
    submit,
    subscribe: () => () => {},
  })
  try {
    copySheetObject(object('first'))
    seconds = 3.8
    expect(pasteSheetObject(object('second'))).toBe(true)
    expect(submit).toHaveBeenCalledWith(
      [{uid: 'second', operation: 'paste_snapshot', args: ['first', 2, 4]}],
      3,
    )
  } finally {
    close()
  }
})
