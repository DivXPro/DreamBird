// One SDK client per process, using only the installed public entrypoint.
import assert from 'node:assert/strict'
import {
  createHeadlessSession,
  sharedHttp,
} from '@dreamerbird/workbench/collaboration'

const [url, actor, uid, x] = process.argv.slice(2)
const client = createHeadlessSession({transport: sharedHttp(url, actor)})
try {
  assert.ok((await client.join()).ok)
  const result = await client.pipe({
    uid,
    base: 2,
    source: 'target | position(' + Number(x) + ',1,0)',
  })
  assert.ok(result.ok && result.receipt, JSON.stringify(result))
  process.stdout.write(
    JSON.stringify({pid: process.pid, receipt: result.receipt}),
  )
} finally {
  await client.close()
}
