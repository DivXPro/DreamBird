//! Deterministic shortest-edge decimation. Independent one-rings can be
//! collapsed in the same pass without invalidating the link/normal tests.
use super::{child, triangle_count, PolyMesh, Vec3};
use crate::mesh::edge_key;
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn decimate(m: &mut PolyMesh, ratio: f64) -> Result<(), String> {
    if !(ratio > 0. && ratio <= 1.) {
        return Err("Invalid decimation ratio".into());
    }
    let count = triangle_count(m)?;
    let target = ((count as f64 * ratio).round() as usize).max(4);
    if count <= target {
        return Ok(());
    }
    let mut tag_budget = super::TAG_BUDGET;
    let mut triangles = Vec::with_capacity(count);
    for (i, f) in m.faces.iter().enumerate() {
        let tris = m.triangulate_face_corners(i);
        if tris.len() != f.verts.len() - 2 {
            return Err("Invalid decimation polygon".into());
        }
        for tri in tris {
            let mut face = child(f, &mut tag_budget)?;
            face.verts = tri.map(|i| f.verts[i]).to_vec();
            if f.uvs.len() == f.verts.len() {
                face.uvs = tri.map(|i| f.uvs[i]).to_vec();
            }
            if f.colors.len() == f.verts.len() {
                face.colors = tri.map(|i| f.colors[i]).to_vec();
            }
            triangles.push(face);
        }
    }
    m.faces = triangles;
    for _ in 0..32 {
        if m.faces.len() <= target || !collapse_pass(m, target) {
            break;
        }
    }
    m.compact_unused_verts();
    Ok(())
}

fn collapse_pass(m: &mut PolyMesh, target: usize) -> bool {
    let mut incidents = vec![Vec::new(); m.verts.len()];
    let mut neighbors = vec![BTreeSet::new(); m.verts.len()];
    let mut uses = BTreeMap::new();
    for (i, f) in m.faces.iter().enumerate() {
        for (a, b) in super::edges(f) {
            incidents[a].push(i);
            neighbors[a].insert(b);
            neighbors[b].insert(a);
            *uses.entry(edge_key(a, b)).or_insert(0) += 1;
        }
    }
    let mut blocked = vec![false; m.verts.len()];
    let mut candidates = Vec::new();
    for ((a, b), count) in uses {
        if count != 2 {
            blocked[a] = true;
            blocked[b] = true;
        } else {
            candidates.push((m.verts[a].distance_squared(m.verts[b]), a, b));
        }
    }
    candidates.sort_by(|x, y| x.0.total_cmp(&y.0));
    let mut remap: Vec<_> = (0..m.verts.len()).collect();
    let mut remaining = m.faces.len();
    for (_, a, b) in candidates {
        if remaining <= target {
            break;
        }
        if blocked[a] || blocked[b] {
            continue;
        }
        // The edge link must contain only its two opposite vertices.
        // Two degree-three ends also share the opposite edge (tetrahedron).
        if neighbors[a].len().max(neighbors[b].len()) <= 3
            || neighbors[a].intersection(&neighbors[b]).take(3).count() != 2
        {
            continue;
        }
        let p = (m.verts[a] + m.verts[b]) * 0.5;
        if incidents[a].iter().chain(&incidents[b]).any(|&i| {
            let ids = &m.faces[i].verts;
            if ids.contains(&a) && ids.contains(&b) {
                return false;
            }
            let q = [ids[0], ids[1], ids[2]].map(|j| if j == a || j == b { p } else { m.verts[j] });
            let normal: Vec3 = (q[1] - q[0]).cross(q[2] - q[0]);
            normal.dot(m.face_normal(i)) <= 1e-14
        }) {
            continue;
        }
        remap[b] = a;
        m.verts[a] = p;
        remaining -= 2;
        for &id in neighbors[a].iter().chain(&neighbors[b]) {
            blocked[id] = true;
        }
    }
    if remaining == m.faces.len() {
        return false;
    }
    m.faces.retain_mut(|f| {
        for id in &mut f.verts {
            *id = remap[*id];
        }
        let q = &f.verts;
        q[0] != q[1] && q[1] != q[2] && q[2] != q[0]
    });
    true
}
