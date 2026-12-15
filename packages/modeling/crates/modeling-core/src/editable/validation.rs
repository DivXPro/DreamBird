// SPDX-License-Identifier: Apache-2.0
use super::{pair, EdgeId, EditableMesh, Handle, Link, MeshError, VertexId};
use golf_boolmesh::Vec3;
use std::collections::BTreeSet;
use MeshError::InvalidTopology;

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Diagnostics {
    pub isolated_vertices: Vec<VertexId>,
    pub wire_edges: Vec<EdgeId>,
    pub boundary_edges: Vec<EdgeId>,
    pub non_manifold_edges: Vec<EdgeId>,
    /// Two faces traverse their common edge in the same direction.
    pub inconsistent_edges: Vec<EdgeId>,
    /// Surface vertices incident on a branching edge or disconnected fans.
    /// Wire-only incidence is reported separately.
    pub non_manifold_vertices: Vec<VertexId>,
}

// The checker must terminate even on a broken cycle. Check every backwards
// link, including the one from the anchor to the final element.
fn check_cycle<I: Copy + Eq>(
    first: Option<I>,
    bound: usize,
    mut link: impl FnMut(I) -> Option<Link<I>>,
) -> Result<usize, MeshError> {
    let Some(start) = first else { return Ok(0) };
    let mut id = start;
    let mut prev = None;
    let mut last = None;
    for n in 1..=bound {
        let step = link(id).ok_or(InvalidTopology)?;
        if n == 1 {
            last = Some(step.prev);
        } else if prev != Some(step.prev) {
            return Err(InvalidTopology);
        }
        if step.next == start {
            return if last == Some(id) {
                Ok(n)
            } else {
                Err(InvalidTopology)
            };
        }
        prev = Some(id);
        id = step.next;
    }
    Err(InvalidTopology)
}

impl EditableMesh {
    /// Structural check, independent of geometric validity and manifoldness.
    /// Each disk entry must belong to its endpoint, each loop must occur in
    /// exactly one radial and one face ring. Counts catch unreachable entries.
    pub fn validate(&self) -> Result<(), MeshError> {
        let mut disks = 0;
        for (&v, vertex) in &self.vertices {
            if !vertex.position.into_iter().all(f64::is_finite) {
                return Err(InvalidTopology);
            }
            disks += check_cycle(vertex.first_edge, self.edges.len(), |i| {
                let e = self.edges.get(&i)?;
                e.vertices.contains(&v).then(|| e.disk[e.side(v)])
            })?;
        }
        if disks != 2 * self.edges.len() || self.by_pair.len() != self.edges.len() {
            return Err(InvalidTopology);
        }
        let mut radials = 0;
        for (&e, edge) in &self.edges {
            let [a, b] = edge.vertices;
            if a == b || self.edge_between(a, b) != Some(e) {
                return Err(InvalidTopology);
            }
            radials += check_cycle(edge.first_loop, self.loops.len(), |i| {
                let corner = self.loops.get(&i)?;
                (corner.edge == e).then_some(corner.radial)
            })?;
        }
        if radials != self.loops.len() {
            return Err(InvalidTopology);
        }
        let mut corners = 0;
        for (&f, face) in &self.faces {
            let mut seen = BTreeSet::new();
            let n = check_cycle(Some(face.first_loop), self.loops.len(), |i| {
                let l = self.loops.get(&i)?;
                let tip = self.loops.get(&l.next)?.vertex;
                let [a, b] = self.edges.get(&l.edge)?.vertices;
                if l.face != f || !seen.insert(l.vertex) || pair(a, b) != pair(l.vertex, tip) {
                    return None;
                }
                Some(Link {
                    next: l.next,
                    prev: l.prev,
                })
            })?;
            if n < 3 || n != face.len {
                return Err(InvalidTopology);
            }
            corners += n;
        }
        if corners != self.loops.len() {
            return Err(InvalidTopology);
        }
        Ok(())
    }

    /// Geometry is checked separately so a malformed polygon can be
    /// inspected or repaired while structural checks stay linear in corners.
    pub fn validate_geometry(&self) -> Result<(), MeshError> {
        self.validate()?;
        for &face in self.faces.keys() {
            self.triangulate(face)?;
        }
        Ok(())
    }

    /// Only submit closed, consistently oriented, entirely surfaced meshes
    /// to the existing solid backend. Use its packet-precision checks too.
    pub fn solid_soup(&self) -> Result<Vec<[f64; 3]>, MeshError> {
        self.validate()?;
        if self.faces.is_empty() || self.diagnostics() != Diagnostics::default() {
            return Err(MeshError::NonManifold);
        }
        let mut soup = self.to_soup()?;
        if !crate::topology::valid_solid(&mut soup) || !self.oriented_shells(&soup) {
            return Err(MeshError::NonManifold);
        }
        Ok(soup)
    }

    // The backend checks total volume. Also check each disconnected shell
    // at packet precision: an inward surface can bound an enclosed cavity,
    // but an unrelated larger solid must not hide an inverted exterior.
    fn oriented_shells(&self, soup: &[[f64; 3]]) -> bool {
        let components = self.connected_components();
        if components.len() < 2 {
            return true;
        }
        let mut owner = vec![0; self.vertices.slot_count()];
        for (index, vertices) in components.iter().enumerate() {
            for vertex in vertices {
                owner[vertex.slot()] = index;
            }
        }
        let mut shells = vec![Vec::new(); components.len()];
        let mut triangles = soup.as_chunks::<3>().0.iter();
        for f in self.faces.values() {
            let vertex = self.loops[&f.first_loop].vertex;
            shells[owner[vertex.slot()]].extend(
                triangles
                    .by_ref()
                    .take(f.len - 2)
                    .map(|t| t.map(Vec3::from_array)),
            );
        }
        for (index, shell) in shells.iter().enumerate() {
            let origin = shell[0][0];
            let volume: f64 = shell
                .iter()
                .map(|&[a, b, c]| (a - origin).dot((b - origin).cross(c - origin)))
                .sum();
            if !volume.is_finite() || volume == 0. {
                return false;
            }
            if volume > 0. {
                continue;
            }
            // For disjoint shells, winding is constant on each component.
            // Sum signed solid angles from all other shells at one sample.
            let mut angle = 0.;
            for (other, triangles) in shells.iter().enumerate() {
                if index == other {
                    continue;
                }
                for triangle in triangles {
                    let [a, b, c] = triangle.map(|p| (p - origin).normalize());
                    angle += 2. * a.dot(b.cross(c)).atan2(1. + a.dot(b) + b.dot(c) + c.dot(a));
                }
            }
            if !angle.is_finite() || (angle - 4. * std::f64::consts::PI).abs() > 1e-5 {
                return false;
            }
        }
        true
    }

    pub fn diagnostics(&self) -> Diagnostics {
        let mut result = Diagnostics::default();
        let mut branching = BTreeSet::new();
        for (&edge, e) in &self.edges {
            let Some(first) = e.first_loop else {
                result.wire_edges.push(edge);
                continue;
            };
            let a = self.loops[&first];
            let b = self.loops[&a.radial.next];
            if a.radial.next == first {
                result.boundary_edges.push(edge);
            } else if b.radial.next != first {
                result.non_manifold_edges.push(edge);
                branching.extend(e.vertices);
            } else if a.vertex == b.vertex {
                result.inconsistent_edges.push(edge);
            }
        }
        // Reuse traversal scratch across all vertices. A disk edge has at
        // most two wedges here, since branching endpoints are already known.
        let mut seen = vec![None; self.edges.slot_count()];
        let mut stack = Vec::new();
        for (&v, vertex) in &self.vertices {
            if vertex.first_edge.is_none() {
                result.isolated_vertices.push(v);
            } else if branching.contains(&v) || self.disconnected_fans(v, &mut seen, &mut stack) {
                result.non_manifold_vertices.push(v);
            }
        }
        result
    }

    // Follow wedges across the surface at a vertex, regardless of winding.
    // Two fans meeting only at this point would pass all edge counts.
    fn disconnected_fans(
        &self,
        v: VertexId,
        seen: &mut [Option<VertexId>],
        stack: &mut Vec<EdgeId>,
    ) -> bool {
        let mut disk = self
            .vertex_edges(v)
            .into_iter()
            .filter(|e| self.edges[e].first_loop.is_some());
        let Some(first) = disk.next() else {
            return false;
        };
        stack.push(first);
        while let Some(edge) = stack.pop() {
            if seen[edge.slot()] == Some(v) {
                continue;
            }
            seen[edge.slot()] = Some(v);
            let start = self.edges[&edge].first_loop.unwrap();
            let mut id = start;
            for _ in 0..2 {
                let l = self.loops[&id];
                let adjacent = if l.vertex == v { l.prev } else { l.next };
                stack.push(self.loops[&adjacent].edge);
                id = l.radial.next;
                if id == start {
                    break;
                }
            }
        }
        disk.any(|e| seen[e.slot()] != Some(v))
    }
}
