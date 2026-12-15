// SPDX-License-Identifier: Apache-2.0
//! Deformations keep all handles and calculate targets on the unmodified mesh.
use super::{EdgeId, EditRemap, EditableMesh, FaceId, MeshError, VertexId};
use golf_boolmesh::{Mat3, Vec3};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug)]
pub enum Falloff {
    Smooth,
    Linear,
    Constant,
}

#[derive(Clone, Copy, Debug)]
pub struct Proportional {
    pub radius: f64,
    pub falloff: Falloff,
    /// Measure shortest paths on authored edges, including wires.
    pub connected: bool,
}

/// Derive the shortest rotation from an orthogonal, orientation-preserving
/// matrix. A half-turn has zero skew, so recover its axis from R + I.
fn rotation(m: &[f64; 16]) -> Option<(Vec3, f64)> {
    let r = Mat3::from_cols_array(&[m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);
    if !(r.transpose() * r).abs_diff_eq(Mat3::IDENTITY, 1e-10) || r.determinant() <= 0. {
        return None;
    }
    let skew = Vec3::new(m[6] - m[9], m[8] - m[2], m[1] - m[4]);
    let cos = (m[0] + m[5] + m[10] - 1.) * 0.5;
    let angle = (skew.length() * 0.5).atan2(cos);
    if angle < 1e-10 {
        return None;
    }
    let axis = if cos >= 0. {
        skew.normalize()
    } else {
        // R + Rᵀ - 2 cos(θ) I is a positive multiple of axis * axisᵀ.
        let symmetric = r + r.transpose() - Mat3::IDENTITY * (2. * cos);
        let column = (0..3)
            .map(|i| symmetric.col(i))
            .max_by(|a, b| a.length_squared().total_cmp(&b.length_squared()))?;
        if column.dot(skew) < 0. {
            -column.normalize()
        } else {
            column.normalize()
        }
    };
    Some((axis, angle))
}

/// Split displacement into axial translation and a chord. Scaling the
/// chord and turning it by half the angle difference follows the same arc
/// about any pivot, including pivots outside the selected geometry.
fn interpolate(p: Vec3, target: Vec3, w: f64, rotation: Option<(Vec3, f64)>) -> Vec3 {
    if w == 1. {
        return target;
    }
    let Some((axis, angle)) = rotation else {
        return p.lerp(target, w);
    };
    let delta = target - p;
    let axial = axis * axis.dot(delta);
    let chord = delta - axial;
    let half = angle * 0.5;
    let (s, c) = ((w - 1.) * half).sin_cos();
    p + axial * w + (chord * c + axis.cross(chord) * s) * ((w * half).sin() / half.sin())
}

impl EditableMesh {
    fn point(&self, v: VertexId) -> Vec3 {
        Vec3::from_array(self.vertices[&v].position)
    }

    fn neighbours(&self, v: VertexId) -> impl Iterator<Item = VertexId> + '_ {
        self.vertex_edges(v).into_iter().map(move |edge| {
            let e = &self.edges[&edge];
            e.vertices[1 - e.side(v)]
        })
    }

    fn distances(
        &self,
        selected: &BTreeSet<VertexId>,
        options: Proportional,
    ) -> Result<BTreeMap<VertexId, f64>, MeshError> {
        let radius = options.radius;
        if !(0.001..=10000.).contains(&radius) {
            return Err(MeshError::InvalidInput);
        }
        let mut distances: BTreeMap<_, _> = selected.iter().map(|&v| (v, 0.)).collect();
        if options.connected {
            // Multi-source Dijkstra. Non-negative finite f64 bits preserve order.
            let mut queue: BTreeSet<_> = selected.iter().map(|&v| (0, v)).collect();
            while let Some((bits, v)) = queue.pop_first() {
                let d = f64::from_bits(bits);
                if d > distances[&v] {
                    continue;
                }
                for u in self.neighbours(v) {
                    let next = d + self.point(v).distance(self.point(u));
                    if next < *distances.get(&u).unwrap_or(&radius) {
                        distances.insert(u, next);
                        queue.insert((next.to_bits(), u));
                    }
                }
            }
        } else {
            // Same pair budget as proportional transforms on legacy surfaces.
            if selected
                .len()
                .saturating_mul(self.vertices.len() - selected.len())
                > 16_777_216
            {
                return Err(MeshError::Capacity);
            }
            let anchors: Vec<_> = selected.iter().map(|&v| self.point(v)).collect();
            for &v in self.vertices.keys() {
                if selected.contains(&v) {
                    continue;
                }
                let p = self.point(v);
                let d = anchors
                    .iter()
                    .map(|&q| p.distance_squared(q))
                    .fold(radius * radius, f64::min);
                if d < radius * radius {
                    distances.insert(v, d.sqrt());
                }
            }
        }
        Ok(distances)
    }

    /// Apply an affine, column-major transform in local space. Shared endpoints
    /// appear only once in the expanded selection, also for mixed selections.
    pub fn transform(
        &mut self,
        vs: &[VertexId],
        es: &[EdgeId],
        fs: &[FaceId],
        matrix: [f64; 16],
    ) -> Result<EditRemap, MeshError> {
        let selected = self.expanded(vs, es, fs)?;
        self.weighted_transform(
            selected.vertices.into_iter().map(|v| (v, 1.)),
            matrix,
            false,
        )
    }

    pub fn transform_proportional(
        &mut self,
        vs: &[VertexId],
        es: &[EdgeId],
        fs: &[FaceId],
        matrix: [f64; 16],
        options: Proportional,
    ) -> Result<EditRemap, MeshError> {
        let selected = self.expanded(vs, es, fs)?;
        let distances = self.distances(&selected.vertices, options)?;
        let weights = distances.into_iter().map(|(v, d)| {
            let t = 1. - d / options.radius;
            let w = match options.falloff {
                Falloff::Smooth => t * t * (3. - 2. * t),
                Falloff::Linear => t,
                Falloff::Constant => 1.,
            };
            (v, w)
        });
        self.weighted_transform(weights, matrix, true)
    }

    fn weighted_transform(
        &mut self,
        weights: impl Iterator<Item = (VertexId, f64)>,
        matrix: [f64; 16],
        proportional: bool,
    ) -> Result<EditRemap, MeshError> {
        if !matrix.iter().all(|v| v.is_finite())
            || [matrix[3], matrix[7], matrix[11], matrix[15]] != [0., 0., 0., 1.]
        {
            return Err(MeshError::InvalidInput);
        }
        let rotation = if proportional {
            rotation(&matrix)
        } else {
            None
        };
        let mut full = BTreeSet::new();
        let mut targets = Vec::new();
        for (v, w) in weights {
            if proportional && w == 1. {
                full.insert(v);
            }
            let [x, y, z] = self.vertices[&v].position;
            let target = Vec3::from_array(std::array::from_fn(|i| {
                matrix[i] * x + matrix[i + 4] * y + matrix[i + 8] * z + matrix[i + 12]
            }));
            targets.push((v, interpolate(self.point(v), target, w, rotation)));
        }
        self.deform(targets, proportional.then_some(&full))
    }

    /// A face transformed as a whole may turn through any angle. Reject
    /// inversions where an interpolated point folds over its neighbours.
    fn deform(
        &mut self,
        targets: Vec<(VertexId, Vec3)>,
        full: Option<&BTreeSet<VertexId>>,
    ) -> Result<EditRemap, MeshError> {
        self.edit(|mesh| {
            let mut remap = EditRemap::default();
            for &(v, target) in &targets {
                if !target.is_finite() {
                    return Err(MeshError::InvalidInput);
                }
                remap.changed_faces.extend(mesh.vertex_faces(v));
            }
            let mut areas = BTreeMap::new();
            if let Some(full) = full {
                for &f in &remap.changed_faces {
                    if !mesh.face_vertices(f).iter().all(|v| full.contains(v)) {
                        areas.insert(f, mesh.area_vector(f)?);
                    }
                }
            }
            for &(v, target) in &targets {
                mesh.vertices.get_mut(&v).unwrap().position = target.to_array();
            }
            if full.is_some() {
                for (v, point) in targets {
                    if mesh.neighbours(v).any(|u| point == mesh.point(u)) {
                        return Err(MeshError::Degenerate);
                    }
                }
            }
            for &face in &remap.changed_faces {
                if let Some(&before) = areas.get(&face) {
                    if mesh.area_vector(face)?.dot(before) <= 0. {
                        return Err(MeshError::FaceCollapse);
                    }
                } else {
                    mesh.triangulate(face)?;
                }
            }
            Ok(remap)
        })
    }

    /// A signed fraction along unselected adjacent edges. Vertex mode follows
    /// the spatially first/last neighbour. Edge mode follows one side of each
    /// selected chain, using the stored direction of its first edge.
    pub fn slide(
        &mut self,
        vs: &[VertexId],
        es: &[EdgeId],
        factor: f64,
    ) -> Result<EditRemap, MeshError> {
        if vs.is_empty() == es.is_empty() || !(factor.abs() > 0. && factor.abs() < 1.) {
            return Err(MeshError::InvalidInput);
        }
        let selected = self.expanded(vs, es, &[])?.vertices;
        let mut rails = BTreeMap::new();
        if es.is_empty() {
            for &v in &selected {
                let u = self
                    .neighbours(v)
                    .filter(|u| !selected.contains(u))
                    .min_by(|a, b| {
                        let order = self.vertices[a]
                            .position
                            .partial_cmp(&self.vertices[b].position)
                            .unwrap();
                        if factor > 0. {
                            order
                        } else {
                            order.reverse()
                        }
                    })
                    .ok_or(MeshError::InvalidEdge)?;
                rails.insert(v, u);
            }
        } else {
            rails = self.edge_rails(es, &selected, factor > 0.)?;
        }
        let mut targets = Vec::with_capacity(rails.len());
        for (v, u) in rails {
            let point = self.point(v).lerp(self.point(u), factor.abs());
            if point == self.point(v) || point == self.point(u) {
                return Err(MeshError::Degenerate);
            }
            targets.push((v, point));
        }
        self.deform(targets, Some(&BTreeSet::new()))
    }

    fn edge_rails(
        &self,
        edges: &[EdgeId],
        selected: &BTreeSet<VertexId>,
        positive: bool,
    ) -> Result<BTreeMap<VertexId, VertexId>, MeshError> {
        let mut adjacent = BTreeMap::<_, BTreeSet<_>>::new();
        for e in edges {
            for v in self.edges[e].vertices {
                let incident = adjacent.entry(v).or_default();
                incident.insert(*e);
                if incident.len() > 2 {
                    return Err(MeshError::AmbiguousBoundary);
                }
            }
        }
        let mut seen = BTreeSet::new();
        let mut rails = BTreeMap::new();
        for &first in edges {
            if seen.contains(&first) {
                continue;
            }
            let [a, b] = self.edges[&first].vertices;
            let start = match self.edge_loops(first).as_slice() {
                [only] if positive => self.loops[only].vertex,
                [_, _] => {
                    if positive {
                        a
                    } else {
                        b
                    }
                }
                _ => return Err(MeshError::AmbiguousBoundary),
            };
            let mut pending = vec![(first, start)];
            while let Some((e, from)) = pending.pop() {
                if !seen.insert(e) {
                    continue;
                }
                let radial = self.edge_loops(e);
                if radial.len() > 2 || (!positive && radial.len() < 2) {
                    return Err(MeshError::AmbiguousBoundary);
                }
                let mut sides = radial
                    .iter()
                    .map(|l| self.loops[l])
                    .filter(|l| l.vertex == from);
                let side = sides.next().ok_or(MeshError::AmbiguousBoundary)?;
                if sides.next().is_some() {
                    return Err(MeshError::AmbiguousBoundary);
                }
                let next = self.loops[&side.next];
                for (v, u) in [
                    (from, self.loops[&side.prev].vertex),
                    (next.vertex, self.loops[&next.next].vertex),
                ] {
                    if selected.contains(&u) || rails.insert(v, u).is_some_and(|old| old != u) {
                        return Err(MeshError::AmbiguousBoundary);
                    }
                    // Continue the winding across the shared endpoint.
                    for &other in &adjacent[&v] {
                        if !seen.contains(&other) {
                            let edge = self.edges[&other];
                            let start = if v == from {
                                edge.vertices[1 - edge.side(v)]
                            } else {
                                v
                            };
                            pending.push((other, start));
                        }
                    }
                }
            }
        }
        Ok(rails)
    }
}
