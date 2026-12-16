// SPDX-License-Identifier: Apache-2.0
//! Atomic polygon edits. Only the candidate mesh receives new IDs until the
//! affected polygons and incidence cycles have both passed validation.
use super::{EdgeId, EditableMesh, FaceId, LoopId, MeshError, VertexId};
use crate::topology::MAX_TRIANGLES;
use golf_boolmesh::Vec3;
use std::collections::{BTreeMap, BTreeSet};

/// Sparse old-to-new correspondence. A missing key means identity and an
/// empty list means deletion. A retained parent precedes its children.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct EditRemap {
    pub vertices: BTreeMap<VertexId, Vec<VertexId>>,
    pub edges: BTreeMap<EdgeId, Vec<EdgeId>>,
    pub faces: BTreeMap<FaceId, Vec<FaceId>>,
    pub loops: BTreeMap<LoopId, Vec<LoopId>>,
    /// New corner -> (first source corner, second source corner, weight of second).
    /// Each incident face supplies its own corners, preserving attribute seams.
    pub interpolated: BTreeMap<LoopId, (LoopId, LoopId, f64)>,
    /// New vertex -> (first endpoint, second endpoint, weight of second).
    pub interpolated_vertices: BTreeMap<VertexId, (VertexId, VertexId, f64)>,
    /// Existing faces whose geometry changed, invalidating analytical surfaces.
    pub changed_faces: BTreeSet<FaceId>,
    pub added_vertices: Vec<VertexId>,
    pub added_edges: Vec<EdgeId>,
    pub added_faces: Vec<FaceId>,
}

impl EditableMesh {
    pub(super) fn edit<T>(
        &mut self,
        run: impl FnOnce(&mut Self) -> Result<T, MeshError>,
    ) -> Result<T, MeshError> {
        self.edit_from(|_, candidate| run(candidate))
    }

    pub(super) fn edit_from<T>(
        &mut self,
        run: impl FnOnce(&Self, &mut Self) -> Result<T, MeshError>,
    ) -> Result<T, MeshError> {
        let mut candidate = self.clone();
        let result = run(self, &mut candidate)?;
        candidate.validate()?;
        // One simple n-gon contributes n-2 triangles, independent of winding.
        if candidate.loops.len() - 2 * candidate.faces.len() > MAX_TRIANGLES {
            return Err(MeshError::Capacity);
        }
        *self = candidate;
        Ok(result)
    }

    pub(super) fn area_vector(&self, face: FaceId) -> Result<Vec3, MeshError> {
        let mut area = Vec3::ZERO;
        for triangle in self.triangulate(face)? {
            let [a, b, c] = triangle.map(|v| Vec3::from_array(self.vertices[&v].position));
            area += (b - a).cross(c - a);
        }
        if !area.is_finite() || area == Vec3::ZERO {
            return Err(MeshError::Degenerate);
        }
        Ok(area)
    }

    /// Split every radial use, including boundary and wire edges. The fraction
    /// follows the stored endpoint order of the edge.
    pub fn split_edge(&mut self, edge: EdgeId, t: f64) -> Result<EditRemap, MeshError> {
        let [a, b] = self
            .edges
            .get(&edge)
            .ok_or(MeshError::InvalidEdge)?
            .vertices;
        if !(t > 0. && t < 1.) {
            return Err(MeshError::InvalidInput);
        }
        self.edit(|mesh| mesh.split_spans(&[(a, b)], &[t]).map(|(_, remap)| remap))
    }

    /// Insert evenly spaced cuts in one transaction. Each returned span
    /// includes its endpoints and follows the requested direction.
    pub fn subdivide_edges(
        &mut self,
        edges: &[(VertexId, VertexId)],
        cuts: usize,
    ) -> Result<Vec<Vec<VertexId>>, MeshError> {
        if edges.is_empty() || cuts == 0 || cuts > MAX_TRIANGLES / edges.len() {
            return Err(MeshError::InvalidInput);
        }
        let weights: Vec<_> = (1..=cuts).map(|i| i as f64 / (cuts + 1) as f64).collect();
        self.edit(|mesh| mesh.split_spans(edges, &weights).map(|(spans, _)| spans))
    }

    fn split_spans(
        &mut self,
        edges: &[(VertexId, VertexId)],
        weights: &[f64],
    ) -> Result<(Vec<Vec<VertexId>>, EditRemap), MeshError> {
        let mut total = self.loops.len() - 2 * self.faces.len();
        let mut spans = Vec::new();
        let mut indices = BTreeMap::new();
        let mut affected = BTreeSet::new();
        let mut remap = EditRemap::default();
        for &(a, b) in edges {
            let edge = self.edge_between(a, b).ok_or(MeshError::InvalidEdge)?;
            if indices.insert(edge, spans.len()).is_some() {
                return Err(MeshError::InvalidInput);
            }
            let radial = self.edge_loops(edge);
            total = total.saturating_add(radial.len().saturating_mul(weights.len()));
            if total > MAX_TRIANGLES {
                return Err(MeshError::Capacity);
            }
            affected.extend(radial.into_iter().map(|l| self.loops[&l].face));
            let [p, q] = [a, b].map(|v| Vec3::from_array(self.vertices[&v].position));
            let mut span = vec![a];
            for &t in weights {
                let point = p.lerp(q, t);
                if point == q || point.to_array() == self.vertices[span.last().unwrap()].position {
                    return Err(MeshError::Degenerate);
                }
                let v = self.add_vertex(point.to_array())?;
                span.push(v);
                remap.interpolated_vertices.insert(v, (a, b, t));
                remap.added_vertices.push(v);
            }
            span.push(b);
            let mut children = Vec::new();
            for pair in span.windows(2) {
                children.push(self.add_edge(pair[0], pair[1])?);
            }
            remap.added_edges.extend(&children);
            remap.edges.insert(edge, children);
            spans.push(span);
        }
        // Adjacent selected edges share a face. Rebuild its ring just once.
        let mut affected: Vec<_> = affected.into_iter().collect();
        affected.sort_unstable_by_key(|&face| self.faces.persistent_id(face));
        for face in affected {
            let mut ring = Vec::new();
            let mut sources = Vec::new();
            for id in self.face_loops(face) {
                let corner = &self.loops[&id];
                ring.push(corner.vertex);
                sources.push((id, id, 0.));
                if let Some(&index) = indices.get(&corner.edge) {
                    let span = &spans[index];
                    let forward = corner.vertex == span[0];
                    for i in 0..weights.len() {
                        let j = if forward { i } else { weights.len() - 1 - i };
                        ring.push(span[j + 1]);
                        sources.push(if forward {
                            (id, corner.next, weights[j])
                        } else {
                            (corner.next, id, weights[j])
                        });
                    }
                }
            }
            self.replace_face(face, &ring)?;
            self.triangulate(face)?;
            for (new, source) in self.face_loops(face).into_iter().zip(sources) {
                if source.0 == source.1 {
                    remap.loops.insert(source.0, vec![new]);
                } else {
                    remap.interpolated.insert(new, source);
                }
            }
        }
        for edge in indices.keys() {
            self.remove_edge(*edge)?;
        }
        Ok((spans, remap))
    }

    /// Cut a polygon between two existing nonadjacent corners. The path from
    /// a to b in the original winding retains the face ID.
    pub fn split_face(
        &mut self,
        face: FaceId,
        a: VertexId,
        b: VertexId,
    ) -> Result<EditRemap, MeshError> {
        self.edit(|mesh| {
            let normal = mesh.area_vector(face)?;
            let mut ring = mesh.face_vertices(face);
            let start = ring
                .iter()
                .position(|&v| v == a)
                .ok_or(MeshError::InvalidVertex)?;
            ring.rotate_left(start);
            let cut = ring
                .iter()
                .position(|&v| v == b)
                .ok_or(MeshError::InvalidVertex)?;
            if cut < 2 || cut + 1 == ring.len() || mesh.edge_between(a, b).is_some() {
                return Err(MeshError::InvalidEdge);
            }
            let old = mesh.corners(face);
            ring.push(a);
            mesh.replace_face(face, &ring[..=cut])?;
            let other = mesh.add_face(&ring[cut..])?;
            let mut remap = EditRemap::default();
            for child in [face, other] {
                if mesh.area_vector(child)?.dot(normal) <= 0. {
                    return Err(MeshError::Degenerate);
                }
                for (v, l) in mesh.corners(child) {
                    remap.loops.entry(old[&v]).or_default().push(l);
                }
            }
            remap.changed_faces.insert(face);
            remap.faces.insert(face, vec![face, other]);
            remap.added_faces.push(other);
            remap
                .added_edges
                .push(mesh.edge_between(a, b).ok_or(MeshError::InvalidTopology)?);
            Ok(remap)
        })
    }

    fn corners(&self, face: FaceId) -> BTreeMap<VertexId, LoopId> {
        self.face_loops(face)
            .into_iter()
            .map(|l| (self.loops[&l].vertex, l))
            .collect()
    }

    /// Join two oppositely wound uses of one edge. The lower face ID wins,
    /// independently of the radial cycle's current starting corner.
    pub fn dissolve_edge(&mut self, edge: EdgeId) -> Result<EditRemap, MeshError> {
        self.edit(|mesh| {
            let [a, b] = mesh
                .edges
                .get(&edge)
                .ok_or(MeshError::InvalidEdge)?
                .vertices;
            let radial = mesh.edge_loops(edge);
            let &[x, y] = radial.as_slice() else {
                return Err(MeshError::NonManifold);
            };
            let mut faces = [x, y].map(|l| mesh.loops[&l].face);
            faces.sort_by_key(|&f| mesh.faces.persistent_id(f));
            let [keep, drop] = faces;
            let path = |face| {
                let mut ring = mesh.face_vertices(face);
                // The missing windows(2) pair is the closing edge, already in place.
                if let Some(i) = ring
                    .windows(2)
                    .position(|pair| pair == [a, b] || pair == [b, a])
                {
                    ring.rotate_left(i + 1);
                }
                ring
            };
            let mut ring = path(keep);
            let other = path(drop);
            if ring.first() != other.last() || ring.last() != other.first() {
                return Err(MeshError::NonManifold);
            }
            ring.extend_from_slice(&other[1..other.len() - 1]);
            let old = [mesh.corners(keep), mesh.corners(drop)];
            mesh.remove_face(drop)?;
            mesh.replace_face(keep, &ring)?;
            mesh.remove_edge(edge)?;
            mesh.triangulate(keep)?;
            let mut remap = EditRemap::default();
            let corners = mesh.corners(keep);
            for (v, l) in old.into_iter().flatten() {
                remap.loops.insert(l, vec![corners[&v]]);
            }
            remap.changed_faces.insert(keep);
            remap.faces.insert(drop, vec![keep]);
            remap.edges.insert(edge, Vec::new());
            Ok(remap)
        })
    }

    /// Move a face to a translated cap and connect its boundary to the cap.
    /// The cap retains its ID. Allocate new vertices by ascending base vertex ID
    /// and walls by sorted endpoint pairs, matching the existing Pipe ordering.
    pub fn extrude_face(&mut self, face: FaceId, delta: [f64; 3]) -> Result<EditRemap, MeshError> {
        self.edit(|mesh| mesh.extrude_region(face, delta, false))
    }

    /// For a loose polygon, also close the bottom and orient the prism outwards.
    /// A surface face already connected to neighbors leaves no internal wall.
    pub fn extrude(&mut self, face: FaceId, delta: [f64; 3]) -> Result<EditRemap, MeshError> {
        self.edit(|mesh| {
            let loose = mesh
                .face_edges(face)
                .into_iter()
                .all(|e| mesh.edge_loops(e).len() == 1);
            mesh.extrude_region(face, delta, loose)
        })
    }

    fn extrude_region(
        &mut self,
        face: FaceId,
        delta: [f64; 3],
        close: bool,
    ) -> Result<EditRemap, MeshError> {
        let offset = Vec3::from_array(delta);
        let height = self.area_vector(face)?.dot(offset);
        if !height.is_finite() || height == 0. {
            return Err(MeshError::InvalidInput);
        }
        let mut remap = EditRemap::default();
        let mut base = self.face_vertices(face);
        let mut old = self.face_loops(face);
        if close && height < 0. {
            base.reverse();
            old.reverse();
        }
        let mut sorted = base.clone();
        sorted.sort_unstable_by_key(|&v| self.vertices.persistent_id(v));
        for v in sorted {
            let p = Vec3::from_array(self.vertices[&v].position);
            let top = self.add_vertex((p + offset).to_array())?;
            remap.vertices.insert(v, vec![v, top]);
            remap.added_vertices.push(top);
            remap.added_edges.push(self.add_edge(v, top)?);
        }
        let cap: Vec<_> = base.iter().map(|v| remap.vertices[v][1]).collect();
        self.replace_face(face, &cap)?;
        self.triangulate(face)?;
        for (&l, new) in old.iter().zip(self.face_loops(face)) {
            remap.loops.insert(l, vec![new]);
        }
        let mut sides = Vec::new();
        for i in 0..base.len() {
            let j = (i + 1) % base.len();
            let mut ids = [base[i], base[j]].map(|v| self.vertices.persistent_id(v));
            ids.sort();
            sides.push((ids, i, j));
        }
        sides.sort_unstable();
        for (_, i, j) in sides {
            let edge = self
                .edge_between(base[i], base[j])
                .ok_or(MeshError::InvalidTopology)?;
            let top = self
                .edge_between(cap[i], cap[j])
                .ok_or(MeshError::InvalidTopology)?;
            remap.edges.insert(edge, vec![edge, top]);
            remap.added_edges.push(top);
            let wall = self.add_face(&[base[i], base[j], cap[j], cap[i]])?;
            self.triangulate(wall)?;
            remap.added_faces.push(wall);
        }
        if close {
            base.reverse();
            let bottom = self.add_face(&base)?;
            remap.added_faces.push(bottom);
            for (l, new) in old.into_iter().rev().zip(self.face_loops(bottom)) {
                remap.loops.get_mut(&l).unwrap().push(new);
            }
        }
        let mut children = vec![face];
        children.extend(&remap.added_faces);
        remap.changed_faces.insert(face);
        remap.faces.insert(face, children);
        Ok(remap)
    }
}

impl EditableMesh {
    /// Conservative inverse of split_edge. Remove a degree-two endpoint when
    /// doing so cannot erase a face, combine unrelated edges or flip a polygon.
    pub fn collapse_edge(&mut self, edge: EdgeId, keep: VertexId) -> Result<EditRemap, MeshError> {
        let tips = self.edge_vertices(edge).ok_or(MeshError::InvalidEdge)?;
        if !tips.contains(&keep) {
            return Err(MeshError::InvalidVertex);
        }
        let drop = if tips[0] == keep { tips[1] } else { tips[0] };
        let disk = self.vertex_edges(drop);
        if disk.len() != 2 {
            return Err(MeshError::NonManifold);
        }
        let other = if disk[0] == edge { disk[1] } else { disk[0] };
        let [a, b] = self.edges[&other].vertices;
        let end = if a == drop { b } else { a };
        if self.edge_between(keep, end).is_some()
            || self.vertices[&keep].position == self.vertices[&end].position
        {
            return Err(MeshError::FaceCollapse);
        }
        self.edit(|mesh| {
            let mut remap = EditRemap::default();
            let joined = mesh.add_edge(keep, end)?;
            remap.added_edges.push(joined);
            for face in mesh.edge_faces(edge) {
                let old = mesh.corners(face);
                let normal = mesh.area_vector(face)?;
                let mut ring = mesh.face_vertices(face);
                ring.retain(|&v| v != drop);
                mesh.replace_face(face, &ring)?;
                if mesh.area_vector(face)?.dot(normal) <= 0. {
                    return Err(MeshError::FaceCollapse);
                }
                for (v, l) in mesh.corners(face) {
                    remap.loops.insert(old[&v], vec![l]);
                }
                remap.changed_faces.insert(face);
                remap.loops.insert(old[&drop], vec![]);
            }
            for e in [edge, other] {
                mesh.remove_edge(e)?;
                remap.edges.insert(e, vec![joined]);
            }
            mesh.remove_vertex(drop)?;
            remap.vertices.insert(drop, vec![keep]);
            Ok(remap)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fan(n: usize) -> (EditableMesh, VertexId, VertexId, EdgeId) {
        let mut mesh = EditableMesh::default();
        let a = mesh.add_vertex([0., 0., 0.]).unwrap();
        let b = mesh.add_vertex([4., 0., 0.]).unwrap();
        let e = mesh.add_edge(a, b).unwrap();
        for (i, p) in [[0., 1., 0.], [0., -1., 0.], [0., 0., 1.]]
            .into_iter()
            .take(n)
            .enumerate()
        {
            let c = mesh.add_vertex(p).unwrap();
            let ring = if i == 1 { [b, a, c] } else { [a, b, c] };
            mesh.add_face(&ring).unwrap();
        }
        (mesh, a, b, e)
    }

    #[test]
    fn split_and_collapse_are_inverse_across_entire_radial_cycle() {
        for n in 0..=3 {
            let (mut mesh, a, b, e) = fan(n);
            let before = mesh.clone();
            let out = mesh.split_edge(e, 0.25).unwrap();
            assert!(!mesh.edges.contains_key(&e));
            assert_eq!(out.interpolated.len(), n);
            let mid = out.added_vertices[0];
            assert_eq!(mesh.vertices[&mid].position, [1., 0., 0.]);
            assert_eq!(out.interpolated_vertices[&mid], (a, b, 0.25));
            assert_eq!(out.edges[&e].len(), 2);
            for &child in &out.edges[&e] {
                assert_eq!(mesh.edge_faces(child).len(), n)
            }
            for (&id, &(first, second, t)) in &out.interpolated {
                assert_eq!(before.loops[&first].vertex, a);
                assert_eq!(before.loops[&second].vertex, b);
                assert_eq!(t, 0.25);
                assert_eq!(mesh.loops[&id].face, before.loops[&first].face);
                assert_eq!(mesh.loops[&id].vertex, mid);
            }
            let merged = mesh.collapse_edge(out.edges[&e][0], a).unwrap();
            assert_eq!(merged.vertices[&mid], [a]);
            assert_eq!(mesh.edge_faces(merged.added_edges[0]).len(), n);
            assert_eq!(mesh.to_soup().unwrap(), before.to_soup().unwrap());
            mesh.validate().unwrap();
        }
    }

    #[test]
    fn split_adjacent_edges_in_reverse_order_once_per_face() {
        let (mut mesh, a, b, _) = fan(1);
        let f = *mesh.faces.keys().next().unwrap();
        let c = mesh.face_vertices(f)[2];
        let spans = mesh.subdivide_edges(&[(b, a), (b, c)], 3).unwrap();
        assert_eq!(mesh.vertices[&spans[0][1]].position, [3., 0., 0.]);
        assert_eq!(
            mesh.face_vertices(f),
            spans[0]
                .iter()
                .rev()
                .chain(spans[1][1..].iter())
                .copied()
                .collect::<Vec<_>>()
        );
        assert_eq!(mesh.triangulate(f).unwrap().len(), 7);
    }

    #[test]
    fn invalid_splits_and_triangle_collapse_rollback() {
        let (mut mesh, a, b, e) = fan(1);
        let before = mesh.clone();
        for t in [0., -0.1, 1., 1.1, f64::NAN, f64::INFINITY] {
            assert!(mesh.split_edge(e, t).is_err());
        }
        assert!(mesh.subdivide_edges(&[(a, b), (b, a)], 2).is_err());
        assert!(mesh.subdivide_edges(&[(a, b)], usize::MAX).is_err());
        assert_eq!(
            mesh.subdivide_edges(&[(a, b)], MAX_TRIANGLES),
            Err(MeshError::Capacity)
        );
        assert!(mesh.collapse_edge(e, b).is_err());
        assert!(mesh.dissolve_edge(e).is_err());
        assert_eq!(mesh, before);
    }

    #[test]
    fn face_split_and_join_restore_winding_and_corner_identity() {
        for reversed in [false, true] {
            let mut mesh = EditableMesh::default();
            let mut ring = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]]
                .map(|p| mesh.add_vertex(p).unwrap());
            if reversed {
                ring.reverse()
            }
            let f = mesh.add_face(&ring).unwrap();
            let old = mesh.face_loops(f);
            let split = mesh.split_face(f, ring[0], ring[2]).unwrap();
            assert_eq!(split.loops[&old[0]].len(), 2);
            assert_eq!(split.loops[&old[1]].len(), 1);
            let e = split.added_edges[0];
            let joined = mesh.dissolve_edge(e).unwrap();
            assert_eq!(joined.faces[&split.added_faces[0]], [f]);
            assert_eq!(mesh.face_vertices(f), ring);
            assert_eq!(mesh.edges.len(), 4);
            assert_eq!(joined.loops.len(), 6);
            assert!(joined.edges[&e].is_empty());
        }
    }

    #[test]
    fn exterior_diagonal_rejected_after_staging_children() {
        let mut mesh = EditableMesh::default();
        let ring = [
            [0., 0., 0.],
            [2., 0., 0.],
            [2., 1., 0.],
            [1., 0.5, 0.],
            [0., 1., 0.],
        ]
        .map(|p| mesh.add_vertex(p).unwrap());
        let f = mesh.add_face(&ring).unwrap();
        let before = mesh.clone();
        assert!(mesh.split_face(f, ring[2], ring[4]).is_err());
        assert_eq!(mesh, before);
    }

    #[test]
    fn extrusion_preserves_adjacent_surface_and_rejects_tangential_offset() {
        let (mut mesh, _, _, _) = fan(2);
        let f = *mesh.faces.keys().next().unwrap();
        let before = mesh.clone();
        for delta in [[0.; 3], [0., 1., 0.], [0., 0., f64::NAN]] {
            assert!(mesh.extrude(f, delta).is_err());
            assert_eq!(mesh, before);
        }
        let out = mesh.extrude(f, [0., 0., 1.]).unwrap();
        assert_eq!(out.added_faces.len(), 3);
        assert_eq!(mesh.faces.len(), 5);
        assert_eq!(mesh.diagnostics().boundary_edges.len(), 4);
        assert!(mesh.diagnostics().inconsistent_edges.is_empty());
    }

    #[test]
    fn compaction_does_not_change_extrusion_order_after_slot_reuse() {
        let mut mesh = EditableMesh::default();
        let discarded = mesh.add_vertex([0.; 3]).unwrap();
        let a = mesh.add_vertex([0., 0., 0.]).unwrap();
        let b = mesh.add_vertex([2., 0., 0.]).unwrap();
        mesh.remove_vertex(discarded).unwrap();
        let c = mesh.add_vertex([0., 2., 0.]).unwrap();
        let f = mesh.add_face(&[c, a, b]).unwrap();
        let mut packed = mesh.clone();
        let g = packed.compact().unwrap().faces[&f][0];
        let get_order = |m: &mut EditableMesh, face| {
            let out = m.extrude_face(face, [0., 0., 1.]).unwrap();
            let vertices: Vec<_> = out
                .added_vertices
                .iter()
                .map(|v| m.vertices[v].position)
                .collect();
            let walls: Vec<_> = out
                .added_faces
                .iter()
                .map(|&f| {
                    m.face_vertices(f)
                        .iter()
                        .map(|v| m.vertices[v].position)
                        .collect::<Vec<_>>()
                })
                .collect();
            (vertices, walls)
        };
        assert_eq!(get_order(&mut mesh, f), get_order(&mut packed, g));
    }
}
