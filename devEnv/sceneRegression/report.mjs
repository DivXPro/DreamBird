// Keep this reader independent from both test engines so a crash or an empty
// discovery result still produces a useful, failing report.
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join, relative} from 'node:path'

const html = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const stages = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
export function evaluate(cases, metrics, ids, errors = []) {
  const failures = [...errors]
  const names = new Set()
  for (const item of cases) {
    if (names.has(item.title)) failures.push('Duplicate ' + item.title)
    names.add(item.title)
    if (item.status !== 'passed')
      failures.push(item.title + ' • ' + item.status)
  }
  for (const stage of stages)
    if (!cases.some((t) => t.title.startsWith(stage + ' ')))
      failures.push('Missing ' + stage)
  for (const id of ids)
    if (!cases.some((t) => t.title.startsWith('T1 ' + id + ' ')))
      failures.push('Missing ' + id)
  for (let i = 1; i <= 10; i++) {
    const key = 'T4 MD' + String(i).padStart(2, '0')
    if (!cases.some((t) => t.title.startsWith(key + ' ')))
      failures.push('Missing ' + key)
  }
  for (const stage of ['T2', 'T3', 'T4', 'T6']) {
    if (!metrics.some((m) => m.stage === stage && m.limit !== undefined))
      failures.push('Missing measured checks for ' + stage)
  }
  for (const {stage, name, value, limit} of metrics) {
    if (
      !Number.isFinite(value) ||
      (limit !== undefined && (!Number.isFinite(limit) || value > limit))
    )
      failures.push(stage + ' ' + name + ' invalid or over limit')
  }
  return {passed: failures.length === 0, failures, cases, metrics}
}

export function collect(dir, scenes, errors) {
  const cases = [],
    metrics = []
  function consume(file, read) {
    try {
      read(JSON.parse(readFileSync(join(dir, file), 'utf8')))
    } catch (e) {
      errors.push(file + ' • ' + e.message)
    }
  }
  consume('jest.json', (report) => {
    if (!report.success) errors.push('Jest failed')
    for (const suite of report.testResults) {
      for (const test of suite.assertionResults) {
        const title = test.title
        if (/^T[2-7] /.test(title))
          cases.push({
            title,
            status: test.status,
            ms: test.duration,
            error: test.failureMessages.join('\n'),
          })
      }
    }
  })
  function visit(suite) {
    for (const child of suite.suites ?? []) visit(child)
    for (const spec of suite.specs ?? [])
      for (const test of spec.tests) {
        const last = test.results.at(-1)
        const samples = []
        for (const a of last?.attachments ?? [])
          if (a.name.startsWith('samples-')) {
            const point = JSON.parse(Buffer.from(a.body, 'base64').toString())
            samples.push(point)
          }
        cases.push({
          title: spec.title,
          status: last?.status ?? 'missing',
          ms: last?.duration,
          error: last?.error?.message,
          samples,
        })
      }
  }
  consume('playwright.json', visit)
  for (const stage of ['T2', 'T3', 'T4', 'T6']) {
    consume(stage.toLowerCase() + '.json', (list) => {
      for (const m of list) metrics.push({...m, stage})
    })
  }
  for (const [stage, count] of Object.entries({T2: 5, T3: 3, T6: 2, T7: 3})) {
    if (cases.filter((t) => t.title.startsWith(stage + ' ')).length < count)
      errors.push('Incomplete ' + stage + ' coverage')
  }
  for (const scene of scenes) {
    const observed = cases.find((t) =>
      t.title.startsWith('T1 ' + scene.id + ' '),
    )?.samples
    if (!observed?.length || observed.length !== scene.samples.length) {
      errors.push('Missing samples for ' + scene.id)
      continue
    }
    const distances = observed.map(({world, time}, i) => {
      const [seconds, x, z] = scene.samples[i]
      if (
        time !== seconds ||
        !Array.isArray(world) ||
        world.length !== 3 ||
        !world.every(Number.isFinite)
      )
        return NaN
      return 1000 * Math.hypot(world[0] - x, world[2] - z)
    })
    metrics.push({
      stage: 'T1',
      name: scene.id + ' max XZ error',
      unit: 'mm',
      value: Math.max(...distances),
      limit: scene.toleranceMm,
    })
  }
  return evaluate(
    cases,
    metrics,
    scenes.map((s) => s.id),
    errors,
  )
}

export function render(result, images = []) {
  const {cases, metrics, passed, failures} = result
  const rows = cases
    .map(
      (t) =>
        '<tr><td>' +
        html(t.title) +
        '</td><td>' +
        html(t.status) +
        '</td><td>' +
        html(t.ms ?? '–') +
        '</td></tr>' +
        (t.error || t.samples?.length
          ? '<tr><td colspan="3"><details><summary>Details</summary><pre>' +
            html(t.error || JSON.stringify(t.samples, null, 2)) +
            '</pre></details></td></tr>'
          : ''),
    )
    .join('')
  const numbers = metrics
    .map(
      (m) =>
        '<tr><td>' +
        html(m.stage + ' ' + m.name) +
        '</td><td>' +
        html(m.value) +
        ' ' +
        html(m.unit) +
        '</td><td>' +
        html(m.limit ?? '–') +
        '</td></tr>',
    )
    .join('')
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>DreamBird scene regression</title>' +
    '<style>body{margin:auto;max-width:1050px;padding:32px;background:#111415;color:#e7eaea;font:15px/1.55 system-ui}h1,h2,summary{color:#9adaC6}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}td,th{padding:6px;text-align:left;border-bottom:1px solid #363d40}pre{white-space:pre-wrap;overflow-wrap:anywhere}section{color:#ffb4ab}img{max-width:100%}summary{cursor:pointer}figure{margin:12px 0}</style>' +
    '<h1>DreamBird · ' +
    (passed ? 'PASS' : 'FAIL') +
    '</h1><p>' +
    cases.filter((t) => t.status === 'passed').length +
    ' / ' +
    cases.length +
    ' tests · ' +
    metrics.length +
    ' measurements</p><section><pre>' +
    html(failures.join('\n')) +
    '</pre></section>' +
    images
      .map(
        ({name, src}) =>
          '<figure><figcaption>' +
          html(name) +
          '</figcaption><img loading="lazy" alt="' +
          html(name) +
          '" src="' +
          html(src) +
          '"></figure>',
      )
      .join('') +
    '<h2>Scenarios</h2><table><tr><th>Test</th><th>Status</th><th>ms</th></tr>' +
    rows +
    '</table><h2>Measurements</h2><table><tr><th>Metric</th><th>Value</th><th>Upper limit</th></tr>' +
    numbers +
    '</table></html>'
  )
}

export function writeReport(dir, result) {
  const images = []
  function walk(path) {
    for (const entry of readdirSync(path, {withFileTypes: true})) {
      const file = join(path, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile() && file.endsWith('.png'))
        images.push({
          name: relative(dir, file),
          src: 'data:image/png;base64,' + readFileSync(file).toString('base64'),
        })
    }
  }
  walk(dir)
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2))
  writeFileSync(join(dir, 'index.html'), render(result, images))
}
