import React, {useMemo, useRef, useState} from 'react'

type TokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'number'
  | 'keyword'
  | 'function'
  | 'property'
  | 'operator'

type Token = {value: string; kind: TokenKind}

const tokenPattern =
  /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b(?:base|false|null|result|true)\b)|(\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|([A-Za-z_]\w*)(?=\s*\()|([A-Za-z_]\w*)(?=\s*=)|([A-Za-z_]\w*)|([|[\]{}(),.+\-*/=:;])/gi

function tokenize(line: string): Token[] {
  const tokens: Token[] = []
  let last = 0
  for (const match of line.matchAll(tokenPattern)) {
    const index = match.index
    if (index > last)
      tokens.push({value: line.slice(last, index), kind: 'plain'})
    const [value] = match
    const kind: TokenKind = match[1]
      ? 'comment'
      : match[2]
        ? 'string'
        : match[3]
          ? 'keyword'
          : match[4]
            ? 'number'
            : match[5]
              ? 'function'
              : match[6]
                ? 'property'
                : match[7]
                  ? 'plain'
                  : 'operator'
    tokens.push({value, kind})
    last = index + value.length
  }
  if (last < line.length) tokens.push({value: line.slice(last), kind: 'plain'})
  return tokens
}

export function RecipeScriptEditor({
  value,
  onChange,
  label,
  meta,
  disabled,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  meta?: string
  disabled?: boolean
}) {
  const lines = useMemo(() => value.split('\n'), [value])
  const [cursor, setCursor] = useState({line: 1, column: 1})
  const highlight = useRef<HTMLPreElement>(null)
  const gutter = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const position = (element: HTMLTextAreaElement) => {
    const prefix = element.value.slice(0, element.selectionStart)
    const rows = prefix.split('\n')
    setCursor({line: rows.length, column: rows[rows.length - 1].length + 1})
  }
  const syncScroll = (element: HTMLTextAreaElement) => {
    if (highlight.current) {
      highlight.current.scrollTop = element.scrollTop
      highlight.current.scrollLeft = element.scrollLeft
    }
    if (gutter.current) gutter.current.scrollTop = element.scrollTop
  }
  return (
    <div className="cs-recipe-code-editor" data-studio-recipe-script>
      <div className="cs-recipe-code-meta">
        <span>{meta}</span>
        <output className="cs-recipe-code-cursor" aria-live="polite">
          {cursor.line}:{cursor.column}
        </output>
      </div>
      <div className="cs-recipe-code-body">
        <div className="cs-recipe-code-gutter" ref={gutter} aria-hidden>
          {lines.map((_, index) => (
            <span key={index}>{index + 1}</span>
          ))}
        </div>
        <div className="cs-recipe-code-pane">
          <pre className="cs-recipe-code-highlight" ref={highlight} aria-hidden>
            <code>
              {lines.map((line, index) => (
                <React.Fragment key={index}>
                  {tokenize(line).map((token, tokenIndex) => (
                    <span
                      key={tokenIndex}
                      className={
                        token.kind === 'plain'
                          ? undefined
                          : `cs-recipe-token-${token.kind}`
                      }
                    >
                      {token.value}
                    </span>
                  ))}
                  {index < lines.length - 1 ? '\n' : null}
                </React.Fragment>
              ))}
            </code>
          </pre>
          <textarea
            ref={input}
            aria-label={label}
            value={value}
            onChange={(event) => {
              onChange(event.currentTarget.value)
              position(event.currentTarget)
            }}
            onScroll={(event) => syncScroll(event.currentTarget)}
            onSelect={(event) => position(event.currentTarget)}
            onKeyUp={(event) => position(event.currentTarget)}
            onClick={(event) => position(event.currentTarget)}
            disabled={disabled}
            spellCheck={false}
            maxLength={8192}
            wrap="off"
          />
        </div>
      </div>
    </div>
  )
}
