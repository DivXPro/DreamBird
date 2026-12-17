// SPDX-License-Identifier: Apache-2.0
use super::{EditableMesh, FaceId, MeshError, VertexId};
use crate::topology::MAX_TRIANGLES;
use golf_boolmesh::Vec3;
use std::collections::BTreeMap;

type P = [f64; 2];

fn area(a: P, b: P, c: P) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

fn intersects(a: P, b: P, c: P, d: P) -> bool {
    if (0..2).any(|i| a[i].max(b[i]) < c[i].min(d[i]) || c[i].max(d[i]) < a[i].min(b[i])) {
        return false;
    }
    let separated = |u, v, w, z| {
        let (p, q) = (area(u, v, w), area(u, v, z));
        (p > 0. && q > 0.) || (p < 0. && q < 0.)
    };
    !separated(a, b, c, d) && !separated(c, d, a, b)
}

impl EditableMesh {
    /// Weld exact coordinates (including both signs of zero) at first use.
    /// Face and loop IDs correspond to input triangle and corner indices.
    /// Open surfaces and multiple faces per edge are preserved for editing.
    pub fn from_soup(soup: &[[f64; 3]]) -> Result<Self, MeshError> {
        if !(3..=3 * MAX_TRIANGLES).contains(&soup.len()) || !soup.len().is_multiple_of(3) {
            return Err(MeshError::InvalidInput);
        }
        let mut mesh = Self::default();
        let mut weld = BTreeMap::new();
        for triangle in soup.as_chunks::<3>().0 {
            let mut ring = [VertexId(0); 3];
            for (id, p) in ring.iter_mut().zip(triangle) {
                let p = p.map(|x| x + 0.);
                let key = p.map(f64::to_bits);
                *id = if let Some(&v) = weld.get(&key) {
                    v
                } else {
                    let v = mesh.add_vertex(p)?;
                    weld.insert(key, v);
                    v
                };
            }
            let [a, b, c] = triangle.map(Vec3::from_array);
            let n = (b - a).cross(c - a);
            if !n.is_finite() || n == Vec3::ZERO {
                return Err(MeshError::Degenerate);
            }
            mesh.add_face(&ring)?;
        }
        Ok(mesh)
    }

    /// Surface-only adapter. Wires and isolated vertices have no triangles.
    pub fn to_soup(&self) -> Result<Vec<[f64; 3]>, MeshError> {
        let mut soup = Vec::new();
        for (&face, f) in &self.faces {
            if f.len - 2 > MAX_TRIANGLES - soup.len() / 3 {
                return Err(MeshError::InvalidInput);
            }
            for tri in self.triangulate(face)? {
                soup.extend(tri.map(|v| self.vertices[&v].position));
            }
        }
        Ok(soup)
    }

    /// Project to the dominant plane and clip ears in ring order. Boundary
    /// corners on a candidate diagonal block that ear, so collinear splits
    /// survive tessellation. The original winding and 3D coordinates remain.
    pub fn triangulate(&self, face: FaceId) -> Result<Vec<[VertexId; 3]>, MeshError> {
        if !self.faces.contains_key(&face) {
            return Err(MeshError::InvalidFace);
        }
        let ids = self.face_vertices(face);
        let len = ids.len();
        let point = |v: &VertexId| Vec3::from_array(self.vertices[v].position);
        let origin = point(&ids[0]);
        let points: Vec<_> = ids.iter().map(|v| point(v) - origin).collect();
        let mut normal = Vec3::ZERO;
        for pair in points[1..].windows(2) {
            normal += pair[0].cross(pair[1]);
        }
        if !normal.is_finite() || normal == Vec3::ZERO {
            return Err(MeshError::Degenerate);
        }
        if let &[a, b, c] = ids.as_slice() {
            return Ok(vec![[a, b, c]]);
        }
        let axis = (0..3)
            .max_by(|&a, &b| normal[a].abs().total_cmp(&normal[b].abs()))
            .unwrap();
        let sign = normal[axis].signum();
        let p: Vec<P> = points
            .iter()
            .map(|v| [v[(axis + 1) % 3], v[(axis + 2) % 3]])
            .collect();
        // On twisted strips an edge can disappear in the dominant plane.
        // Recover only strictly convex quads in the plane perpendicular to
        // their area vector. The shorter diagonal stays outside the central
        // axis of a quarter-turn bridge. Keep existing tessellations intact.
        let fallback = || {
            if let &[a, b, c, d] = ids.as_slice() {
                let convex = (0..4).all(|i| {
                    let u = points[(i + 1) % 4] - points[i];
                    let v = points[(i + 2) % 4] - points[(i + 1) % 4];
                    u.cross(v).dot(normal) > 0.
                });
                if convex {
                    return Ok(
                        if points[0].distance_squared(points[2])
                            <= points[1].distance_squared(points[3])
                        {
                            vec![[a, b, c], [a, c, d]]
                        } else {
                            vec![[b, c, d], [b, d, a]]
                        },
                    );
                }
            }
            Err(MeshError::Degenerate)
        };
        for i in 0..len {
            let next = (i + 1) % len;
            if p[i] == p[next] {
                return fallback();
            }
            for j in i + 2..len {
                let end = (j + 1) % len;
                if end != i && intersects(p[i], p[next], p[j], p[end]) {
                    return fallback();
                }
            }
        }
        let mut ring: Vec<_> = (0..len).collect();
        let mut triangles = Vec::with_capacity(len - 2);
        while ring.len() > 3 {
            let n = ring.len();
            let mut found = false;
            for i in 0..n {
                let mid = (i + 1) % n;
                let (a, b, c) = (ring[i], ring[mid], ring[(i + 2) % n]);
                if sign * area(p[a], p[b], p[c]) <= 0. {
                    continue;
                }
                if ring.iter().any(|&v| {
                    v != a
                        && v != b
                        && v != c
                        && sign * area(p[a], p[b], p[v]) >= 0.
                        && sign * area(p[b], p[c], p[v]) >= 0.
                        && sign * area(p[c], p[a], p[v]) >= 0.
                }) {
                    continue;
                }
                triangles.push([ids[a], ids[b], ids[c]]);
                ring.remove(mid);
                found = true;
                break;
            }
            if !found {
                return fallback();
            }
        }
        if sign * area(p[ring[0]], p[ring[1]], p[ring[2]]) <= 0. {
            return fallback();
        }
        triangles.push([ids[ring[0]], ids[ring[1]], ids[ring[2]]]);
        Ok(triangles)
    }
}
