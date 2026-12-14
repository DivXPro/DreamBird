# Procedural Low/Mid-Poly Models

Use this reference when the user asks for a **new** model built from shapes,
especially a stylized, low-poly, or mid-poly asset. This is not a replacement
for a DCC tool or an asset-generation service.

## Choose the creation path first

| Goal                                                                                         | Command                                   | Result                                          |
| -------------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------- |
| Low/mid-poly shape assembled from primitives, lathes, extrusions, tubes, or custom triangles | `assets.saveModel`                        | A static model with one flat color per part     |
| Stylized shape with a faceted silhouette                                                     | `assets.saveModel` with `shading: "flat"` | Duplicated vertices, per-face normals           |
| High-fidelity sculpt, scanned asset, PBR textures, UVs, skinning, morph targets              | `assets.importModel`                      | GLB/GLTF/FBX imported through the asset library |

`assets.saveModel` only accepts positions, optional indices, optional `#RRGGBB`
color, and per-mesh transforms. It does not carry UVs, textures, normal maps,
vertex colors, skin weights, or animation. If the user needs any of those,
export a GLB from Blender or another tool and use `assets.importModel` instead.

Count physical items before writing a recipe or choosing an import. Save one recipe per independently placeable model. A table recipe can contain its tabletop and repeated legs. Parts, meshes, and named GLB nodes share a single scene object when placed. Use `models.create` for every complete table in a row or room layout, reusing one single-table asset for identical tables. If the library only has a preassembled layout, use or make a single-item asset first. A continuous long table with a shared structure can be one asset. Several complete tables pushed together remain separate placements and can use a native collection.

## Recipe format

The builder turns a small JSON recipe into the exact `assets.saveModel` args:

```json
{
  "name": "Stylized Tree",
  "parts": [
    {
      "name": "trunk",
      "shape": "cylinder",
      "radiusTop": 0.12,
      "radiusBottom": 0.2,
      "height": 1.2,
      "radialSegments": 10,
      "color": "#6b4a2f",
      "position": {"x": 0, "y": 0.6, "z": 0}
    },
    {
      "name": "crown",
      "shape": "icosahedron",
      "radius": 0.85,
      "detail": 1,
      "shading": "flat",
      "color": "#4f8a4b",
      "position": {"x": 0, "y": 1.85, "z": 0}
    }
  ]
}
```

Common fields for every part:

| Field      | Required | Meaning                                       |
| ---------- | -------- | --------------------------------------------- |
| `shape`    | yes      | One of the shapes in the catalog below        |
| `name`     | no       | Mesh name inside the saved model              |
| `color`    | no       | `#RRGGBB`; the API default is gray            |
| `shading`  | no       | `"smooth"` (default) or `"flat"`              |
| `position` | no       | Local offset from the model origin, in meters |
| `rotation` | no       | Local XYZ Euler rotation in radians           |
| `scale`    | no       | Local scale                                   |

Use a separate part for each color block. A part is one mesh and one material
color; there is no per-face material assignment through this path.

`smooth` welds coincident vertices before normals are computed; `flat` keeps
per-face vertices and produces a faceted look. The default is `smooth`.

## Shape catalog

| `shape`       | Main parameters                                         | Good for                                     |
| ------------- | ------------------------------------------------------- | -------------------------------------------- |
| `box`         | `width`, `height`, `depth`, `*Segments`                 | Crates, slabs, buildings, product bodies     |
| `roundedBox`  | `width`, `height`, `depth`, `radius`, `segments`        | Product bodies, furniture, soft hard-surface |
| `sphere`      | `radius`, `widthSegments`, `heightSegments`             | Balls, soft forms, round caps                |
| `icosahedron` | `radius`, `detail`                                      | Crystals, rocks, faceted foliage             |
| `cylinder`    | `radiusTop`, `radiusBottom`, `height`, `radialSegments` | Trunks, pots, columns, axles                 |
| `cone`        | `radius`, `height`, `radialSegments`                    | Trees, spikes, hats, funnels                 |
| `torus`       | `radius`, `tube`, `radialSegments`, `tubularSegments`   | Rings, handles, tires                        |
| `capsule`     | `radius`, `length`, `capSegments`, `radialSegments`     | Limbs, rounded posts                         |
| `plane`       | `width`, `height`, `widthSegments`, `heightSegments`    | Cards, ground patches                        |
| `lathe`       | `profile`, `segments`                                   | Vases, bottles, lamps, turned parts          |
| `extrude`     | `outline`, `holes`, `depth`, `bevel*`                   | Signs, badges, plates, hard-surface profiles |
| `tube`        | `path`, `radius`, `tubularSegments`, `radialSegments`   | Cables, pipes, vines, handles                |
| `torusKnot`   | `radius`, `tube`, `p`, `q`                              | Decorative knots, abstract props             |
| `custom`      | `positions`, `indices`                                  | Arbitrary triangle meshes generated by code  |

`lathe.profile` is a list of `[x, y]` points from bottom to top.
`extrude.outline` is a simple polygon of `[x, y]` points; `holes` is a list of
polygons. `tube.path` is a list of `[x, y, z]` control points.

`plane` is single-sided. Use it for ground patches or cards that are always seen
from the front; use a thin `box` when both sides must be visible.

## Units, axes, and pivot

- Dimensions are meters.
- The scene is Y-up; use +Z as forward.
- Build the model around its own origin, then place it with `models.create`.
- For a character or prop, put the base at `y = 0` and the pivot at the center
  of the footprint. This makes placement and later animation predictable.
- Keep symmetry in the recipe when the design calls for it, and use per-part
  `scale` for deliberate asymmetry.

## Budgets and the HTTP limit

The HTTP bridge accepts command JSON up to 1 MiB by default. The builder checks
the compact serialized size and refuses oversized output unless `--max-bytes 0`
is passed.

| Tier                      | Triangle budget | Use                                                 |
| ------------------------- | --------------- | --------------------------------------------------- |
| Low-poly                  | 300–3,000       | Stylized props, background set pieces               |
| Mid-poly                  | 3,000–30,000    | Hero props, readable silhouettes, simple characters |
| Upper bound for this path | 30,000–100,000  | Only with a larger transport or the browser JS API  |

Prefer flat shading and fewer segments over dense geometry. A clean silhouette
and three or four color blocks read better than a high-poly shape with one
color.

## Build and save

Run from the repository root. The builder requires the repository's `three`
dependency.

```bash
node .claude/skills/studio-agent/scripts/build-model.mjs \
  ./tree.json --out ./tree.args.json

node .claude/skills/studio-agent/scripts/scene-api.mjs call \
  assets.saveModel --args-file ./tree.args.json
```

The `assets.saveModel` call returns `{jobId}`. Wait for the terminal state:

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs wait <jobId>
```

The result's `id` is the asset ID. Place it with `models.create`, then verify:

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call \
  models.create '{"assetId":"<assetId>","position":{"x":0,"y":0,"z":0},"expectedRevision":<revision>}'

node .claude/skills/studio-agent/scripts/scene-api.mjs call \
  objects.get '{"objectId":"<model:...>"}'
```

## Stylization rules

- Start with the silhouette. Use `icosahedron` with `shading: "flat"` for
  faceted rocks and foliage, `lathe` for turned vessels, and `extrude` with
  bevels for readable hard-surface edges.
- Use three to five colors per asset. Reuse one palette across related props.
- Prefer separate parts for color blocking over trying to paint a single mesh.
- Use `detail: 0` or `1` on `icosahedron` for a low-poly look; reserve `2` for a
  hero prop.
- Use `bevelEnabled: true` with a small `bevelSize` to catch highlights on
  `extrude` shapes.
- For smooth curved surfaces, keep `shading: "smooth"`. For a faceted or
  crystalline look, set `shading: "flat"`.

## Validation checklist

Before saving, check:

- The recipe has a non-empty `name` and at least one part.
- All dimensions are positive, and segment counts are sane for the tier.
- The model's base sits at `y = 0` and the footprint is centered at the origin.
- The builder exits 0 and the output has `name` and `meshes`.
- The serialized args fit the transport limit.
- `assets.saveModel` reaches `succeeded`, not just `accepted`.
- `models.create` succeeds and `objects.get` returns `mounted: true`.

## Failures

| Error                                  | Action                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------- |
| `INVALID_ARGUMENT` from the builder    | Fix the named recipe field; do not retry unchanged                        |
| `MODEL_TOO_LARGE`                      | Reduce segments, use `shading: "flat"` on fewer parts, or split the model |
| `assets.saveModel` job failed          | Read the job error; do not place a missing asset                          |
| `REVISION_CONFLICT` on `models.create` | Re-read `scene.getSnapshot` and retry once with the fresh revision        |
| `RESOURCE_LOAD_FAILED` on placement    | The saved asset is unusable; rebuild or re-import, do not retry blindly   |

For high-fidelity work, stop here and use `assets.importModel` with a GLB or FBX
produced by Blender, a scanner, or a 3D generation service.
