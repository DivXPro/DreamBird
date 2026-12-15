//! Local operations work on welded vertices. Only boundaries of authored
//! faces (including open boundaries) can be selected as edges.
use super::{
    boundary::{self, Surface},
    normal, point,
    regions::id,
    Mesh, Vec3, MAX_TRIANGLES, V,
};
use std::collections::{BTreeMap, BTreeSet};

type Edge = (usize, usize);
fn edge(a: usize, b: usize) -> Edge {
    (a.min(b), a.max(b))
}

fn side(s: &Surface, a: usize, b: usize) -> Option<usize> {
    s.edges.get(&(a, b)).map(|i| i / 3)
}

fn visible(s: &Surface, labels: &[usize], a: usize, b: usize) -> bool {
    let role = |x, y| side(s, x, y).map(|i| labels[i]);
    role(a, b) != role(b, a)
}

pub(super) fn modify(a: &mut [V], labels: &[usize], tool: &[V], op: u32) -> Option<Mesh> {
    if tool.is_empty() || labels.len() != a.len() / 3 || tool.len() > 6 * MAX_TRIANGLES + 1 {
        return None;
    }
    let s = Surface::new(a)?;
    if op == 37 {
        let faces = tool
            .iter()
            .map(|&[f, _, _]| id(f))
            .collect::<Option<BTreeSet<_>>>()?;
        if faces.len() < 2 || faces.len() != tool.len() {
            return None;
        }
        return dissolve_seams(&s, labels, &[], &faces);
    }
    let (anchors, amount) = if op >= 38 {
        let (&[amount, 0., 0.], anchors) = tool.split_last()? else {
            return None;
        };
        if anchors.is_empty() || !amount.is_finite() {
            return None;
        }
        (anchors, amount)
    } else {
        (tool, 0.)
    };
    let ids = anchors
        .iter()
        .map(|&p| s.vertex(p))
        .collect::<Option<Vec<_>>>()?;
    let vertices: BTreeSet<_> = ids.iter().copied().collect();
    let mut edges = Vec::new();
    if matches!(op, 36 | 39 | 41) {
        let mut seen = BTreeSet::new();
        let (pairs, []) = ids.as_chunks::<2>() else {
            return None;
        };
        for &[x, y] in pairs {
            if !visible(&s, labels, x, y) || !seen.insert(edge(x, y)) {
                return None;
            }
            edges.push((x, y));
        }
    } else if vertices.len() != ids.len() {
        return None;
    }
    match op {
        35 => dissolve_vertices(&s, labels, &vertices),
        36 => dissolve_seams(&s, labels, &edges, &BTreeSet::new()),
        38 if amount > 0. && ids.len() >= 2 => merge(&s, labels, &ids, amount),
        39 if (1.0..=8.0).contains(&amount) && amount.fract() == 0. => {
            subdivide(s, labels, &edges, amount as usize)
        }
        40 | 41 if amount != 0. && amount.abs() < 1. => {
            slide(&s, labels, &vertices, &edges, amount, a)
        }
        _ => None,
    }
}

// Both half-edges share the same cuts, even at f32 rounding boundaries.
// Split the child containing each original side, so a triangle can have
// two or three selected sides without introducing a centre vertex.
fn subdivide(mut s: Surface, labels: &[usize], edges: &[Edge], cuts: usize) -> Option<Mesh> {
    use crate::editable::VertexId;
    let mut total = labels.len();
    let mut requests = Vec::with_capacity(edges.len());
    for &(x, y) in edges {
        let (a, b) = edge(x, y);
        total += cuts * (side(&s, a, b).is_some() as usize + side(&s, b, a).is_some() as usize);
        if total > MAX_TRIANGLES {
            return None;
        }
        requests.push((VertexId(a), VertexId(b)));
    }
    let result = s.mesh.subdivide_edges(&requests, cuts).ok()?;
    let points: Vec<_> = s.mesh.vertices().values().map(|v| v.position).collect();
    let spans: BTreeMap<_, _> = requests
        .into_iter()
        .zip(result)
        .map(|((a, b), span)| {
            (
                (a.0, b.0),
                span.into_iter().map(|v| v.0).collect::<Vec<_>>(),
            )
        })
        .collect();
    // Reproduce historical child triangle order for saved patch references.
    let mut out = Vec::with_capacity(3 * total);
    let mut groups = Vec::with_capacity(total);
    let mut children = Vec::new();
    for (&tri, &role) in s.corners.as_chunks::<3>().0.iter().zip(labels) {
        children.clear();
        children.push(tri);
        for i in 0..3 {
            let (a, b) = (tri[i], tri[(i + 1) % 3]);
            if let Some(span) = spans.get(&edge(a, b)) {
                let index = children
                    .iter()
                    .position(|t| t.contains(&a) && t.contains(&b))?;
                let c = children
                    .swap_remove(index)
                    .into_iter()
                    .find(|&v| v != a && v != b)?;
                for pair in span.windows(2) {
                    children.push(if a < b {
                        [pair[0], pair[1], c]
                    } else {
                        [pair[1], pair[0], c]
                    });
                }
            }
        }
        let n = normal(&tri.map(|i| points[i]));
        for child in &children {
            let p = child.map(|i| points[i].map(|x| x as f32 as f64));
            if n.dot(normal(&p)) <= 0. {
                return None;
            }
            out.extend(p);
            groups.push(role);
        }
    }
    let result = Surface::new(&mut out)?;
    if result.points.len() != points.len() || result.is_closed() != s.is_closed() {
        return None;
    }
    result.render(&groups)
}

struct Groups(Vec<usize>);
impl Groups {
    fn new(n: usize) -> Self {
        Self((0..n).collect())
    }
    fn root(&mut self, mut x: usize) -> usize {
        while self.0[x] != x {
            self.0[x] = self.0[self.0[x]];
            x = self.0[x];
        }
        x
    }
    fn join(&mut self, a: usize, b: usize) {
        let (lo, hi) = edge(self.root(a), self.root(b));
        self.0[hi] = lo;
    }
}

// Remove authored seams, retaining the original tessellation (including
// holes) as hidden triangles. Join connected patches, never all instances
// of a face label that happens to be reused elsewhere.
fn dissolve_seams(
    s: &Surface,
    labels: &[usize],
    edges: &[Edge],
    faces: &BTreeSet<usize>,
) -> Option<Mesh> {
    let mut groups = Groups::new(labels.len());
    let mut touched = BTreeSet::new();
    for (&(a, b), &corner) in &s.edges {
        if a > b {
            continue;
        }
        let Some(j) = side(s, b, a) else { continue };
        let i = corner / 3;
        let (x, y) = (labels[i], labels[j]);
        if x == y {
            groups.join(i, j);
        } else if faces.contains(&x) && faces.contains(&y) {
            touched.extend([x, y]);
            groups.join(i, j);
        }
    }
    if &touched != faces {
        return None;
    }
    for &(a, b) in edges {
        groups.join(side(s, a, b)?, side(s, b, a)?);
    }
    s.render(
        &(0..labels.len())
            .map(|i| groups.root(i))
            .collect::<Vec<_>>(),
    )
}

// Rebuild only the cavities left by selected vertices. A vertex inserted
// along an edge has two visible neighbours: retriangulate each side
// independently to keep the crease. Other stars become one new face.
fn dissolve_vertices(s: &Surface, labels: &[usize], selected: &BTreeSet<usize>) -> Option<Mesh> {
    let triangles = s.corners.as_chunks::<3>().0;
    let active: Vec<_> = triangles
        .iter()
        .map(|t| t.iter().any(|v| selected.contains(v)))
        .collect();
    let mut degree = vec![0; s.points.len()];
    for &(a, b) in s.edges.keys() {
        if (a < b || side(s, b, a).is_none()) && visible(s, labels, a, b) {
            degree[a] += 1;
            degree[b] += 1;
        }
    }
    let mut groups = Groups::new(labels.len());
    for (&(a, b), &corner) in &s.edges {
        let i = corner / 3;
        let Some(j) = side(s, b, a) else {
            continue;
        };
        if active[i]
            && active[j]
            && (labels[i] == labels[j] || (selected.contains(&a) && degree[a] != 2))
        {
            groups.join(i, j);
        }
    }
    let mut patches = BTreeMap::<usize, BTreeMap<usize, usize>>::new();
    let mut mixed = BTreeSet::new();
    let mut out = Vec::new();
    let mut roles = Vec::new();
    for (i, &t) in triangles.iter().enumerate() {
        if !active[i] {
            out.extend(t.map(|v| s.points[v]));
            roles.push(labels[i]);
            continue;
        }
        let root = groups.root(i);
        if labels[root] != labels[i] {
            mixed.insert(root);
        }
        let perimeter = patches.entry(root).or_default();
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            if side(s, b, a).is_none_or(|j| groups.root(j) != root)
                && perimeter.insert(a, b).is_some()
            {
                return None;
            }
        }
    }
    let mut next = *labels.iter().max()?;
    for (root, mut perimeter) in patches {
        let first = *perimeter.keys().next()?;
        let mut v = first;
        let mut ring = Vec::new();
        loop {
            if !selected.contains(&v) {
                ring.push(s.points[v]);
            }
            v = perimeter.remove(&v)?;
            if v == first {
                break;
            }
        }
        // A cavity with holes needs constrained triangulation.
        if !perimeter.is_empty() {
            return None;
        }
        let role = if mixed.contains(&root) {
            next = next.checked_add(1)?;
            next
        } else {
            labels[root]
        };
        // A bent cavity can admit several triangulations in projection.
        // Prefer short diagonals in 3D so a cut-off corner does not fold
        // back across an intact neighbouring face. Bound the extra work.
        let mut triangles = boundary::triangulate(&ring)?;
        if mixed.contains(&root) && (4..=32).contains(&ring.len()) {
            let cost = |tris: &[[usize; 3]]| -> f64 {
                tris.iter()
                    .map(|tri| {
                        let [a, b, c] = tri.map(|i| point(ring[i]));
                        a.distance_squared(b) + b.distance_squared(c) + c.distance_squared(a)
                    })
                    .sum()
            };
            let mut best = cost(&triangles);
            let mut rotated = ring.clone();
            for offset in 1..ring.len() {
                rotated.rotate_left(1);
                if let Some(mut candidate) = boundary::triangulate(&rotated) {
                    for v in candidate.as_flattened_mut() {
                        *v = (*v + offset) % ring.len();
                    }
                    let score = cost(&candidate);
                    if score < best {
                        best = score;
                        triangles = candidate;
                    }
                }
            }
        }
        for tri in triangles {
            out.extend(tri.map(|v| ring[v]));
            roles.push(role);
        }
    }
    let result = Surface::new(&mut out)?;
    if result.points.len() + selected.len() != s.points.len() || result.is_closed() != s.is_closed()
    {
        return None;
    }
    result.render(&roles)
}

fn merge(s: &Surface, labels: &[usize], ids: &[usize], radius: f64) -> Option<Mesh> {
    // Search neighbouring grid cells, including diagonals, then close the
    // relation transitively. Bound work on pathologically dense selections.
    let mut cells = BTreeMap::<[i64; 3], Vec<usize>>::new();
    let mut groups = Groups::new(s.points.len());
    let mut checks = 2_000_000usize;
    for &i in ids {
        let p = s.points[i];
        let [x, y, z] = p.map(|c| (c / radius).floor().clamp(-1e16, 1e16) as i64);
        for u in x - 1..=x + 1 {
            for v in y - 1..=y + 1 {
                for w in z - 1..=z + 1 {
                    if let Some(nearby) = cells.get(&[u, v, w]) {
                        checks = checks.checked_sub(nearby.len())?;
                        for &j in nearby {
                            if point(p).distance(point(s.points[j])) <= radius {
                                groups.join(i, j);
                            }
                        }
                    }
                }
            }
        }
        cells.entry([x, y, z]).or_default().push(i);
    }
    let mut centers = BTreeMap::new();
    for &i in ids {
        let (sum, n) = centers.entry(groups.root(i)).or_insert((Vec3::ZERO, 0.));
        *sum += point(s.points[i]);
        *n += 1.;
    }
    if centers.len() == ids.len() {
        return None;
    }
    let expected = s.points.len() - ids.len() + centers.len();
    let mut points = s.points.clone();
    for (i, (sum, n)) in centers {
        points[i] = (sum / n).to_array().map(|x| x as f32 as f64);
        // A cluster may not silently absorb a stationary vertex.
        if s.vertex(points[i]).is_some_and(|v| groups.root(v) != i) {
            return None;
        }
    }
    let mut out = Vec::new();
    let mut roles = Vec::new();
    for (&tri, &label) in s.corners.as_chunks::<3>().0.iter().zip(labels) {
        let [a, b, c] = tri.map(|i| groups.root(i));
        if a == b || b == c || c == a {
            continue;
        }
        let merged = [points[a], points[b], points[c]];
        if normal(&merged).dot(normal(&tri.map(|i| s.points[i]))) <= 0. {
            return None;
        }
        out.extend(merged);
        roles.push(label);
    }
    let result = Surface::new(&mut out)?;
    if result.points.len() != expected || (s.is_closed() && !result.is_closed()) {
        return None;
    }
    result.render(&roles)
}

// Propagate orientation through each selected chain/loop, independent of
// the order in which subsequent edges were picked. At a junction there
// is no unique side, so do not guess.
fn orient(edges: &[Edge]) -> Option<Vec<Edge>> {
    let mut adjacent = BTreeMap::<usize, Vec<usize>>::new();
    for &(a, b) in edges {
        adjacent.entry(a).or_default().push(b);
        adjacent.entry(b).or_default().push(a);
    }
    if adjacent.values().any(|neighbours| neighbours.len() > 2) {
        return None;
    }
    let mut result = Vec::new();
    let mut seen = BTreeSet::new();
    for &(a, b) in edges {
        if !seen.insert(edge(a, b)) {
            continue;
        }
        result.push((a, b));
        for (mut prev, mut current, forward) in [(a, b, true), (b, a, false)] {
            while let Some(&next) = adjacent[&current].iter().find(|&&v| v != prev) {
                if !seen.insert(edge(current, next)) {
                    break;
                }
                result.push(if forward {
                    (current, next)
                } else {
                    (next, current)
                });
                (prev, current) = (current, next);
            }
        }
    }
    Some(result)
}

// Walk across internal diagonals to the next perimeter edge. Using
// half-edges also disambiguates patches that share a label at a vertex.
fn rail(
    s: &Surface,
    labels: &[usize],
    mut a: usize,
    mut b: usize,
    at_start: bool,
) -> Option<usize> {
    let label = labels[side(s, a, b)?];
    loop {
        let &i = s.edges.get(&(a, b))?;
        let c = s.corners[i / 3 * 3 + (i + 2) % 3];
        if at_start {
            b = c;
        } else {
            a = c;
        }
        if side(s, a, b).is_none_or(|j| labels[j] != label) {
            return Some(c);
        }
    }
}

fn slide(
    s: &Surface,
    labels: &[usize],
    vertices: &BTreeSet<usize>,
    edges: &[Edge],
    amount: f64,
    input: &mut [V],
) -> Option<Mesh> {
    let mut rails = BTreeMap::<usize, usize>::new();
    if edges.is_empty() {
        // Choose spatially ordered neighbours, independent of triangle order.
        for &(a, b) in s.edges.keys() {
            if !visible(s, labels, a, b) {
                continue;
            }
            for (v, u) in [(a, b), (b, a)] {
                if vertices.contains(&v) && !vertices.contains(&u) {
                    let target = rails.entry(v).or_insert(u);
                    if (amount > 0. && s.points[u] < s.points[*target])
                        || (amount < 0. && s.points[u] > s.points[*target])
                    {
                        *target = u;
                    }
                }
            }
        }
    } else {
        // Follow the previous and next perimeter edges on the selected
        // side. Interior vertices of a loop must agree on the same rail.
        for (x, y) in orient(edges)? {
            let (a, b) = if amount > 0. { (x, y) } else { (y, x) };
            for (v, u) in [
                (a, rail(s, labels, a, b, true)?),
                (b, rail(s, labels, a, b, false)?),
            ] {
                if vertices.contains(&u) || rails.insert(v, u).is_some_and(|prev| prev != u) {
                    return None;
                }
            }
        }
    }
    if rails.len() != vertices.len() {
        return None;
    }
    let mut points = s.points.clone();
    for (v, u) in rails {
        points[v] = point(s.points[v])
            .lerp(point(s.points[u]), amount.abs())
            .to_array()
            .map(|x| x as f32 as f64);
        if s.vertex(points[v]).is_some() {
            return None;
        }
    }
    let mut out: Vec<_> = s.corners.iter().map(|&i| points[i]).collect();
    for (a, b) in input
        .as_chunks::<3>()
        .0
        .iter()
        .zip(out.as_chunks::<3>().0.iter())
    {
        if normal(a).dot(normal(b)) <= 0. {
            return None;
        }
    }
    let result = Surface::new(&mut out)?;
    if result.points.len() != s.points.len() {
        return None;
    }
    let mesh = result.render(labels)?;
    input.copy_from_slice(&out);
    Some(mesh)
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: V = [0., 0., 0.];
    const B: V = [1., 0., 0.];
    const C: V = [1., 1., 0.];
    const D: V = [0., 1., 0.];
    const QUAD: [V; 6] = [A, B, C, A, C, D];
    const MID: V = [0.5, 0., 0.];

    fn geometry(m: &Mesh) -> (Vec<V>, Vec<usize>) {
        (
            m.indices
                .iter()
                .flatten()
                .map(|&i| m.positions[i as usize].map(f64::from))
                .collect(),
            m.faces.iter().map(|&x| x as usize).collect(),
        )
    }
    fn cube() -> Mesh {
        crate::extrude_rectangle(1., 1., 1.).unwrap().into()
    }

    #[test]
    fn subdividing_adjacent_edges_keeps_internal_diagonals_hidden() {
        let mut a = QUAD;
        let m = modify(&mut a, &[1, 1], &[A, B, C, B, [2., 0., 0.]], 39).unwrap();
        assert_eq!((m.indices.len(), m.edges.len()), (6, 8));
        assert!(m.faces.iter().all(|&f| f == m.faces[0]));
        for malformed in [
            vec![A, C, B],
            vec![A, B, B, A, B],
            vec![A, B, [1.5, 0., 0.]],
            vec![A, B, [9., 0., 0.]],
        ] {
            assert!(modify(&mut a, &[1, 1], &malformed, 39).is_none());
        }
    }

    #[test]
    fn dissolving_multiple_cuts_recovers_the_closed_crease() {
        let m = cube();
        let (mut a, labels) = geometry(&m);
        let [x, y] = m.edges[0].map(|i| m.positions[i as usize].map(f64::from));
        let split = modify(&mut a, &labels, &[x, y, [3., 0., 0.]], 39).unwrap();
        assert_eq!((split.indices.len(), split.edges.len()), (18, 15));
        let (mut b, labels) = geometry(&split);
        let cuts = [0.25, 0.5, 0.75].map(|t| point(x).lerp(point(y), t).to_array());
        let restored = modify(&mut b, &labels, &cuts, 35).unwrap();
        assert_eq!((restored.indices.len(), restored.edges.len()), (12, 12));
        assert!(Surface::new(&mut geometry(&restored).0)
            .unwrap()
            .is_closed());
    }

    #[test]
    fn dissolve_faces_or_edge_joins_only_incident_patches() {
        let mut a = QUAD;
        for m in [
            modify(&mut a, &[1, 2], &[A, C], 36),
            modify(&mut a, &[1, 2], &[B, [2., 0., 0.]], 37),
        ] {
            let m = m.unwrap();
            assert_eq!(m.faces[0], m.faces[1]);
            assert_eq!(m.edges.len(), 4);
        }
        assert!(modify(&mut a, &[1, 2], &[A, B], 36).is_none());
        assert!(modify(&mut a, &[1, 2], &[B, [3., 0., 0.]], 37).is_none());
        let p = [0.5, 0.5, 0.];
        let m = modify(
            &mut [A, B, p, B, C, p, C, D, p, D, A, p],
            &[1, 2, 3, 4],
            &[p],
            35,
        )
        .unwrap();
        assert_eq!((m.indices.len(), m.edges.len()), (2, 4));
    }

    #[test]
    fn merge_distance_is_transitive_and_drops_collapsed_triangles() {
        let mut a = [A, MID, D, MID, B, D, B, C, D];
        let m = modify(&mut a, &[1, 1, 1], &[A, B, MID, MID], 38).unwrap();
        assert_eq!(m.indices.len(), 1);
        assert!(m.positions.contains(&MID.map(|x| x as f32)));
        assert!(modify(&mut a, &[1, 1, 1], &[A, B, MID, [0.49, 0., 0.]], 38).is_none());
        assert!(modify(&mut a, &[1, 1, 1], &[A, B, B], 38).is_none());
        let m = cube();
        let (mut a, labels) = geometry(&m);
        let [x, y] = m.edges[0].map(|i| m.positions[i as usize].map(f64::from));
        assert_eq!(
            modify(&mut a, &labels, &[x, y, B], 38)
                .unwrap()
                .indices
                .len(),
            10
        );
    }

    #[test]
    fn slide_follows_authored_rails_and_preserves_corner_order() {
        for (t, to) in [(0.5, [0., 0.5, 0.]), (-0.5, MID)] {
            let mut a = QUAD;
            modify(&mut a, &[1, 1], &[A, [t, 0., 0.]], 40).unwrap();
            assert_eq!(a, [to, B, C, to, C, D]);
        }
        let mut a = QUAD;
        assert!(modify(&mut a, &[1, 1], &[A, B, [-0.5, 0., 0.]], 41).is_none());
        assert!(modify(&mut a, &[1, 1], &[A, B, B], 41).is_none());
        assert_eq!(a, QUAD);
        let (e, f) = ([2., 0., 0.], [2., 1., 0.]);
        let mut strip = [A, B, C, A, C, D, B, e, f, B, f, C];
        modify(&mut strip, &[1, 1, 2, 2], &[A, B, e, B, MID], 41).unwrap();
        assert_eq!(strip[0], [0., 0.5, 0.]);
        assert_eq!(strip[1], [1., 0.5, 0.]);
        assert_eq!(strip[1], strip[6]);
        assert_eq!(strip[7], [2., 0.5, 0.]);
    }

    #[test]
    fn closed_slides_work_on_both_sides_and_dissolve_rebuilds_the_corner() {
        let m = cube();
        let (a, labels) = geometry(&m);
        for &pair in &m.edges {
            let [x, y] = pair.map(|i| m.positions[i as usize].map(f64::from));
            for t in [-0.25, 0.25] {
                let edge = modify(&mut a.clone(), &labels, &[x, y, [t, 0., 0.]], 41).unwrap();
                let vertex = modify(&mut a.clone(), &labels, &[x, [t, 0., 0.]], 40).unwrap();
                assert_eq!((edge.edges.len(), vertex.edges.len()), (12, 12));
            }
            let dissolve = modify(&mut a.clone(), &labels, &[x], 35).unwrap();
            assert_eq!(dissolve.indices.len(), 10);
        }
    }
}
