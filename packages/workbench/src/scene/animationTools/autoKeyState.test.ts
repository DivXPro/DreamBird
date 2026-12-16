import {getAutoKey, setAutoKey, subscribeAutoKey} from './autoKeyState'

test('auto key is opt-in and notifies only on changes', () => {
  setAutoKey(false)
  const listener = jest.fn()
  const unsubscribe = subscribeAutoKey(listener)
  expect(getAutoKey()).toBe(false)
  setAutoKey(true)
  setAutoKey(true)
  expect(getAutoKey()).toBe(true)
  expect(listener).toHaveBeenCalledTimes(1)
  unsubscribe()
  setAutoKey(false)
  expect(listener).toHaveBeenCalledTimes(1)
})
