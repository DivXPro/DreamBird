import {
  registerSequenceLengthEditing,
  setProjectReadOnly,
  getProjectUserEditing,
} from '@dreamerbird/workbench/projectUserEditing'
import {beginSharedLengthEdit} from './lengthEditing'

test('a length gesture belongs to one live scene instance, revision and session', () => {
  const address = {
    projectId: 'length',
    sheetId: 'Scene',
    sheetInstanceId: 'default',
  }
  let base = 4
  const submit = jest.fn(async () => true)
  const editor = {
    ready: () => true,
    revision: () => base,
    sheetInstanceId: 'default',
    subscribe: () => () => {},
    submit,
  }
  setProjectReadOnly('length', true)
  const off = registerSequenceLengthEditing('length', editor)
  try {
    expect(
      beginSharedLengthEdit({...address, sheetId: 'Other'}),
    ).toBeUndefined()
    expect(
      beginSharedLengthEdit({...address, sheetInstanceId: 'other'}),
    ).toBeUndefined()
    const stale = beginSharedLengthEdit(address)!
    base++
    stale.commit(2)
    expect(submit).not.toHaveBeenCalled()
    const current = beginSharedLengthEdit(address)!
    current.commit(4)
    current.commit(8)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit).toHaveBeenCalledWith(4, 5)
    const closed = beginSharedLengthEdit(address)!
    off()
    closed.commit(3)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(getProjectUserEditing('length').guard()()).toBe(false)
  } finally {
    off()
    setProjectReadOnly('length', false)
  }
})
