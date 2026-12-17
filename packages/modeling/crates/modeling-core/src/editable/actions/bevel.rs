// SPDX-License-Identifier: Apache-2.0
use super::*;
use crate::editable::{pair, LoopId};

struct Profile {
    segments: usize,
    weight: f64,
    arcs: BTreeMap<[VertexId; 2], Vec<VertexId>>,
}

impl Profile {
    // An endpoint face and a strip (or two successive strips) must reference
    // the same vertices even when they traverse the section in reverse.
    fn section(
        &mut self,
        mesh: &mut EditableMesh,
        out: &mut EditRemap,
        v: VertexId,
        ends: [VertexId; 2],
        control: Vec3,
    ) -> Result<Vec<VertexId>, MeshError> {
        let [a, b] = ends;
        let key = pair(a, b);
        if let Some(previous) = self.arcs.get(&key) {
            let mut arc = previous.clone();
            if arc[0] != a {
                arc.reverse();
            }
            return Ok(arc);
        }
        // Rational quadratic Bezier. The default weight is cos(pi/4),
        // giving a circular fillet on a right angle.
        let mut arc = vec![a];
        for step in 1..self.segments {
            let t = step as f64 / self.segments as f64;
            let (x, y, z) = ((1. - t).powi(2), 2. * self.weight * t * (1. - t), t * t);
            let p = (mesh.point3(a) * x + control * y + mesh.point3(b) * z) / (x + y + z);
            arc.push(mesh.bevel_vertex(out, v, p)?);
        }
        arc.push(b);
        self.arcs.insert(key, arc.clone());
        Ok(arc)
    }
}

impl EditableMesh {
    pub fn bevel_edges(&mut self, edges: &[EdgeId], amount: f64) -> Result<EditRemap, MeshError> {
        self.bevel_profile(edges, amount, 1, 0.5)
    }

    pub fn bevel_profile(
        &mut self,
        edges: &[EdgeId],
        amount: f64,
        segments: usize,
        profile: f64,
    ) -> Result<EditRemap, MeshError> {
        let selected = self.expanded(&[], edges, &[])?;
        if edges.len() != selected.edges.len()
            || !amount.is_finite()
            || amount <= 0.
            || !(1..=32).contains(&segments)
            || !(0.0..=1.0).contains(&profile)
        {
            return Err(MeshError::InvalidInput);
        }
        if edges.len() * segments * 2 > MAX_TRIANGLES {
            return Err(MeshError::Capacity);
        }
        let mut shape = Profile {
            segments,
            weight: std::f64::consts::SQRT_2 * profile / (1.5 - profile),
            arcs: BTreeMap::new(),
        };
        self.edit_from(|original, mesh| {
            let mut out = EditRemap::default();
            let mut cuts = BTreeMap::new();
            let mut miters = BTreeMap::new();
            let mut old_edges = BTreeSet::new();
            let mut faces = BTreeSet::new();
            let mut junctions = BTreeMap::new();
            for &v in &selected.vertices {
                let spokes = original.vertex_edges(v);
                // Support ordinary box corners and through chains on quad
                // grids. Reject branching or adjacent picks at a four-way fan.
                let count = spokes.iter().filter(|e| selected.edges.contains(e)).count();
                match (spokes.len(), count) {
                    (3, 3) => {
                        junctions.insert(v, Vec::new());
                    }
                    (2, 2) | (3, _) | (4, 2) => (),
                    _ => return Err(MeshError::AmbiguousBoundary),
                }
                for e in spokes {
                    let radial = original.edge_loops(e);
                    if radial.len() != 2
                        || original.loops[&radial[0]].vertex == original.loops[&radial[1]].vertex
                    {
                        return Err(MeshError::NonManifold);
                    }
                    old_edges.insert(e);
                    faces.extend(original.edge_faces(e));
                    let [a, b] = original.edges[&e].vertices;
                    let other = if a == v { b } else { a };
                    let t = amount / original.point3(v).distance(original.point3(other));
                    if t >= 0.5 {
                        return Err(MeshError::Degenerate);
                    }
                    if !selected.edges.contains(&e) {
                        let p = original.point3(v).lerp(original.point3(other), t);
                        let id = mesh.bevel_vertex(&mut out, v, p)?;
                        out.interpolated_vertices.insert(id, (v, other, t));
                        cuts.insert((v, e), id);
                    }
                }
            }
            for f in faces {
                let area = original.area_vector(f)?;
                let mut ring = Vec::new();
                let mut parents = Vec::new();
                for l in original.face_loops(f) {
                    let corner = &original.loops[&l];
                    let v = corner.vertex;
                    let start = ring.len();
                    if !selected.vertices.contains(&v) {
                        ring.push(v)
                    } else {
                        let prev = &original.loops[&corner.prev];
                        let p = original.point3(v);
                        let ends = [prev.edge, corner.edge].map(|e| cuts.get(&(v, e)).copied());
                        if original.vertex_edges(v).len() == 4
                            && ends[0].is_some() == ends[1].is_some()
                        {
                            return Err(MeshError::AmbiguousBoundary);
                        }
                        match ends {
                            [Some(a), Some(b)] => {
                                ring.extend(shape.section(mesh, &mut out, v, [a, b], p)?)
                            }
                            [Some(id), None] | [None, Some(id)] => ring.push(id),
                            [None, None] => {
                                let u = (original.point3(prev.vertex) - p).normalize();
                                let w = (original.point3(original.loops[&corner.next].vertex) - p)
                                    .normalize();
                                let direction = if original.vertex_edges(v).len() == 2 {
                                    // A collinear subdivision has no third spoke for the setback.
                                    if u.dot(w) > -1. + 1e-10 {
                                        return Err(MeshError::AmbiguousBoundary);
                                    }
                                    area.normalize().cross(w)
                                } else {
                                    u + w
                                };
                                let id = mesh.bevel_vertex(&mut out, v, p + direction * amount)?;
                                ring.push(id);
                                if let Some(corners) = junctions.get_mut(&v) {
                                    corners.push((id, f, l));
                                }
                            }
                        }
                        if ring.len() == start + 1 {
                            miters.insert((v, f), ring[start]);
                        }
                    }
                    parents.resize(ring.len(), l);
                }
                mesh.replace_face(f, &ring)?;
                if mesh.area_vector(f)?.dot(area) <= 0. {
                    return Err(MeshError::FaceCollapse);
                }
                for (l, new) in parents.into_iter().zip(mesh.face_loops(f)) {
                    out.loops.entry(l).or_default().push(new);
                }
                out.changed_faces.insert(f);
            }
            for e in old_edges {
                let [a, b] = original.edges[&e].vertices;
                mesh.remove_edge(e)?;
                if !selected.edges.contains(&e) {
                    let [x, y] = [a, b].map(|v| cuts.get(&(v, e)).copied().unwrap_or(v));
                    out.edges.insert(
                        e,
                        vec![mesh.edge_between(x, y).ok_or(MeshError::InvalidEdge)?],
                    );
                    continue;
                }
                let radial = original.edge_loops(e);
                let [left, right] = [radial[0], radial[1]].map(|l| original.loops[&l]);
                let (a, b) = (left.vertex, right.vertex);
                let (f, g) = (left.face, right.face);
                let mut arc = |v, other| {
                    let p = original.point3(v);
                    let control = if junctions.contains_key(&v) {
                        p + (original.point3(other) - p).normalize() * amount
                    } else {
                        p
                    };
                    shape.section(
                        mesh,
                        &mut out,
                        v,
                        [miters[&(v, f)], miters[&(v, g)]],
                        control,
                    )
                };
                let a = arc(a, b)?;
                let b = arc(b, left.vertex)?;
                for i in 0..segments {
                    let j = i + 1;
                    mesh.patch(&[b[i], a[i], a[j], b[j]], &mut out)?;
                    let wall = *out.added_faces.last().unwrap();
                    // Each side of the band inherits the corresponding parent
                    // material and corner data. Keep authored UV seams distinct.
                    let (parent, x, y) = if 2 * i < segments {
                        (f, radial[0], left.next)
                    } else {
                        (g, right.next, radial[1])
                    };
                    out.faces
                        .entry(parent)
                        .or_insert_with(|| vec![parent])
                        .push(wall);
                    for (old, new) in [y, x, x, y].into_iter().zip(mesh.face_loops(wall)) {
                        out.loops.get_mut(&old).unwrap().push(new);
                    }
                }
                let rails = (0..=segments)
                    .map(|i| mesh.edge_between(a[i], b[i]).ok_or(MeshError::InvalidEdge))
                    .collect::<Result<_, _>>()?;
                out.edges.insert(e, rails);
            }
            for (v, corners) in junctions {
                mesh.close_junction(&mut out, &shape, v, &corners)?;
            }
            for &v in &selected.vertices {
                mesh.remove_vertex(v)?;
            }
            out.added_edges = mesh
                .edges
                .keys()
                .filter(|e| !original.edges.contains_key(e))
                .copied()
                .collect();
            Ok(out)
        })
    }

    fn bevel_vertex(
        &mut self,
        out: &mut EditRemap,
        v: VertexId,
        p: Vec3,
    ) -> Result<VertexId, MeshError> {
        let id = self.add_vertex(p.to_array())?;
        out.added_vertices.push(id);
        out.vertices.entry(v).or_default().push(id);
        Ok(id)
    }

    fn close_junction(
        &mut self,
        out: &mut EditRemap,
        shape: &Profile,
        v: VertexId,
        corners: &[(VertexId, FaceId, LoopId)],
    ) -> Result<(), MeshError> {
        let mut ring = Vec::new();
        for (&(a, _, _), &(b, _, _)) in corners.iter().zip(corners.iter().cycle().skip(1)) {
            let mut arc = shape
                .arcs
                .get(&pair(a, b))
                .ok_or(MeshError::InvalidEdge)?
                .clone();
            if arc[0] != a {
                arc.reverse();
            }
            ring.extend_from_slice(&arc[..shape.segments]);
        }
        if ring.len() < 3 {
            return Err(MeshError::InvalidTopology);
        }
        let e = self
            .edge_between(ring[0], ring[1])
            .ok_or(MeshError::InvalidEdge)?;
        let l = *self.edge_loops(e).first().ok_or(MeshError::InvalidLoop)?;
        if self.loops[&l].vertex == ring[0] {
            ring.reverse()
        }
        let start = out.added_faces.len();
        if shape.segments == 1 {
            self.patch(&ring, out)?;
        } else {
            let p = self.point3(v);
            let avg = corners
                .iter()
                .map(|&(id, _, _)| self.point3(id) - p)
                .sum::<Vec3>()
                / 3.;
            // A spherical octant's bisector intersects at (1-1/sqrt(3))
            // times the setback. Fade to the flat triangle at weight zero.
            let center = self.bevel_vertex(
                out,
                v,
                p + avg / (1. + shape.weight * (2.0_f64 / 3.).sqrt()),
            )?;
            for (&a, &b) in ring.iter().zip(ring.iter().cycle().skip(1)) {
                self.patch(&[a, b, center], out)?;
            }
        }
        // Each cap sector takes the attributes of the nearest original face.
        for &f in &out.added_faces[start..] {
            let centroid = self
                .face_vertices(f)
                .iter()
                .map(|&id| self.point3(id))
                .sum::<Vec3>()
                / 3.;
            let &(_, parent, corner) = corners
                .iter()
                .min_by(|a, b| {
                    self.point3(a.0)
                        .distance_squared(centroid)
                        .total_cmp(&self.point3(b.0).distance_squared(centroid))
                })
                .ok_or(MeshError::InvalidTopology)?;
            out.faces
                .entry(parent)
                .or_insert_with(|| vec![parent])
                .push(f);
            out.loops
                .get_mut(&corner)
                .unwrap()
                .extend(self.face_loops(f));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::editable::attributes::EditableAttributes;

    fn table() -> (EditableMesh, Vec<EdgeId>) {
        let mut m = EditableMesh::default();
        let vertices = [[0., 0.], [2., 0.], [2., 1.], [0., 1.]]
            .map(|[x, y]| m.add_vertex([x, y, 0.]).unwrap());
        let cap = m.add_face(&vertices).unwrap();
        m.extrude(cap, [0., 0., 0.3]).unwrap();
        let edges = m.face_edges(cap);
        (m, edges)
    }

    #[test]
    fn table_corner_and_closed_chain_share_sections_independent_of_pick_order() {
        let (base, edges) = table();
        for n in [1, 2, 3, 4] {
            let mut m = base.clone();
            let mut selected = edges[..n].to_vec();
            let mut attrs = EditableAttributes::default();
            for &f in m.faces.keys() {
                attrs.face_material.insert(f, 42);
                for l in m.face_loops(f) {
                    attrs.loop_uv.insert(l, [0., 1.]);
                }
            }
            attrs.edge_seam.insert(edges[0], true);
            let out = m.bevel_profile(&selected, 0.05, 4, 0.5).unwrap();
            attrs.remap(&out);
            assert_eq!(out.added_faces.len(), 4 * n);
            assert_eq!(attrs.face_material.len(), m.faces.len());
            assert_eq!(attrs.loop_uv.len(), m.loops.len());
            assert_eq!(attrs.edge_seam.len(), 5);
            assert!(m.solid_soup().is_ok());
            selected.reverse();
            let mut reversed = base.clone();
            reversed.bevel_profile(&selected, 0.05, 4, 0.5).unwrap();
            assert_eq!(reversed, m);
        }
    }

    #[test]
    fn rounded_profile_changes_positions_and_preserves_trihedral_corner() {
        let (mut m, edges) = table();
        let mut flat = m.clone();
        let mut corner = m.clone();
        let out = m.bevel_profile(&edges[..1], 0.05, 2, 0.5).unwrap();
        let chord = flat.bevel_profile(&edges[..1], 0.05, 2, 0.).unwrap();
        let v = m.edges[&out.edges[&edges[0]][1]].vertices[0];
        let w = flat.edges[&chord.edges[&edges[0]][1]].vertices[0];
        assert!((m.point3(v).distance(flat.point3(w)) - 0.05 * (1. - 0.5_f64.sqrt())).abs() < 1e-9);
        assert!(flat.solid_soup().is_ok());
        let all: Vec<_> = corner.edges.keys().copied().collect();
        corner.bevel_profile(&all, 0.05, 4, 0.5).unwrap();
        assert!(corner.solid_soup().is_ok());
    }

    #[test]
    fn collinear_subdivisions_share_the_profile() {
        let (mut m, edges) = table();
        let split = m.split_edge(edges[0], 0.5).unwrap();
        let out = m
            .bevel_profile(&split.edges[&edges[0]], 0.05, 3, 1.)
            .unwrap();
        assert_eq!(out.added_faces.len(), 6);
        assert!(m.solid_soup().is_ok());
    }

    #[test]
    fn invalid_profile_or_width_cannot_leave_a_partial_chain() {
        let (mut m, edges) = table();
        let base = m.clone();
        for (amount, n, p) in [
            (0.15, 3, 0.5),
            (0.1, 0, 0.5),
            (0.1, 33, 0.5),
            (0.1, 2, 1.01),
            (0.1, 1, f64::NAN),
        ] {
            assert!(m.bevel_profile(&edges, amount, n, p).is_err());
            assert_eq!(m, base);
        }
    }
}
