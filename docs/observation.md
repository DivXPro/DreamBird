# Observe a scene in one capture

Use a mounted isolated Workbench renderer. Request a job, then read its PNG Blob through the existing jobs API.

```ts
const {jobId} = await api.exports.captureFrame({
  camera: {observe: 'scene'},
  quality: 'standard',
  timeMs: 0,
})
```

The optional top-level `quality` field only applies to observations. A square tile measures 256 px for `draft`, 512 px for `standard` (default), or 768 px for `high`. Observation layouts determine the PNG dimensions and take precedence over `output` and `aspectRatio`. Read the actual width and height from the completed job.

| Views | Grid | Standard PNG |
| --- | --- | --- |
| 1–3 | One row | 512–1536 × 512 |
| 4 | 2 × 2 | 1024 × 1024 |
| 5–6 | 3 × 2 | 1536 × 1024 |
| 7–8 | 4 × 2 | 2048 × 1024 |
| 9 | 3 × 3 | 1536 × 1536 |

For five and seven views the plan spans two cells to fill the row without stretching the geometry. Use draft for repeated layout checks and high for inspecting an individual target.

Pass one command in `camera.observe`. It cannot be combined with a camera key or task ID.

| Command | Sheet |
| --- | --- |
| scene | Horizontal section, opposing exterior views and complementary candidates |
| object model:Desk | Isolated local front, right, top and isometric views |
| angle 135 25 model:Desk | Isolated azimuth and elevation in integer degrees, measured from local +Z toward +X and above the XZ plane |
| focus model:Desk | Nearby geometry retained with near planes outside the target bounds |
| structure | Horizontal section, top, four exterior elevations and two oblique views |
| floorplan | Horizontal section at 55% of scene height, capped at 1.2 units above the lower bound |
| elevations | Four inward sections at the bounding box center |
| interior | Section and automatically ranked interior views |

Use the full model ID, including spaces. Scene views use world coordinates. Labels beginning with Cut, Plan and Section indicate clipped geometry. Eye positions sample a grid and reject occupied model bounds. A 48×48 object ID pass ranks complementary object and direction coverage. The sheet contains up to nine views. This heuristic does not identify individual rooms or prove clearance. Instanced meshes are excluded from the extra section-line overlay. Use a real camera key to evaluate actual shot occlusion.
