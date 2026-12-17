import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluate, render, collect} from './report.mjs'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const metrics = ['T2', 'T3', 'T4', 'T6'].map((stage) => ({
  stage,
  name: 'distance',
  value: 1,
  limit: 1,
  unit: 'mm',
}))
const cases = [
  'T1 AN01 walk',
  'T2 compare',
  'T3 feet',
  'T5 overlay',
  'T6 bake',
  'T7 reload',
  ...Array.from(
    {length: 10},
    (_, i) => 'T4 MD' + String(i + 1).padStart(2, '0') + ' mesh',
  ),
].map((title) => ({title, status: 'passed'}))
test('counts only complete, executed scenarios', () => {
  assert.ok(evaluate(cases, metrics, ['AN01']).passed)
  assert.ok(!evaluate(cases, metrics, ['AN02']).passed)
  assert.ok(!evaluate(cases.slice(0, -1), metrics, []).passed)
  assert.ok(!evaluate([...cases, cases[0]], metrics, []).passed)
  assert.ok(
    !evaluate(
      cases.map((t, i) => (i ? t : {...t, status: 'skipped'})),
      metrics,
      [],
    ).passed,
  )
})
test('missing telemetry, NaN, serialized null and drift fail the run', () => {
  assert.ok(!evaluate(cases, [], []).passed)
  for (const value of [null, NaN, Infinity, 1.001])
    assert.ok(!evaluate(cases, [...metrics, {...metrics[0], value}], []).passed)
})
test('empty run and escaped diagnostic text never create a false green report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'db-scenes-'))
  try {
    const report = collect(dir, [], ['<script>alert(1)</script>'])
    assert.ok(!report.passed)
    assert.doesNotMatch(render(report), /<script>/)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})
