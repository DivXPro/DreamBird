//! Edit logical faces, not the triangulation used to draw them.
use super::{manifold, point, render, BevelSource, Manifold, Mesh, Trace, Vec3, MAX_TRIANGLES, V};
use std::collections::{BTreeMap, BTreeSet};

mod clip;
pub(super) use clip::{chamfer, Plane};

// Welded triangles are sorted spatially. Labels and selections arrive in
// source order and must undergo the same permutation before traversal.
pub(super) fn sorted<T: Copy>(m: &Manifold, source: &[T]) -> Vec<T> {
    m.original_idx.iter().map(|&i| source[i]).collect()
}

// A face can have several boundary loops. Preserve half-edge order and
// let the caller decide whether holes or disconnected islands are legal.
pub(super) fn boundary<'a, T: Eq>(
    m: &'a Manifold,
    groups: &'a [T],
) -> impl Iterator<Item = usize> + 'a {
    m.hs.iter()
        .enumerate()
        .filter_map(|(i, h)| (groups[i / 3] != groups[h.pair / 3]).then_some(i))
}

// The visitor claims a triangle once and decides whether to expand it.
pub(super) fn flood(m: &Manifold, start: usize, mut claim: impl FnMut(usize) -> bool) {
    let mut stack = vec![start];
    while let Some(i) = stack.pop() {
        if claim(i) {
            stack.extend(m.hs[i * 3..i * 3 + 3].iter().map(|h| h.pair / 3));
        }
    }
}

fn edge(m: &Manifold, a: V, b: V) -> Option<usize> {
    m.hs.iter()
        .position(|h| m.ps[h.tail] == point(a) && m.ps[h.head] == point(b))
}

pub(super) struct Surface<'a> {
    m: &'a Manifold,
    roles: Vec<usize>,
    // Directed half-edges along each patch, excluding triangulation diagonals.
    boundary: BTreeMap<usize, Vec<usize>>,
}

pub(super) fn id(x: f64) -> Option<usize> {
    (x.fract() == 0. && (0.0..=u32::MAX as f64).contains(&x)).then_some(x as usize)
}

pub(super) fn modify(
    m: &Manifold,
    labels: &[usize],
    tool: &[V],
    op: u32,
    trace: &mut Trace,
) -> Option<Mesh> {
    let surface = Surface::new(m, labels);
    match op {
        7 => surface.bevel(tool, trace),
        8 => surface.cut(tool),
        9 => surface.weld(tool),
        10 => surface.bridge(tool),
        _ => None,
    }
}

// Assign a fresh group per new polygon. A flat cut must remain pickable
// even when the underlying manifold considers the two halves coplanar.
#[derive(Default)]
struct Output {
    points: Vec<V>,
    groups: Vec<i32>,
}
impl Output {
    fn polygon(&mut self, p: &[Vec3]) -> Option<()> {
        if p.len() < 3 || self.groups.len() + p.len() - 2 > MAX_TRIANGLES {
            return None;
        }
        let group = self.groups.len() as i32;
        for i in 2..p.len() {
            self.points
                .extend([p[0], p[i - 1], p[i]].map(|v| v.to_array()));
            self.groups.push(group);
        }
        Some(())
    }
    fn finish(mut self) -> Option<Mesh> {
        let mut mesh = manifold(&mut self.points)?;
        for (i, group) in mesh.coplanar.iter_mut().enumerate() {
            *group = self.groups[mesh.original_idx[i]];
        }
        render(mesh)
    }
}

impl<'a> Surface<'a> {
    pub(super) fn new(m: &'a Manifold, labels: &[usize]) -> Self {
        let roles = sorted(m, labels);
        let mut edges = BTreeMap::<_, Vec<_>>::new();
        for i in boundary(m, &roles) {
            edges.entry(roles[i / 3]).or_default().push(i);
        }
        Self {
            m,
            roles,
            boundary: edges,
        }
    }

    // Require one closed convex ring. Refuse holes and nonplanar patches.
    fn ring(&self, start: usize) -> Option<Vec<usize>> {
        let m = self.m;
        let edges = self.boundary.get(&self.roles[start / 3])?;
        if !(3..=256).contains(&edges.len()) {
            return None;
        }
        let mut next = BTreeMap::new();
        for &i in edges {
            if next.insert(m.hs[i].tail, i).is_some() {
                return None;
            }
        }
        let mut ring = Vec::new();
        let mut i = start;
        let n = m.fns[start / 3];
        let origin = m.ps[m.hs[start].tail];
        loop {
            if ring.len() >= edges.len() {
                return None;
            }
            ring.push(i);
            let h = &m.hs[i];
            let j = *next.get(&h.head)?;
            let (a, b, c) = (m.ps[h.tail], m.ps[h.head], m.ps[m.hs[j].head]);
            if (a - origin).dot(n).abs() > 1e-5 || (b - a).cross(c - b).dot(n) <= 1e-12 {
                return None;
            }
            i = j;
            if i == start {
                break;
            }
        }
        (ring.len() == edges.len()).then_some(ring)
    }

    fn polygon(&self, role: usize) -> Option<Vec<Vec3>> {
        let first = *self.boundary.get(&role)?.first()?;
        Some(
            self.ring(first)?
                .iter()
                .map(|&i| self.m.ps[self.m.hs[i].tail])
                .collect(),
        )
    }

    fn keep(&self, out: &mut Output, skip: &BTreeSet<usize>) {
        let mut groups = BTreeMap::new();
        for (i, t) in self.m.hs.as_chunks::<3>().0.iter().enumerate() {
            if skip.contains(&self.roles[i]) {
                continue;
            }
            let group = *groups
                .entry(self.roles[i])
                .or_insert(out.groups.len() as i32);
            out.points
                .extend(t.iter().map(|h| self.m.ps[h.tail].to_array()));
            out.groups.push(group);
        }
    }

    fn cut(&self, tool: &[V]) -> Option<Mesh> {
        let &[a, b, [ratio, _, _]] = tool else {
            return None;
        };
        if !(0.01..=0.99).contains(&ratio) {
            return None;
        }
        let m = self.m;
        let first = edge(m, a, b)?;
        let mut out = Output::default();
        let mut visited = BTreeSet::new();
        let mut i = first;
        loop {
            if !visited.insert(self.roles[i / 3]) {
                return None;
            }
            let [e, f, g, h]: [usize; 4] = self.ring(i)?.try_into().ok()?;
            let [p, q, r, s] = [e, f, g, h].map(|k| m.ps[m.hs[k].tail]);
            let (x, y) = (p.lerp(q, ratio), s.lerp(r, ratio));
            out.polygon(&[p, x, y, s])?;
            out.polygon(&[x, q, r, y])?;
            i = m.hs[g].pair;
            if i == first {
                break;
            }
        }
        self.keep(&mut out, &visited);
        out.finish()
    }

    fn weld(&self, tool: &[V]) -> Option<Mesh> {
        let &[a, b] = tool else { return None };
        let m = self.m;
        let i = edge(m, a, b)?;
        if self.roles[i / 3] == self.roles[m.hs[i].pair / 3] {
            return None;
        }
        let (a, b) = (m.hs[i].tail, m.hs[i].head);
        let mid = (m.ps[a] + m.ps[b]) * 0.5;
        let mut points = Vec::new();
        let mut groups = Vec::new();
        for (j, t) in m.hs.as_chunks::<3>().0.iter().enumerate() {
            if j == i / 3 || j == m.hs[i].pair / 3 {
                continue;
            }
            let [p, q, r] = t.each_ref().map(|h| {
                if h.tail == a || h.tail == b {
                    mid
                } else {
                    m.ps[h.tail]
                }
            });
            if (q - p).cross(r - p).dot(m.fns[j]) <= 1e-12 {
                return None;
            }
            groups.push(self.roles[j]);
            points.extend([p, q, r].map(|v| v.to_array()));
        }
        super::features::render_groups(&mut points, &groups)
    }

    fn bridge(&self, tool: &[V]) -> Option<Mesh> {
        let &[[a, b, _]] = tool else { return None };
        let (a, b) = (id(a)?, id(b)?);
        let p = self.polygon(a)?;
        let mut q = self.polygon(b)?;
        let n = p.len();
        if n != q.len() || p.iter().any(|v| q.contains(v)) {
            return None;
        }
        let normal = self.m.fns[self.boundary[&a][0] / 3];
        if normal.dot(self.m.fns[self.boundary[&b][0] / 3]) > -1. + 1e-7 {
            return None;
        }
        // Match oppositely wound boundaries by their projected corners.
        // Only parallel, aligned caps can form a straight, untwisted tube.
        let delta = normal * (q[0] - p[0]).dot(normal);
        if delta.length() < 0.001 {
            return None;
        }
        q.reverse();
        let offset = q.iter().position(|v| (*v - p[0] - delta).length() < 1e-5)?;
        q.rotate_left(offset);
        if p.iter()
            .zip(&q)
            .any(|(x, y)| (*y - *x - delta).length() >= 1e-5)
        {
            return None;
        }
        let mut out = Output::default();
        let skip = BTreeSet::from([a, b]);
        let mut planes = Vec::new();
        for j in 0..n {
            let k = (j + 1) % n;
            planes.push((p[j], (p[k] - p[j]).cross(normal).normalize()));
            out.polygon(&[p[j], p[k], q[k], q[j]])?;
        }
        // Reject other surfaces crossing the open prism, and coplanar
        // duplicates along its sides (e.g. the two full ends of one box).
        let axis = delta.normalize();
        for (j, t) in self.m.hs.as_chunks::<3>().0.iter().enumerate() {
            if skip.contains(&self.roles[j]) {
                continue;
            }
            let v = t.each_ref().map(|h| self.m.ps[h.tail]);
            if v.iter().all(|x| (*x - p[0]).dot(axis) <= 1e-7)
                || v.iter().all(|x| (*x - q[0]).dot(axis) >= -1e-7)
            {
                continue;
            }
            if !planes.iter().any(|(o, d)| {
                v.iter().all(|x| (*x - *o).dot(*d) >= -1e-7)
                    && v.iter().any(|x| (*x - *o).dot(*d) > 1e-7)
            }) {
                return None;
            }
        }
        self.keep(&mut out, &skip);
        out.finish()
    }

    fn bevel(&self, tool: &[V], trace: &mut Trace) -> Option<Mesh> {
        let (&[width, _, _], anchors) = tool.split_last()?;
        if !(0.001..=10000.).contains(&width)
            || !(4..=128).contains(&anchors.len())
            || !anchors.len().is_multiple_of(2)
        {
            return None;
        }
        self.chamfer(anchors, width, trace)
    }

    pub(super) fn chamfer(&self, anchors: &[V], width: f64, trace: &mut Trace) -> Option<Mesh> {
        self.clip_edges(anchors, trace, |p, u, v| {
            let plane = Plane::setback(p, u, v, width);
            // Keep the original polygon clipping arithmetic. Each subsequent
            // cut uses the translated origin when classifying earlier caps.
            vec![plane.translated()]
        })
    }

    pub(super) fn clip_edges(
        &self,
        anchors: &[V],
        trace: &mut Trace,
        profile: impl Fn(Vec3, Vec3, Vec3) -> Vec<Plane>,
    ) -> Option<Mesh> {
        let m = self.m;
        // Compute all cutting planes on the unmodified mesh. Adjacent
        // bevels then meet at their mutual intersection, independent of pick order.
        let mut edges = BTreeSet::new();
        for &[a, b] in anchors.as_chunks::<2>().0 {
            let i = edge(m, a, b)?;
            if !edges.insert(i.min(m.hs[i].pair)) {
                return None;
            }
        }
        let mut endpoints = BTreeSet::new();
        let mut cuts = Vec::new();
        for i in edges {
            let h = &m.hs[i];
            let (p, u, v) = clip::crease(m, i)?;
            let planes = profile(p, u, v);
            let count = planes.len();
            for (index, plane) in planes.into_iter().enumerate() {
                if !plane.local(m, i) {
                    return None;
                }
                cuts.push((
                    plane,
                    BevelSource::Cut([m.ps[h.tail], m.ps[h.head]], index, count),
                ));
            }
            endpoints.extend([h.tail, h.head]);
        }
        let affected: BTreeSet<_> =
            m.hs.iter()
                .enumerate()
                .filter(|(_, h)| endpoints.contains(&h.tail))
                .map(|(i, _)| self.roles[i / 3])
                .collect();
        let mut polys = affected
            .iter()
            .map(|&role| self.polygon(role))
            .collect::<Option<Vec<_>>>()?;
        let originals = polys.clone();
        let mut sources: Vec<_> = originals.iter().map(|p| BevelSource::Face(p)).collect();
        for (plane, source) in cuts {
            sources.push(source);
            let normal = plane.normal;
            let mut cap = Vec::new();
            for poly in &mut polys {
                plane.clip(poly, &mut cap, None)?;
            }
            if cap.len() < 3 {
                return None;
            }
            let center = cap.iter().copied().sum::<Vec3>() / (cap.len() as f64);
            let u = normal.any_orthonormal_vector();
            let v = normal.cross(u);
            let angle = |p: Vec3| (p - center).dot(v).atan2((p - center).dot(u));
            cap.sort_by(|a, b| angle(*a).total_cmp(&angle(*b)));
            cap.dedup();
            polys.push(cap);
        }
        let mut out = Output::default();
        for (p, source) in polys.into_iter().zip(sources) {
            trace(&p, source);
            out.polygon(&p)?
        }
        self.keep(&mut out, &affected);
        out.finish()
    }
}
