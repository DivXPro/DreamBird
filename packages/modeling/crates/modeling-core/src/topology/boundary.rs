//! Welded, oriented triangle surfaces with optional boundary loops.
//! Keep source corner order so later edits can transfer attributes exactly.
use super::{normal, point, regions::id, Mesh, Vec3, MAX_TRIANGLES, PATCH, V};
use std::collections::{BTreeMap, BTreeSet};

pub(super) struct Surface {
    pub(super) points: Vec<V>,
    pub(super) corners: Vec<usize>,
    /// Directed vertex pair -> source corner at the tail.
    pub(super) edges: BTreeMap<(usize, usize), usize>,
    vertices: BTreeMap<[u32; 3], usize>,
    // Oriented opposite the existing surface, ready for capping.
    rim: BTreeMap<usize, usize>,
}

fn key(p: V) -> [u32; 3] {
    p.map(|x| (x as f32 + 0.).to_bits())
}

fn next(i: usize) -> usize {
    i / 3 * 3 + (i + 1) % 3
}

impl Surface {
    pub(super) fn new(soup: &mut [V]) -> Option<Self> {
        if !(3..=3 * MAX_TRIANGLES).contains(&soup.len()) || !soup.len().is_multiple_of(3) {
            return None;
        }
        let mut points = Vec::new();
        let mut vertices = BTreeMap::new();
        let mut corners = Vec::with_capacity(soup.len());
        for p in &mut *soup {
            if p.iter().any(|x| !(-100000.0..=100000.0).contains(x)) {
                return None;
            }
            *p = p.map(|x| x as f32 as f64 + 0.);
            corners.push(*vertices.entry(key(*p)).or_insert_with(|| {
                points.push(*p);
                points.len() - 1
            }));
        }
        let mut edges = BTreeMap::new();
        let mut normals = Vec::with_capacity(soup.len() / 3);
        for (t, triangle) in soup.as_chunks::<3>().0.iter().enumerate() {
            let n = normal(triangle);
            if n.length_squared() < 1e-24 {
                return None;
            }
            normals.push(n);
            for i in 3 * t..3 * t + 3 {
                if edges.insert((corners[i], corners[next(i)]), i).is_some() {
                    return None;
                }
            }
        }
        let mut rim = BTreeMap::new();
        let mut start = vec![0; points.len()];
        let mut degree = vec![0usize; points.len()];
        for (&(a, b), &i) in &edges {
            degree[a] += 1;
            if !rim.contains_key(&a) {
                start[a] = i;
            }
            if let Some(&j) = edges.get(&(b, a)) {
                // A planar patch cannot cap its own exterior, even when
                // another disconnected island still has an open rim.
                let (u, v) = (normals[i / 3], normals[j / 3]);
                if i < j && u.dot(v) < 0. && u.cross(v) == Vec3::ZERO {
                    return None;
                }
            } else {
                if rim.insert(b, a).is_some() {
                    return None;
                }
                start[b] = next(i);
            }
        }
        // A vertex must have exactly one fan. Start at the unmatched
        // incoming edge on the rim, or anywhere on a closed one-ring.
        for (v, &first) in start.iter().enumerate() {
            let mut i = first;
            loop {
                degree[v] -= 1;
                let Some(&pair) = edges.get(&(corners[next(i)], v)) else {
                    break;
                };
                i = next(pair);
                if i == first {
                    break;
                }
            }
            if degree[v] != 0 {
                return None;
            }
        }
        if rim.is_empty() && super::manifold(soup)?.nf != soup.len() / 3 {
            return None;
        }
        Some(Self {
            points,
            corners,
            edges,
            vertices,
            rim,
        })
    }

    pub(super) fn is_closed(&self) -> bool {
        self.rim.is_empty()
    }

    pub(super) fn vertex(&self, p: V) -> Option<usize> {
        self.vertices.get(&key(p)).copied()
    }

    pub(super) fn render(&self, labels: &[usize]) -> Option<Mesh> {
        self.render_with_cuts(labels, &BTreeSet::new())
    }

    pub(super) fn render_with_cuts(
        &self,
        labels: &[usize],
        cuts: &BTreeSet<(usize, usize)>,
    ) -> Option<Mesh> {
        if labels.len() != self.corners.len() / 3 {
            return None;
        }
        let mut out = Mesh::default();
        // Split disconnected islands of one authored label. Within a patch
        // only the perimeter is pickable, even for bent quads.
        out.faces.resize(labels.len(), 0);
        let mut stack = Vec::new();
        for root in 0..labels.len() {
            if out.faces[root] != 0 {
                continue;
            }
            let face = PATCH + root as u32;
            out.faces[root] = face;
            stack.push(root);
            while let Some(t) = stack.pop() {
                for i in 3 * t..3 * t + 3 {
                    let reverse = (self.corners[next(i)], self.corners[i]);
                    if let Some(&j) = self.edges.get(&reverse) {
                        let other = j / 3;
                        let (a, b) = reverse;
                        if labels[t] == labels[other] && !cuts.contains(&(a.min(b), a.max(b))) {
                            if out.faces[other] == 0 {
                                out.faces[other] = face;
                                stack.push(other);
                            }
                            continue;
                        }
                        if t > other {
                            continue;
                        }
                    }
                    out.edges.push([i as u32, next(i) as u32]);
                }
            }
        }
        for (t, tri) in self.corners.as_chunks::<3>().0.iter().enumerate() {
            let p = tri.map(|v| self.points[v]);
            let n = normal(&p).normalize();
            let u = n.any_orthonormal_vector();
            let v = n.cross(u);
            for x in p {
                out.positions.push(x.map(|c| c as f32));
                out.normals.push(n.to_array().map(|c| c as f32));
                out.uv
                    .push([point(x).dot(u) as f32, point(x).dot(v) as f32]);
            }
            let base = (3 * t) as u32;
            out.indices.push([base, base + 1, base + 2]);
        }
        (!out.edges.is_empty()).then_some(out)
    }
}

pub(super) fn render(soup: &mut [V], labels: &[usize]) -> Option<Mesh> {
    Surface::new(soup)?.render(labels)
}

// Project along the loop's area vector. Dropping a world axis would collapse
// an edge of many non-planar loops, e.g. after deleting a corner of a box.
fn direction(ring: &[V]) -> Option<Vec3> {
    let origin = point(ring[0]);
    ring.windows(2)
        .fold(Vec3::ZERO, |sum, p| {
            sum + (point(p[0]) - origin).cross(point(p[1]) - origin)
        })
        .try_normalize()
}

pub(super) fn triangulate(ring: &[V]) -> Option<Vec<[usize; 3]>> {
    if !(3..=4096).contains(&ring.len()) {
        return None;
    }
    let n = direction(ring)?;
    let u = n.any_orthonormal_vector();
    let v = n.cross(u);
    let projected: Vec<_> = ring
        .iter()
        .map(|&p| {
            let d = point(p) - point(ring[0]);
            [d.dot(u), d.dot(v)]
        })
        .collect();
    let (tris, ccw) = crate::solid::triangulate(&projected).ok()?;
    ccw.then_some(tris)
}

impl Surface {
    fn removed(&self, labels: &[usize], tool: &[V], op: u32) -> Option<BTreeSet<usize>> {
        let mut skip = BTreeSet::new();
        match op {
            30 => {
                let selected = tool
                    .iter()
                    .map(|&p| self.vertex(p))
                    .collect::<Option<BTreeSet<_>>>()?;
                for (i, v) in self.corners.iter().enumerate() {
                    if selected.contains(v) {
                        skip.insert(labels[i / 3]);
                    }
                }
            }
            31 if tool.len().is_multiple_of(2) => {
                for &[a, b] in tool.as_chunks::<2>().0 {
                    let (a, b) = (self.vertex(a)?, self.vertex(b)?);
                    let face = |x, y| self.edges.get(&(x, y)).map(|&i| labels[i / 3]);
                    let (left, right) = (face(a, b), face(b, a));
                    // Neither a missing edge nor a triangulation diagonal is selectable.
                    if left == right {
                        return None;
                    }
                    skip.extend(left);
                    skip.extend(right);
                }
            }
            32 => {
                let available: BTreeSet<_> = labels.iter().copied().collect();
                for &[label, y, z] in tool {
                    let label = id(label)?;
                    if y != 0. || z != 0. || !available.contains(&label) || !skip.insert(label) {
                        return None;
                    }
                }
            }
            _ => return None,
        }
        Some(skip)
    }

    fn boundary_loop(&self, tool: &[V]) -> Option<Vec<V>> {
        let mut selected = tool
            .iter()
            .map(|&p| self.vertex(p))
            .collect::<Option<BTreeSet<_>>>()?;
        let first = *selected.first()?;
        let mut i = first;
        let mut ring = Vec::new();
        loop {
            if ring.len() >= 4096 || (tool.len() > 1 && !selected.remove(&i)) {
                return None;
            }
            ring.push(self.points[i]);
            i = *self.rim.get(&i)?;
            if i == first {
                break;
            }
        }
        (tool.len() == 1 || ring.len() == tool.len()).then_some(ring)
    }
}

// A rectangular Coons patch follows all four polylines exactly. Pick two
// opposite corner pairs with the strongest turns, preferring square grids
// in a tie. This also handles rectangular loops with extra collinear splits.
fn grid(ring: &[V], soup: &mut Vec<V>, groups: &mut Vec<usize>, label: usize) -> Option<()> {
    let n = ring.len();
    if n < 4 || !n.is_multiple_of(2) {
        return None;
    }
    let half = n / 2;
    let axis = direction(ring)?;
    let at = |i: usize| point(ring[i % n]);
    let turn = |i: usize| {
        let a = (at(i) - at(i + n - 1)).normalize();
        let b = (at(i + 1) - at(i)).normalize();
        1. - a.dot(b)
    };
    let scores: Vec<_> = (0..half).map(|i| turn(i) + turn(i + half)).collect();
    let mut best = -1.;
    let (mut start, mut w) = (0, 1);
    for width in (1..=half / 2).rev() {
        for i in 0..half {
            let score = scores[i] + scores[(i + width) % half];
            if score > best + 1e-6 {
                (start, w, best) = (i, width, score);
            }
        }
    }
    let h = half - w;
    if groups.len() + 2 * w * h > MAX_TRIANGLES {
        return None;
    }
    let p = |i| at(start + i);
    let sample = |x: usize, y: usize| {
        let (u, v) = (x as f64 / w as f64, y as f64 / h as f64);
        let (bottom, top) = (p(x), p(half + w - x));
        let (left, right) = (p(n - y), p(w + y));
        let q = if y == 0 {
            bottom
        } else if y == h {
            top
        } else if x == 0 {
            left
        } else if x == w {
            right
        } else {
            let corners = p(0).lerp(p(w), u).lerp(p(half + w).lerp(p(half), u), v);
            bottom.lerp(top, v) + left.lerp(right, u) - corners
        };
        q.to_array().map(|v| v as f32 as f64)
    };
    for y in 0..h {
        for x in 0..w {
            let (a, b) = (sample(x, y), sample(x + 1, y));
            let (c, d) = (sample(x + 1, y + 1), sample(x, y + 1));
            if normal(&[a, b, c]).dot(axis) <= 0. || normal(&[a, c, d]).dot(axis) <= 0. {
                return None;
            }
            soup.extend([a, b, c, a, c, d]);
            groups.extend([label.checked_add(y * w + x)?; 2]);
        }
    }
    Some(())
}

pub(super) fn modify(a: &mut [V], labels: &[usize], tool: &[V], op: u32) -> Option<Mesh> {
    if labels.len() != a.len() / 3 || tool.is_empty() {
        return None;
    }
    let surface = Surface::new(a)?;
    let mut soup = Vec::new();
    let mut groups = Vec::new();
    if op <= 32 {
        let skip = surface.removed(labels, tool, op)?;
        for (tri, &label) in a.as_chunks::<3>().0.iter().zip(labels) {
            if !skip.contains(&label) {
                soup.extend_from_slice(tri);
                groups.push(label);
            }
        }
    } else {
        let mut ring = surface.boundary_loop(tool)?;
        // The ear clipper starts at index 0 and tends to fan from its
        // predecessor. Prefer the outermost corner so the resulting cap
        // goes over a bent rim rather than back through an adjacent face.
        let axis = direction(&ring)?;
        let depth = |p: &V| point(*p).dot(axis);
        let apex = (0..ring.len()).max_by(|&a, &b| depth(&ring[a]).total_cmp(&depth(&ring[b])))?;
        ring.rotate_left(apex + 1);
        let tris = triangulate(&ring)?;
        soup.extend_from_slice(a);
        groups.extend_from_slice(labels);
        let label = labels.iter().max()?.checked_add(1)?;
        match op {
            33 => {
                for tri in tris {
                    soup.extend(tri.map(|i| ring[i]));
                    groups.push(label);
                }
            }
            34 => grid(&ring, &mut soup, &mut groups, label)?,
            _ => return None,
        }
    }
    render(&mut soup, &groups)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn soup(m: &Mesh) -> Vec<V> {
        m.indices
            .iter()
            .flatten()
            .map(|&i| m.positions[i as usize].map(f64::from))
            .collect()
    }

    fn edit(m: &Mesh, tool: &[V], op: u32) -> Option<Mesh> {
        let mut input: Vec<_> = m.faces.iter().map(|&id| [id as f64, 0., 0.]).collect();
        input.extend_from_slice(tool);
        super::super::modify(&mut soup(m), &mut input, op)
    }

    fn cube() -> Mesh {
        crate::extrude_rectangle(1., 1., 1.).unwrap().into()
    }

    fn patches(m: &Mesh) -> usize {
        m.faces.iter().collect::<BTreeSet<_>>().len()
    }

    #[test]
    fn delete_welded_elements_removes_whole_incident_faces() {
        let m = cube();
        let [a, b, c] = m.indices[0].map(|i| m.positions[i as usize].map(f64::from));
        let vertex = edit(&m, &[a], 30).unwrap();
        assert_eq!((patches(&vertex), vertex.edges.len()), (3, 9));
        assert!(!soup(&vertex).contains(&a));
        let edge = edit(&m, &[b, a], 31).unwrap();
        assert_eq!((patches(&edge), edge.edges.len()), (4, 11));
        assert!(edit(&m, &[a, c], 31).is_none());
        assert!(edit(&m, &[a, b, c], 31).is_none());
        assert!(edit(&m, &[a, [42.; 3]], 30).is_none());
        assert!(edit(&m, &[[99., 0., 0.]], 32).is_none());
        assert!(edit(&m, &[[0.; 3]; 2], 32).is_none());
    }

    #[test]
    fn fill_nonplanar_vertex_hole() {
        let m = cube();
        for &position in &m.positions[..8] {
            let open = edit(&m, &[position.map(f64::from)], 30).unwrap();
            let surface = Surface::new(&mut soup(&open)).unwrap();
            let v = *surface.rim.keys().next().unwrap();
            let cap = edit(&open, &[surface.points[v]], 33).unwrap();
            assert_eq!((patches(&cap), cap.edges.len()), (4, 9));
            assert!(super::super::manifold(&mut soup(&cap)).is_some());
        }
    }

    #[test]
    fn fill_nonplanar_edge_hole() {
        let m = cube();
        for &[a, b] in &m.edges {
            let open = edit(
                &m,
                &[a, b].map(|i| m.positions[i as usize].map(f64::from)),
                31,
            )
            .unwrap();
            let surface = Surface::new(&mut soup(&open)).unwrap();
            let v = *surface.rim.keys().next().unwrap();
            let cap = edit(&open, &[surface.points[v]], 33).unwrap();
            assert_eq!((patches(&cap), cap.edges.len()), (5, 11));
            assert!(super::super::manifold(&mut soup(&cap)).is_some());
        }
    }

    #[test]
    fn fill_one_loop_at_a_time_and_restore_closed_topology() {
        let m = cube();
        let mut front = m.positions[..4]
            .iter()
            .map(|p| p.map(f64::from))
            .collect::<Vec<_>>();
        front.swap(1, 3);
        assert!(edit(&m, &front, 33).is_none());
        let open = edit(&m, &[[0.; 3], [1., 0., 0.]], 32).unwrap();
        assert_eq!((patches(&open), open.edges.len()), (4, 12));
        assert!(super::super::manifold(&mut soup(&open)).is_none());
        assert!(edit(&open, &front[..3], 33).is_none());
        assert!(edit(&open, &[front[0], m.positions[4].map(f64::from)], 33).is_none());
        let one = edit(&open, &front, 33).unwrap();
        assert_eq!((patches(&one), one.edges.len()), (5, 12));
        assert!(!Surface::new(&mut soup(&one)).unwrap().is_closed());
        let closed = edit(&one, &[m.positions[4].map(f64::from)], 34).unwrap();
        assert_eq!((patches(&closed), closed.edges.len()), (6, 12));
        assert!(super::super::manifold(&mut soup(&closed)).is_some());
    }

    #[test]
    fn grid_uses_interior_vertex_and_four_pickable_quads() {
        let m = crate::solid::extrude_profile(
            &[
                [0., 0.],
                [1., 0.],
                [2., 0.],
                [2., 1.],
                [2., 2.],
                [1., 2.],
                [0., 2.],
                [0., 1.],
            ],
            1.,
        )
        .unwrap();
        let open = edit(&m, &[[4., 0., 0.]], 32).unwrap();
        let closed = edit(&open, &[[0., 1., 0.]], 34).unwrap();
        assert!(soup(&closed).contains(&[1., 1., 1.]));
        assert_eq!(patches(&closed), patches(&open) + 4);
        assert_eq!(closed.edges.len(), open.edges.len() + 4);
        assert!(super::super::manifold(&mut soup(&closed)).is_some());
    }

    #[test]
    fn fill_concave_odd_loop_but_reject_grid() {
        let m = crate::solid::extrude_profile(
            &[[0., 0.], [1., 0.], [1., 1.], [0.5, 0.25], [0., 1.]],
            1.,
        )
        .unwrap();
        let open = edit(&m, &[[4., 0., 0.]], 32).unwrap();
        assert!(edit(&open, &[[0., 1., 0.]], 34).is_none());
        let closed = edit(&open, &[[0., 1., 0.]], 33).unwrap();
        assert_eq!(patches(&closed), patches(&m));
        assert_eq!(closed.edges.len(), m.edges.len());
        assert!(super::super::manifold(&mut soup(&closed)).is_some());
    }

    #[test]
    fn reject_empty_deletion_and_back_to_back_caps() {
        let m = cube();
        let ids = [1, 2, 3, 4, 5].map(|i| [i as f64, 0., 0.]);
        let planar = edit(&m, &ids, 32).unwrap();
        assert_eq!((patches(&planar), planar.edges.len()), (1, 4));
        let seed = [planar.positions[0].map(f64::from)];
        for op in [30, 33, 34] {
            assert!(edit(&planar, &seed, op).is_none());
        }
        assert!(edit(&planar, &[[PATCH as f64, 0., 0.]], 32).is_none());
    }

    #[test]
    fn reject_bad_winding_disconnected_fans_and_collapsed_precision() {
        let (a, b, c, d, e) = (
            [0.; 3],
            [1., 0., 0.],
            [0., 1., 0.],
            [-1., 0., 0.],
            [0., -1., 0.],
        );
        assert!(Surface::new(&mut [a, b, c, a, b, d]).is_none());
        assert!(Surface::new(&mut [a, b, c, a, d, e]).is_none());
        assert!(Surface::new(&mut [a, b, c, b, a, [0.5, 0.5, 0.]]).is_none());
        assert!(Surface::new(&mut [a, b, c]).is_some());
        assert!(Surface::new(&mut [a, b, [1. + 1e-8, 0., 0.]]).is_none());
        let mut joined = soup(&cube());
        let x = joined[0];
        joined.extend([x, [2., 2., 2.], [2., 3., 2.]]);
        assert!(Surface::new(&mut joined).is_none());
    }
}
