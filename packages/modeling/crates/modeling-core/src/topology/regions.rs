//! Edit logical faces, not the triangulation used to draw them.
use super::{manifold, point, render, Manifold, Mesh, Vec3, MAX_TRIANGLES, V};
use std::collections::{BTreeMap, BTreeSet};

pub(super) struct Surface<'a> {
    m: &'a Manifold,
    roles: Vec<usize>,
    // Directed half-edges along each patch, excluding triangulation diagonals.
    boundary: BTreeMap<usize, Vec<usize>>,
}

pub(super) fn id(x: f64) -> Option<usize> {
    (x.fract() == 0. && (0.0..=u32::MAX as f64).contains(&x)).then_some(x as usize)
}

pub(super) fn modify(m: &Manifold, labels: &[usize], tool: &[V], op: u32) -> Option<Mesh> {
    let surface = Surface::new(m, labels);
    match op {
        7 => surface.bevel(tool),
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
        let roles: Vec<_> = m.original_idx.iter().map(|&i| labels[i]).collect();
        let mut boundary = BTreeMap::<_, Vec<_>>::new();
        for (i, h) in m.hs.iter().enumerate() {
            if roles[i / 3] != roles[h.pair / 3] {
                boundary.entry(roles[i / 3]).or_default().push(i);
            }
        }
        Self { m, roles, boundary }
    }

    fn edge(&self, a: V, b: V) -> Option<usize> {
        let m = self.m;
        m.hs.iter()
            .position(|h| m.ps[h.tail] == point(a) && m.ps[h.head] == point(b))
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
        let first = self.edge(a, b)?;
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
        let i = self.edge(a, b)?;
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

    fn bevel(&self, tool: &[V]) -> Option<Mesh> {
        let (&[width, _, _], anchors) = tool.split_last()?;
        if !(0.001..=10000.).contains(&width)
            || !(4..=128).contains(&anchors.len())
            || !anchors.len().is_multiple_of(2)
        {
            return None;
        }
        self.chamfer(anchors, width)
    }

    pub(super) fn chamfer(&self, anchors: &[V], width: f64) -> Option<Mesh> {
        self.clip_edges(anchors, |p, u, v| {
            let normal = (u + v).normalize();
            let origin = p - normal * (width * normal.cross(u).length());
            vec![(origin, normal)]
        })
    }

    pub(super) fn clip_edges(
        &self,
        anchors: &[V],
        profile: impl Fn(Vec3, Vec3, Vec3) -> Vec<(Vec3, Vec3)>,
    ) -> Option<Mesh> {
        let m = self.m;
        // Compute all cutting planes on the unmodified mesh. Adjacent
        // bevels then meet at their mutual intersection, independent of pick order.
        let mut edges = BTreeSet::new();
        for &[a, b] in anchors.as_chunks::<2>().0 {
            let i = self.edge(a, b)?;
            if !edges.insert(i.min(m.hs[i].pair)) {
                return None;
            }
        }
        let mut endpoints = BTreeSet::new();
        let mut cuts = Vec::new();
        for i in edges {
            let h = &m.hs[i];
            let (u, v) = (m.fns[i / 3], m.fns[h.pair / 3]);
            if u.dot(v).abs() > 1. - 1e-8 {
                return None;
            }
            for (origin, normal) in profile(m.ps[h.tail], u, v) {
                // A safe local cut removes only this edge's two vertices.
                if m.ps
                    .iter()
                    .enumerate()
                    .any(|(j, x)| j != h.tail && j != h.head && (*x - origin).dot(normal) >= -1e-7)
                {
                    return None;
                }
                cuts.push((origin, normal));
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
        for (origin, normal) in cuts {
            let mut cap = Vec::new();
            for poly in &mut polys {
                // Most polygons are untouched, especially with many arc segments.
                if poly.iter().all(|&p| (p - origin).dot(normal) < -1e-9) {
                    continue;
                }
                let mut clipped = Vec::new();
                for j in 0..poly.len() {
                    let (a, b) = (poly[j], poly[(j + 1) % poly.len()]);
                    let (da, db) = ((a - origin).dot(normal), (b - origin).dot(normal));
                    if da <= 1e-9 {
                        clipped.push(a)
                    }
                    if da.abs() <= 1e-9 {
                        cap.push(a)
                    }
                    if (da > 1e-9 && db < -1e-9) || (db > 1e-9 && da < -1e-9) {
                        // Always interpolate from inside to outside.
                        let x = if da < 0. {
                            a.lerp(b, da / (da - db))
                        } else {
                            b.lerp(a, db / (db - da))
                        };
                        cap.push(x);
                        clipped.push(x);
                    }
                }
                if clipped.len() < 3 {
                    return None;
                }
                *poly = clipped;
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
        for p in polys {
            out.polygon(&p)?
        }
        self.keep(&mut out, &affected);
        out.finish()
    }
}
