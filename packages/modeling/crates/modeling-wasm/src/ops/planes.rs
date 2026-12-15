//! Reuse the Workbench's half-edge tools for bevels and plane splits.
use super::*;
use crate::{mesh::make_box, poly};
use glam::DMat3;
use modeling_core::topology;

pub(super) fn bisect(m: PolyMesh, args: &Args, id: u32) -> Result<PolyMesh, String> {
    let n = args
        .vec3(0, "normal", Vec3::Z)?
        .try_normalize()
        .ok_or("Invalid bisect normal")?;
    let offset = args.num(1, "offset", 0.)?;
    let inner = args.flag(2, "clear_inner", false)?;
    let outer = args.flag(3, "clear_outer", false)?;
    if inner && outer {
        return Err("Cannot clear both halves".into());
    }
    let u = n.any_orthonormal_vector();
    let basis = DMat3::from_cols(u, n.cross(u), n);
    // Workbench uses clear_inner to choose which half is discarded.
    // Bound the retained half-space by a box extending past every vertex.
    // Solid intersection also handles disconnected or nested cap loops.
    let (lo, hi) = m.bounds();
    let center = (lo + hi) * 0.5;
    let size = (hi - lo).length();
    let distance = center.dot(n) - offset;
    let sign = if inner { 1. } else { -1. };
    if distance * sign >= size {
        return Ok(m);
    }
    if distance * sign <= -size {
        return Err("Empty plane cut".into());
    }
    let mut clip = make_box(2. * size, 2. * size, 2. * size, id);
    let shift = center + n * (sign * size - distance);
    for p in &mut clip.verts {
        *p = basis * *p + shift;
    }
    for f in &mut clip.faces {
        f.tags.clear();
        f.add_tag("cap");
    }
    boolean::combine(&m, &clip, OpType::Intersect, id)
}

pub(super) fn bevel(m: &PolyMesh, a: &Args, id: u32) -> Result<PolyMesh, String> {
    let selector = a.string(0, "edges", "all")?;
    let width = a.num(1, "width", f64::NAN)?;
    let segments = a.count(2, "segs", 1, 16)?;
    if !(0.001..=10000.).contains(&width) || segments == 0 {
        return Err("Invalid bevel parameters".into());
    }
    let angle = selector
        .strip_prefix("sharp:")
        .unwrap_or("30")
        .parse::<f64>()
        .ok()
        .filter(|x| (0.0..=180.).contains(x))
        .ok_or("Invalid crease angle")?;
    let (lo, hi) = m.bounds();
    let normals: Vec<_> = (0..m.faces.len()).map(|i| m.face_normal(i)).collect();
    let mut anchors = Vec::new();
    for ((v, w), faces) in m.build_adjacency().edge_faces {
        let [i, j] = faces.as_slice() else { continue };
        let dot = normals[*i].dot(normals[*j]);
        if dot > 1. - 1e-10 {
            continue;
        }
        let (p, q) = (m.verts[v], m.verts[w]);
        let direction = (q - p).normalize();
        let horizontal = direction.z.abs() < 1e-7;
        let is_top = horizontal && (p.z - hi.z).abs() < 1e-7;
        let is_bottom = horizontal && (p.z - lo.z).abs() < 1e-7;
        let picked = match selector.as_str() {
            "all" => true,
            "vertical" => direction.z.abs() > 1. - 1e-7,
            "horizontal" => horizontal,
            "top_rim" => is_top,
            "bottom_rim" => is_bottom,
            "outer_rim" => is_top || is_bottom,
            "sharp" => dot <= angle.to_radians().cos(),
            s if s.starts_with("sharp:") => dot <= angle.to_radians().cos(),
            _ => return Err("Unsupported bevel selection".into()),
        };
        if picked {
            if anchors.len() >= 128 {
                return Err("Too many bevel edges".into());
            }
            anchors.extend([p, q].map(|p| p.as_vec3().as_dvec3().to_array()));
        }
    }
    if anchors.is_empty() || triangle_count(m)? + 2 * segments * anchors.len() > MAX_TRIANGLES {
        return Err("Empty or oversized bevel".into());
    }
    anchors.push([width, segments as f64, 0.]);

    let mut triangles = Vec::new();
    let mut labels = Vec::new();
    for fi in 0..m.faces.len() {
        for tri in m.triangulate_face(fi) {
            triangles.extend(tri.map(|v| m.verts[v].to_array()));
            labels.push([fi as f64, 0., 0.]);
        }
    }
    labels.extend(anchors);
    let view = topology::modify(&mut triangles, &mut labels, 22).ok_or("Invalid bevel")?;
    let stream: Vec<_> = view
        .indices
        .iter()
        .flatten()
        .map(|&i| {
            let [x, y, z] = view.positions[i as usize].map(f64::from);
            [x, z, -y]
        })
        .collect();
    let groups: Vec<_> = view.faces.iter().map(|&id| id as usize).collect();
    let mut result = poly::input(&stream, &groups)?;
    // inherit replaces the tags and ID on original faces and their splits.
    // Only newly generated surfaces keep these attributes.
    for f in &mut result.faces {
        f.op_id = id;
        f.add_tag("bevel");
    }
    lineage::inherit(m, &mut result);
    Ok(result)
}
