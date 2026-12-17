// SPDX-License-Identifier: Apache-2.0
use super::*;

#[derive(Clone, Copy, Debug)]
pub enum Extrusion {
    /// Translate each connected cap by the same vector.
    Region([f64; 3]),
    /// Each vertex follows the mean of the selected incident face normals.
    Normal(f64),
    /// Duplicate each face separately and move along its own normal.
    Individual(f64),
}

impl EditableMesh {
    /// Build all caps from one immutable selection. Retain cap face IDs and
    /// duplicate a bottom only for components with no neighboring surface.
    pub fn extrude_faces(
        &mut self,
        faces: &[FaceId],
        mode: Extrusion,
    ) -> Result<EditRemap, MeshError> {
        let selection = self.expanded(&[], &[], faces)?;
        if selection.faces.len() != faces.len() {
            return Err(MeshError::Duplicate);
        }
        let individual = matches!(mode, Extrusion::Individual(_));
        let mut neighbors = BTreeMap::<FaceId, Vec<FaceId>>::new();
        for &e in &selection.edges {
            let radial = self.edge_loops(e);
            match radial.as_slice() {
                [_] => (),
                &[a, b] if self.loops[&a].vertex != self.loops[&b].vertex => {
                    let [f, g] = [a, b].map(|l| self.loops[&l].face);
                    if !individual && selection.faces.contains(&f) && selection.faces.contains(&g) {
                        neighbors.entry(f).or_default().push(g);
                        neighbors.entry(g).or_default().push(f);
                    }
                }
                _ => return Err(MeshError::NonManifold),
            }
        }
        self.edit_from(|source, mesh| {
            let mut out = EditRemap::default();
            let mut todo = selection.faces;
            while let Some(seed) = todo.pop_first() {
                let mut group = BTreeSet::new();
                let mut stack = vec![seed];
                while let Some(f) = stack.pop() {
                    group.insert(f);
                    for &g in neighbors.get(&f).into_iter().flatten() {
                        if todo.remove(&g) {
                            stack.push(g);
                        }
                    }
                }
                mesh.raise_component(source, &group, mode, &mut out)?;
            }
            // Interior edges may no longer bound any faces. Leave unrelated
            // wires and their endpoints alone.
            for e in selection.edges {
                if mesh.edges[&e].first_loop.is_none() {
                    mesh.remove_edge(e)?;
                    out.edges.get_mut(&e).unwrap().retain(|&id| id != e);
                }
            }
            for v in selection.vertices {
                if mesh.vertices[&v].first_edge.is_none() {
                    mesh.remove_vertex(v)?;
                    out.vertices.get_mut(&v).unwrap().retain(|&id| id != v);
                }
            }
            out.added_edges = mesh
                .edges
                .keys()
                .filter(|e| !source.edges.contains_key(e))
                .copied()
                .collect();
            Ok(out)
        })
    }

    fn raise_component(
        &mut self,
        source: &Self,
        group: &BTreeSet<FaceId>,
        mode: Extrusion,
        out: &mut EditRemap,
    ) -> Result<(), MeshError> {
        let mut close = true;
        let mut normals = BTreeMap::new();
        let mut offsets = BTreeMap::new();
        let mut boundary = BTreeSet::new();
        let mut starts = BTreeSet::new();
        for &f in group {
            let normal = source.area_vector(f)?.normalize();
            normals.insert(f, normal);
            for l in source.face_loops(f) {
                let corner = &source.loops[&l];
                *offsets.entry(corner.vertex).or_insert(Vec3::ZERO) += normal;
                let radial = source.edge_loops(corner.edge);
                if radial.len() == 1
                    || radial
                        .iter()
                        .any(|r| !group.contains(&source.loops[r].face))
                {
                    close &= radial.len() == 1;
                    boundary.insert(corner.edge);
                    if !starts.insert(corner.vertex) {
                        return Err(MeshError::AmbiguousBoundary);
                    }
                }
            }
        }
        if boundary.is_empty() {
            return Err(MeshError::AmbiguousBoundary);
        }
        for delta in offsets.values_mut() {
            *delta = match mode {
                Extrusion::Region(d) => Vec3::from_array(d),
                Extrusion::Normal(d) | Extrusion::Individual(d) => delta.normalize() * d,
            };
        }
        // No tangential walls, opposing normals or inverted cap corners.
        let mut negative = None;
        for (&f, &n) in &normals {
            for v in source.face_vertices(f) {
                let h = offsets[&v].dot(n);
                if !h.is_finite()
                    || h == 0.
                    || negative.replace(h < 0.).is_some_and(|s| s != (h < 0.))
                {
                    return Err(MeshError::InvalidInput);
                }
            }
        }
        let reverse = close && negative == Some(true);
        let mut top = BTreeMap::new();
        for (v, delta) in offsets {
            let new = self.add_vertex((source.point3(v) + delta).to_array())?;
            top.insert(v, new);
            out.added_vertices.push(new);
            out.vertices.entry(v).or_insert_with(|| vec![v]).push(new);
        }
        let mut mapped = BTreeSet::new();
        for &f in group {
            let mut corners = source.face_loops(f);
            if reverse {
                corners.reverse();
            }
            let base: Vec<_> = corners.iter().map(|l| source.loops[l].vertex).collect();
            let cap: Vec<_> = base.iter().map(|v| top[v]).collect();
            self.replace_face(f, &cap)?;
            let alignment = self.area_vector(f)?.dot(normals[&f]);
            if alignment == 0. || (alignment < 0.) != reverse {
                return Err(MeshError::FaceCollapse);
            }
            for (&old, new) in corners.iter().zip(self.face_loops(f)) {
                out.loops.insert(old, vec![new]);
            }
            out.changed_faces.insert(f);
            let mut children = vec![f];
            for i in 0..base.len() {
                let j = (i + 1) % base.len();
                let e = source
                    .edge_between(base[i], base[j])
                    .ok_or(MeshError::InvalidTopology)?;
                if !mapped.insert(e) {
                    continue;
                }
                let rail = self
                    .edge_between(cap[i], cap[j])
                    .ok_or(MeshError::InvalidTopology)?;
                out.edges.entry(e).or_insert_with(|| vec![e]).push(rail);
                if boundary.contains(&e) {
                    let wall = self.add_face(&[base[i], base[j], cap[j], cap[i]])?;
                    self.triangulate(wall)?;
                    for (index, new) in [i, j, j, i].into_iter().zip(self.face_loops(wall)) {
                        out.loops.get_mut(&corners[index]).unwrap().push(new);
                    }
                    children.push(wall);
                    out.added_faces.push(wall);
                }
            }
            if close {
                let bottom = self.add_face(&base.into_iter().rev().collect::<Vec<_>>())?;
                for (old, new) in corners.iter().rev().zip(self.face_loops(bottom)) {
                    out.loops.get_mut(old).unwrap().push(new);
                }
                children.push(bottom);
                out.added_faces.push(bottom);
            }
            out.faces.insert(f, children);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::editable::attributes::EditableAttributes;

    fn panels() -> (EditableMesh, [FaceId; 2]) {
        let mut m = EditableMesh::default();
        let [a, b, c, d, e, f] = [[0., 0.], [1., 0.], [2., 0.], [2., 1.], [1., 1.], [0., 1.]]
            .map(|[x, y]| m.add_vertex([x, y, 0.]).unwrap());
        let left = m.add_face(&[a, b, e, f]).unwrap();
        let right = m.add_face(&[b, c, d, e]).unwrap();
        (m, [left, right])
    }

    #[test]
    fn wall_panels_share_caps_without_an_interior_wall_or_loose_edge() {
        for h in [0.1, -0.1] {
            let (mut m, faces) = panels();
            let mut attrs = EditableAttributes::default();
            for &f in &faces {
                attrs.face_material.insert(f, f.0 as u32);
                for l in m.face_loops(f) {
                    attrs.loop_uv.insert(l, [0., 1.]);
                    attrs.loop_color.insert(l, [1., 0., 0., 1.]);
                }
            }
            let r = m
                .extrude_faces(&faces, Extrusion::Region([0., 0., h]))
                .unwrap();
            attrs.remap(&r);
            assert_eq!(r.added_vertices.len(), 6);
            assert_eq!(r.added_faces.len(), 8);
            assert_eq!(m.edges.len(), 20);
            assert_eq!(attrs.loop_uv.len(), m.loops.len());
            assert_eq!(attrs.loop_color.len(), m.loops.len());
            for (f, targets) in r.faces {
                assert!(targets
                    .iter()
                    .all(|id| attrs.face_material[id] == f.0 as u32));
            }
            assert!(m.solid_soup().is_ok());
            let raised = m.extrude_faces(&faces, Extrusion::Normal(0.2)).unwrap();
            assert_eq!(raised.added_faces.len(), 6);
            assert_eq!(m.edges.len(), 32);
            assert!(m.solid_soup().is_ok());
        }
    }

    #[test]
    fn cabinet_corner_normals_share_the_rail_individual_faces_split_it() {
        let (mut m, faces) = panels();
        m.extrude_faces(&faces, Extrusion::Normal(0.5)).unwrap();
        let edge = m.face_edges(faces[0])[0];
        let adjacent = m.edge_faces(edge);
        let mut individual = m.clone();
        let out = m.extrude_faces(&adjacent, Extrusion::Normal(0.2)).unwrap();
        assert_eq!(out.added_vertices.len(), 6);
        assert_eq!(out.added_faces.len(), 6);
        assert!(m.solid_soup().is_ok());
        let out = individual
            .extrude_faces(&adjacent, Extrusion::Individual(0.2))
            .unwrap();
        assert_eq!(out.added_vertices.len(), 8);
        assert_eq!(out.added_faces.len(), 8);
        assert_eq!(out.edges[&edge].len(), 3);
        assert!(individual.solid_soup().is_ok());
    }

    #[test]
    fn tangency_duplicate_and_inconsistent_winding_are_atomic() {
        let (mut m, faces) = panels();
        let before = m.clone();
        assert!(m
            .extrude_faces(&faces, Extrusion::Region([1., 0., 0.]))
            .is_err());
        assert!(m
            .extrude_faces(&[faces[0]; 2], Extrusion::Normal(0.1))
            .is_err());
        assert_eq!(m, before);
        let mut ring = m.face_vertices(faces[0]);
        ring.reverse();
        m.replace_face(faces[0], &ring).unwrap();
        let before = m.clone();
        assert!(m.extrude_faces(&faces, Extrusion::Normal(0.1)).is_err());
        assert_eq!(m, before);
    }
}
