import {AgentApiError} from '../errors'

export const maxScriptLength = 32768
export const maxSteps = 128
type Token = {text: string; line: number; column: number}
type Value = string | number | boolean | {ref: string} | Value[]
export type Call = Token & {
  target?: string
  binding?: string
  args: Value[]
  options: Map<string, Value>
}

export function invalid(at: Token, message: string): never {
  throw new AgentApiError(
    'INVALID_ARGUMENT',
    'Pipe ' + at.line + ':' + at.column + ' ' + message,
    {
      details: {line: at.line, column: at.column, token: at.text.slice(0, 60)},
    },
  )
}

// The scene layer only accepts literal values and references. No JS expressions,
// member access or nested calls. Geometry recipes stay opaque to this parser.
const identifier = /^[_\p{ID_Start}][_\p{ID_Continue}]*$/u
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
function tokenize(script: string) {
  if (script.length > maxScriptLength)
    throw new AgentApiError('PAYLOAD_TOO_LARGE', 'Pipe 脚本超过长度限制')
  const tokens: Token[] = []
  const pattern =
    /[ \t\r]+|#[^\n]*|"(?:[^"\\\n]|\\[^\n])*"|[_\p{ID_Start}][_\p{ID_Continue}]*|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|./gu
  const lines = script.split('\n')
  lines.forEach((source, index) => {
    for (const match of source.matchAll(pattern)) {
      const text = match[0]
      if (/^[\s#]/.test(text)) continue
      tokens.push({text, line: index + 1, column: match.index! + 1})
    }
  })
  tokens.push({
    text: '',
    line: lines.length,
    column: lines[lines.length - 1].length + 1,
  })
  return tokens
}

export function parseScenePipe(script: string): Call[] {
  const tokens = tokenize(script)
  let i = 0
  const peek = () => tokens[i]
  function take(text: string) {
    if (peek().text !== text) return false
    i++
    return true
  }
  function expect(text: string) {
    if (!take(text)) invalid(peek(), '需要 ' + text)
  }
  function name() {
    const token = peek()
    if (
      !identifier.test(token.text) ||
      ['true', 'false', '__proto__', 'constructor', 'prototype'].includes(
        token.text,
      )
    )
      invalid(token, '需要有效标识符')
    i++
    return token
  }
  function value(depth = 0): Value {
    const token = peek()
    if (depth > 4) invalid(token, '参数嵌套过深')
    if (take('[') || take('(')) {
      const close = token.text === '[' ? ']' : ')'
      const items: Value[] = []
      while (!take(close)) {
        items.push(value(depth + 1))
        if (!take(',')) {
          expect(close)
          break
        }
      }
      return items
    }
    if (take('true')) return true
    if (take('false')) return false
    if (token.text.startsWith('"')) {
      i++
      try {
        return JSON.parse(token.text) as string
      } catch {
        invalid(token, '字符串格式错误')
      }
    }
    if (numeric.test(token.text)) {
      i++
      const n = Number(token.text)
      if (!Number.isFinite(n)) invalid(token, '需要有限数值')
      return n
    }
    return {ref: name().text}
  }

  const calls: Call[] = []
  function call(token: Token, target?: string, binding?: string) {
    if (calls.length >= maxSteps) invalid(token, '操作数量超过 ' + maxSteps)
    expect('(')
    const args: Value[] = []
    const options = new Map<string, Value>()
    while (!take(')')) {
      if (tokens[i + 1]?.text === '=') {
        const key = name()
        expect('=')
        if (options.has(key.text)) invalid(key, '重复参数 ' + key.text)
        options.set(key.text, value())
      } else {
        if (options.size) invalid(peek(), '位置参数必须在命名参数前')
        args.push(value())
      }
      if (!take(',')) {
        expect(')')
        break
      }
    }
    calls.push({...token, args, options, target, binding})
  }
  while (peek().text) {
    const first = name()
    const globalCall = peek().text === '('
    if (take('=')) call(name(), undefined, first.text)
    else if (peek().text === '(') call(first)
    else if (peek().text !== '|') invalid(first, '需要赋值、调用或管道')
    while (take('|')) {
      if (globalCall) invalid(first, '全局操作不能连接管道')
      call(name(), first.text)
    }
    if (!take(';') && peek().text && peek().line === tokens[i - 1].line)
      invalid(peek(), '语句之间需要换行或分号')
  }
  if (!calls.length) invalid(peek(), '脚本为空')
  return calls
}
