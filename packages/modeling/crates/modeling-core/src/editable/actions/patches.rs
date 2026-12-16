// SPDX-License-Identifier: Apache-2.0
use super::*;

type Boundary = (Vec<VertexId>, bool);

impl EditableMesh {
    fn point3(&self, v: VertexId) -> Vec3 {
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

    fn patch(&mut self, ring: &[VertexId], out: &mut EditRemap) -> Result<(), MeshError> {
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
        let mut rings = self.boundaries(edges)?;
        if rings.len() != 2 {
            return Err(MeshError::AmbiguousBoundary);
        }
        if rings[1].1 {
            rings.swap(0, 1)
        }
        let [(a, _), (b, fixed)] = rings.as_mut_slice() else {
            unreachable!()
        };
        let n = a.len();
        if n != b.len() {
            return Err(MeshError::AmbiguousBoundary);
        }
        b.reverse();
        let mut best = (f64::INFINITY, Vec::new());
        for pass in 0..=usize::from(!*fixed) {
            if pass == 1 {
                b.reverse()
            }
            for shift in 0..n {
                let cost = a
                    .iter()
                    .enumerate()
                    .map(|(i, &v)| {
                        self.point3(v)
                            .distance_squared(self.point3(b[(i + shift) % n]))
                    })
                    .sum::<f64>();
                if cost < best.0 {
                    best = (cost, b.clone());
                    best.1.rotate_left(shift)
                }
            }
        }
        let b = best.1;
        if (0..n).any(|i| self.edge_between(a[i], b[i]).is_some()) {
            return Err(MeshError::Duplicate);
        }
        self.edit(|mesh| {
            let mut out = EditRemap::default();
            for i in 0..n {
                let j = (i + 1) % n;
                mesh.patch(&[a[i], a[j], b[j], b[i]], &mut out)?;
            }
            Ok(out)
        })
    }

    pub fn grid_fill(&mut self, edges: &[EdgeId]) -> Result<EditRemap, MeshError> {
        let rings = self.boundaries(edges)?;
        let [(r, _)] = rings.as_slice() else {
            return Err(MeshError::AmbiguousBoundary);
        };
        let n = r.len();
        if n % 2 != 0 {
            return Err(MeshError::InvalidInput);
        }
        if n == 4 {
            return self.fill(r);
        }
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
        for w in (1..=n / 4).rev() {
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
        r.rotate_left(start);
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
                    mesh.patch(
                        &[
                            grid[at(x, y)],
                            grid[at(x + 1, y)],
                            grid[at(x + 1, y + 1)],
                            grid[at(x, y + 1)],
                        ],
                        &mut out,
                    )?;
                }
            }
            Ok(out)
        })
    }
}

impl EditableMesh {
    /// One-segment chamfer. Shared corners are solved together so the result
    /// is independent of the order in which incident edges were selected.
    pub fn bevel_edges(&mut self, edges: &[EdgeId], amount: f64) -> Result<EditRemap, MeshError> {
        let selected = self.expanded(&[], edges, &[])?;
        if edges.len() != selected.edges.len() || !amount.is_finite() || amount <= 0. {
            return Err(MeshError::InvalidInput);
        }
        self.edit_from(|original, mesh| {
            let mut out = EditRemap::default();
            let mut cuts = BTreeMap::new();
            let mut miters = BTreeMap::new();
            let mut old_edges = BTreeSet::new();
            let mut faces = BTreeSet::new();
            for &v in &selected.vertices {
                let spokes = original.vertex_edges(v);
                if spokes.len() != 3 {
                    return Err(MeshError::AmbiguousBoundary);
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
                        let id = mesh.add_vertex(
                            original
                                .point3(v)
                                .lerp(original.point3(other), t)
                                .to_array(),
                        )?;
                        out.interpolated_vertices.insert(id, (v, other, t));
                        cuts.insert((v, e), id);
                        out.added_vertices.push(id);
                        out.vertices.entry(v).or_default().push(id);
                    }
                }
            }
            for f in faces {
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
                        let incoming = prev.edge;
                        let outgoing = corner.edge;
                        for e in [incoming, outgoing] {
                            if let Some(&id) = cuts.get(&(v, e)) {
                                ring.push(id)
                            }
                        }
                        if ring.len() == start {
                            let p = original.point3(v);
                            let u = (original.point3(prev.vertex) - p).normalize();
                            let w = (original.point3(original.loops[&corner.next].vertex) - p)
                                .normalize();
                            let id = mesh.add_vertex((p + (u + w) * amount).to_array())?;
                            out.added_vertices.push(id);
                            out.vertices.entry(v).or_default().push(id);
                            ring.push(id);
                        }
                        if ring.len() == start + 1 {
                            miters.insert((v, f), ring[start]);
                        }
                    }
                    parents.resize(ring.len(), l);
                }
                mesh.replace_face(f, &ring)?;
                if mesh.area_vector(f)?.dot(original.area_vector(f)?) <= 0. {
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
                if selected.edges.contains(&e) {
                    let radial = original.edge_loops(e);
                    let l = &original.loops[&radial[0]];
                    let f = l.face;
                    let g = original.loops[&radial[1]].face;
                    let (a, b) = if l.vertex == a { (a, b) } else { (b, a) };
                    let [p, q, r, s] = [(b, f), (a, f), (a, g), (b, g)].map(|k| miters[&k]);
                    mesh.patch(&[p, q, r, s], &mut out)?;
                    out.edges.insert(
                        e,
                        vec![
                            mesh.edge_between(p, q).ok_or(MeshError::InvalidEdge)?,
                            mesh.edge_between(r, s).ok_or(MeshError::InvalidEdge)?,
                        ],
                    );
                } else {
                    let [x, y] = [a, b].map(|v| cuts.get(&(v, e)).copied().unwrap_or(v));
                    out.edges.insert(
                        e,
                        vec![mesh.edge_between(x, y).ok_or(MeshError::InvalidEdge)?],
                    );
                }
            }
            for &v in &selected.vertices {
                mesh.remove_vertex(v)?;
                let cap = &out.vertices[&v];
                if cap.len() == 3 {
                    let mut ring = cap.clone();
                    let e = mesh
                        .edge_between(ring[0], ring[1])
                        .ok_or(MeshError::InvalidEdge)?;
                    let l = mesh
                        .edge_loops(e)
                        .first()
                        .copied()
                        .ok_or(MeshError::InvalidLoop)?;
                    if mesh.loops[&l].vertex == ring[0] {
                        ring.reverse()
                    }
                    mesh.patch(&ring, &mut out)?;
                }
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
}

#[cfg(test)]
mod tests {
    use super::*;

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
