# DreamBird scene regression

Run these checks from the repository root on Linux. The reference environment
uses Node 24, the pnpm version pinned in package.json, Blender 4.3.2 and
Chromium 156 on Debian 13. Install the fonts listed in
[the CI workflow](../../.github/workflows/scene-regression.yml) for screenshot
comparisons.

```sh
pnpm install --frozen-lockfile
pnpm run build:ts
pnpm --filter @dreamerbird/workbench build:scene
pnpm test:scenes
```

Set `BLENDER_BIN` if Blender is outside PATH. Set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to override /usr/bin/chromium or install
the Playwright browser when no system browser exists. Keep ports 5379 and 24697
available or override `DREAMBIRD_TEST_PORT` and `DREAMBIRD_BRIDGE_PORT`. The
runner starts its own Playground and test bridge.

Each invocation prints a fresh `scene-results/run-*/index.html` path. Open it
offline for individual timings, sampled coordinates, numeric tolerances,
reference images and any captured failures. Use `result.json` for automation.
The summary counts named scenarios. Jest also runs the other tests in those
files and a failure in any of them fails the command. GitHub Actions retains the
run directory for 14 days, including browser image diffs on mismatches.

## Coverage

| Stage | Exercise                                                                                                                  | Evidence                                                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| T1    | Validate and run Pipe in Chromium, seek forward and backward, edit and undo a partially keyed trajectory                  | World XZ distance in millimetres at each manifest sample and key restoration                                            |
| T2    | Launch a factory-reset Blender subprocess with generated data                                                             | F-curves, reflected parent transforms, box corners, camera tracking and projection compared numerically                 |
| T3    | Evaluate a synthetic skeleton at 60 Hz on the ground and a moving platform, then test a closed path                       | Contact drift, ground penetration, hand error and seam continuity                                                       |
| T4    | Execute MD01–MD10 against the Workbench Rust WASM kernel                                                                  | Analytic solid checks, topology and invalid input, modifier order, multi-object edits and a 1,024-shell mesh            |
| T5    | Add a box, enter edit mode, select a face and resize the Workbench                                                        | Two tight viewport crops and dark desktop and light narrow screenshots                                                  |
| T6    | Compare playback, baked evaluation and export at 30 Hz including the last key and adjacent clips                          | Eight world transforms per sample before drawing. Encoding and decoded pixel fidelity are outside this comparison       |
| T7    | Round-trip a historical Core fixture and current Workbench properties, then reload a Pipe scene in a new browser document | Key types, assets, transforms, character contacts, mesh and modifier state, editing and undo after reload               |
| T8    | Collect Jest and Playwright results and metrics, verify the report reader and upload artifacts                            | Missing stages, skipped or duplicated scenarios, incomplete samples, non-finite values and exceeded limits fail the run |

## Adding and reviewing cases

Add a UTF-8 script under `pipe/` and a unique entry in
[manifest.json](pipe/manifest.json). Each sample is
`[seconds, xMetres, zMetres]`. Preserve the order to test reverse seeks. Specify
an actor alias, expected track count and a justified tolerance in millimetres.
Keep theoretical inputs independent of generated outputs. Use
[solids.json](modeling/solids.json) for the solid dimensions.

Screenshot baselines are reviewed files. Compare actual, expected and diff
images first. Recreate baselines only for intentional UI changes in the
reference environment.

```sh
cd examples/playground
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium pnpm exec playwright test -c devEnv/playwright.scenes.config.ts t5.e2e.ts --update-snapshots
```

Inspect the four PNG changes and rerun the suite without the update flag. Record
browser, font or renderer changes separately from product changes.

## Design references

The approach draws on Blender's
[animation](https://github.com/blender/blender/tree/main/tests/python),
[constraint](https://github.com/blender/blender/blob/main/tests/python/bl_constraints.py)
and
[overlay](https://github.com/blender/blender/blob/main/tests/python/overlay_render_tests.py)
regression patterns. DreamBird generates its own inputs and uses a separate
Blender process as a numerical reference only in T2. These tests and fixtures
are independently authored under the repository's Apache-2.0 license.
