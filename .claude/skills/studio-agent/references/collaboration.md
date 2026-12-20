# Shared scenes with protocol 4

Use the collaboration endpoint and delegated credential supplied by the host.
Keep the credential out of outputs and logs. Each Agent uses its own credential
and session. Use only the host-approved scene and operation scope. Send shared
writes through the collaboration SDK.

```js
import {
  createHeadlessSession,
  sharedHttp,
} from '@dreamerbird/workbench/collaboration'

const agent = createHeadlessSession({
  transport: sharedHttp(
    process.env.DREAMBIRD_SCENE_URL,
    process.env.DREAMBIRD_SCENE_TOKEN,
    process.env.DREAMBIRD_SCENE_CLIENT_ID,
    3000,
  ),
})
function requireSuccess(result) {
  if (result.ok) return result
  const actions = {
    LOCKED: 'inspect',
    CONFLICT: 'observe',
    EXPIRED: 'acquire',
    UNKNOWN: 'recover',
    OFFLINE: 'reconnect',
    DENIED: 'contactHost',
    DISABLED: 'join',
    INVALID: 'preflight',
    BOUNDARY: 'stop',
  }
  const failure = {
    ...result,
    nextAction: result.nextAction ?? actions[result.code],
  }
  throw Object.assign(new Error(result.message), {failure})
}

try {
  requireSuccess(await agent.join())
  const seen = requireSuccess(await agent.observe())
  const target = seen.targets.find((item) => item.uid === 'box-c')
  if (!target?.operations.includes('position'))
    requireSuccess({
      ok: false,
      code: 'INVALID',
      message: 'Target unavailable',
      nextAction: 'observe',
    })
  const edit = {
    uid: target.uid,
    source: 'target | position(0.75, 1.8, 0)',
  }
  requireSuccess(await agent.preflight([edit], seen.revision))
  let outcome = await agent.pipe({...edit, base: seen.revision})
  for (let attempt = 0; attempt < 3 && agent.view().pending; attempt++) {
    outcome = await agent.recover()
    if (!outcome.ok && !['UNKNOWN', 'OFFLINE', 'LOCKED'].includes(outcome.code))
      break
  }
  const requestId = agent.view().pending
  if (requestId)
    requireSuccess({
      ok: false,
      code: 'UNKNOWN',
      message:
        'The authority may have committed this request. Ask the host to check the original receipt and inspect the current scene before another write.',
      details: {requestId},
      nextAction: 'checkReceipt',
    })
  const {receipt} = requireSuccess(outcome)
  if (!receipt)
    requireSuccess({
      ok: false,
      code: 'UNKNOWN',
      message: 'Commit receipt missing',
    })
  console.log(JSON.stringify(receipt))
} catch (error) {
  console.error(
    JSON.stringify(
      error.failure ?? {
        ok: false,
        code: 'UNKNOWN',
        message: 'SDK call did not complete',
        nextAction: 'inspect',
      },
    ),
  )
  process.exitCode = 1
} finally {
  try {
    if (agent.view().lease && !agent.view().pending) await agent.cancel()
  } finally {
    await agent.close()
  }
}
```

- `box-c` is a Playground example. Match the task to a target from `observe()`,
  verify its `operations`, and use its UID as the `target` binding. Read mesh,
  rig and animation identifiers from the same observed snapshot.
- For shared Boolean edits and modifier copies, verify the target advertises
  `modeling` and, for a new Boolean, `boolean`. Use the tool UID from the same observation and follow
  [Modifier stacks and Boolean tools](studio-2.md#modifier-stacks-and-boolean-tools).
  Preflight the actual edit on the connected host before submitting.
- On the Playground fixture, `panel` accepts a topology operation with
  `source: 'target | meshEdit(' + JSON.stringify(JSON.stringify([{op: 'extrude', face: 9, delta: [0, 0, 1]}])) + ')'`.
  On `actor`, use `target | fk("mixamorigHead", [0, 0, 0.6, 0.8])`. On `film`,
  use `target | move_strip("slide", "main", start=2)`. Confirm that the current
  snapshot contains the required face, joint or strip. Submit each with its own
  observed `base`. Use `submit(edits, base)` for an atomic batch.
- Query `inspect()` for leases and `analyze(edits)` for the provisional
  dependency scope. Assign each Agent a distinct scope and have each Agent
  observe before writing. Use `pipe()` or `submit()` to manage leases
  automatically. For manual reservations, use `begin()` before preview and
  `cancel()` if you abandon it.
- For images, use a host-supplied `render` adapter and
  `observe({command: 'object model:Box C', quality: 'standard'})`. Base the edit
  on that observation's revision. The adapter renders a copy of the authority
  snapshot.
- On `LOCKED`, inspect occupancy and wait for release. On `CONFLICT` or
  `EXPIRED`, observe again and reconsider the intent before submitting. On
  `UNKNOWN`, keep the session and use `recover()` to resolve the original
  request, with a bounded attempt count and per-request timeout. On `DENIED` or
  `DISABLED`, stop writing and return the error to the host. Handle `INVALID` by
  checking the command and target. Treat `BOUNDARY` as the end of available
  personal history.
- To undo a confirmed reversible edit, call `await agent.undo()` and verify the
  new receipt. The authority checks related edits by other authors. Check
  `view().pending` and check any outstanding write before exit. Report an
  unresolved request ID to the host. Release any active preview with `cancel()`,
  then call `close()`.

Run the [shared workflow](../../../../examples/playground/devEnv/skillWorkflow.ts)
from the repository root to exercise these calls with two distinct accounts, a
local HTTP host and the modeling kernel. The fixture's FK joint is `Head`. The
workflow checks lease acquisition and release, disjoint writes, stale-base
recovery, the empty history boundary and undo receipts for position and strip edits.

```sh
pnpm --filter @dreamerbird/workbench build
node --conditions=import --import tsx examples/playground/devEnv/skillWorkflow.ts
```

Use the SDK's `code`, `details` and `nextAction` to route failures. A new lease
after expiration uses a newly inspected scene. On a stale edit, review the new
geometry and dependencies before choosing a revised edit. For uncertain writes,
the example limits recovery to three attempts, with a three-second timeout for
each HTTP request. The host may supply `DREAMBIRD_SCENE_CLIENT_ID` and retain
the association with the delegated identity. After an unresolved exit, the host
can look up the original request in its audit store, or query
`receipt(requestId)` with the original client ID and authenticated identity if
access is still available. Inspect current scene state before considering
another write.

The [Chromium workflow](../../../../examples/playground/src/collaboration.e2e.ts)
runs image observations against a room with a doorway and interior props. It
tests `floorplan`, `structure`, `interior` and a custom object angle at three
quality settings. See the
[headless collaboration guide](../../../../docs/guides/headless-collaboration.md)
for the host renderer interface.
