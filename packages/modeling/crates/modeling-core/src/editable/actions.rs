// SPDX-License-Identifier: Apache-2.0
//! User-level operations on an editable graph, including wires and loose points.
use super::{EdgeId, EditRemap, EditableMesh, FaceId, MeshError, VertexId};
use crate::topology::MAX_TRIANGLES;
use golf_boolmesh::Vec3;
use std::collections::{BTreeMap, BTreeSet};

mod bevel;
mod deform;
mod extrusion;
mod patches;
pub use deform::{Falloff, Proportional};
pub use extrusion::Extrusion;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DeleteMode {
    Vertices,
    Edges,
    Faces,
    OnlyFaces,
    OnlyEdgesAndFaces,
    Loose,
}

#[derive(Default)]
struct Selection {
    vertices: BTreeSet<VertexId>,
    edges: BTreeSet<EdgeId>,
    faces: BTreeSet<FaceId>,
}

impl EditableMesh {
    fn selection(
        &self,
        vs: &[VertexId],
        es: &[EdgeId],
        fs: &[FaceId],
    ) -> Result<Selection, MeshError> {
        if vs.iter().any(|v| !self.vertices.contains_key(v)) {
            return Err(MeshError::InvalidVertex);
        }
        if es.iter().any(|e| !self.edges.contains_key(e)) {
            return Err(MeshError::InvalidEdge);
        }
        if fs.iter().any(|f| !self.faces.contains_key(f)) {
            return Err(MeshError::InvalidFace);
        }
        Ok(Selection {
            vertices: vs.iter().copied().collect(),
            edges: es.iter().copied().collect(),
            faces: fs.iter().copied().collect(),
        })
    }

    fn expanded(
        &self,
        vs: &[VertexId],
        es: &[EdgeId],
        fs: &[FaceId],
    ) -> Result<Selection, MeshError> {
        let mut selected = self.selection(vs, es, fs)?;
        for &f in &selected.faces {
            selected.edges.extend(self.face_edges(f));
        }
        for e in &selected.edges {
            selected.vertices.extend(self.edges[e].vertices);
        }
        if selected.vertices.is_empty() {
            return Err(MeshError::InvalidInput);
        }
        Ok(selected)
    }

    /// Unlike the low-level add_edge, an explicit connect must add a new edge.
    pub fn connect(&mut self, a: VertexId, b: VertexId) -> Result<EditRemap, MeshError> {
        if self.edge_between(a, b).is_some() {
            return Err(MeshError::Duplicate);
        }
        self.edit(|mesh| {
            let edge = mesh.add_edge(a, b)?;
            if mesh.vertices[&a].position == mesh.vertices[&b].position {
                return Err(MeshError::Degenerate);
            }
            Ok(EditRemap {
                added_edges: vec![edge],
                ..Default::default()
            })
        })
    }

    /// Fill an ordered simple planar polygon. For a hole, follow the opposite
    /// winding to the existing boundary. Do not infer a sort order from positions.
    pub fn fill(&mut self, vertices: &[VertexId]) -> Result<EditRemap, MeshError> {
        if vertices.len() < 3 || vertices.len() > MAX_TRIANGLES + 2 {
            return Err(MeshError::InvalidInput);
        }
        let selected = self.selection(vertices, &[], &[])?;
        if selected.vertices.len() != vertices.len() {
            return Err(MeshError::Duplicate);
        }
        let mut reverse = None;
        for (&a, &b) in vertices.iter().zip(vertices.iter().cycle().skip(1)) {
            if let Some(e) = self.edge_between(a, b) {
                let radial = self.edge_loops(e);
                if let &[l] = radial.as_slice() {
                    let same = self.loops[&l].vertex == a;
                    if reverse.replace(same).is_some_and(|r| r != same) {
                        return Err(MeshError::AmbiguousBoundary);
                    }
                }
            }
        }
        if self.vertex_faces(vertices[0]).into_iter().any(|f| {
            self.faces[&f].len == vertices.len()
                && self
                    .face_vertices(f)
                    .iter()
                    .all(|v| selected.vertices.contains(v))
        }) {
            return Err(MeshError::Duplicate);
        }
        let mut ring = vertices.to_vec();
        if reverse == Some(true) {
            ring[1..].reverse()
        }
        self.edit(|mesh| {
            let mut out = EditRemap::default();
            for (&a, &b) in ring.iter().zip(ring.iter().cycle().skip(1)) {
                if mesh.edge_between(a, b).is_none() {
                    out.added_edges.push(mesh.add_edge(a, b)?)
                }
            }
            let face = mesh.add_face(&ring)?;
            let normal = mesh.area_vector(face)?.normalize();
            let origin = Vec3::from_array(mesh.vertices[&ring[0]].position);
            let mut offsets = ring
                .iter()
                .map(|v| Vec3::from_array(mesh.vertices[v].position) - origin);
            let scale = offsets.clone().map(|p| p.length()).fold(0., f64::max);
            if offsets.any(|p| p.dot(normal).abs() > scale * 1e-7) {
                return Err(MeshError::NonPlanar);
            }
            out.added_faces.push(face);
            Ok(out)
        })
    }

    /// The selection must contain exactly one cycle. An edge used twice, a
    /// branch, a chain and a second disjoint cycle all fail before any edit.
    pub fn fill_edges(&mut self, edges: &[EdgeId]) -> Result<EditRemap, MeshError> {
        if edges.len() < 3 || edges.len() > MAX_TRIANGLES + 2 {
            return Err(MeshError::AmbiguousBoundary);
        }
        let selected = self.selection(&[], edges, &[])?;
        if edges.len() != selected.edges.len() {
            return Err(MeshError::Duplicate);
        }
        let mut neighbors: BTreeMap<_, Vec<_>> = BTreeMap::new();
        for edge in edges {
            let [a, b] = self.edges[edge].vertices;
            neighbors.entry(a).or_default().push(b);
            neighbors.entry(b).or_default().push(a);
        }
        if neighbors.values().any(|n| n.len() != 2) {
            return Err(MeshError::AmbiguousBoundary);
        }
        let [start, mut current] = self.edges[&edges[0]].vertices;
        let mut ring = vec![start];
        while current != start && ring.len() < edges.len() {
            let n = &neighbors[&current];
            let next = if Some(&n[0]) == ring.last() {
                n[1]
            } else {
                n[0]
            };
            ring.push(current);
            current = next;
        }
        if current != start || ring.len() != edges.len() {
            return Err(MeshError::AmbiguousBoundary);
        }
        self.fill(&ring)
    }

    /// Ordinary face deletion cleans newly orphaned edges and vertices plus
    /// explicitly selected loose elements. OnlyFaces retains the whole skeleton.
    /// Loose with no selection cleans the graph globally.
    pub fn delete(
        &mut self,
        mode: DeleteMode,
        vs: &[VertexId],
        es: &[EdgeId],
        fs: &[FaceId],
    ) -> Result<EditRemap, MeshError> {
        use DeleteMode::*;
        let Selection {
            mut vertices,
            mut edges,
            mut faces,
        } = self.selection(vs, es, fs)?;
        match mode {
            Vertices | Edges => {
                for &f in &faces {
                    edges.extend(self.face_edges(f))
                }
                for e in &edges {
                    vertices.extend(self.edges[e].vertices)
                }
                if mode == Vertices {
                    for &v in &vertices {
                        edges.extend(self.vertex_edges(v))
                    }
                }
            }
            Faces => {
                for &f in &faces {
                    edges.extend(self.face_edges(f))
                }
                for e in &edges {
                    vertices.extend(self.edges[e].vertices)
                }
            }
            OnlyFaces => {
                vertices.clear();
                edges.clear();
            }
            OnlyEdgesAndFaces => vertices.clear(),
            Loose => {
                if vertices.is_empty() && edges.is_empty() && faces.is_empty() {
                    vertices.extend(self.vertices.keys());
                    edges.extend(self.edges.keys());
                }
                faces.clear();
                for e in &edges {
                    vertices.extend(self.edges[e].vertices)
                }
            }
        }
        if matches!(mode, Vertices | Edges | OnlyEdgesAndFaces) {
            for &e in &edges {
                faces.extend(self.edge_faces(e))
            }
        }
        self.edit(|mesh| {
            let mut out = EditRemap::default();
            for f in faces {
                for l in mesh.face_loops(f) {
                    out.loops.insert(l, Vec::new());
                }
                mesh.remove_face(f)?;
                out.faces.insert(f, Vec::new());
            }
            for e in edges {
                if mesh.edges[&e].first_loop.is_none() {
                    mesh.remove_edge(e)?;
                    out.edges.insert(e, Vec::new());
                }
            }
            for v in vertices {
                if mesh.vertices[&v].first_edge.is_none() {
                    mesh.remove_vertex(v)?;
                    out.vertices.insert(v, Vec::new());
                }
            }
            if out.vertices.is_empty() && out.edges.is_empty() && out.faces.is_empty() {
                return Err(MeshError::InvalidInput);
            }
            Ok(out)
        })
    }

    /// Copy an induced selection once, preserving incidence and all coincident
    /// positions. New identities are explicitly recorded for attribute transfer.
    pub fn duplicate(
        &mut self,
        vs: &[VertexId],
        es: &[EdgeId],
        fs: &[FaceId],
    ) -> Result<EditRemap, MeshError> {
        let selected = self.expanded(vs, es, fs)?;
        self.edit(|mesh| {
            let mut out = EditRemap::default();
            let mut vertices: Vec<_> = selected.vertices.into_iter().collect();
            vertices.sort_unstable_by_key(|&id| mesh.vertices.persistent_id(id));
            for v in vertices {
                let copy = mesh.add_vertex(mesh.vertices[&v].position)?;
                out.added_vertices.push(copy);
                out.vertices.insert(v, vec![v, copy]);
            }
            let mut edges: Vec<_> = selected.edges.into_iter().collect();
            edges.sort_unstable_by_key(|&id| mesh.edges.persistent_id(id));
            for e in edges {
                let [a, b] = mesh.edges[&e].vertices.map(|v| out.vertices[&v][1]);
                let copy = mesh.add_edge(a, b)?;
                out.added_edges.push(copy);
                out.edges.insert(e, vec![e, copy]);
            }
            let mut faces: Vec<_> = selected.faces.into_iter().collect();
            faces.sort_unstable_by_key(|&id| mesh.faces.persistent_id(id));
            for f in faces {
                let ring: Vec<_> = mesh
                    .face_vertices(f)
                    .iter()
                    .map(|v| out.vertices[v][1])
                    .collect();
                let copy = mesh.add_face(&ring)?;
                out.added_faces.push(copy);
                out.faces.insert(f, vec![f, copy]);
                for (l, new) in mesh.face_loops(f).into_iter().zip(mesh.face_loops(copy)) {
                    out.loops.insert(l, vec![l, new]);
                }
            }
            Ok(out)
        })
    }

    /// Explicitly redirect each selected vertex to keep, retaining its position.
    /// A degenerate wire may disappear, but no face can silently lose a corner.
    pub fn weld(&mut self, keep: VertexId, others: &[VertexId]) -> Result<EditRemap, MeshError> {
        if !self.vertices.contains_key(&keep) {
            return Err(MeshError::InvalidVertex);
        }
        let vertices = self.selection(others, &[], &[])?.vertices;
        self.weld_groups(
            vertices
                .into_iter()
                .filter(|&v| v != keep)
                .map(|v| (v, keep))
                .collect(),
        )
    }

    /// Keep the earliest persistent representative within distance. Only
    /// representatives seed a cluster, so a chain cannot pull a vertex farther
    /// than the requested distance. Zero distance matches exact positions.
    pub fn merge_by_distance(
        &mut self,
        vs: &[VertexId],
        distance: f64,
    ) -> Result<EditRemap, MeshError> {
        if !distance.is_finite() || distance < 0. {
            return Err(MeshError::InvalidInput);
        }
        let mut vertices: Vec<_> = self.selection(vs, &[], &[])?.vertices.into_iter().collect();
        vertices.sort_unstable_by_key(|&v| self.vertices.persistent_id(v));
        let mut redirects = BTreeMap::new();
        let mut cells: BTreeMap<[i64; 3], Vec<VertexId>> = BTreeMap::new();
        for v in vertices {
            let position = self.vertices[&v].position;
            let cell = position.map(|p| {
                if distance == 0. {
                    (p + 0.).to_bits() as i64
                } else {
                    (p / distance).floor() as i64
                }
            });
            let mut best = None;
            let radius = i64::from(distance > 0.);
            let neighbors = |i: i64| i.saturating_sub(radius)..=i.saturating_add(radius);
            for x in neighbors(cell[0]) {
                for y in neighbors(cell[1]) {
                    for z in neighbors(cell[2]) {
                        let Some(group) = cells.get(&[x, y, z]) else {
                            continue;
                        };
                        for &candidate in group {
                            let [dx, dy, dz] =
                                (Vec3::from_array(self.vertices[&candidate].position)
                                    - Vec3::from_array(position))
                                .to_array();
                            if dx.hypot(dy).hypot(dz) <= distance
                                && best.is_none_or(|b| {
                                    self.vertices.persistent_id(candidate)
                                        < self.vertices.persistent_id(b)
                                })
                            {
                                best = Some(candidate);
                            }
                        }
                    }
                }
            }
            if let Some(target) = best {
                redirects.insert(v, target);
            } else {
                cells.entry(cell).or_default().push(v)
            }
        }
        self.weld_groups(redirects)
    }

    fn weld_groups(
        &mut self,
        redirects: BTreeMap<VertexId, VertexId>,
    ) -> Result<EditRemap, MeshError> {
        if redirects.is_empty() {
            return Err(MeshError::InvalidInput);
        }
        let target = |v| redirects.get(&v).copied().unwrap_or(v);
        let mut edges: BTreeSet<_> = BTreeSet::new();
        let mut faces: BTreeSet<_> = BTreeSet::new();
        for &v in redirects.keys() {
            edges.extend(self.vertex_edges(v));
        }
        for &e in &edges {
            faces.extend(self.edge_faces(e));
        }
        let mut edges: Vec<_> = edges.into_iter().collect();
        let mut faces: Vec<_> = faces.into_iter().collect();
        edges.sort_unstable_by_key(|&e| self.edges.persistent_id(e));
        faces.sort_unstable_by_key(|&f| self.faces.persistent_id(f));
        self.edit(|mesh| {
            let mut out = EditRemap::default();
            for &e in &edges {
                let [a, b] = mesh.edges[&e].vertices.map(target);
                let replacement = if a == b {
                    Vec::new()
                } else if let Some(existing) = mesh.edge_between(a, b) {
                    vec![existing]
                } else {
                    let new = mesh.add_edge(a, b)?;
                    out.added_edges.push(new);
                    vec![new]
                };
                out.edges.insert(e, replacement);
            }
            for f in faces {
                let ring: Vec<_> = mesh.face_vertices(f).into_iter().map(target).collect();
                if ring.iter().collect::<BTreeSet<_>>().len() != ring.len() {
                    return Err(MeshError::FaceCollapse);
                }
                let old = mesh.face_loops(f);
                let normal = mesh.area_vector(f)?;
                mesh.replace_face(f, &ring)?;
                out.changed_faces.insert(f);
                if mesh.area_vector(f)?.dot(normal) <= 0. {
                    return Err(MeshError::FaceCollapse);
                }
                for (l, new) in old.into_iter().zip(mesh.face_loops(f)) {
                    out.loops.insert(l, vec![new]);
                }
            }
            for edge in edges {
                mesh.remove_edge(edge)?;
            }
            for (&v, &dest) in &redirects {
                mesh.remove_vertex(v)?;
                out.vertices.insert(v, vec![dest]);
            }
            Ok(out)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use DeleteMode::*;

    const PLATE: [[f64; 3]; 4] = [[0., 0., 0.], [2., 0., 0.], [2., 1., 0.], [0., 1., 0.]];
    const SHIFT: [f64; 16] = [
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 1., 2., 3., 1.,
    ];

    fn plate() -> (EditableMesh, [VertexId; 4], FaceId) {
        let mut mesh = EditableMesh::default();
        let vs = PLATE.map(|p| mesh.add_vertex(p).unwrap());
        let f = mesh.fill(&vs).unwrap().added_faces[0];
        (mesh, vs, f)
    }

    fn counts(mesh: &EditableMesh) -> (usize, usize, usize) {
        mesh.validate().unwrap();
        (mesh.vertices.len(), mesh.edges.len(), mesh.faces.len())
    }

    fn check_prism(mesh: &EditableMesh) {
        assert_eq!(counts(mesh), (8, 12, 6));
        assert_eq!(mesh.diagnostics(), Default::default());
        assert!(mesh.solid_soup().is_ok());
        let soup = mesh.to_soup().unwrap();
        assert_eq!(soup.len(), 36);
        let volume: f64 = soup
            .as_chunks::<3>()
            .0
            .iter()
            .map(|tri| {
                let [a, b, c] = tri.map(Vec3::from_array);
                a.dot(b.cross(c)) / 6.
            })
            .sum();
        assert!((volume - 0.4).abs() < 1e-12);
        let bounds = (0..3)
            .map(|axis| {
                let coords = soup.iter().map(|p| p[axis]);
                coords.clone().fold(f64::NEG_INFINITY, f64::max)
                    - coords.fold(f64::INFINITY, f64::min)
            })
            .collect::<Vec<_>>();
        assert_eq!(bounds, [2., 1., 0.2]);
    }

    #[test]
    fn connect_fill_extrude_delete_cap_and_refill() {
        for sign in [-1., 1.] {
            for reversed in [false, true] {
                let mut mesh = EditableMesh::default();
                let mut vs = PLATE.map(|p| mesh.add_vertex(p).unwrap());
                if reversed {
                    vs.reverse()
                }
                let edges = [0, 1, 2, 3]
                    .map(|i| mesh.connect(vs[i], vs[(i + 1) % 4]).unwrap().added_edges[0]);
                let fill = mesh
                    .fill_edges(&[edges[0], edges[3], edges[1], edges[2]])
                    .unwrap();
                assert!(fill.added_edges.is_empty());
                let cap = fill.added_faces[0];
                let old = mesh.face_loops(cap);
                let extrude = mesh.extrude(cap, [0., 0., sign * 0.2]).unwrap();
                assert_eq!(extrude.added_faces.len(), 5);
                assert!(old.iter().all(|l| extrude.loops[l].len() == 2));
                check_prism(&mesh);
                let mut rim = mesh.face_edges(cap);
                let before = mesh.clone();
                let removed = mesh.delete(OnlyFaces, &vs, &rim, &[cap, cap]).unwrap();
                assert!(removed.vertices.is_empty() && removed.edges.is_empty());
                assert_eq!(removed.loops.len(), 4);
                assert_eq!(counts(&mesh), (8, 12, 5));
                assert_eq!(mesh.boundary_loops().unwrap().len(), 1);
                rim.reverse();
                let new = mesh.fill_edges(&rim).unwrap().added_faces[0];
                assert_ne!(new, cap);
                assert!(mesh.faces.get(&cap).is_none());
                check_prism(&mesh);
                check_prism(&before);
            }
        }
    }

    #[test]
    fn fill_handles_concave_ngon_and_rejects_second_copy() {
        let mut mesh = EditableMesh::default();
        let mut vs = PLATE.map(|p| mesh.add_vertex(p).unwrap()).to_vec();
        vs.insert(3, mesh.add_vertex([1., 0.5, 0.]).unwrap());
        let fill = mesh.fill(&vs).unwrap();
        assert_eq!(fill.added_edges.len(), 5);
        assert_eq!(mesh.to_soup().unwrap().len(), 9);
        let before = mesh.clone();
        vs.reverse();
        assert_eq!(mesh.fill(&vs), Err(MeshError::Duplicate));
        assert_eq!(mesh, before);
    }

    #[test]
    fn fill_rolls_back_every_created_id_on_bad_geometry() {
        for height in [0., 0.1] {
            let mut mesh = EditableMesh::default();
            let mut points = PLATE;
            points[2][2] = height;
            let mut vs = points.map(|p| mesh.add_vertex(p).unwrap());
            if height == 0. {
                vs.swap(2, 3)
            }
            let before = mesh.clone();
            let err = mesh.fill(&vs).unwrap_err();
            assert_eq!(
                err,
                if height == 0. {
                    MeshError::Degenerate
                } else {
                    MeshError::NonPlanar
                }
            );
            assert_eq!(mesh, before);
        }
    }

    #[test]
    fn repeated_open_branched_or_disjoint_boundaries_are_rejected() {
        let (mut mesh, vs, f) = plate();
        let edges = mesh.face_edges(f);
        let diagonal = mesh.connect(vs[0], vs[2]).unwrap().added_edges[0];
        let copy = mesh.duplicate(&[], &edges, &[]).unwrap();
        let before = mesh.clone();
        for bad in [
            edges[..3].to_vec(),
            [edges.clone(), vec![diagonal]].concat(),
            [edges.clone(), copy.added_edges].concat(),
        ] {
            assert_eq!(mesh.fill_edges(&bad), Err(MeshError::AmbiguousBoundary));
        }
        assert_eq!(
            mesh.fill_edges(&[edges[1], edges[2], edges[1]]),
            Err(MeshError::Duplicate)
        );
        assert_eq!(mesh.fill(&[vs[0], vs[1], vs[0]]), Err(MeshError::Duplicate));
        assert_eq!(mesh, before);
    }

    #[test]
    fn connections_share_surface_endpoints_without_implicit_welds() {
        let (mut mesh, vs, f) = plate();
        let v = mesh.add_vertex([3., 0., 0.]).unwrap();
        let wire = mesh.connect(v, vs[0]).unwrap().added_edges[0];
        assert_eq!(mesh.edge_vertices(wire), Some([v, vs[0]]));
        assert_eq!(mesh.connect(vs[0], v), Err(MeshError::Duplicate));
        assert_eq!(mesh.connect(v, v), Err(MeshError::Degenerate));
        mesh.transform(&[vs[0]], &[wire], &[f], SHIFT).unwrap();
        assert_eq!(mesh.vertices[&vs[0]].position, [1., 2., 3.]);
        assert_eq!(mesh.vertices[&v].position, [4., 2., 3.]);
        assert_eq!(mesh.vertex_edges(vs[0]).len(), 3);
    }

    #[test]
    fn delete_modes_on_single_polygon() {
        for (mode, expected) in [
            (Vertices, (0, 0, 0)),
            (Edges, (0, 0, 0)),
            (Faces, (0, 0, 0)),
            (OnlyFaces, (4, 4, 0)),
            (OnlyEdgesAndFaces, (4, 4, 0)),
        ] {
            let (mut mesh, _, f) = plate();
            let old = mesh.face_loops(f);
            let out = mesh.delete(mode, &[], &[], &[f, f]).unwrap();
            assert_eq!(counts(&mesh), expected);
            assert!(old.iter().all(|l| out.loops[l].is_empty()));
            assert!(out.faces[&f].is_empty());
        }
    }

    #[test]
    fn edge_and_vertex_deletion_follow_incident_faces() {
        for (mode, expected) in [
            (Vertices, (3, 2, 0)),
            (Edges, (4, 3, 0)),
            (OnlyEdgesAndFaces, (4, 3, 0)),
        ] {
            let (mut mesh, vs, f) = plate();
            let e = mesh.face_edges(f)[0];
            let removed = if mode == Vertices {
                mesh.delete(mode, &[vs[0]], &[], &[])
            } else {
                mesh.delete(mode, &[], &[e, e], &[])
            };
            assert!(removed.unwrap().faces[&f].is_empty());
            assert_eq!(counts(&mesh), expected);
        }
    }

    #[test]
    fn ordinary_face_deletion_preserves_shared_edges_and_unselected_wires() {
        let (mut mesh, vs, f) = plate();
        let other = mesh.split_face(f, vs[0], vs[2]).unwrap().added_faces[0];
        let extra = mesh.add_vertex([5., 0., 0.]).unwrap();
        mesh.connect(extra, vs[1]).unwrap();
        mesh.delete(Faces, &[], &[], &[f]).unwrap();
        assert_eq!(counts(&mesh), (5, 4, 1));
        assert_eq!(mesh.face_vertices(other), [vs[2], vs[3], vs[0]]);
        mesh.delete(Loose, &[], &[], &[]).unwrap();
        assert_eq!(counts(&mesh), (3, 3, 1));
    }

    #[test]
    fn ordinary_face_deletion_deduplicates_mixed_selection() {
        let (mut mesh, vs, f) = plate();
        let a = mesh.add_vertex([3., 0., 0.]).unwrap();
        let b = mesh.add_vertex([4., 0., 0.]).unwrap();
        let other = mesh.add_vertex([5., 0., 0.]).unwrap();
        let wire = mesh.connect(vs[0], a).unwrap().added_edges[0];
        let out = mesh
            .delete(Faces, &[b, b, a], &[wire, wire], &[f, f])
            .unwrap();
        assert_eq!(counts(&mesh), (1, 0, 0));
        assert!(mesh.vertices.contains_key(&other));
        assert_eq!(out.vertices.len(), 6);
    }

    #[test]
    fn scoped_loose_cleanup_preserves_unselected_elements() {
        let (mut mesh, vs, f) = plate();
        let v = mesh.add_vertex([5., 0., 0.]).unwrap();
        let wire = mesh.connect(vs[0], v).unwrap().added_edges[0];
        let loose = mesh.add_vertex([5., 0., 0.]).unwrap();
        mesh.delete(Loose, &[], &[wire], &[f]).unwrap();
        assert_eq!(counts(&mesh), (5, 4, 1));
        assert!(mesh.vertices.contains_key(&loose));
        mesh.delete(Loose, &[], &[], &[]).unwrap();
        assert_eq!(counts(&mesh), (4, 4, 1));
    }

    #[test]
    fn duplication_keeps_shared_incidence_and_moves_only_the_copy() {
        let (mut mesh, vs, f) = plate();
        let second = mesh.split_face(f, vs[0], vs[2]).unwrap().added_faces[0];
        let original_edges = mesh.face_edges(f);
        let out = mesh
            .duplicate(&vs, &original_edges, &[f, second, f])
            .unwrap();
        assert_eq!(counts(&mesh), (8, 10, 4));
        assert_eq!(mesh.connected_components().len(), 2);
        assert_eq!(out.loops.len(), 6);
        mesh.transform(
            &out.added_vertices,
            &out.added_edges,
            &out.added_faces,
            SHIFT,
        )
        .unwrap();
        for (v, p) in vs.into_iter().zip(PLATE) {
            assert_eq!(mesh.vertices[&v].position, p);
            assert_eq!(
                mesh.vertices[&out.vertices[&v][1]].position,
                [p[0] + 1., p[1] + 2., p[2] + 3.]
            );
        }
    }

    #[test]
    fn proportional_uses_original_positions_and_shortest_authored_paths() {
        let mut mesh = EditableMesh::default();
        let [a, b, c, loose, border] = [
            [0., 0., 0.],
            [1., 0., 0.],
            [1., 1., 0.],
            [1., 0., 0.],
            [4., 0., 0.],
        ]
        .map(|p| mesh.add_vertex(p).unwrap());
        mesh.add_edge(a, b).unwrap();
        mesh.add_edge(b, c).unwrap();
        let mut options = Proportional {
            radius: 4.,
            connected: true,
            falloff: Falloff::Smooth,
        };
        let mut path = mesh.clone();
        path.transform_proportional(&[a], &[], &[], SHIFT, options)
            .unwrap();
        assert_eq!(path.vertices[&a].position, [1., 2., 3.]);
        assert_eq!(path.vertices[&b].position[0], 1.84375);
        assert_eq!(path.vertices[&c].position, [1.5, 2., 1.5]);
        assert_eq!(path.vertices[&loose].position, [1., 0., 0.]);
        options.connected = false;
        options.falloff = Falloff::Linear;
        let mut linear = mesh.clone();
        linear
            .transform_proportional(&[a], &[], &[], SHIFT, options)
            .unwrap();
        assert_eq!(linear.vertices[&loose].position, [1.75, 1.5, 2.25]);
        assert_eq!(
            linear.vertices[&b].position,
            linear.vertices[&loose].position
        );
        options.falloff = Falloff::Constant;
        mesh.transform_proportional(&[a], &[], &[], SHIFT, options)
            .unwrap();
        assert_eq!(mesh.vertices[&border].position, [4., 0., 0.]);
        assert_eq!(mesh.vertices[&c].position, [2., 3., 3.]);
    }

    #[test]
    fn proportional_rotation_follows_an_arc_about_offset_pivot() {
        let mut mesh = EditableMesh::default();
        let a = mesh.add_vertex([3., 2., 0.]).unwrap();
        let b = mesh.add_vertex([4., 2., 0.]).unwrap();
        let options = Proportional {
            radius: 2.,
            connected: false,
            falloff: Falloff::Linear,
        };
        for angle in [180_f64, -90., 150.] {
            let (s, c) = angle.to_radians().sin_cos();
            let matrix = [
                c,
                s,
                0.,
                0.,
                -s,
                c,
                0.,
                0.,
                0.,
                0.,
                1.,
                0.,
                3. - 3. * c + 2. * s,
                2. - 3. * s - 2. * c,
                0.,
                1.,
            ];
            let mut test = mesh.clone();
            test.transform_proportional(&[a], &[], &[], matrix, options)
                .unwrap();
            let (s, c) = (angle.to_radians() * 0.5).sin_cos();
            let target = Vec3::new(3. + c, 2. + s, 0.);
            assert!(target.distance(Vec3::from_array(test.vertices[&b].position)) < 1e-12);
        }
    }

    #[test]
    fn proportional_mixed_selection_moves_once_and_rejects_foldovers() {
        let (mut mesh, vs, f) = plate();
        let edge = mesh.edge_between(vs[0], vs[1]).unwrap();
        let mut options = Proportional {
            radius: 0.5,
            connected: false,
            falloff: Falloff::Smooth,
        };
        let original = mesh.clone();
        assert_eq!(
            mesh.transform_proportional(&[], &[edge], &[], SHIFT, options),
            Err(MeshError::FaceCollapse)
        );
        for radius in [f64::NAN, 0., 10001.] {
            options.radius = radius;
            assert!(mesh
                .transform_proportional(&vs, &[], &[], SHIFT, options)
                .is_err());
        }
        assert_eq!(mesh, original);
        options.radius = 1.;
        mesh.transform_proportional(&vs, &[edge], &[f], SHIFT, options)
            .unwrap();
        assert_eq!(mesh.vertices[&vs[0]].position, [1., 2., 3.]);
    }

    #[test]
    fn slides_follow_wire_endpoints_and_polygon_sides_without_changing_ids() {
        let (mesh, [a, b, _, _], f) = plate();
        for (factor, point) in [(0.5, [0., 0.5, 0.]), (-0.5, [1., 0., 0.])] {
            let mut test = mesh.clone();
            let r = test.slide(&[a], &[], factor).unwrap();
            assert_eq!(r.changed_faces, BTreeSet::from([f]));
            assert_eq!(test.vertices[&a].position, point);
            assert_eq!(test.face_loops(f), mesh.face_loops(f));
        }
        let mut test = mesh.clone();
        let edge = test.edge_between(a, b).unwrap();
        test.slide(&[], &[edge], 0.5).unwrap();
        assert_eq!(test.vertices[&a].position, [0., 0.5, 0.]);
        assert_eq!(test.vertices[&b].position, [2., 0.5, 0.]);
        let end = test.add_vertex([0., 0.5, 2.]).unwrap();
        let wire = test.add_edge(a, end).unwrap();
        test.slide(&[end], &[], 0.25).unwrap();
        assert_eq!(test.vertices[&end].position, [0., 0.5, 1.5]);
        assert!(test.slide(&[], &[wire], 0.25).is_err());
    }

    #[test]
    fn edge_slide_propagates_over_shared_rails_and_respects_stored_side() {
        let mut mesh = EditableMesh::default();
        let [a, b, c, d, e, f] = [
            [0., 0., 0.],
            [1., 0., 0.],
            [2., 0., 0.],
            [0., 1., 0.],
            [1., 1., 0.],
            [2., 1., 0.],
        ]
        .map(|p| mesh.add_vertex(p).unwrap());
        let ab = mesh.add_edge(b, a).unwrap();
        let bc = mesh.add_edge(b, c).unwrap();
        mesh.fill(&[a, b, e, d]).unwrap();
        mesh.fill(&[b, c, f, e]).unwrap();
        let be = mesh.edge_between(b, e).unwrap();
        for t in [0.25, -0.25] {
            let mut test = mesh.clone();
            test.slide(&[], &[be], t).unwrap();
            assert_eq!(test.vertices[&b].position, [1. - t, 0., 0.]);
            assert_eq!(test.vertices[&e].position, [1. - t, 1., 0.]);
        }
        mesh.slide(&[], &[ab, bc], 0.25).unwrap();
        for v in [a, b, c] {
            assert_eq!(mesh.vertices[&v].position[1], 0.25);
        }
    }

    #[test]
    fn closed_solid_edges_slide_on_either_side_and_non_manifold_edges_do_not() {
        let (mut mesh, [a, b, _, _], f) = plate();
        mesh.extrude(f, [0., 0., 1.]).unwrap();
        for &edge in mesh.edges.keys() {
            for t in [0.25, -0.25] {
                let mut test = mesh.clone();
                test.slide(&[], &[edge], t).unwrap();
                assert!(test.solid_soup().is_ok());
                assert_eq!(counts(&test), (8, 12, 6));
            }
        }
        let third = mesh.add_vertex([1., -1., 0.]).unwrap();
        mesh.add_face(&[a, b, third]).unwrap();
        let edge = mesh.edge_between(a, b).unwrap();
        let before = mesh.clone();
        assert_eq!(
            mesh.slide(&[], &[edge], 0.25),
            Err(MeshError::AmbiguousBoundary)
        );
        assert_eq!(mesh, before);
    }

    #[test]
    fn unsafe_ambiguous_and_stale_slides_are_atomic() {
        let (mut mesh, [a, b, c, d], _) = plate();
        let ab = mesh.edge_between(a, b).unwrap();
        let bc = mesh.edge_between(b, c).unwrap();
        let bd = mesh.add_edge(b, d).unwrap();
        let before = mesh.clone();
        for factor in [-1., 0., 1., f64::NAN] {
            assert!(mesh.slide(&[a], &[], factor).is_err());
        }
        assert!(mesh.slide(&[VertexId(usize::MAX)], &[], 0.5).is_err());
        assert!(mesh.slide(&[a], &[bc], 0.5).is_err());
        assert!(mesh.slide(&[], &[ab], -0.5).is_err());
        assert!(mesh.slide(&[], &[bc, ab], 0.5).is_err());
        assert!(mesh.slide(&[], &[ab, bc, bd], 0.5).is_err());
        assert_eq!(mesh, before);
    }

    #[test]
    fn invalid_transform_and_stale_selection_do_not_mutate() {
        let (mut mesh, vs, f) = plate();
        let before = mesh.clone();
        let mut flat = SHIFT;
        flat[0] = 0.;
        assert!(mesh.transform(&vs, &[], &[], flat).is_err());
        assert!(mesh.delete(Faces, &[], &[EdgeId(999)], &[f]).is_err());
        assert!(mesh.duplicate(&[VertexId(999)], &[], &[f]).is_err());
        assert!(mesh.connect(VertexId(999), vs[1]).is_err());
        assert_eq!(mesh, before);
    }

    #[test]
    fn explicit_weld_relinks_surface_and_reuses_existing_wire() {
        let (mut mesh, vs, f) = plate();
        let keep = mesh.add_vertex(PLATE[0]).unwrap();
        let old = mesh.edge_between(vs[0], vs[1]).unwrap();
        let existing = mesh.connect(keep, vs[1]).unwrap().added_edges[0];
        let old_loops = mesh.face_loops(f);
        let out = mesh.weld(keep, &[vs[0], vs[0], keep]).unwrap();
        assert_eq!(out.vertices[&vs[0]], [keep]);
        assert_eq!(out.edges[&old], [existing]);
        assert_eq!(mesh.edge_faces(existing), [f]);
        assert_eq!(counts(&mesh), (4, 4, 1));
        for (id, l) in old_loops.into_iter().zip(mesh.face_loops(f)) {
            assert_eq!(out.loops[&id], [l]);
        }
    }

    #[test]
    fn weld_rejects_any_face_collapse_without_mutating_other_groups() {
        let (mut mesh, vs, _) = plate();
        let duplicate = mesh.add_vertex(PLATE[0]).unwrap();
        let before = mesh.clone();
        assert_eq!(
            mesh.weld(vs[0], &[vs[2], duplicate]),
            Err(MeshError::FaceCollapse)
        );
        assert_eq!(
            mesh.merge_by_distance(&vs, 2.),
            Err(MeshError::FaceCollapse)
        );
        assert_eq!(mesh, before);
    }

    #[test]
    fn distance_merging_honors_threshold_signed_zero_and_nontransitive_clusters() {
        let mut mesh = EditableMesh::default();
        let [a, b, c, d] = [0., -0., 0.5, 1.].map(|x| mesh.add_vertex([x, 0., 0.]).unwrap());
        assert_eq!(
            mesh.merge_by_distance(&[b, a], 0.).unwrap().vertices[&b],
            [a]
        );
        let wire = mesh.connect(a, c).unwrap().added_edges[0];
        let out = mesh.merge_by_distance(&[d, c, a], 0.5).unwrap();
        assert_eq!(out.vertices[&c], [a]);
        assert!(out.edges[&wire].is_empty());
        assert!(mesh.vertices.contains_key(&d));
        assert_eq!(counts(&mesh), (2, 0, 0));
        for bad in [f64::NAN, -1., f64::INFINITY] {
            assert!(mesh.merge_by_distance(&[a, d], bad).is_err())
        }
    }
}
