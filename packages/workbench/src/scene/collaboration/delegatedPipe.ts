import {invalid, parseScenePipe} from '../agent/pipe/parser'

/** Parse the only Scene Pipe operation permitted by the delegated API. */
export function parseDelegatedMove(source: string): {
  uid: string
  position: [number, number, number]
} {
  const calls = parseScenePipe(source)
  const call = calls[0]
  if (
    calls.length !== 1 ||
    call.text !== 'position' ||
    !call.target ||
    call.binding ||
    call.options.size !== 0 ||
    call.args.length !== 3 ||
    !call.args.every((arg) => typeof arg === 'number' && Number.isFinite(arg))
  )
    invalid(call, '只支持单个对象的静态 position(x, y, z)')
  return {uid: call.target!, position: call.args as [number, number, number]}
}
