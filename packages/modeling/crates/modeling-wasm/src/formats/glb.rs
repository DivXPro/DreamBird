use crate::mesh::{Material, PolyMesh, Vec3};
use serde_json::{json, Value};
use std::collections::HashMap;

use super::LIMIT;
fn u32le(b: &[u8]) -> u32 {
    u32::from_le_bytes(b.try_into().unwrap())
}
fn num(v: &Value, k: &str, default: usize) -> Result<usize, String> {
    match v.get(k) {
        None => Ok(default),
        Some(x) => x
            .as_u64()
            .and_then(|x| usize::try_from(x).ok())
            .ok_or_else(|| format!("Invalid {k}")),
    }
}
fn array<'a>(v: &'a Value, k: &str) -> Result<&'a Vec<Value>, String> {
    v.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| format!("Missing {k}"))
}
fn accessor<'a>(
    doc: &Value,
    bin: &'a [u8],
    id: usize,
    expected: &str,
) -> Result<(&'a [u8], usize, usize, u32), String> {
    let a = array(doc, "accessors")?.get(id).ok_or("Invalid accessor")?;
    if a.get("sparse").is_some() || a.get("type").and_then(Value::as_str) != Some(expected) {
        return Err("Unsupported accessor".into());
    }
    let count = num(a, "count", 0)?;
    if count == 0 || count > LIMIT * 3 {
        return Err("Invalid accessor count".into());
    }
    let typ = num(a, "componentType", 0)? as u32;
    let size = match typ {
        5121 => 1,
        5123 => 2,
        5125 | 5126 => 4,
        _ => return Err("Unsupported component type".into()),
    };
    let n = match expected {
        "VEC2" => 2,
        "VEC3" => 3,
        "VEC4" => 4,
        _ => 1,
    };
    let view = array(doc, "bufferViews")?
        .get(num(a, "bufferView", usize::MAX)?)
        .ok_or("Invalid buffer view")?;
    if num(view, "buffer", 0)? != 0 {
        return Err("External buffer unsupported".into());
    }
    let stride = num(view, "byteStride", size * n)?;
    if stride < size * n || stride > 252 {
        return Err("Invalid stride".into());
    }
    let start = num(view, "byteOffset", 0)?
        .checked_add(num(a, "byteOffset", 0)?)
        .ok_or("Invalid offset")?;
    let len = if count == 0 {
        0
    } else {
        (count - 1)
            .checked_mul(stride)
            .and_then(|x| x.checked_add(size * n))
            .ok_or("Invalid accessor length")?
    };
    let end = start.checked_add(len).ok_or("Invalid accessor length")?;
    let view_end = num(view, "byteOffset", 0)?
        .checked_add(num(view, "byteLength", 0)?)
        .ok_or("Invalid buffer view")?;
    if end > view_end || view_end > bin.len() {
        return Err("Accessor out of bounds".into());
    }
    Ok((&bin[start..end], count, stride, typ))
}
pub fn import_glb(bytes: &[u8]) -> Result<PolyMesh, String> {
    if bytes.len() < 20
        || &bytes[..4] != b"glTF"
        || u32le(&bytes[4..8]) != 2
        || u32le(&bytes[8..12]) as usize != bytes.len()
    {
        return Err("Invalid GLB header".into());
    }
    let mut off = 12;
    let mut doc = None;
    let mut bin = None;
    while off < bytes.len() {
        if off + 8 > bytes.len() {
            return Err("Invalid GLB chunk".into());
        }
        let len = u32le(&bytes[off..off + 4]) as usize;
        let kind = &bytes[off + 4..off + 8];
        off += 8;
        let end = off
            .checked_add(len)
            .filter(|&e| e <= bytes.len())
            .ok_or("Invalid GLB chunk")?;
        match kind {
            b"JSON" if doc.is_none() => {
                doc = Some(
                    serde_json::from_slice::<Value>(&bytes[off..end])
                        .map_err(|_| "Invalid GLB JSON")?,
                )
            }
            b"BIN\0" if bin.is_none() => bin = Some(&bytes[off..end]),
            _ => {}
        }
        off = end;
    }
    let doc = doc.ok_or("Missing GLB JSON")?;
    let bin = bin.ok_or("Missing GLB buffer")?;
    let mut mesh = PolyMesh::new();
    let mut vertices = HashMap::<[u64; 3], usize>::new();
    let mut material_map = Vec::new();
    let mut default_material = None;
    if let Some(materials) = doc.get("materials").and_then(Value::as_array) {
        if materials.len() > LIMIT {
            return Err("Too many materials".into());
        }
        for item in materials {
            let mut color = [1.0f32; 4];
            if let Some(a) = item.pointer("/pbrMetallicRoughness/baseColorFactor") {
                let a = a
                    .as_array()
                    .filter(|a| a.len() == 4)
                    .ok_or("Invalid material color")?;
                for i in 0..4 {
                    let v = a[i].as_f64().ok_or("Invalid material color")?;
                    if !(0.0..=1.0).contains(&v) {
                        return Err("Invalid material color".into());
                    }
                    color[i] = if i < 3 {
                        linear_to_srgb(v as f32)
                    } else {
                        v as f32
                    };
                }
            }
            material_map.push(
                mesh.add_material(Material {
                    name: item
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_owned(),
                    color,
                }),
            );
        }
    }
    // Walk selected scene nodes and apply glTF column-major transforms.
    let scenes = array(&doc, "scenes")?;
    let scene = scenes.get(num(&doc, "scene", 0)?).ok_or("Invalid scene")?;
    let nodes = array(&doc, "nodes")?;
    let mut stack: Vec<(usize, [[f64; 4]; 4], usize)> = Vec::new();
    let identity = [
        [1., 0., 0., 0.],
        [0., 1., 0., 0.],
        [0., 0., 1., 0.],
        [0., 0., 0., 1.],
    ];
    const NODE_LIMIT: usize = 4096;
    let roots = array(scene, "nodes")?;
    if roots.len() > NODE_LIMIT {
        return Err("Too many scene roots".into());
    }
    for n in roots {
        stack.push((n.as_u64().ok_or("Invalid node")? as usize, identity, 0));
    }
    // A glTF node has at most one parent. Reject shared nodes and cycles
    // before expanding their children or repeatedly decoding their meshes.
    let mut seen = std::collections::BTreeSet::new();
    let mut remaining_vertices = LIMIT * 3;
    while let Some((id, parent, depth)) = stack.pop() {
        if !seen.insert(id) || depth > 128 {
            return Err("Node graph too large".into());
        }
        let node = nodes.get(id).ok_or("Invalid node")?;
        let mut local = identity;
        if let Some(a) = node.get("matrix").and_then(Value::as_array) {
            if a.len() != 16 {
                return Err("Invalid matrix".into());
            }
            for c in 0..4 {
                for r in 0..4 {
                    local[c][r] = a[c * 4 + r].as_f64().ok_or("Invalid matrix")?;
                }
            }
        } else {
            let get = |key: &str, default: &[f64]| -> Result<Vec<f64>, String> {
                match node.get(key) {
                    None => Ok(default.to_vec()),
                    Some(v) => {
                        let a = v.as_array().ok_or("Invalid transform")?;
                        if a.len() != default.len() {
                            return Err("Invalid transform".into());
                        }
                        a.iter()
                            .map(|x| x.as_f64().ok_or_else(|| "Invalid transform".into()))
                            .collect()
                    }
                }
            };
            let t = get("translation", &[0., 0., 0.])?;
            let q = get("rotation", &[0., 0., 0., 1.])?;
            let s = get("scale", &[1., 1., 1.])?;
            let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
            let norm = (x * x + y * y + z * z + w * w).sqrt();
            if (norm - 1.).abs() > 0.001 {
                return Err("Invalid rotation".into());
            }
            local = [
                [
                    (1. - 2. * (y * y + z * z)) * s[0],
                    (2. * (x * y + z * w)) * s[0],
                    (2. * (x * z - y * w)) * s[0],
                    0.,
                ],
                [
                    (2. * (x * y - z * w)) * s[1],
                    (1. - 2. * (x * x + z * z)) * s[1],
                    (2. * (y * z + x * w)) * s[1],
                    0.,
                ],
                [
                    (2. * (x * z + y * w)) * s[2],
                    (2. * (y * z - x * w)) * s[2],
                    (1. - 2. * (x * x + y * y)) * s[2],
                    0.,
                ],
                [t[0], t[1], t[2], 1.],
            ];
        }
        let mut transform = [[0.; 4]; 4];
        for c in 0..4 {
            for r in 0..4 {
                for k in 0..4 {
                    transform[c][r] += parent[k][r] * local[c][k];
                }
            }
        }
        if let Some(children) = node.get("children") {
            let children = children.as_array().ok_or("Invalid children")?;
            if seen.len() + stack.len() + children.len() > NODE_LIMIT {
                return Err("Node graph too large".into());
            }
            for child in children {
                stack.push((
                    child.as_u64().ok_or("Invalid child")? as usize,
                    transform,
                    depth + 1,
                ));
            }
        }
        if let Some(index) = node.get("mesh") {
            let mi = index.as_u64().ok_or("Invalid mesh")? as usize;
            let def = array(&doc, "meshes")?.get(mi).ok_or("Invalid mesh")?;
            for p in array(def, "primitives")? {
                if num(p, "mode", 4)? != 4 {
                    return Err("Unsupported primitive mode".into());
                }
                let pos = p
                    .get("attributes")
                    .and_then(|a| a.get("POSITION"))
                    .and_then(Value::as_u64)
                    .ok_or("Missing positions")? as usize;
                let (data, count, stride, typ) = accessor(&doc, bin, pos, "VEC3")?;
                if typ != 5126 {
                    return Err("Invalid positions".into());
                }
                remaining_vertices = remaining_vertices
                    .checked_sub(count)
                    .ok_or("Too many vertices")?;
                let mut vertex_map = Vec::with_capacity(count);
                for i in 0..count {
                    let b = &data[i * stride..];
                    let a: [f64; 3] = std::array::from_fn(|j| {
                        f32::from_le_bytes(b[j * 4..j * 4 + 4].try_into().unwrap()) as f64
                    });
                    let p: Vec<f64> = (0..3)
                        .map(|r| {
                            transform[3][r] + (0..3).map(|c| transform[c][r] * a[c]).sum::<f64>()
                        })
                        .collect();
                    if p.iter().any(|x| !x.is_finite()) {
                        return Err("Invalid position".into());
                    }
                    let p = [p[0], -p[2], p[1]];
                    let key = [p[0], p[1], p[2]].map(|v| if v == 0.0 { 0 } else { v.to_bits() });
                    let id = *vertices
                        .entry(key)
                        .or_insert_with(|| mesh.add_vert(Vec3::new(p[0], p[1], p[2])));
                    vertex_map.push(id);
                }
                let attrs = p.get("attributes").ok_or("Missing attributes")?;
                let read_attr = |name: &str, typ: &str| -> Result<Option<Vec<Vec<f32>>>, String> {
                    let Some(id) = attrs.get(name) else {
                        return Ok(None);
                    };
                    let (data, n, stride, component) = accessor(
                        &doc,
                        bin,
                        id.as_u64().ok_or("Invalid attribute")? as usize,
                        typ,
                    )?;
                    let def = array(&doc, "accessors")?
                        .get(id.as_u64().ok_or("Invalid attribute")? as usize)
                        .ok_or("Invalid attribute")?;
                    if n != count
                        || (component != 5126
                            && !(matches!(component, 5121 | 5123)
                                && def.get("normalized").and_then(Value::as_bool) == Some(true)))
                    {
                        return Err("Unsupported attribute encoding".into());
                    }
                    let nc = if typ == "VEC2" {
                        2
                    } else if typ == "VEC3" {
                        3
                    } else {
                        4
                    };
                    let mut out = Vec::with_capacity(n);
                    for i in 0..n {
                        let b = &data[i * stride..];
                        let mut v = Vec::with_capacity(nc);
                        for j in 0..nc {
                            let x = match component {
                                5121 => b[j] as f32 / 255.0,
                                5123 => {
                                    u16::from_le_bytes(b[j * 2..j * 2 + 2].try_into().unwrap())
                                        as f32
                                        / 65535.0
                                }
                                _ => f32::from_le_bytes(b[j * 4..j * 4 + 4].try_into().unwrap()),
                            };
                            if !x.is_finite() {
                                return Err("Invalid attribute".into());
                            }
                            v.push(x);
                        }
                        out.push(v)
                    }
                    Ok(Some(out))
                };
                let uvs = read_attr("TEXCOORD_0", "VEC2")?;
                let color_type = attrs
                    .get("COLOR_0")
                    .and_then(Value::as_u64)
                    .and_then(|i| {
                        doc.get("accessors")?
                            .as_array()?
                            .get(i as usize)?
                            .get("type")?
                            .as_str()
                    })
                    .unwrap_or("VEC4");
                if color_type != "VEC3" && color_type != "VEC4" {
                    return Err("Invalid color attribute".into());
                }
                let colors = read_attr("COLOR_0", color_type)?;
                let mat = match p.get("material") {
                    Some(id) => *material_map
                        .get(id.as_u64().ok_or("Invalid material")? as usize)
                        .ok_or("Invalid material")?,
                    None => *default_material
                        .get_or_insert_with(|| mesh.add_material(Material::default())),
                };
                let indices = if let Some(idx) = p.get("indices") {
                    let (data, n, stride, typ) = accessor(
                        &doc,
                        bin,
                        idx.as_u64().ok_or("Invalid indices")? as usize,
                        "SCALAR",
                    )?;
                    let mut out = Vec::with_capacity(n);
                    for i in 0..n {
                        let b = &data[i * stride..];
                        let v = match typ {
                            5121 => b[0] as usize,
                            5123 => u16::from_le_bytes(b[..2].try_into().unwrap()) as usize,
                            5125 => u32le(&b[..4]) as usize,
                            _ => return Err("Invalid index type".into()),
                        };
                        if v >= count {
                            return Err("Index out of range".into());
                        }
                        out.push(v)
                    }
                    out
                } else {
                    (0..count).collect()
                };
                if indices.len() % 3 != 0 || mesh.faces.len() + indices.len() / 3 > LIMIT {
                    return Err("Invalid triangle count".into());
                }
                let determinant = transform[0][0]
                    * (transform[1][1] * transform[2][2] - transform[2][1] * transform[1][2])
                    - transform[1][0]
                        * (transform[0][1] * transform[2][2] - transform[2][1] * transform[0][2])
                    + transform[2][0]
                        * (transform[0][1] * transform[1][2] - transform[1][1] * transform[0][2]);
                for tri in indices.as_chunks::<3>().0 {
                    let corners = if determinant < 0.0 {
                        [tri[0], tri[2], tri[1]]
                    } else {
                        [tri[0], tri[1], tri[2]]
                    };
                    let fi =
                        mesh.add_face(corners.iter().map(|&i| vertex_map[i]).collect(), 0, None);
                    mesh.faces[fi].mat_id = mat;
                    if let Some(ref uvs) = uvs {
                        mesh.faces[fi].uvs =
                            corners.iter().map(|&i| [uvs[i][0], uvs[i][1]]).collect();
                    }
                    if let Some(ref colors) = colors {
                        mesh.faces[fi].colors = corners
                            .iter()
                            .map(|&i| {
                                let c = &colors[i];
                                [
                                    linear_to_srgb(c[0]),
                                    linear_to_srgb(c[1]),
                                    linear_to_srgb(c[2]),
                                    if c.len() == 4 { c[3] } else { 1.0 },
                                ]
                            })
                            .collect();
                    }
                }
            }
        }
    }
    if mesh.faces.is_empty() {
        return Err("Empty mesh".into());
    }
    Ok(mesh)
}
fn srgb_to_linear(v: f32) -> f32 {
    if v <= 0.04045 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}
fn linear_to_srgb(v: f32) -> f32 {
    if v <= 0.0031308 {
        v * 12.92
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    }
}
pub(super) fn encode(m: &PolyMesh) -> Result<Vec<u8>, String> {
    let (normals, offsets) = m.compute_corner_normals_flat();
    let mut groups = std::collections::BTreeMap::<u32, Vec<(usize, usize)>>::new();
    for (fi, face) in m.faces.iter().enumerate() {
        for tri in m.triangulate_face_corners(fi) {
            for c in tri {
                groups.entry(face.mat_id).or_default().push((fi, c));
            }
        }
    }
    let mut bin = Vec::new();
    let mut views = Vec::new();
    let mut accessors = Vec::new();
    let mut primitives = Vec::new();
    let mut add = |data: Vec<f32>,
                   size: usize,
                   kind: &str,
                   bounds: Option<([f32; 3], [f32; 3])>|
     -> Result<usize, String> {
        if data.iter().any(|x| !x.is_finite()) {
            return Err("Invalid GLB attribute".into());
        }
        let offset = bin.len();
        for v in &data {
            bin.extend(v.to_le_bytes());
        }
        let view = views.len();
        views.push(
            json!({"buffer":0,"byteOffset":offset,"byteLength":bin.len()-offset,"target":34962}),
        );
        let mut a =
            json!({"bufferView":view,"componentType":5126,"count":data.len()/size,"type":kind});
        if let Some((min, max)) = bounds {
            a["min"] = json!(min);
            a["max"] = json!(max);
        }
        let id = accessors.len();
        accessors.push(a);
        Ok(id)
    };
    for (mat, corners) in groups {
        let mut pos = Vec::new();
        let mut norm = Vec::new();
        let mut uv = Vec::new();
        let mut col = Vec::new();
        let mut min = [f32::INFINITY; 3];
        let mut max = [f32::NEG_INFINITY; 3];
        let has_uv = corners.iter().any(|&(fi, _)| !m.faces[fi].uvs.is_empty());
        let has_col = corners
            .iter()
            .any(|&(fi, _)| !m.faces[fi].colors.is_empty());
        for &(fi, c) in &corners {
            let f = &m.faces[fi];
            let p = m.verts[f.verts[c]];
            let n = normals[offsets[fi] + c];
            let p = [p.x as f32, p.z as f32, -p.y as f32];
            let n = [n.x as f32, n.z as f32, -n.y as f32];
            for j in 0..3 {
                min[j] = min[j].min(p[j]);
                max[j] = max[j].max(p[j]);
            }
            pos.extend(p);
            norm.extend(n);
            if has_uv {
                uv.extend(f.uvs.get(c).copied().unwrap_or([0., 0.]));
            }
            if has_col {
                let c = f.colors.get(c).copied().unwrap_or([1.; 4]);
                col.extend([
                    srgb_to_linear(c[0]),
                    srgb_to_linear(c[1]),
                    srgb_to_linear(c[2]),
                    c[3],
                ]);
            }
        }
        let pi = add(pos, 3, "VEC3", Some((min, max)))?;
        let ni = add(norm, 3, "VEC3", None)?;
        let mut attrs = json!({"POSITION":pi,"NORMAL":ni});
        if has_uv {
            attrs["TEXCOORD_0"] = json!(add(uv, 2, "VEC2", None)?);
        }
        if has_col {
            attrs["COLOR_0"] = json!(add(col, 4, "VEC4", None)?);
        }
        let mut prim = json!({"attributes":attrs});
        if (mat as usize) < m.materials.len() {
            prim["material"] = json!(mat);
        }
        primitives.push(prim);
    }
    let mats:Vec<Value>=m.materials.iter().map(|m|json!({"name":m.name,"pbrMetallicRoughness":{"baseColorFactor":[srgb_to_linear(m.color[0]),srgb_to_linear(m.color[1]),srgb_to_linear(m.color[2]),m.color[3]],"metallicFactor":0.0,"roughnessFactor":1.0}})).collect();
    let mut doc = json!({"asset":{"version":"2.0","generator":"DreamBird"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],"meshes":[{"primitives":primitives}],"materials":mats,"buffers":[{"byteLength":bin.len()}],"bufferViews":views,"accessors":accessors});
    if m.materials.is_empty() {
        doc.as_object_mut().unwrap().remove("materials");
    }
    let mut j = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
    while j.len() % 4 != 0 {
        j.push(b' ')
    }
    while bin.len() % 4 != 0 {
        bin.push(0)
    }
    let mut out = Vec::new();
    out.extend(b"glTF");
    out.extend(2u32.to_le_bytes());
    out.extend(((12 + 8 + j.len() + 8 + bin.len()) as u32).to_le_bytes());
    out.extend((j.len() as u32).to_le_bytes());
    out.extend(b"JSON");
    out.extend(j);
    out.extend((bin.len() as u32).to_le_bytes());
    out.extend(b"BIN\0");
    out.extend(bin);
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::super::output;
    use super::*;
    #[test]
    fn glb_rejects_cycles_and_truncated_data() {
        let m = crate::mesh::make_box(1., 2., 3., 0);
        let bytes = output(&m, 7).unwrap();
        let end = 20 + u32le(&bytes[12..16]) as usize;
        let mut doc: Value = serde_json::from_slice(&bytes[20..end]).unwrap();
        assert!(doc.get("materials").is_none());
        assert!(import_glb(&bytes[..bytes.len() - 1]).is_err());
        doc["nodes"][0]["children"] = json!([0]);
        let mut json = serde_json::to_vec(&doc).unwrap();
        json.resize(json.len().next_multiple_of(4), b' ');
        let mut invalid = bytes[..20].to_vec();
        invalid[12..16].copy_from_slice(&(json.len() as u32).to_le_bytes());
        invalid.extend(json);
        invalid.extend(&bytes[end..]);
        let len = invalid.len() as u32;
        invalid[8..12].copy_from_slice(&len.to_le_bytes());
        assert!(import_glb(&invalid).is_err());
    }
    #[test]
    fn glb_roundtrip() {
        let m = crate::mesh::make_box(1., 2., 3., 0);
        let bytes = output(&m, 7).unwrap();
        let n = import_glb(&bytes).unwrap();
        assert_eq!(n.verts.len(), m.verts.len());
        assert_eq!(n.faces.len(), 12);
    }
    #[test]
    fn glb_corner_attributes_and_axes_roundtrip() {
        let mut m = crate::mesh::make_box(1., 2., 3., 0);
        m.add_material(Material {
            name: "paint".into(),
            color: [0.5, 0.25, 0.75, 1.],
        });
        for f in &mut m.faces {
            f.uvs = vec![[0.2, 0.8]; f.verts.len()];
            f.colors = vec![[0.4, 0.6, 0.8, 0.9]; f.verts.len()];
        }
        let bytes = output(&m, 7).unwrap();
        let n = import_glb(&bytes).unwrap();
        assert_eq!(n.verts.len(), 8);
        assert_eq!(n.faces.len(), 12);
        assert!((n.bounds().0 - m.bounds().0).length() < 1e-6);
        assert!((n.bounds().1 - m.bounds().1).length() < 1e-6);
        assert!((n.faces[0].uvs[0][0] - 0.2).abs() < 1e-6);
        assert!((n.faces[0].colors[0][0] - 0.4).abs() < 1e-6);
        assert!((n.materials[0].color[0] - 0.5).abs() < 1e-6);
    }
}
