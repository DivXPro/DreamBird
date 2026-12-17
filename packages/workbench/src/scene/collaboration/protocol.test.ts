import {submitRemotePosition} from './protocol'
import type {RemoteScene} from './remote'

test('Pipe carries an explicit baseline and cannot switch the bound target', async () => {
  const move = jest.fn()
  const client = {move} as unknown as RemoteScene
  const input = {
    uid: 'stable-1',
    baseRevision: 13,
    source: 'target | position(1, 2, 3)',
  }
  await submitRemotePosition(client, input)
  expect(move).toHaveBeenCalledWith('stable-1', [1, 2, 3], 13)
  for (const override of [
    {baseRevision: NaN},
    {source: 'other | position(1,2,3)'},
    {source: 'target | position(1,2,3) | rotate(1,2,3)'},
  ]) {
    await expect(
      submitRemotePosition(client, {...input, ...override}),
    ).rejects.toThrow()
  }
  expect(move).toHaveBeenCalledTimes(1)
})
