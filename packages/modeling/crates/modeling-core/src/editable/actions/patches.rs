// SPDX-License-Identifier: Apache-2.0
use super::*;

type Boundary = (Vec<VertexId>, bool);

impl EditableMesh {
    pub(super) fn point3(&self, v: VertexId) -> Vec3 {
        Vec3::from_array(self.vertices[&v].position)
    }

    // Order the cycles by incidence. Existing faces constrain the winding;
    // wire loops can be reversed to minimize bridge twist.
    fn boundaries(&self, edges: &[EdgeId]) -> Result<Vec<Boundary>, MeshError> {
        if !(3..=2048).contains(&edges.len()) {
            return Err(MeshError::InvalidInput);
        }
        let mut neighbors = BTreeMap::<VertexId, Vec<VertexId>>::new();
        let selected = self.selection(&[], edges, &[])?;
        if selected.edges.len() != edges.len() {
            return Err(MeshError::Duplicate);
        }
        for &e in edges {
            let [a, b] = self.edges[&e].vertices;
            neighbors.entry(a).or_default().push(b);
            neighbors.entry(b).or_default().push(a);
        }
        if neighbors.values().any(|n| n.len() != 2) {
            return Err(MeshError::AmbiguousBoundary);
        }
        let mut rings = Vec::new();
        for &edge in edges {
            let [start, mut b] = self.edges[&edge].vertices;
            if !neighbors.contains_key(&start) {
                continue;
            }
            let mut a = start;
            let mut ring = Vec::new();
            let mut reverse = None;
            loop {
                neighbors.remove(&a);
                ring.push(a);
                let e = self.edge_between(a, b).ok_or(MeshError::InvalidEdge)?;
                match self.edge_loops(e).as_slice() {
                    [] => (),
                    &[l] => {
                        let same = self.loops[&l].vertex == a;
                        if reverse.replace(same).is_some_and(|x| x != same) {
                            return Err(MeshError::AmbiguousBoundary);
                        }
                    }
                    _ => return Err(MeshError::NonManifold),
                }
                if b == start {
                    break;
                }
                let n = neighbors.get(&b).ok_or(MeshError::AmbiguousBoundary)?;
                (a, b) = (b, if n[0] == a { n[1] } else { n[0] });
            }
            if reverse == Some(true) {
                ring[1..].reverse()
            }
            rings.push((ring, reverse.is_some()));
        }
        Ok(rings)
    }

    pub(super) fn patch(
        &mut self,
        ring: &[VertexId],
        out: &mut EditRemap,
    ) -> Result<(), MeshError> {
        for (&a, &b) in ring.iter().zip(ring.iter().cycle().skip(1)) {
            if let Some(edge) = self.edge_between(a, b) {
                let uses = self.edge_loops(edge);
                if uses.len() > 1 || uses.first().is_some_and(|l| self.loops[l].vertex == a) {
                    return Err(MeshError::NonManifold);
                }
            } else {
                out.added_edges.push(self.add_edge(a, b)?)
            }
        }
        let f = self.add_face(ring)?;
        self.triangulate(f)?;
        out.added_faces.push(f);
        Ok(())
    }

    pub fn bridge_edges(&mut self, edges: &[EdgeId]) -> Result<EditRemap, MeshError> {
        self.bridge_loops(edges, 0, 0)
    }

    /// Match the longer cycle to the nearest stations on the shorter one.
    /// Repeated stations become triangles at that end of the strip. No source
    /// edge is split, so the boundary faces and their corner data stay intact.
    pub fn bridge_loops(
        &mut self,
        edges: &[EdgeId],
        cuts: usize,
        twist: i32,
    ) -> Result<EditRemap, MeshError> {
        if cuts > 32 || !(-1024..=1024).contains(&twist) {
            return Err(MeshError::InvalidInput);
        }
        let mut rings = self.boundaries(edges)?;
        let [(a, fixed_a), (b, fixed_b)] = rings.as_mut_slice() else {
            return Err(MeshError::AmbiguousBoundary);
        };
        let n = a.len().max(b.len());
        if edges.len() + 2 * n * cuts > MAX_TRIANGLES {
            return Err(MeshError::Capacity);
        }
        let stations = |len| {
            (0..n)
                .map(|i| ((i * len + n / 2) / n) % len)
                .collect::<Vec<_>>()
        };
        let left = stations(a.len());
        let right = stations(b.len());
        // The two ends of a strip run in opposite directions. Only reverse
        // a wire cycle when looking for the closest winding.
        b.reverse();
        let mut best = (f64::INFINITY, false, 0);
        let len = b.len();
        for reverse in [false, true] {
            if reverse {
                if *fixed_a && *fixed_b {
                    break;
                }
                if *fixed_b {
                    a.reverse();
                } else {
                    b.reverse();
                }
            }
            for shift in 0..len {
                let mut cost = 0.;
                for (&from, &to) in left.iter().zip(&right) {
                    let slot = to + shift;
                    let slot = if slot < len { slot } else { slot - len };
                    cost += self.point3(a[from]).distance_squared(self.point3(b[slot]));
                }
                if cost < best.0 {
                    best = (cost, reverse, shift);
                }
            }
        }
        if !best.1 {
            if !*fixed_b {
                b.reverse();
            } else if !*fixed_a {
                a.reverse();
            }
        }
        b.rotate_left((best.2 as i32 + twist).rem_euclid(len as i32) as usize);
        let rails: Vec<_> = left
            .into_iter()
            .zip(right)
            .map(|(from, to)| (a[from], b[to]))
            .collect();
        if rails
            .iter()
            .any(|&(u, v)| self.edge_between(u, v).is_some())
        {
            return Err(MeshError::Duplicate);
        }
        self.edit(|mesh| {
            let mut out = EditRemap::default();
            let mut row: Vec<_> = rails.iter().map(|&(a, _)| a).collect();
            for k in 1..=cuts + 1 {
                let t = k as f64 / (cuts + 1) as f64;
                let mut next = Vec::with_capacity(n);
                for &(u, v) in &rails {
                    if k > cuts {
                        next.push(v);
                    } else {
                        let p = mesh.point3(u).lerp(mesh.point3(v), t);
                        let id = mesh.add_vertex(p.to_array())?;
                        out.interpolated_vertices.insert(id, (u, v, t));
                        out.added_vertices.push(id);
                        next.push(id);
                    }
                }
                for i in 0..n {
                    let j = (i + 1) % n;
                    let mut cell = vec![row[i], row[j], next[j], next[i]];
                    cell.dedup();
                    mesh.patch_cell(&cell, None, &mut out)?;
                }
                row = next;
            }
            Ok(out)
        })
    }

    // A dominant-plane triangulation alone can hide a folded bilinear
    // patch. All four corner normals must face the same side of the cell.
    fn patch_cell(
        &mut self,
        cell: &[VertexId],
        reference: Option<Vec3>,
        out: &mut EditRemap,
    ) -> Result<(), MeshError> {
        let p = |i: usize| self.point3(cell[i % cell.len()]);
        let normals: Vec<_> = (0..cell.len())
            .map(|i| (p(i + 1) - p(i)).cross(p(i + 2) - p(i + 1)))
            .collect();
        let normal = reference.unwrap_or_else(|| normals.iter().copied().sum());
        if normals.iter().any(|v| v.dot(normal) <= 0.) {
            return Err(MeshError::Degenerate);
        }
        self.patch(cell, out)
    }

    pub fn grid_fill(&mut self, edges: &[EdgeId]) -> Result<EditRemap, MeshError> {
        self.grid_fill_with(edges, None, 0)
    }

    pub fn grid_fill_with(
        &mut self,
        edges: &[EdgeId],
        span: Option<usize>,
        offset: i32,
    ) -> Result<EditRemap, MeshError> {
        let rings = self.boundaries(edges)?;
        let [(r, _)] = rings.as_slice() else {
            return Err(MeshError::AmbiguousBoundary);
        };
        let n = r.len();
        if n % 2 != 0
            || span.is_some_and(|w| w == 0 || w >= n / 2)
            || !(-2048..=2048).contains(&offset)
        {
            return Err(MeshError::InvalidInput);
        }
        if n == 4 {
            return self.fill(r);
        }
        let origin = self.point3(r[0]);
        let normal: Vec3 = r
            .windows(2)
            .map(|e| (self.point3(e[0]) - origin).cross(self.point3(e[1]) - origin))
            .sum();
        // Pick the four strongest turns, constrained to equal opposite
        // edge counts. This also handles picking the middle of a long side first.
        let turns: Vec<_> = (0..n)
            .map(|i| {
                let v = self.point3(r[i]);
                let a = self.point3(r[(i + n - 1) % n]) - v;
                let b = self.point3(r[(i + 1) % n]) - v;
                a.normalize_or_zero().cross(b.normalize_or_zero()).length()
            })
            .collect();
        let mut best = (-1., 0, n / 4);
        for w in (span.unwrap_or(1)..=span.unwrap_or(n / 4)).rev() {
            for start in 0..n / 2 {
                let score = [0, w, n / 2, w + n / 2]
                    .iter()
                    .map(|k| turns[(start + k) % n])
                    .sum::<f64>();
                if score > best.0 + 1e-8 {
                    best = (score, start, w)
                }
            }
        }
        let (_, start, w) = best;
        let mut r = r.clone();
        r.rotate_left((start as i32 + offset).rem_euclid(n as i32) as usize);
        let h = n / 2 - w;
        if w * h * 2 > MAX_TRIANGLES {
            return Err(MeshError::Capacity);
        }
        self.edit(|mesh| {
            let mut out = EditRemap::default();
            let mut grid = vec![r[0]; (w + 1) * (h + 1)];
            let at = |x: usize, y: usize| y * (w + 1) + x;
            for y in 0..=h {
                for x in 0..=w {
                    grid[at(x, y)] = if y == 0 {
                        r[x]
                    } else if x == w {
                        r[w + y]
                    } else if y == h {
                        r[2 * w + h - x]
                    } else if x == 0 {
                        r[n - y]
                    } else {
                        // Coons patch: blend opposite sides and subtract the corner blend.
                        let u = x as f64 / w as f64;
                        let v = y as f64 / h as f64;
                        let p = |i: usize| mesh.point3(r[i]);
                        let bottom = p(0).lerp(p(w), u);
                        let top = p(2 * w + h).lerp(p(w + h), u);
                        let pos = p(x).lerp(p(2 * w + h - x), v) + p(n - y).lerp(p(w + y), u)
                            - bottom.lerp(top, v);
                        let id = mesh.add_vertex(pos.to_array())?;
                        out.added_vertices.push(id);
                        id
                    };
                }
            }
            for y in 0..h {
                for x in 0..w {
                    mesh.patch_cell(
                        &[
                            grid[at(x, y)],
                            grid[at(x + 1, y)],
                            grid[at(x + 1, y + 1)],
                            grid[at(x, y + 1)],
                        ],
                        Some(normal),
                        &mut out,
                    )?;
                }
            }
            Ok(out)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ring(
        mesh: &mut EditableMesh,
        n: usize,
        z: f64,
        reversed: bool,
    ) -> (Vec<VertexId>, Vec<EdgeId>) {
        let vertices: Vec<_> = (0..n)
            .map(|i| {
                let angle = std::f64::consts::TAU * i as f64 / n as f64;
                mesh.add_vertex([angle.cos(), angle.sin(), z]).unwrap()
            })
            .collect();
        let edges = (0..n)
            .map(|i| {
                let (a, b) = (vertices[i], vertices[(i + 1) % n]);
                if reversed {
                    mesh.add_edge(b, a)
                } else {
                    mesh.add_edge(a, b)
                }
                .unwrap()
            })
            .collect();
        (vertices, edges)
    }

    #[test]
    fn square_wire_loops_bridge_with_the_same_winding() {
        let mut mesh = EditableMesh::default();
        let mut edges = Vec::new();
        for z in [0., 2.] {
            let ring = [[0., 0.], [1., 0.], [1., 1.], [0., 1.]]
                .map(|[x, y]| mesh.add_vertex([x, y, z]).unwrap());
            edges.extend((0..4).map(|i| mesh.add_edge(ring[i], ring[(i + 1) % 4]).unwrap()));
        }
        let out = mesh.bridge_edges(&edges).unwrap();
        assert_eq!(out.added_faces.len(), 4);
        assert_eq!(mesh.diagnostics().boundary_edges.len(), 8);
    }

    #[test]
    fn unequal_wire_loops_are_zipped_in_either_order() {
        for (m, n) in [(4, 6), (6, 4), (3, 8), (8, 3)] {
            let mut mesh = EditableMesh::default();
            let (_, mut edges) = ring(&mut mesh, m, 0., false);
            edges.extend(ring(&mut mesh, n, 2., true).1);
            let out = mesh.bridge_loops(&edges, 2, 0).unwrap();
            assert_eq!(out.added_vertices.len(), 2 * m.max(n));
            assert_eq!(out.added_vertices.len(), out.interpolated_vertices.len());
            assert_eq!(out.added_faces.len(), 3 * m.max(n));
            assert_eq!(
                out.added_faces
                    .iter()
                    .filter(|&&f| mesh.face_vertices(f).len() == 3)
                    .count(),
                m.abs_diff(n)
            );
            assert_eq!(mesh.diagnostics().boundary_edges.len(), m + n);
            assert!(mesh.diagnostics().non_manifold_edges.is_empty());
            mesh.validate_geometry().unwrap();
        }
    }

    #[test]
    fn twist_follows_second_loop_and_bad_bridges_are_atomic() {
        let mut mesh = EditableMesh::default();
        let (a, mut edges) = ring(&mut mesh, 8, 0., false);
        let (b, second) = ring(&mut mesh, 8, 2., true);
        edges.extend(second);
        let mut plus = mesh.clone();
        plus.bridge_loops(&edges, 0, 1).unwrap();
        assert!(plus.edge_between(a[0], b[1]).is_some());
        let mut minus = mesh.clone();
        minus.bridge_loops(&edges, 0, -1).unwrap();
        assert!(minus.edge_between(a[0], b[7]).is_some());
        for (cuts, twist) in [(33, 0), (0, 1025), (0, 4), (1, 4)] {
            assert!(mesh.bridge_loops(&edges, cuts, twist).is_err());
            assert_eq!(
                (mesh.vertices.len(), mesh.edges.len(), mesh.faces.len()),
                (16, 16, 0)
            );
        }
        edges.push(mesh.add_edge(a[0], a[3]).unwrap());
        assert_eq!(mesh.bridge_edges(&edges), Err(MeshError::AmbiguousBoundary));
        assert_eq!(mesh.faces.len(), 0);
    }

    #[test]
    fn conflicting_caps_cannot_be_reversed_to_force_a_bridge() {
        let mut mesh = EditableMesh::default();
        let (bottom, mut edges) = ring(&mut mesh, 4, 0., false);
        let (top, second) = ring(&mut mesh, 4, 2., false);
        mesh.add_face(&bottom).unwrap();
        mesh.add_face(&top).unwrap();
        edges.extend(second);
        assert!(mesh.bridge_loops(&edges, 1, 0).is_err());
        assert_eq!(
            (mesh.vertices.len(), mesh.edges.len(), mesh.faces.len()),
            (8, 8, 2)
        );
    }

    #[test]
    fn closed_bridge_respects_incident_faces() {
        let mut mesh = EditableMesh::default();
        let (mut bottom, mut edges) = ring(&mut mesh, 4, 0., false);
        let (top, second) = ring(&mut mesh, 6, 2., false);
        bottom.reverse();
        mesh.add_face(&bottom).unwrap();
        mesh.add_face(&top).unwrap();
        edges.extend(second);
        mesh.bridge_loops(&edges, 1, 0).unwrap();
        mesh.solid_soup().unwrap();
    }

    #[test]
    fn grid_span_and_signed_offset_change_the_layout() {
        let mut mesh = EditableMesh::default();
        let (v, edges) = ring(&mut mesh, 8, 0., true);
        for span in [0, 4, usize::MAX] {
            assert!(mesh.grid_fill_with(&edges, Some(span), 0).is_err());
        }
        assert!(mesh.grid_fill_with(&edges, None, 2049).is_err());
        assert_eq!(mesh.faces.len(), 0);
        let mut square = mesh.clone();
        let out = square.grid_fill_with(&edges, Some(2), 0).unwrap();
        assert_eq!((out.added_vertices.len(), out.added_faces.len()), (1, 4));
        for (offset, index) in [(0, 7), (-1, 0), (1, 6)] {
            let mut strip = mesh.clone();
            let out = strip.grid_fill_with(&edges, Some(1), offset).unwrap();
            assert_eq!((out.added_vertices.len(), out.added_faces.len()), (0, 3));
            assert!(strip.edge_between(v[index], v[(index + 2) % 8]).is_none());
            assert!(strip.edge_between(v[index], v[(index + 3) % 8]).is_some());
        }
    }

    #[test]
    fn folded_grid_is_rejected_without_consuming_the_boundary() {
        let mut mesh = EditableMesh::default();
        let points = [[0., 0.], [1., 1.], [0., 1.], [1., 0.]]
            .map(|[x, y]| mesh.add_vertex([x, y, 0.]).unwrap());
        let edges: Vec<_> = (0..4)
            .map(|i| mesh.add_edge(points[i], points[(i + 1) % 4]).unwrap())
            .collect();
        assert_eq!(mesh.grid_fill(&edges), Err(MeshError::Degenerate));
        assert_eq!((mesh.edges.len(), mesh.faces.len()), (4, 0));
    }

    #[test]
    fn grid_uses_geometric_corners_and_preserves_wires_on_failure() {
        let mut mesh = EditableMesh::default();
        let vertices = [
            [1., 0.],
            [2., 0.],
            [3., 0.],
            [3., 1.],
            [2., 1.],
            [1., 1.],
            [0., 1.],
            [0., 0.],
        ]
        .map(|[x, y]| mesh.add_vertex([x, y, 0.]).unwrap());
        let edges: Vec<_> = (0..8)
            .map(|i| mesh.add_edge(vertices[i], vertices[(i + 1) % 8]).unwrap())
            .collect();
        assert!(mesh.grid_fill(&edges[..7]).is_err());
        assert!(mesh.bridge_edges(&edges).is_err());
        assert!(mesh.bevel_edges(&edges, 0.1).is_err());
        assert_eq!(mesh.edges.len(), 8);
        assert_eq!(mesh.faces.len(), 0);
        let out = mesh.grid_fill(&edges).unwrap();
        assert_eq!(out.added_faces.len(), 3);
        assert!(out.added_vertices.is_empty());
        assert!(mesh.validate().is_ok());
    }
}
