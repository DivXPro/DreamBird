//! Studio uses Y-up render packets. Sculta uses Z-up welded polygons.
//! The two frames differ by a proper rotation, so winding never changes.
use modeling_core::topology::PATCH;
use modeling_core::{
    solid::{Mesh, LIMIT},
    topology::MAX_TRIANGLES,
};
use sculta_core::{math::Vec3, mesh::edge_key, FaceSelector, MeshInvariants, PolyMesh};
use std::collections::BTreeMap;

// Sculta may tessellate a clipped face. Keep its polygons intact but hide
// their interior diagonals from picking, including the annulus of a hole.
pub(super) fn patches(model: &PolyMesh, group: impl Fn(usize) -> u32, tolerance: f64) -> Vec<u32> {
    let mut neighbours = vec![Vec::new(); model.faces.len()];
    for pair in model.build_adjacency().edge_faces.values() {
        if let &[a, b] = pair.as_slice() {
            neighbours[a].push(b);
            neighbours[b].push(a);
        }
    }
    let normals: Vec<_> = (0..model.faces.len())
        .map(|i| model.face_normal(i))
        .collect();
    let mut roles = vec![0; model.faces.len()];
    let mut next = PATCH;
    let mut pending = Vec::new();
    for seed in 0..roles.len() {
        if roles[seed] != 0 {
            continue;
        }
        roles[seed] = next;
        pending.push(seed);
        while let Some(i) = pending.pop() {
            for &j in &neighbours[i] {
                if roles[j] == 0
                    && group(seed) == group(j)
                    && normals[seed].dot(normals[j]) > 1. - tolerance
                {
                    roles[j] = next;
                    pending.push(j);
                }
            }
        }
        next += 1;
    }
    roles
}

fn in_bounds(v: Vec3) -> bool {
    v.to_array()
        .iter()
        .all(|x| (-100_000.0..=100_000.0).contains(x))
}

fn studio(p: Vec3) -> [f32; 3] {
    [p.x as f32, p.z as f32, -p.y as f32].map(|x| x + 0.)
}

fn edges([a, b, c]: [usize; 3]) -> [(usize, usize); 3] {
    [(a, b), (b, c), (c, a)]
}

// Sculta Face has one ring. If a connected patch has holes, branches or
// several loops, keep its triangles rather than capping any openings.
fn ring(boundary: &[(usize, usize)]) -> Option<Vec<usize>> {
    if !(3..=LIMIT).contains(&boundary.len()) {
        return None;
    }
    let mut next: BTreeMap<_, _> = boundary.iter().copied().collect();
    if next.len() != boundary.len() {
        return None;
    }
    let start = boundary[0].0;
    let mut v = start;
    let mut result = Vec::with_capacity(boundary.len());
    loop {
        result.push(v);
        v = next.remove(&v)?;
        if v == start {
            return next.is_empty().then_some(result);
        }
    }
}

pub fn input(stream: &[[f64; 3]], labels: &[usize]) -> Result<PolyMesh, String> {
    indexed_input(stream, labels).map(|(mesh, _)| mesh)
}

pub(super) fn indexed_input(
    stream: &[[f64; 3]],
    labels: &[usize],
) -> Result<(PolyMesh, Vec<u32>), String> {
    let mut roles = Vec::new();
    if !(1..=MAX_TRIANGLES).contains(&labels.len()) || stream.len() != 3 * labels.len() {
        return Err("Invalid Studio triangle count or face labels".into());
    }
    let mut mesh = PolyMesh::new();
    let mut welded = BTreeMap::new();
    let mut triangles = Vec::with_capacity(labels.len());
    let mut normals = Vec::with_capacity(labels.len());
    let mut directed = BTreeMap::new();
    for (i, corners) in stream.as_chunks::<3>().0.iter().enumerate() {
        let mut tri = [0; 3];
        for (j, &[x, y, z]) in corners.iter().enumerate() {
            let p = Vec3::new(x, -z, y);
            if !in_bounds(p) {
                return Err("Invalid Studio vertex".into());
            }
            let key = p.to_array().map(|x| (x + 0.).to_bits());
            tri[j] = *welded.entry(key).or_insert_with(|| mesh.add_vert(p));
        }
        let [a, b, c] = tri.map(|v| mesh.verts[v]);
        let n = (b - a).cross(c - a);
        if n.len_sq() < 1e-24 {
            return Err("Degenerate Studio triangle".into());
        }
        for edge in edges(tri) {
            if directed.insert(edge, i).is_some() {
                return Err("Duplicate directed Studio edge".into());
            }
        }
        triangles.push(tri);
        normals.push(n.normalized());
    }

    // Bound the angular error against the seed, never the last triangle.
    // This preserves authored seams even between parallel neighbours.
    let mut component = vec![usize::MAX; triangles.len()];
    for seed in 0..triangles.len() {
        if component[seed] != usize::MAX {
            continue;
        }
        let mut patch = vec![seed];
        component[seed] = seed;
        let mut boundary = Vec::new();
        let mut cursor = 0;
        while cursor < patch.len() {
            let i = patch[cursor];
            cursor += 1;
            for (a, b) in edges(triangles[i]) {
                if let Some(&j) = directed.get(&(b, a)) {
                    if component[j] == usize::MAX
                        && labels[j] == labels[seed]
                        && normals[seed].dot(normals[j]) > 1. - 1e-10
                    {
                        component[j] = seed;
                        patch.push(j);
                    }
                    if component[j] == seed {
                        continue;
                    }
                }
                // Open boundaries may still be repaired by the script.
                boundary.push((a, b));
            }
        }
        if patch.len() > 1 {
            if let Some(vertices) = ring(&boundary) {
                let fi = mesh.add_face(vertices, 0, None);
                // A collinear boundary corner (e.g. a wall jamb) can make
                // the shorter diagonal of a quad a degenerate split.
                let tris = mesh.triangulate_face(fi);
                if tris.len() == boundary.len() - 2
                    && tris.iter().all(|t| {
                        let [a, b, c] = t.map(|i| mesh.verts[i]);
                        (b - a).cross(c - a).dot(normals[seed]) > 1e-12
                    })
                {
                    roles.push(labels[seed] as u32);
                    continue;
                }
                mesh.faces.pop();
            }
        }
        for i in patch {
            mesh.add_face(triangles[i].to_vec(), 0, None);
            roles.push(labels[i] as u32);
        }
    }
    mesh.compact_unused_verts();
    // Match Sculta's geometric selectors, and keep tags stable after deformation.
    for (selector, name) in [
        (FaceSelector::Top, "top"),
        (FaceSelector::Bottom, "bottom"),
        (FaceSelector::Front, "front"),
        (FaceSelector::Back, "back"),
        (FaceSelector::Left, "left"),
        (FaceSelector::Right, "right"),
        (FaceSelector::Sides, "side"),
    ] {
        for fi in selector.select(&mesh) {
            mesh.faces[fi].add_tag(name);
        }
    }
    Ok((mesh, roles))
}

// Both Material.color and Face.colors are display sRGB in Sculta.
// Three's vertex colors are linear, as in Sculta's glTF exporter.
fn linear(c: f32) -> f32 {
    let c = c.clamp(0., 1.);
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

#[cfg(test)]
pub fn output(mesh: &PolyMesh) -> Result<(Mesh, Vec<[f32; 3]>), String> {
    project(
        mesh,
        &(0..mesh.faces.len())
            .map(|i| PATCH + i as u32)
            .collect::<Vec<_>>(),
    )
}

// A patch with holes is represented by several polygons. Preserve its single
// picking ID and exclude the triangulation edges inside that region.
pub(super) fn project(mesh: &PolyMesh, roles: &[u32]) -> Result<(Mesh, Vec<[f32; 3]>), String> {
    project_mesh(mesh, roles, false)
}

// Only an already validated editing surface can retain an open boundary
// when re-projecting its corner attributes. Generated solids stay strict.
pub(super) fn project_mesh(
    mesh: &PolyMesh,
    roles: &[u32],
    surface: bool,
) -> Result<(Mesh, Vec<[f32; 3]>), String> {
    debug_assert_eq!(mesh.faces.len(), roles.len());
    if !(1..=MAX_TRIANGLES).contains(&mesh.faces.len()) || mesh.verts.len() > MAX_TRIANGLES * 3 {
        return Err("Invalid Sculta mesh size".into());
    }
    let mut count = 0;
    for f in &mesh.faces {
        let n = f.verts.len();
        if !(3..=LIMIT).contains(&n) || f.verts.iter().any(|&v| v >= mesh.verts.len()) {
            return Err("Invalid Sculta polygon".into());
        }
        count += n - 2;
        if count > MAX_TRIANGLES {
            return Err("Sculta triangle limit exceeded".into());
        }
    }
    // Validate the triangles at packet precision. A valid f64 edge may
    // collapse when its endpoints land on the same f32 GPU coordinate.
    let mut rendered = PolyMesh::new();
    let mut rounded = BTreeMap::new();
    let mut vertex = Vec::with_capacity(mesh.verts.len());
    for &v in &mesh.verts {
        if !in_bounds(v) {
            return Err("Invalid Sculta vertex".into());
        }
        let p = v.to_f32_array().map(|x| x + 0.);
        vertex.push(
            *rounded
                .entry(p.map(f32::to_bits))
                .or_insert_with(|| rendered.add_vert(Vec3::from_array(p.map(f64::from)))),
        );
    }
    let mut result = Mesh::default();
    let mut colors = Vec::new();
    let mut seen = BTreeMap::new();
    let (normals, offsets) = mesh.compute_corner_normals_flat();
    for (fi, face) in mesh.faces.iter().enumerate() {
        let first = result.positions.len() as u32;
        let n = face.verts.len();
        let normal = mesh.face_normal(fi);
        let tangent = normal
            .cross(if normal.x.abs() < 0.9 {
                Vec3::X
            } else {
                Vec3::Y
            })
            .normalized();
        let bitangent = normal.cross(tangent);
        let material = mesh
            .materials
            .get(face.mat_id as usize)
            .map_or([1.; 4], |m| m.color);
        for (i, &v) in face.verts.iter().enumerate() {
            let p = mesh.verts[v];
            let uv = if face.uvs.len() == n {
                face.uvs[i]
            } else {
                [p.dot(tangent) as f32, p.dot(bitangent) as f32]
            };
            let [r, g, b, _] = if face.colors.len() == n {
                face.colors[i]
            } else {
                material
            };
            let shading = normals[offsets[fi] + i];
            if !shading.is_finite()
                || shading.len_sq() < 1e-18
                || ![uv[0], uv[1], r, g, b].iter().all(|x| x.is_finite())
            {
                return Err("Invalid Sculta corner attributes".into());
            }
            result.positions.push(studio(p));
            result.normals.push(studio(shading.normalized()));
            result.uv.push(uv);
            colors.push([r, g, b].map(linear));
            let j = (i + 1) % n;
            let key = edge_key(vertex[v], vertex[face.verts[j]]);
            let pair = [first + i as u32, first + j as u32];
            if let Some((other, _)) = seen.remove(&key) {
                if other != roles[fi] {
                    result.edges.push(pair);
                }
            } else {
                seen.insert(key, (roles[fi], pair));
            }
        }
        let tris = mesh.triangulate_face_corners(fi);
        if tris.len() != n - 2 {
            return Err("Sculta polygon could not be triangulated".into());
        }
        for t in tris {
            let ids = t.map(|i| vertex[face.verts[i]]);
            let [a, b, c] = ids.map(|i| rendered.verts[i]);
            if (b - a).cross(c - a).dot(normal) <= 0. {
                return Err("Collapsed or reversed Sculta triangle".into());
            }
            rendered.add_face(ids.to_vec(), 0, None);
            result.indices.push(t.map(|i| first + i as u32));
            result.faces.push(roles[fi]);
        }
    }
    if surface && !seen.is_empty() {
        let mut soup = result
            .indices
            .iter()
            .flatten()
            .map(|&v| result.positions[v as usize].map(f64::from))
            .collect::<Vec<_>>();
        if !modeling_core::topology::valid_surface(&mut soup) {
            return Err("Invalid editing surface".into());
        }
        result
            .edges
            .extend(seen.into_values().map(|(_, pair)| pair));
    } else {
        validate_closed(&rendered)?;
    }
    Ok((result, colors))
}

pub(super) fn validate_closed(mesh: &PolyMesh) -> Result<(), String> {
    let inv = MeshInvariants::compute(mesh);
    if !inv.watertight
        || !inv.consistent_winding
        || inv.degenerate_faces != 0
        || inv.signed_volume <= 0.
    {
        return Err("Sculta output must be a closed, oriented solid".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use modeling_core::{extrude_rectangle, solid::wall};
    use sculta_core::{ops::extrude_faces, primitives::make_box, uv::unwrap_lscm, Material};

    fn import(mesh: &Mesh) -> PolyMesh {
        let soup: Vec<_> = mesh
            .indices
            .iter()
            .flatten()
            .map(|&i| mesh.positions[i as usize].map(f64::from))
            .collect();
        let roles: Vec<_> = mesh.faces.iter().map(|&i| i as usize).collect();
        input(&soup, &roles).unwrap()
    }

    #[test]
    fn box_round_trip_preserves_axes_sharp_edges_and_semantic_faces() {
        let mesh = import(&extrude_rectangle(2., 3., 4.).unwrap().into());
        assert_eq!((mesh.verts.len(), mesh.faces.len()), (8, 6));
        assert!(mesh.faces.iter().all(|f| f.verts.len() == 4));
        assert_eq!(MeshInvariants::compute(&mesh).size, [2., 4., 3.]);
        let top = FaceSelector::Top.select(&mesh)[0];
        let front = FaceSelector::Front.select(&mesh)[0];
        assert!(mesh.faces[top].has_tag("top"));
        assert!(mesh.faces[front].has_tag("front"));
        assert_eq!(mesh.face_centroid(top).z, 3.);
        assert_eq!(mesh.face_centroid(front).y, -2.);
        let (pkt, colors) = output(&mesh).unwrap();
        assert_eq!((pkt.indices.len(), pkt.edges.len()), (12, 12));
        assert_eq!(pkt.positions.len(), 24);
        assert_eq!(colors, vec![[1.; 3]; 24]);
        assert_eq!(pkt.normals[4 * top], [0., 1., 0.]);
        assert_eq!(pkt.normals[4 * front], [0., 0., 1.]);
        assert_eq!(pkt.faces[2 * top], PATCH + top as u32);
        assert_eq!(import(&pkt).signed_volume(), 24.);
        let taller = extrude_faces(&mesh, &FaceSelector::Top, 1., None, 1).unwrap();
        let (pkt, _) = output(&taller).unwrap();
        assert_eq!(import(&pkt).signed_volume(), 32.);
    }

    #[test]
    fn holes_survive_and_disconnected_faces_are_not_fused() {
        let window = wall([4., 3., 1.], &[[2., 1., 0., 1.]]).unwrap();
        let mesh = import(&window);
        let (pkt, _) = output(&mesh).unwrap();
        let inv = MeshInvariants::compute(&import(&pkt));
        assert!(inv.watertight);
        assert_eq!(inv.genus, 1);
        assert!((inv.volume - 10.).abs() < 1e-9);
        let door = wall([4., 3., 1.], &[[1., 2., 0., 0.]]).unwrap();
        let mesh = import(&door);
        // The door also has a downward-facing lintel above the floor.
        assert_eq!(FaceSelector::MinZ.select(&mesh).len(), 2);
        output(&mesh).unwrap();
    }

    #[test]
    fn unwrap_smooth_and_linear_corner_colors() {
        let mut mesh = make_box(1., 1., 1., 0);
        mesh.smooth_angle_deg = Some(180.);
        mesh.materials.push(Material {
            color: [0.5, 1., 0., 1.],
            ..Default::default()
        });
        mesh.faces[0].colors = vec![[0., 0., 1., 1.]; 4];
        unwrap_lscm(&mut mesh, 45., 0.01).unwrap();
        let (pkt, colors) = output(&mesh).unwrap();
        assert_eq!(colors.len(), pkt.positions.len());
        assert_eq!(colors[0], [0., 0., 1.]);
        assert!((colors[4][0] - 0.21404114).abs() < 1e-6);
        assert_eq!(
            pkt.uv,
            mesh.faces
                .iter()
                .flat_map(|f| f.uvs.iter().copied())
                .collect::<Vec<_>>()
        );
        assert!(pkt.normals[0].iter().all(|x| x.abs() > 0.5));
    }

    #[test]
    fn rejects_invalid_packets_but_allows_repair_of_open_input() {
        let tri = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.]];
        let open = input(&tri, &[0]).unwrap();
        assert!(output(&open).is_err());
        assert!(input(&tri, &[]).is_err());
        assert!(input(&[[f64::NAN; 3]; 3], &[0]).is_err());
        let mut box_mesh = make_box(1., 1., 1., 0);
        box_mesh.faces.remove(1);
        assert!(output(&box_mesh).is_err());
        box_mesh.faces[0].verts[0] = usize::MAX;
        assert!(output(&box_mesh).is_err());
        let mut thin = make_box(0.001, 1., 1., 0);
        for v in &mut thin.verts {
            v.x += 90_000.;
        }
        assert!(output(&thin).is_err());
        let mut too_many = make_box(1., 1., 1., 0);
        too_many
            .faces
            .resize(MAX_TRIANGLES, too_many.faces[0].clone());
        assert!(output(&too_many).is_err());
    }
}
