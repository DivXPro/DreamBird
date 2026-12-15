import {test} from 'node:test'
import assert from 'node:assert/strict'
import {check, required} from './check-modeling.mjs'

const report = () => ({
  suites: [
    {
      specs: required.map(([file, title]) => ({
        file,
        title: title + ' case',
        tests: [
          {
            projectName: 'chromium',
            expectedStatus: 'passed',
            results: [{status: 'passed'}],
          },
        ],
      })),
    },
  ],
})
test('accepts discovered and passed required cases', () => {
  check(report(), true)
  check(report())
})
test('rejects missing, skipped, failed and non-Chromium cases', () => {
  for (const change of [
    (r) => r.suites[0].specs.pop(),
    (r) => {
      r.suites[0].specs[0].tests[0].expectedStatus = 'skipped'
    },
    (r) => {
      r.suites[0].specs[0].tests[0].results[0].status = 'failed'
    },
    (r) => {
      r.suites[0].specs[0].tests[0].projectName = 'firefox'
    },
  ]) {
    const r = report()
    change(r)
    assert.throws(() => check(r))
  }
})
