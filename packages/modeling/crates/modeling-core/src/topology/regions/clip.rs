//! Supporting planes for straight and circular edge profiles.
use super::{edge, Manifold, Mesh, Vec3, V};
use crate::topology::{features::render_groups, BevelSource, Trace};

pub(in crate::topology) struct Plane {
    origin: Vec3,
    pub(super) normal: Vec3,
    offset: f64,
}

impl Plane {
    pub(in crate::topology) fn new(origin: Vec3, normal: Vec3) -> Self {
        Self {
            origin,
            normal,
            offset: 0.,
        }
    }

    pub(super) fn setback(p: Vec3, u: Vec3, v: Vec3, width: f64) -> Self {
        let normal = (u + v).normalize();
        Self {
            origin: p,
            normal,
            offset: width * normal.cross(u).length(),
        }
    }

    pub(super) fn translated(self) -> Self {
        Self::new(self.origin - self.normal * self.offset, self.normal)
    }

    fn distance(&self, p: Vec3) -> f64 {
        (p - self.origin).dot(self.normal) + self.offset
    }

    // The cut must be local even if another shell lies on the same plane.
    pub(super) fn local(&self, m: &Manifold, i: usize) -> bool {
        let h = &m.hs[i];
        m.ps.iter()
            .enumerate()
            .all(|(j, &x)| j == h.tail || j == h.head || self.distance(x) < -1e-7)
    }

    // Keep the negative half-space. Adjacent polygons must interpolate in
    // identical order. Source triangles have welded vertex IDs, while new
    // polygon edges run from inside to outside for this calculation.
    pub(super) fn clip(
        &self,
        poly: &mut Vec<Vec3>,
        cap: &mut Vec<Vec3>,
        ids: Option<[usize; 3]>,
    ) -> Option<()> {
        let eps = if ids.is_some() { 0. } else { 1e-9 };
        if poly.iter().all(|&p| self.distance(p) < -eps) {
            return Some(());
        }
        let mut clipped = Vec::with_capacity(poly.len() + 1);
        for i in 0..poly.len() {
            let j = (i + 1) % poly.len();
            let (a, b) = (poly[i], poly[j]);
            let (da, db) = (self.distance(a), self.distance(b));
            if da <= eps {
                clipped.push(a)
            }
            if da.abs() <= eps {
                cap.push(a)
            }
            if (da > eps && db < -eps) || (db > eps && da < -eps) {
                let hit = if ids.map_or(da < 0., |keys| keys[i] < keys[j]) {
                    a.lerp(b, da / (da - db))
                } else {
                    b.lerp(a, db / (db - da))
                };
                cap.push(hit);
                clipped.push(hit);
            }
        }
        if clipped.len() < 3 {
            return None;
        }
        *poly = clipped;
        Some(())
    }
}

pub(super) fn crease(m: &Manifold, i: usize) -> Option<(Vec3, Vec3, Vec3)> {
    let h = &m.hs[i];
    let (u, v) = (m.fns[i / 3], m.fns[h.pair / 3]);
    (u.dot(v).abs() <= 1. - 1e-8).then_some((m.ps[h.tail], u, v))
}

// Single-edge edits preserve the source triangulation, including seams
// and concave patches that cannot be represented by a convex polygon fan.
pub(in crate::topology) fn chamfer(
    m: &Manifold,
    labels: &[usize],
    tool: &[V],
    trace: &mut Trace,
) -> Option<Mesh> {
    let &[a, b, [width, _, _]] = tool else {
        return None;
    };
    if !(0.001..=10000.).contains(&width) {
        return None;
    }
    let i = edge(m, a, b)?;
    let (p, u, v) = crease(m, i)?;
    let plane = Plane::setback(p, u, v, width);
    if !plane.local(m, i) {
        return None;
    }
    let mut out = Vec::new();
    let mut cuts = Vec::new();
    let mut groups = Vec::new();
    let mut poly = Vec::with_capacity(4);
    let mut hits = Vec::with_capacity(2);
    for (j, t) in m.hs.as_chunks::<3>().0.iter().enumerate() {
        let ids = t.each_ref().map(|h| h.tail);
        poly.clear();
        hits.clear();
        let original = ids.map(|k| m.ps[k]);
        poly.extend(original);
        plane.clip(&mut poly, &mut hits, Some(ids))?;
        if let &[x, y] = hits.as_slice() {
            trace(&hits, BevelSource::Face(&original));
            // Enter then exit, so the cap winds against the retained triangle.
            cuts.push(if plane.distance(m.ps[ids[0]]) < 0. {
                (y, x)
            } else {
                (x, y)
            });
        }
        for k in 2..poly.len() {
            groups.push(labels[m.original_idx[j]]);
            out.extend([poly[0], poly[k - 1], poly[k]].map(|p| p.to_array()));
        }
    }
    if cuts.len() < 3 {
        return None;
    }
    let center = cuts.iter().map(|c| c.0).sum::<Vec3>() / (cuts.len() as f64);
    let edge = [m.ps[m.hs[i].tail], m.ps[m.hs[i].head]];
    let mut cap = vec![center];
    for (x, y) in cuts {
        cap.push(x);
        if (x - center).cross(y - center).dot(plane.normal) <= 0. {
            return None;
        }
        out.extend([center, x, y].map(|p| p.to_array()));
    }
    trace(&cap, BevelSource::Cut(edge, 0, 1));
    render_groups(&mut out, &groups)
}
