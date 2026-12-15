import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

// Require each existing milestone and the independent path-tools regression.
export const required = [
  ...['modeling.e2e.ts', 'modeling-http.e2e.ts', 'modeling-frames.e2e.ts'].map(
    (file) => [file, 'M4 '],
  ),
  ...[
    'M5 ',
    'M6 ',
    'M13 ',
    'M14 ',
    'M15 ',
    'M16 ',
    'M17 ',
    'M18 ',
    'M19 ',
    'M20 ',
    'M21 ',
    'M22 ',
  ].map((title) => ['modeling.e2e.ts', title]),
  [
    'takeover.e2e.ts',
    'path tools allow direct drag, undo, shared gizmos and modal G/R/S',
  ],
]

export function check(report, listed = false) {
  const counts = required.map(() => 0)
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      const file = spec.file.split(/[\\/]/).pop()
      const index = required.findIndex(
        ([f, title]) => f === file && spec.title.startsWith(title),
      )
      const milestone =
        /^M(?:[4-9]|1[0-9]|2[0-2]) /.test(spec.title) &&
        file.startsWith('modeling')
      if (index < 0 && !milestone) continue
      for (const test of spec.tests ?? []) {
        if (test.projectName !== 'chromium') continue
        if (
          test.expectedStatus !== 'passed' ||
          (!listed && test.results?.at(-1)?.status !== 'passed')
        )
          throw new Error(
            'Missing, skipped or unsuccessful modeling test: ' + spec.title,
          )
        if (index >= 0) counts[index]++
      }
    }
    for (const child of suite.suites ?? []) visit(child)
  }
  visit(report)
  required.forEach(([file, title], i) => {
    if (!counts[i])
      throw new Error(`No Chromium coverage for ${title} in ${file}`)
    console.log(file, title, counts[i], listed ? 'discovered' : 'passed')
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  check(
    JSON.parse(readFileSync(process.argv[2], 'utf8')),
    process.argv[3] === '--list',
  )
