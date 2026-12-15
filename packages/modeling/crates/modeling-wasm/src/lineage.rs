//! Recover face and corner attributes after a Studio topology operation.
//! Compare at the f32 precision of the indexed view, including both sides of
//! UV and normal seams.
use crate::mesh::{Material, PolyMesh, SurfaceRef, Vec3};
use std::collections::BTreeMap;

fn rounded(p: Vec3) -> Vec3 {
    Vec3::from_array(p.as_vec3().to_array().map(|x| f64::from(x + 0.)))
}

// Normalize the starting corner, but never discard winding or adjacency.
fn ring(points: impl Iterator<Item = Vec3>) -> (Vec<[u32; 3]>, usize) {
    let mut key: Vec<_> = points
        .map(|p| p.as_vec3().to_array().map(|c| (c + 0.).to_bits()))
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
}

impl Triangle {
    fn sample(&self, p: Vec3, normal: Vec3) -> Option<Sample> {
        let [a, b, c] = self.points;
        let (u, v, w) = (b - a, c - a, p - a);
        let cross = u.cross(v);
        let n = cross.normalize_or_zero();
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
        let x = w.cross(v).dot(cross) / cross.length_squared();
        let y = u.cross(w).dot(cross) / cross.length_squared();
        let weights = [1. - x - y, x, y];
        weights.iter().all(|&w| w >= -1e-6).then_some(Sample {
            corners: self.corners,
            weights,
        })
    }
}

// A median split on the widest axis keeps the depth bounded even when
// most triangles share the same centroid. Leaves refer to contiguous
// ranges in the permuted triangle array.
struct Index {
    min: Vec3,
    max: Vec3,
    start: usize,
    end: usize,
    children: Option<Box<[Index; 2]>>,
}
impl Index {
    fn build(tris: &mut [Triangle], start: usize) -> Self {
        let (min, max) = tris
            .iter()
            .flat_map(|t| t.points)
            .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(lo, hi), p| {
                (lo.min(p), hi.max(p))
            });
        let end = start + tris.len();
        let children = if tris.len() > 8 {
            let axis = (max - min).max_position();
            let center = |t: &Triangle| t.points.iter().map(|p| p[axis]).sum::<f64>();
            let mid = tris.len() / 2;
            tris.select_nth_unstable_by(mid, |a, b| center(a).total_cmp(&center(b)));
            let (left, right) = tris.split_at_mut(mid);
            Some(Box::new([
                Self::build(left, start),
                Self::build(right, start + mid),
            ]))
        } else {
            None
        };
        Self {
            min,
            max,
            start,
            end,
            children,
        }
    }
    fn search(&self, p: Vec3, eps: f64, hits: &mut Vec<usize>) {
        if hits.len() > 512 || (p + eps).cmplt(self.min).any() || (p - eps).cmpgt(self.max).any() {
            return;
        }
        if let Some(children) = &self.children {
            for child in children.iter() {
                child.search(p, eps, hits);
            }
        } else {
            hits.extend(self.start..self.end);
        }
    }
}

// Build only if an oriented ring changed. Search by triangle rather than
// scanning every polygon per new vertex or triangulating an n-gon repeatedly.
struct Splits {
    tris: Vec<Triangle>,
    index: Index,
}
impl Splits {
    fn new(source: &PolyMesh) -> Self {
        let mut tris = Vec::new();
        for (fi, f) in source.faces.iter().enumerate() {
            for corners in source.triangulate_face_corners(fi) {
                let points = corners.map(|i| rounded(source.verts[f.verts[i]]));
                tris.push(Triangle {
                    face: fi,
                    corners,
                    points,
                });
            }
        }
        let index = Index::build(&mut tris, 0);
        Self { tris, index }
    }
    fn find(&self, points: &[Vec3], normal: Vec3) -> Option<(usize, Vec<Sample>)> {
        let mut matches = BTreeMap::<usize, Vec<Sample>>::new();
        let mut hits = Vec::new();
        // Also test edge midpoints to avoid bridging across a concavity.
        let midpoints =
            (0..points.len()).map(|i| (points[i] + points[(i + 1) % points.len()]) * 0.5);
        for (i, p) in points.iter().copied().chain(midpoints).enumerate() {
            let eps = 1e-10 + p.length() * f64::from(f32::EPSILON);
            hits.clear();
            self.index.search(p, eps, &mut hits);
            if hits.len() > 512 {
                return None;
            }
            for &id in &hits {
                let t = &self.tris[id];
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

// The CSG engine supplies tags, lineage, surfaces, materials and colors,
// but discards UV seams. Only restore UVs from an unambiguous parent.
pub(super) fn restore_uvs(source: &PolyMesh, next: &mut PolyMesh) {
    if !source.faces.iter().any(|f| !f.uvs.is_empty()) {
        return;
    }
    let splits = Splits::new(source);
    for fi in 0..next.faces.len() {
        let face = &next.faces[fi];
        if !face.uvs.is_empty() {
            continue;
        }
        let points: Vec<_> = face.verts.iter().map(|&i| rounded(next.verts[i])).collect();
        if let Some((index, samples)) = splits.find(&points, next.face_normal(fi)) {
            let original = &source.faces[index];
            if original.uvs.len() == original.verts.len() {
                next.faces[fi].uvs = samples
                    .iter()
                    .map(|s| s.interpolate(&original.uvs))
                    .collect();
            }
        }
    }
}

pub(super) fn inherit(source: &PolyMesh, next: &mut PolyMesh) {
    let mut exact = BTreeMap::new();
    for (fi, f) in source.faces.iter().enumerate() {
        let (key, start) = ring(f.verts.iter().map(|&i| rounded(source.verts[i])));
        exact
            .entry(key)
            .and_modify(|slot| *slot = None)
            .or_insert(Some((fi, start)));
    }
    // Cloning also preserves the mesh's lineage counter, which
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
            Some(Some((fi, origin))) => {
                let samples = (0..points.len())
                    .map(|j| Sample {
                        corners: [(j + points.len() - start + origin) % points.len(); 3],
                        weights: [1., 0., 0.],
                    })
                    .collect();
                Some((*fi, samples))
            }
            None => {
                let normal = (1..points.len() - 1)
                    .fold(Vec3::ZERO, |sum, j| {
                        sum + (points[j] - points[0]).cross(points[j + 1] - points[0])
                    })
                    .normalize_or_zero();
                splits
                    .get_or_insert_with(|| Splits::new(source))
                    .find(&points, normal)
            }
            _ => None,
        };
        if let Some((fi, samples)) = found {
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
                let s = *source.surfaces.get(sr.id as usize)?;
                // New corners must still lie on the original support plane.
                if !exact.contains_key(&key)
                    && points
                        .iter()
                        .any(|&p| s.signed_distance(p).abs() > 1e-7 * (1. + p.length()))
                {
                    return None;
                }
                let id = *surfaces
                    .entry(sr.id)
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
    use crate::mesh::make_box;
    use crate::poly;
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
        inherit(src, &mut next);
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
            let m = crate::patterns::apply(&src, op, &tool).unwrap();
            assert_eq!(m.faces.len(), tool[0][1] as usize * 6);
            for (i, f) in m.faces.iter().enumerate() {
                let orig = &src.faces[i % src.faces.len()];
                assert_eq!(f.tags, orig.tags);
                if i >= src.faces.len() {
                    assert_ne!(f.lineage, orig.lineage)
                }
                assert_eq!(m.materials[f.mat_id as usize].name, "Copper");
                assert_eq!(f.colors.len(), orig.colors.len());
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
