# DreamBird Workbench Agent Errors

How failures arrive and what to do next. Every failure — domain or transport — reaches you the same way: a JSON envelope on stderr and a non-zero exit code:

```json
{"ok": false, "error": {"code": "REVISION_CONFLICT", "message": "...", "retryable": false}}
```

Exit code 2 means a local CLI problem: `USAGE` for bad flags or missing arguments, `INVALID_ARGUMENT` for invalid JSON or an unreadable input file, or `UNAUTHORIZED` when `STUDIO_TOKEN` is missing. Exit code 1 includes transport errors and bridge failures, including `INVALID_ARGUMENT` from the bridge. For a bridge failure, the CLI places the original bridge error in `error.details`. Read its diagnostic fields under `error.details.details` when present. Decide from `error.code` and `error.retryable`.

## Lifecycle: not ready, disposed, no scene

`API_NOT_READY`, `API_DISPOSED`, `SCENE_UNAVAILABLE`

1. Run `node .claude/skills/studio-agent/scripts/scene-api.mjs health`.
2. `scene: "connected"` means the Workbench page is attached; `scene: "unavailable"` means no page is connected — wait and re-check, or ask the deployer to open/refresh the Workbench page.
3. `API_DISPOSED` means the page was torn down mid-session: abandon in-flight assumptions, re-run `health` until a fresh scene connects, then re-read state (`scene.getSnapshot`) before any write. Old command results and job outcomes are not trustworthy across a dispose.

## Contract: unknown command, missing capability

`COMMAND_NOT_FOUND`, `CAPABILITY_UNAVAILABLE`

- Re-fetch `schema` (or check [commands.md](commands.md)) and use a command the runtime actually declares — never guess command names or argument shapes.
- `CAPABILITY_UNAVAILABLE` (for example a host that cannot encode video) is a property of the deployment, not a transient fault: stop and report; retrying cannot fix it.

## Arguments and IDs

`INVALID_ARGUMENT`, `INVALID_ID_KIND`

- Fix the call against the command's schema in [commands.md](commands.md): compound props need complete values, `propPath` is an array of segments, `additionalProperties` is closed — extra fields are rejected.
- Scene IDs are typed (`model:`, `camera:`, `anchor:`, `path:`). `INVALID_ID_KIND` means the ID's prefix does not match what the command expects — re-read `objects.list` and take the ID verbatim.

## Not found

`OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `PATH_POINT_NOT_FOUND`, `KEYFRAME_NOT_FOUND`, `JOB_NOT_FOUND`, `FILE_NOT_FOUND`

- Re-list before anything else: `objects.list`, `assets.list`, `jobs.get`. Scene state changes under you; an ID from an earlier read may be gone.
- `FILE_NOT_FOUND` on download means the bridge-side temp file expired — re-run the producing command (`exports.startVideo`, upload) instead of retrying the download.

For `PATH_POINT_NOT_FOUND` read `paths.get` again. Match the requested point using the current ordered list before issuing another edit.

## Concurrency

`REVISION_CONFLICT`

- Re-read the object or snapshot, re-decide from fresh props, retry with the new `expectedRevision`. See [workflows.md](workflows.md) recipe 6a. Never drop `expectedRevision` to force the write.

## State preconditions

`INVALID_STATE`

- For a busy editor, inspect `context.inspect` and let the user finish or cancel the active tool. For a failed `require_context`, read the error's context guidance, then the selection and scene again even if the revision is unchanged. Validate any revised script, then submit with a new request ID. If an edit already succeeded, resume from the first unfinished operation.
- A precondition failed (pose session in progress, property already sequenced, path editing state, and so on). Read the relevant state — `objects.get`, `animations.getStatus`, `sequence.getState` — to learn which precondition, then either satisfy it or stop. Retrying the identical call cannot help.

- For a path, inspect `paths.get`. Supply a first position before closing or sampling an empty path. An open path's final point has no outgoing segment. To change an animated camera setting, use `keyframes.set` on the camera property and omit that field from `cameras.bindPath`.
- For `sequence.frameView` check `sequence.getView.expanded` and the current selection filter. `all` requires visible keys. Curve mode requires a numeric track. A display change should leave scene timing intact.
- For action keyframes, check the channel and source times with `actions.get`. Keep one key per channel and move keys to free times. Check `canApplyToAll` before changing shared actions. When the affected strip is open in the action editor, wait for the editor to apply or cancel the session. For shared edits, every affected strip must support the resulting channels and key times.
- For timeline conflicts, read `animationStrips.list` or `characterPathClips.list`, then compare the occupied ranges in milliseconds. Moving to a different track cannot resolve two strips writing the same channel at the same time. When a path clip returns `pathId: null`, find the intended replacement in `scene.getSnapshot` before explicitly rebinding it.
- If the requested end exceeds the sequence, check `sequence.getState` and convert its length from seconds to milliseconds. Adjust the clip to the requested shot range or extend the sequence when the requested shot requires it.

## Jobs

`JOB_NOT_CANCELABLE`, `JOB_CANCELLED`

- Poll with `wait` (or `job`) until a terminal state: `succeeded`, `failed`, `cancelled`. Keep polling `pending` and `running` jobs. If `wait` times out, resume with the existing job ID.
- A `failed` job carries a structured `error` in its snapshot — read it (`job <jobId>`) and stop; do not re-issue the same job until the cause is addressed.
- `JOB_NOT_CANCELABLE` means the job is past the point where cancellation applies — let it finish and read the result.

## Auth and origin

`UNAUTHORIZED`, `FORBIDDEN`

- Token, CORS whitelist, and listen address are deployer configuration. Hand the failure back to the deployer — never try to bypass: no origin spoofing, no scanning for tokens, no downgrading to another endpoint.
- The token comes only from `STUDIO_TOKEN`; the CLI attaches the authorization header itself. Never print the token, and never write it into files, logs, or command output.

## Transport, storage, and resource limits

`NETWORK_ERROR`, `STORAGE_ERROR`, `RESOURCE_LOAD_FAILED`, `PAYLOAD_TOO_LARGE`

- Honor `retryable` for delivery faults. A write that times out or loses its transport response is unresolved, even when the CLI reports a generic `NETWORK_ERROR` without the flag. For an unresolved write, resolve delivery against the same session before considering a retry; use the original requestId when retrying the exact message (see [workflows.md](workflows.md) recipe 6b). A definitive domain failure is not a delivery fault.
- `RESOURCE_LOAD_FAILED` means asset data could not be decoded or loaded (model mount, animation clip). Pick another asset or re-import; the failure is in the data, not in transient state.
- `PAYLOAD_TOO_LARGE` is a deployer-tuned limit on commands and uploads — compress or split the payload, or ask the deployer to raise the limit. Retrying the same bytes cannot succeed.

## Partial and internal failures

`PARTIAL_FAILURE`, `INTERNAL_ERROR`

- `PARTIAL_FAILURE` `details` list what completed, what failed, and any asset or object IDs already created. Continue or clean up from those IDs — do not blindly re-run the whole command, and do not assume nothing happened.
- `INTERNAL_ERROR`: capture the requestId you sent and report it to the deployer with the error envelope. Treat as not retryable unless `retryable` says otherwise.

## Asset operations do not undo

`assets.delete`, `assets.rename`, `assets.importModel`, `assets.importModels`, `assets.saveModel`, `modeling.bakeAsset`, and `poses.saveCurrent` are `Undoable: none` — they bypass Theatre history. `history.undo` does not roll them back. Confirm before destructive asset operations, and recover from mistakes by re-importing or re-creating, not by undo.

## Client-side CLI codes

These originate in `scene-api.mjs` itself, never from the bridge:

- `USAGE` (exit 2): wrong flags or missing positional arguments. Fix the command line.
- `FILE_EXISTS`: **client-side only** — the bridge never emits it. `download` refuses to overwrite an existing local file. Choose another output path, or pass `--force` only when overwriting is deliberate.
- `CLI_ERROR`: a local filesystem or runtime failure (cannot write output, unexpected exception). Inspect the message; the scene state is untouched.

## Error details hygiene

Server diagnostics reach stderr in the CLI error envelope. The bridge never includes HTTP headers in errors, but `details` can carry server-side messages or paths — inspect them before pasting into shared logs or public channels.

## Maintainer note: running the skill tests

On Node 24, pass the test files as a glob — a directory argument is broken:

```bash
node --test .claude/skills/studio-agent/tests/*.test.mjs
```
