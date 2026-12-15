//! Face operations share their geometry and ordering between script and Studio.
use crate::{
    args::Args,
    boolean, lineage,
    mesh::{edge_key, FaceSelector, PolyMesh, Vec3},
};
use golf_boolmesh::prelude::OpType;
use modeling_core::{solid::LIMIT, topology::MAX_TRIANGLES};
use std::collections::{BTreeMap, BTreeSet};

mod planes;

pub(super) fn triangle_count(m: &PolyMesh) -> Result<usize, String> {
    if !(1..=MAX_TRIANGLES).contains(&m.faces.len()) || m.verts.len() > MAX_TRIANGLES * 3 {
        return Err("Invalid operand size".into());
    }
    let mut n = 0;
    for f in &m.faces {
        if !(3..=LIMIT).contains(&f.verts.len()) || f.verts.iter().any(|&i| i >= m.verts.len()) {
            return Err("Invalid polygon".into());
        }
        n += f.verts.len() - 2;
        if n > MAX_TRIANGLES {
            return Err("Triangle limit exceeded".into());
        }
    }
    Ok(n)
}

pub(super) fn apply(m: PolyMesh, name: &str, a: &Args) -> Result<PolyMesh, String> {
    triangle_count(&m)?;
    let id = m
        .faces
        .iter()
        .map(|f| f.op_id)
        .max()
        .unwrap_or_default()
        .checked_add(1)
        .ok_or("Operation id overflow")?;
    match name {
        "inset" | "extrude" => {
            let selection = FaceSelector::Indices(m.select(&a.string(0, "faces", "top")?));
            if name == "inset" {
                inset_faces(
                    &m,
                    &selection,
                    a.num(1, "amount", f64::NAN)?,
                    a.num(2, "depth", 0.)?,
                    id,
                )
            } else {
                let direction = a
                    .get(2, "direction")
                    .map(|_| a.vec3(2, "direction", Vec3::Z))
                    .transpose()?;
                extrude_faces(&m, &selection, a.num(1, "depth", f64::NAN)?, direction, id)
            }
        }
        "bisect" => planes::bisect(m, a, id),
        "bevel" => planes::bevel(&m, a, id),
        _ => {
            let tool = a.tool.as_ref().ok_or("Expected a solid operand")?;
            let op = if name == "boolean" {
                a.string(1, "op", "union")?
            } else {
                name.into()
            };
            let kind = match op.as_str() {
                "cut" | "difference" | "subtract" => OpType::Subtract,
                "union" | "add" => OpType::Add,
                "intersect" | "intersection" => OpType::Intersect,
                _ => return Err("Unknown boolean operation".into()),
            };
            if name == "cut" {
                if let Some(at) = a.get(1, "at") {
                    let points = at.as_array().ok_or("Expected cutter positions")?;
                    if !(1..=128).contains(&points.len())
                        || triangle_count(tool)? * points.len() > MAX_TRIANGLES
                    {
                        return Err("Invalid cutter count".into());
                    }
                    // Placement handles in Studio mark the center of each tool.
                    let (min, max) = tool.bounds();
                    let center = (min + max) * 0.5;
                    let mut result = m;
                    for (i, p) in points.iter().enumerate() {
                        let xyz: [f64; 3] =
                            serde_json::from_value(p.clone()).map_err(|_| "Expected a position")?;
                        if xyz.iter().any(|x| !x.is_finite() || x.abs() > 10000.) {
                            return Err("Invalid cutter position".into());
                        }
                        let mut copy = tool.clone();
                        copy.translate(Vec3::from_array(xyz) - center);
                        let op_id = id.checked_add(i as u32).ok_or("Operation id overflow")?;
                        result = boolean::combine(&result, &copy, OpType::Subtract, op_id)?;
                    }
                    return Ok(result);
                }
            }
            boolean::combine(&m, tool, kind, id)
        }
    }
}

// Move vertices only once across a connected region. A shared edge cancels
// its reverse, leaving one oriented wall per outer or inner boundary edge.
pub(crate) fn extrude_faces(
    mesh: &PolyMesh,
    selector: &FaceSelector,
    depth: f64,
    direction: Option<Vec3>,
    id: u32,
) -> Result<PolyMesh, String> {
    let triangles = triangle_count(mesh)?;
    let selected = selector.select(mesh);
    if selected.is_empty() || depth == 0. || !depth.is_finite() {
        return Err("Invalid extrusion".into());
    }
    if let &[fi] = selected.as_slice() {
        let f = mesh.faces.get(fi).ok_or("Invalid extrusion face")?;
        if triangles + 3 * f.verts.len() - 2 > MAX_TRIANGLES {
            // A profile without neighbours gains a bottom in addition to its walls.
            let neighbours = mesh.build_adjacency();
            let isolated = f
                .edges()
                .all(|(a, b)| neighbours.edge_faces[&edge_key(a, b)].len() == 1);
            if isolated || triangles + 2 * f.verts.len() > MAX_TRIANGLES {
                return Err("Extrusion exceeds triangle limit".into());
            }
        }
        let normal = direction.unwrap_or_else(|| mesh.face_normal(fi));
        let delta = normal
            .try_normalize()
            .ok_or("Invalid extrusion direction")?
            * depth;
        return mesh
            .extrude_polygon(fi, delta, id)
            .map_err(|e| format!("Invalid extrusion: {e:?}"));
    }
    let mut boundary = BTreeMap::new();
    let mut normals = BTreeMap::new();
    for &fi in &selected {
        let f = &mesh.faces[fi];
        let normal = direction.unwrap_or_else(|| mesh.face_normal(fi));
        for (i, &v) in f.verts.iter().enumerate() {
            *normals.entry(v).or_insert(Vec3::ZERO) += normal;
            let w = f.verts[(i + 1) % f.verts.len()];
            let key = edge_key(v, w);
            if let Some((a, b)) = boundary.remove(&key) {
                if (a, b) != (w, v) {
                    return Err("Inconsistent extrusion winding".into());
                }
            } else {
                boundary.insert(key, (v, w));
            }
        }
    }
    if triangles + 2 * boundary.len() > MAX_TRIANGLES {
        return Err("Extrusion exceeds triangle limit".into());
    }
    let rim: BTreeSet<_> = boundary.values().flat_map(|&(a, b)| [a, b]).collect();
    let mut output = mesh.clone();
    let mut caps = BTreeMap::new();
    for (v, n) in normals {
        let moved = mesh.verts[v] + n.try_normalize().ok_or("Invalid extrusion direction")? * depth;
        let index = if rim.contains(&v) {
            output.add_vert(moved)
        } else {
            output.verts[v] = moved;
            v
        };
        caps.insert(v, index);
    }
    for fi in selected {
        let f = &mut output.faces[fi];
        for v in &mut f.verts {
            *v = caps[v];
        }
        f.op_id = id;
        f.surface = None;
        f.add_tag("cap");
    }
    for (a, b) in boundary.into_values() {
        let fi = output.add_face(vec![a, b, caps[&b], caps[&a]], id, None);
        output.faces[fi].add_tag("wall");
    }
    Ok(output)
}

pub(crate) fn inset_faces(
    mesh: &PolyMesh,
    selector: &FaceSelector,
    amount: f64,
    depth: f64,
    id: u32,
) -> Result<PolyMesh, String> {
    let selected: BTreeSet<_> = selector.select(mesh).into_iter().collect();
    let count = triangle_count(mesh)?;
    let edges: usize = selected.iter().map(|&i| mesh.faces[i].verts.len()).sum();
    if selected.is_empty()
        || !amount.is_finite()
        || amount <= 0.
        || !depth.is_finite()
        || count + 2 * edges > MAX_TRIANGLES
    {
        return Err("Invalid inset".into());
    }
    let mut output = mesh.clone();
    output.faces.clear();
    let mut caps = Vec::new();
    for (fi, f) in mesh.faces.iter().enumerate() {
        if !selected.contains(&fi) {
            output.faces.push(f.clone());
            continue;
        }
        let n = f.verts.len();
        let normal = mesh.face_normal(fi);
        let point = |i: usize| mesh.verts[f.verts[i % n]];
        let mut inner = Vec::with_capacity(n);
        // Intersect the two parallel offsets of the incident edges.
        for i in 0..n {
            let p = point(i);
            let u = (p - point(i + n - 1)).normalize();
            let v = (point(i + 1) - p).normalize();
            let denom = 1. + u.dot(v);
            if !denom.is_finite() || denom < 1e-10 {
                return Err("Degenerate inset corner".into());
            }
            inner.push(output.add_vert(p + normal.cross(u + v) * (amount / denom)));
        }
        for i in 0..n {
            let j = (i + 1) % n;
            if (output.verts[inner[j]] - output.verts[inner[i]]).dot(point(j) - point(i)) <= 0. {
                return Err("Inset would collapse an edge".into());
            }
            let index = output.add_face(vec![f.verts[i], f.verts[j], inner[j], inner[i]], id, None);
            output.faces[index].mat_id = f.mat_id;
        }
        let index = output.add_face(inner, id, None);
        output.faces[index].tags = f.tags.clone();
        output.faces[index].mat_id = f.mat_id;
        caps.push((index, n, normal));
    }
    if selected
        .iter()
        .any(|&fi| !mesh.faces[fi].uvs.is_empty() || !mesh.faces[fi].colors.is_empty())
    {
        lineage::inherit(mesh, &mut output);
    }
    for (index, n, normal) in caps {
        for f in &mut output.faces[index - n..index] {
            f.op_id = id;
            f.add_tag("rim");
            if depth != 0. {
                f.surface = None;
            }
        }
        let cap = &mut output.faces[index];
        cap.op_id = id;
        cap.add_tag("inner");
        if depth != 0. {
            cap.surface = None;
            for &v in &cap.verts {
                output.verts[v] += normal * depth;
            }
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::{make_box, MeshInvariants};
    use crate::poly;
    use serde_json::json;

    fn cube() -> PolyMesh {
        let mut m = make_box(1., 1., 1., 0);
        m.translate(Vec3::Z * 0.5);
        m
    }

    fn run(m: PolyMesh, name: &str, pos: Vec<serde_json::Value>) -> Result<PolyMesh, String> {
        let result = apply(
            m,
            name,
            &Args {
                pos,
                ..Default::default()
            },
        )?;
        poly::output(&result)?;
        Ok(result)
    }

    #[test]
    fn inset_then_raise_tracks_the_inner_cap() {
        let cap = run(cube(), "inset", vec![json!("top"), json!(0.1)]).unwrap();
        assert_eq!(cap.select("tag:rim").len(), 4);
        assert_eq!(cap.select("tag:inner").len(), 1);
        let raised = run(cap, "extrude", vec![json!("tag:inner"), json!(0.25)]).unwrap();
        assert_eq!(raised.select("tag:wall").len(), 4);
        assert!((raised.signed_volume() - 1.16).abs() < 1e-9);
        assert!(run(cube(), "inset", vec![json!("top"), json!(0.51)]).is_err());
    }

    #[test]
    fn oblique_cuts_keep_opposite_halves() {
        let sliced = run(
            cube(),
            "bisect",
            vec![json!([1, 1, 1]), json!(0.2), json!(true)],
        )
        .unwrap();
        assert!((sliced.signed_volume() - 0.614).abs() < 0.0005);
        assert!(!sliced.select("tag:cap").is_empty());
        let other = run(
            cube(),
            "bisect",
            vec![json!([1, 1, 1]), json!(0.2), json!(false)],
        )
        .unwrap();
        assert!((other.signed_volume() + sliced.signed_volume() - 1.).abs() < 1e-9);
        let half = run(
            cube(),
            "bisect",
            vec![json!([1, 0, 2]), json!(1. / 5f64.sqrt())],
        )
        .unwrap();
        assert!((half.signed_volume() - 0.5).abs() < 1e-9);
    }

    #[test]
    fn extrude_does_not_build_an_interior_wall() {
        let mut split = cube();
        split.faces[1].verts = vec![4, 5, 6];
        split.add_face(vec![6, 7, 4], 0, None);
        let raised = run(split, "extrude", vec![json!("top"), json!(0.25)]).unwrap();
        assert_eq!(raised.select("tag:wall").len(), 4);
        assert!((raised.signed_volume() - 1.25).abs() < 1e-9);
    }

    #[test]
    fn drill_handle_places_the_center_of_the_cutter() {
        let drilled =
            crate::script::run(cube(), "result = base | cut(cyl(1/12,7/6),at=[(0,0,0.5)])")
                .unwrap();
        poly::output(&drilled).unwrap();
        assert!((drilled.signed_volume() - (1. - std::f64::consts::PI / 144.)).abs() < 0.0005);
    }

    #[test]
    fn top_rim_can_be_flat_or_rounded() {
        for segments in [1, 3] {
            let m = run(
                cube(),
                "bevel",
                vec![json!("top_rim"), json!(0.05), json!(segments)],
            )
            .unwrap();
            assert_eq!(m.select("tag:bevel").len(), 4 * segments);
            assert!(MeshInvariants::compute(&m).watertight);
            assert!((0.99..1.).contains(&m.signed_volume()));
        }
        assert!(run(
            cube(),
            "bevel",
            vec![json!("all"), json!(0.1), json!(99999999)]
        )
        .is_err());
    }

    #[test]
    fn repeated_cuts_keep_source_colors_and_separate_holes() {
        let mut m = cube();
        for f in &mut m.faces {
            f.colors = vec![[0.2, 0.5, 1., 1.]; 4];
        }
        let result = crate::script::run(
            m,
            "result = base | cut(cyl(0.1,2), at=[(-0.25,0,0),(0.25,0,0)])",
        )
        .unwrap();
        poly::output(&result).unwrap();
        assert_eq!(MeshInvariants::compute(&result).genus, 2);
        let mut cutters = BTreeSet::new();
        for f in &result.faces {
            if f.has_tag("bore") {
                assert!(f.colors.is_empty());
                assert!(f.has_tag("cut"));
                cutters.insert(f.op_id);
            } else {
                assert_eq!(f.colors, vec![[0.2, 0.5, 1., 1.]; 3]);
            }
        }
        assert_eq!(cutters.len(), 2);
    }
}
