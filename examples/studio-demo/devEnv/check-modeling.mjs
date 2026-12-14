import {readFileSync} from 'node:fs'

// Fail even if Playwright discovered other tests or a whole file was skipped.
const report = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const listed = process.argv[3] === '--list'
const counts = new Map(
  ['modeling', 'modeling-http', 'modeling-frames'].map((name) => [
    name + '.e2e.ts',
    0,
  ]),
)
function visit(suite) {
  for (const spec of suite.specs ?? []) {
    const file = spec.file.split('/').pop()
    if (!counts.has(file) || !spec.title.startsWith('M4 ')) continue
    for (const test of spec.tests) {
      if (test.projectName !== 'chromium') continue
      if (
        test.expectedStatus !== 'passed' ||
        (!listed && test.results.at(-1)?.status !== 'passed')
      )
        throw new Error(
          'Missing, skipped or unsuccessful modeling test: ' + spec.title,
        )
      counts.set(file, counts.get(file) + 1)
    }
  }
  for (const child of suite.suites ?? []) visit(child)
}
visit(report)
for (const [file, n] of counts) {
  if (!n) throw new Error('No M4 Chromium coverage in ' + file)
  console.log(file, n, listed ? 'discovered' : 'passed')
}
