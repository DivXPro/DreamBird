//! Recover face and corner attributes after a Studio topology operation.
//! Compare at the f32 precision of the indexed view, including both sides of
//! UV and normal seams.
use modeling_core::topology::{pattern_poses, PatternPose as Pose};
use sculta_core::{
    bvh4::Bvh4,
    math::{Aabb, Vec3},
    AnalyticSurface, Material, PolyMesh, SurfaceRef,
};
use std::collections::BTreeMap;

fn rounded(p: Vec3) -> Vec3 {
    Vec3::from_array(p.to_f32_array().map(|x| f64::from(x + 0.)))
}

fn z_up([x, y, z]: [f64; 3]) -> Vec3 {
    Vec3::new(x, -z, y)
}
fn transformed(pose: Pose, p: Vec3) -> Vec3 {
    let p = rounded(p);
    z_up(pose.transform([p.x, p.z, -p.y]))
}
fn surface(pose: Pose, s: AnalyticSurface) -> Option<AnalyticSurface> {
    Some(match pose {
        Pose::Original => s,
        Pose::Move(d) => s.translated(z_up(d)),
        Pose::Mirror(n, offset) => {
            let n = z_up(n);
            let scale = Vec3::from_array(n.to_array().map(|v| 1. - 2. * v.abs()));
            s.scaled(scale)?.translated(n * (2. * offset))
        }
        Pose::Rotate {
            pivot,
            axis,
            degrees,
        } => {
            let origin = z_up(pivot);
            let a = z_up(axis) * degrees;
            s.translated(-origin)
                .rotated_mat3(&Vec3::euler_xyz_deg_matrix(a.x, a.y, a.z))
                .translated(origin)
        }
    })
}

pub(super) fn inherit(source: &PolyMesh, next: &mut PolyMesh) {
    transfer(source, next, &[Pose::Original]);
}

pub(super) fn inherit_pattern(source: &PolyMesh, next: &mut PolyMesh, op: u32, tool: &[[f64; 3]]) {
    if let Some(poses) = pattern_poses(tool, op) {
        transfer(source, next, &poses)
    }
}

// Normalize the starting corner, but never discard winding or adjacency.
fn ring(points: impl Iterator<Item = Vec3>) -> (Vec<[u32; 3]>, usize) {
    let mut key: Vec<_> = points
        .map(|p| p.to_f32_array().map(|c| (c + 0.).to_bits()))
        .collect();
    let start = (0..key.len()).min_by_key(|&i| key[i]).unwrap_or(0);
    key.rotate_left(start);
    (key, start)
}

#[derive(Clone, Copy)]
struct Sample {
    corners: [usize; 3],
    weights: [f64; 3],
}

impl Sample {
    fn interpolate<const N: usize>(self, values: &[[f32; N]]) -> [f32; N] {
        std::array::from_fn(|i| {
            (0..3)
                .map(|j| self.weights[j] * f64::from(values[self.corners[j]][i]))
                .sum::<f64>() as f32
        })
    }
}

struct Triangle {
    face: usize,
    corners: [usize; 3],
    points: [Vec3; 3],
    bounds: Aabb,
}

impl Triangle {
    fn sample(&self, p: Vec3, normal: Vec3) -> Option<Sample> {
        let [a, b, c] = self.points;
        let (u, v, w) = (b - a, c - a, p - a);
        let cross = u.cross(v);
        let n = cross.normalized();
        if n.dot(normal) < 1. - 1e-8 {
            return None;
        }
        // Account for f32 rounding along the normal only. Translating a
        // horizontal face far along X must not merge different Z planes.
        // Axis-aligned splits preserve the constant coordinate bit-for-bit.
        // Even the next representable f32 plane is a different sheet.
        if (u.x == 0. && v.x == 0. && w.x != 0.)
            || (u.y == 0. && v.y == 0. && w.y != 0.)
            || (u.z == 0. && v.z == 0. && w.z != 0.)
        {
            return None;
        }
        let error = (n.x * p.x).abs() + (n.y * p.y).abs() + (n.z * p.z).abs();
        if n.dot(w).abs() > 1e-10 + error * f64::from(f32::EPSILON) {
            return None;
        }
        let x = w.cross(v).dot(cross) / cross.len_sq();
        let y = u.cross(w).dot(cross) / cross.len_sq();
        let weights = [1. - x - y, x, y];
        weights.iter().all(|&w| w >= -1e-6).then_some(Sample {
            corners: self.corners,
            weights,
        })
    }
}

// Build only if an oriented ring changed. Search by triangle rather than
// scanning every polygon per new vertex or triangulating an n-gon repeatedly.
struct Splits {
    tris: Vec<Triangle>,
    index: Bvh4,
}
impl Splits {
    fn new(source: &PolyMesh) -> Self {
        let mut tris = Vec::new();
        for (fi, f) in source.faces.iter().enumerate() {
            for corners in source.triangulate_face_corners(fi) {
                let points = corners.map(|i| rounded(source.verts[f.verts[i]]));
                let mut bounds = Aabb::empty();
                for p in points {
                    bounds.include(p);
                }
                tris.push(Triangle {
                    face: fi,
                    corners,
                    points,
                    bounds,
                });
            }
        }
        let index = Bvh4::build(tris.len(), |i| tris[i].bounds, |i| tris[i].bounds.center());
        Self { tris, index }
    }
    fn find(&self, points: &[Vec3], normal: Vec3) -> Option<(usize, Vec<Sample>)> {
        let mut matches = BTreeMap::<usize, Vec<Sample>>::new();
        let mut hits = Vec::new();
        // Also test edge midpoints to avoid bridging across a concavity.
        let midpoints =
            (0..points.len()).map(|i| (points[i] + points[(i + 1) % points.len()]) * 0.5);
        for (i, p) in points.iter().copied().chain(midpoints).enumerate() {
            let eps = 1e-10 + p.len() * f64::from(f32::EPSILON);
            self.index
                .query_aabb(&Aabb { min: p, max: p }, eps, &mut hits);
            if hits.len() > 512 {
                return None;
            }
            for &id in &hits {
                let t = &self.tris[id as usize];
                if i > 0 && !matches.contains_key(&t.face) {
                    continue;
                }
                if let Some(sample) = t.sample(p, normal) {
                    let samples = matches.entry(t.face).or_default();
                    if samples.len() == i {
                        samples.push(sample)
                    }
                }
            }
            matches.retain(|_, s| s.len() == i + 1);
            if matches.is_empty() {
                return None;
            }
        }
        if matches.len() != 1 {
            return None;
        }
        let (fi, mut samples) = matches.pop_first()?;
        samples.truncate(points.len());
        Some((fi, samples))
    }
}

fn transfer(source: &PolyMesh, next: &mut PolyMesh, poses: &[Pose]) {
    let mut exact = BTreeMap::new();
    for (copy, &pose) in poses.iter().enumerate() {
        for (fi, f) in source.faces.iter().enumerate() {
            let mut corners: Vec<_> = (0..f.verts.len()).collect();
            if matches!(pose, Pose::Mirror(..)) {
                corners.reverse()
            }
            let (key, start) = ring(
                corners
                    .iter()
                    .map(|&i| transformed(pose, source.verts[f.verts[i]])),
            );
            corners.rotate_left(start);
            exact
                .entry(key)
                .and_modify(|slot| *slot = None)
                .or_insert(Some((fi, copy, corners)));
        }
    }
    // Cloning also preserves Sculta's private next_lineage counter, which
    // must remain ahead of all inherited IDs when new faces are allocated.
    let mut result = source.clone();
    result.verts = std::mem::take(&mut next.verts);
    result.faces.clear();
    result.surfaces.clear();
    let mut surfaces = BTreeMap::new();
    let mut splits = None;
    let mut neutral = None;
    for mut face in next.faces.drain(..) {
        let points: Vec<_> = face
            .verts
            .iter()
            .map(|&v| rounded(result.verts[v]))
            .collect();
        let (key, start) = ring(points.iter().copied());
        // Surface and material IDs belong to the destination's old tables.
        face.surface = None;
        face.mat_id = 0;
        face.uvs.clear();
        face.colors.clear();
        let found = match exact.get(&key) {
            Some(Some((fi, copy, corners))) => {
                let samples = (0..corners.len())
                    .map(|j| Sample {
                        corners: [corners[(j + corners.len() - start) % corners.len()]; 3],
                        weights: [1., 0., 0.],
                    })
                    .collect();
                Some((*fi, *copy, samples))
            }
            None if poses.len() == 1 && matches!(poses[0], Pose::Original) => {
                let normal = (1..points.len() - 1)
                    .fold(Vec3::ZERO, |sum, j| {
                        sum + (points[j] - points[0]).cross(points[j + 1] - points[0])
                    })
                    .normalized();
                splits
                    .get_or_insert_with(|| Splits::new(source))
                    .find(&points, normal)
                    .map(|(fi, samples)| (fi, 0, samples))
            }
            _ => None,
        };
        if let Some((fi, copy, samples)) = found {
            let src = &source.faces[fi];
            face.tags = src.tags.clone();
            face.op_id = src.op_id;
            face.lineage = src.lineage;
            face.mat_id = src.mat_id;
            if src.uvs.len() == src.verts.len() {
                face.uvs = samples.iter().map(|s| s.interpolate(&src.uvs)).collect();
            }
            if src.colors.len() == src.verts.len() {
                face.colors = samples.iter().map(|s| s.interpolate(&src.colors)).collect();
            }
            face.surface = src.surface.and_then(|sr| {
                let s = surface(poses[copy], *source.surfaces.get(sr.id as usize)?)?;
                // A split chord of a tessellated cylinder need not lie on
                // the analytic surface even if the original corners do.
                if !exact.contains_key(&key)
                    && !matches!(s, AnalyticSurface::Plane { .. })
                    && points
                        .iter()
                        .any(|&p| s.signed_distance(p).abs() > 1e-7 * (1. + p.len()))
                {
                    return None;
                }
                let id = *surfaces
                    .entry((copy, sr.id))
                    .or_insert_with(|| result.add_surface(s));
                Some(SurfaceRef::new(id, sr.same_sense))
            });
        } else {
            face.lineage = result.alloc_lineage();
            if !result.materials.is_empty() {
                face.mat_id = *neutral.get_or_insert_with(|| {
                    result.add_material(Material {
                        name: "Studio".into(),
                        color: [1.; 4],
                        ..Default::default()
                    })
                });
            }
        }
        result.faces.push(face);
    }
    *next = result;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::poly;
    use sculta_core::primitives::make_box;
    fn painted() -> PolyMesh {
        let mut m = make_box(2., 2., 2., 7);
        m.smooth_angle_deg = Some(61.);
        m.weighted_normals = false;
        let id = m.add_material(Material {
            name: "Copper".into(),
            ..Default::default()
        });
        for (i, f) in m.faces.iter_mut().enumerate() {
            f.add_tag(format!("wall{i}"));
            f.mat_id = id;
            for &v in &f.verts {
                let p = m.verts[v];
                let (u, v) = ((p.x + 1.) as f32 / 2., (p.y + 1.) as f32 / 2.);
                f.uvs.push([u, v]);
                f.colors.push([u, v, i as f32 / 6., 1.]);
            }
        }
        m
    }
    fn convert(src: &PolyMesh, op: u32, tool: &[[f64; 3]]) -> PolyMesh {
        let (packet, _) = poly::output(src).unwrap();
        let mut points: Vec<_> = packet
            .indices
            .iter()
            .flatten()
            .map(|&i| packet.positions[i as usize].map(f64::from))
            .collect();
        let mut labels: Vec<_> = packet
            .faces
            .iter()
            .map(|&id| [f64::from(id), 0., 0.])
            .collect();
        labels.extend_from_slice(tool);
        let out = modeling_core::topology::modify(&mut points, &mut labels, op).unwrap();
        let soup: Vec<_> = out
            .indices
            .iter()
            .flatten()
            .map(|&i| out.positions[i as usize].map(f64::from))
            .collect();
        let mut next = poly::input(
            &soup,
            &out.faces.iter().map(|&id| id as usize).collect::<Vec<_>>(),
        )
        .unwrap();
        if (11..=13).contains(&op) {
            inherit_pattern(src, &mut next, op, tool)
        } else {
            inherit(src, &mut next)
        }
        next
    }
    #[test]
    fn cut_interpolates_new_corners_and_preserves_the_oriented_surface() {
        let src = painted();
        let m = convert(&src, 25, &[[0., 0.25, 0.]]);
        assert_eq!(m.faces.len(), 10);
        assert_eq!(m.smooth_angle_deg, Some(61.));
        assert!(!m.weighted_normals);
        for f in &m.faces {
            let i = src
                .faces
                .iter()
                .position(|orig| orig.lineage == f.lineage)
                .unwrap();
            assert_eq!(f.op_id, 7);
            assert!(f.has_tag(&format!("wall{i}")));
            assert_eq!(m.materials[f.mat_id as usize].name, "Copper");
            let s = m.surfaces[f.surface.unwrap().id as usize];
            for (j, &v) in f.verts.iter().enumerate() {
                let p = m.verts[v];
                assert!(s.signed_distance(p).abs() < 1e-6);
                let uv = [(p.x + 1.) as f32 / 2., (p.y + 1.) as f32 / 2.];
                assert_eq!(f.uvs[j], uv);
                assert_eq!(f.colors[j], [uv[0], uv[1], i as f32 / 6., 1.]);
            }
        }
    }
    #[test]
    fn reflected_and_repeated_polygons_keep_their_own_corner_order() {
        let src = painted();
        for (op, tool) in [
            (11, [[2., 1., 3.], [0.; 3]]),
            (11, [[0., 2., 3.], [0.; 3]]),
            (12, [[1., 3., 4.], [0.; 3]]),
            (13, [[2., 3., 5.], [110., 0., 0.]]),
            (13, [[0., 3., 5.], [-110., 0., 0.]]),
            (13, [[1., 4., 5.], [90., 0., 0.]]),
        ] {
            let m = convert(&src, op, &tool);
            assert_eq!(m.faces.len(), tool[0][1] as usize * 6);
            for f in &m.faces {
                let orig = src.faces.iter().find(|o| o.lineage == f.lineage).unwrap();
                assert_eq!(f.tags, orig.tags);
                let s = m.surfaces[f.surface.unwrap().id as usize];
                for (j, &v) in f.verts.iter().enumerate() {
                    let p = m.verts[v];
                    assert!(s.signed_distance(p).abs() < 1e-5);
                    if op == 11 && tool[0][0] == 0. {
                        let x = if p.x > 3. { 6. - p.x } else { p.x };
                        assert_eq!(f.uvs[j], [(x + 1.) as f32 / 2., (p.y + 1.) as f32 / 2.]);
                    }
                }
            }
        }
    }
    #[test]
    fn no_transfer_to_reversed_or_unrelated_faces_or_ambiguous_sources() {
        let src = painted();
        let mut next = make_box(2., 2., 2., 0);
        next.faces[0].verts.reverse();
        next.faces[1].verts.rotate_left(1);
        inherit(&src, &mut next);
        assert!(next.faces[0].uvs.is_empty());
        assert!(next.faces[0].lineage > 6);
        assert_eq!(next.faces[1].uvs[0], src.faces[1].uvs[1]);
        let mut moved = make_box(2., 2., 2., 0);
        moved.translate(Vec3::Z * 0.001);
        inherit(&src, &mut moved);
        assert!(moved.faces.iter().all(|f| f.uvs.is_empty()));
        let mut near = make_box(1., 1., 2., 0);
        near.translate(Vec3::Z * f64::from(f32::EPSILON));
        inherit(&src, &mut near);
        assert!(near
            .faces
            .iter()
            .all(|f| f.uvs.is_empty() && f.surface.is_none()));
        let mut duplicate = src.clone();
        duplicate.faces.push(duplicate.faces[0].clone());
        let mut fresh = make_box(2., 2., 2., 0);
        inherit(&duplicate, &mut fresh);
        assert!(fresh.faces[0].uvs.is_empty());
    }
}
