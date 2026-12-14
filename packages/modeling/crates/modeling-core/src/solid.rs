//! Boundary-only extrusion. Work in an oriented 2D plane and split render
//! vertices at sharp edges. No internal faces or triangulation diagonals.
use crate::BoxMesh;

pub type Point = [f64; 2];
pub const LIMIT: usize = 4096;
pub(crate) const GAP: f64 = 0.001;

#[derive(Default, Debug)]
pub struct Mesh {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uv: Vec<[f32; 2]>,
    pub indices: Vec<[u32; 3]>,
    pub faces: Vec<u32>,
    pub edges: Vec<[u32; 2]>,
}
impl From<BoxMesh> for Mesh {
    fn from(b: BoxMesh) -> Self {
        Self {
            positions: b.positions.into(),
            normals: b.normals.into(),
            uv: b.uv.into(),
            indices: b.indices.into(),
            faces: b.triangle_to_face.into(),
            edges: b.edges.into(),
        }
    }
}

fn cross(a: Point, b: Point, c: Point) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

fn intersects(a: Point, b: Point, c: Point, d: Point) -> bool {
    (0..2).all(|i| a[i].min(b[i]) <= c[i].max(d[i]) && c[i].min(d[i]) <= a[i].max(b[i]))
        && cross(a, b, c) * cross(a, b, d) <= 0.
        && cross(c, d, a) * cross(c, d, b) <= 0.
}

#[derive(Debug, PartialEq)]
pub enum ProfileError {
    Degenerate,
    Crossing(usize, usize),
}

// Triangulate in the same coordinates that will reach the GPU. Reject folds,
// duplicate points and touching non-adjacent edges before clipping any ears.
pub(crate) fn triangulate(p: &[Point]) -> Result<(Vec<[usize; 3]>, bool), ProfileError> {
    let n = p.len();
    let mut twice_area = 0.;
    for i in 0..n {
        let (a, b, c) = (p[i], p[(i + 1) % n], p[(i + 2) % n]);
        if (b[0] - a[0]).hypot(b[1] - a[1]) < GAP * 0.9999 {
            return Err(ProfileError::Degenerate);
        }
        if cross(a, b, c) == 0.
            && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) <= 0.
        {
            return Err(ProfileError::Degenerate);
        }
        twice_area += cross(p[0], a, b);
        for j in i + 2..n {
            if (j + 1) % n != i && intersects(a, b, p[j], p[(j + 1) % n]) {
                return Err(ProfileError::Crossing(i, j));
            }
        }
    }
    if twice_area.abs() < 1e-9 {
        return Err(ProfileError::Degenerate);
    }
    let mut ring: Vec<usize> = (0..n).collect();
    if twice_area < 0. {
        ring.reverse()
    }
    let mut tris = Vec::with_capacity(n - 2);
    let mut cursor = 0;
    let mut skipped = 0;
    while ring.len() >= 3 {
        let len = ring.len();
        let i = cursor % len;
        let [a, b, c] = [ring[(i + len - 1) % len], ring[i], ring[(i + 1) % len]];
        if cross(p[a], p[b], p[c]) > 1e-12
            && !ring.iter().any(|&j| {
                j != a
                    && j != b
                    && j != c
                    && cross(p[a], p[b], p[j]) >= 0.
                    && cross(p[b], p[c], p[j]) >= 0.
                    && cross(p[c], p[a], p[j]) >= 0.
            })
        {
            tris.push([a, b, c]);
            ring.remove(i);
            skipped = 0;
            cursor = i;
        } else {
            cursor += 1;
            skipped += 1;
            if skipped >= len {
                return Err(ProfileError::Degenerate);
            }
        }
    }
    Ok((tris, twice_area > 0.))
}

#[derive(Clone, Copy)]
pub(crate) enum Plane {
    Floor,
    Wall,
}
impl Plane {
    fn world(self, [u, v]: Point, w: f64) -> [f32; 3] {
        match self {
            Self::Floor => [u, w, -v],
            Self::Wall => [u, v, w],
        }
        .map(|x| x as f32)
    }
}
pub(crate) struct Prism {
    pub(crate) plane: Plane,
    pub(crate) low: f64,
    pub(crate) high: f64,
    pub(crate) mesh: Mesh,
}
impl Prism {
    fn caps(&mut self, points: &[Point], tris: &[[usize; 3]]) {
        for top in [true, false] {
            let start = self.mesh.positions.len() as u32;
            let face = match self.plane {
                Plane::Floor => 4,
                Plane::Wall => 0,
            } + u32::from(!top);
            let normal = self.plane.world([0., 0.], if top { 1. } else { -1. });
            for &p in points {
                self.mesh
                    .positions
                    .push(self.plane.world(p, if top { self.high } else { self.low }));
                self.mesh.normals.push(normal);
                self.mesh.uv.push(p.map(|c| c as f32));
            }
            for &[a, b, c] in tris {
                let tri = if top { [a, b, c] } else { [c, b, a] };
                self.mesh.indices.push(tri.map(|i| start + i as u32));
                self.mesh.faces.push(face);
            }
        }
    }
    // a -> b has material to its left. Only emit thickness edges at corners.
    pub(crate) fn side(&mut self, a: Point, b: Point, role: u32, corner: bool) {
        let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
        let len = dx.hypot(dy);
        let normal = self.plane.world([dy / len, -dx / len], 0.);
        let i = self.mesh.positions.len() as u32;
        for (p, w) in [(a, self.low), (b, self.low), (b, self.high), (a, self.high)] {
            self.mesh.positions.push(self.plane.world(p, w));
            self.mesh.normals.push(normal);
            self.mesh
                .uv
                .push([if p == a { 0. } else { len as f32 }, (w - self.low) as f32]);
        }
        self.mesh
            .indices
            .extend([[i, i + 1, i + 2], [i, i + 2, i + 3]]);
        self.mesh.faces.extend([role, role]);
        self.mesh.edges.extend([[i, i + 1], [i + 2, i + 3]]);
        if corner {
            self.mesh.edges.push([i, i + 3]);
        }
    }
}

pub fn extrude_profile(points: &[Point], height: f64) -> Result<Mesh, ProfileError> {
    let n = points.len();
    if !(3..=LIMIT).contains(&n)
        || !(GAP..=10000.).contains(&height)
        || !points.iter().flatten().all(|v| v.abs() <= 10000.)
    {
        return Err(ProfileError::Degenerate);
    }
    let p: Vec<_> = points
        .iter()
        .map(|&[x, z]| [x as f32 as f64, -z as f32 as f64])
        .collect();
    let (tris, forward) = triangulate(&p)?;
    let mut prism = Prism {
        plane: Plane::Floor,
        low: 0.,
        high: height,
        mesh: Mesh::default(),
    };
    prism.caps(&p, &tris);
    for i in 0..n {
        let j = (i + 1) % n;
        let (a, b) = if forward { (i, j) } else { (j, i) };
        let prev = if forward {
            (i + n - 1) % n
        } else {
            (j + 1) % n
        };
        prism.side(p[a], p[b], 512 + i as u32, cross(p[prev], p[a], p[b]) != 0.);
    }
    Ok(prism.mesh)
}

pub const MAX_OPENINGS: usize = 64;
pub type Cut = [f64; 4];

pub(crate) fn cut_bounds([w, h, d]: [f64; 3], cuts: &[Cut]) -> Option<Vec<[f64; 4]>> {
    if cuts.len() > MAX_OPENINGS || ![w, h, d].iter().all(|v| (GAP..=10000.).contains(v)) {
        return None;
    }
    let mut bounds: Vec<[f64; 4]> = Vec::new();
    for &[width, height, cx, bottom] in cuts {
        if ![width, height].iter().all(|v| (GAP..=10000.).contains(v))
            || !cx.is_finite()
            || !bottom.is_finite()
        {
            return None;
        }
        let (l, r, t) = (cx - width / 2., cx + width / 2., bottom + height);
        if l < -w / 2. + GAP || r > w / 2. - GAP || t > h - GAP || (bottom != 0. && bottom < GAP) {
            return None;
        }
        if bounds
            .iter()
            .any(|&[a, b, c, e]| r + GAP > a && b + GAP > l && t + GAP > c && e + GAP > bottom)
        {
            return None;
        }
        bounds.push([l, r, bottom, t]);
    }
    Some(bounds)
}

/// Subtract disjoint through-openings in the XY plane.
pub fn wall([w, h, d]: [f64; 3], cuts: &[Cut]) -> Option<Mesh> {
    if cuts.is_empty() {
        return None;
    }
    let mut bounds = cut_bounds([w, h, d], cuts)?;
    // Distinct, unrelated boundaries may round to the same GPU coordinate.
    let round = |v: f64| v as f32 as f64;
    let mut xs = vec![round(-w / 2.), round(w / 2.)];
    let h = round(h);
    for bound in &mut bounds {
        *bound = bound.map(round);
        let [l, r, b, t] = *bound;
        if l <= xs[0] || r >= xs[1] || l >= r || b >= t || t >= h {
            return None;
        }
        xs.extend([l, r]);
    }
    xs.sort_unstable_by(f64::total_cmp);
    xs.dedup();
    let mut solid = Prism {
        plane: Plane::Wall,
        low: -d / 2.,
        high: d / 2.,
        mesh: Mesh::default(),
    };
    let xmin = xs[0];
    let xmax = xs[xs.len() - 1];
    solid.side([xmin, h], [xmin, 0.], 3, true);
    solid.side([xmax, 0.], [xmax, h], 2, true);
    for (i, &[l, r, b, t]) in bounds.iter().enumerate() {
        let role = 6 + 4 * i as u32;
        solid.side([l, b], [l, t], role, true);
        solid.side([r, t], [r, b], role + 1, true);
    }
    // Each strip crosses a fixed set of openings. Only split horizontal
    // boundaries at strip endpoints. Vertical jambs remain a single quad.
    for pair in xs.windows(2) {
        let (x0, x1) = (pair[0], pair[1]);
        let mut active: Vec<_> = bounds
            .iter()
            .copied()
            .enumerate()
            .filter(|(_, [l, r, _, _])| x0 >= *l && x1 <= *r)
            .collect();
        active.sort_unstable_by(|a, b| a.1[2].total_cmp(&b.1[2]));
        if active.first().is_none_or(|(_, c)| c[2] > 0.) {
            let jamb = bounds.iter().any(|&[_, r, b, _]| b == 0. && r == x0);
            solid.side([x0, 0.], [x1, 0.], 5, x0 == xmin || jamb);
        }
        solid.side([x1, h], [x0, h], 4, x1 == xmax);
        let mut base = 0.;
        for (i, [l, r, b, t]) in active {
            if b > base {
                wall_caps(&mut solid, [x0, x1, base, b], &bounds);
            }
            let role = 6 + 4 * i as u32;
            solid.side([x0, t], [x1, t], role + 2, x0 == l);
            if b > 0. {
                solid.side([x1, b], [x0, b], role + 3, x1 == r);
            }
            base = t;
        }
        wall_caps(&mut solid, [x0, x1, base, h], &bounds);
    }
    Some(solid.mesh)
}

// Split a vertical seam only at corners touching that seam. Walk both
// chains bottom-up to avoid T-junctions and zero-area triangles without
// propagating every sill and lintel across the entire wall.
pub(crate) fn wall_caps(solid: &mut Prism, [x0, x1, b, t]: [f64; 4], bounds: &[[f64; 4]]) {
    let mut p = Vec::new();
    for x in [x0, x1] {
        p.push([x, b]);
        for &[l, r, low, high] in bounds {
            if l == x || r == x {
                for y in [low, high] {
                    if y > b && y < t {
                        p.push([x, y]);
                    }
                }
            }
        }
        p.push([x, t]);
    }
    let mid = p.partition_point(|v| v[0] == x0);
    p[..mid].sort_unstable_by(|a, b| a[1].total_cmp(&b[1]));
    p[mid..].sort_unstable_by(|a, b| a[1].total_cmp(&b[1]));
    let (mut left, mut right) = (0, mid);
    let mut tris = Vec::with_capacity(p.len() - 2);
    while left + 1 < mid || right + 1 < p.len() {
        if right + 1 == p.len() || (left + 1 < mid && p[left + 1][1] <= p[right + 1][1]) {
            tris.push([left, right, left + 1]);
            left += 1;
        } else {
            tris.push([left, right, right + 1]);
            right += 1;
        }
    }
    solid.caps(&p, &tris);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn concave_and_collinear() {
        let mut p = [
            [0., 0.],
            [1., 0.],
            [2., 0.],
            [2., 1.],
            [1., 1.],
            [1., 2.],
            [0., 2.],
        ];
        for _ in 0..2 {
            let m = extrude_profile(&p, 3.).unwrap();
            assert_eq!(m.indices.len(), 24);
            assert_eq!(m.faces.len(), 24);
            p.reverse()
        }
    }
    #[test]
    fn invalid() {
        for p in [
            [[0., 0.], [2., 2.], [0., 2.], [2., 0.]],
            [[0., 0.], [1., 0.], [0., 0.], [2., 1.]],
            [[0., 0.], [1., 0.], [2., 0.], [3., 0.]],
            [[0., 0.], [1., 0.], [f64::NAN, 1.], [0., 1.]],
        ] {
            assert!(extrude_profile(&p, 1.).is_err())
        }
        for cut in [
            [4., 2., 0., 0.],
            [1., 2., 1.5, 0.],
            [1., 2., 0., 1.],
            [1., 1., 0., -0.1],
        ] {
            assert!(wall([4., 3., 0.25], &[cut]).is_none())
        }
        assert!(extrude_profile(&vec![[0., 0.]; LIMIT + 1], 1.).is_err())
    }
    #[test]
    fn sharp_tips_and_submillimeter_edges_at_render_precision() {
        for mut p in [
            [[0., 0.], [1., 0.], [1., 0.0001], [0., 1.]],
            [[9999., 0.], [9999.00001, 0.], [9999., 1.], [9998., 1.]],
        ] {
            for _ in 0..2 {
                assert!(matches!(
                    extrude_profile(&p, 1.),
                    Err(ProfileError::Degenerate)
                ));
                p.reverse();
            }
        }
        let mut tip = [[0., 0.], [20., 0.], [0., 0.01]];
        for _ in 0..2 {
            assert_eq!(extrude_profile(&tip, 1.).unwrap().indices.len(), 8);
            tip.reverse();
        }
    }
    #[test]
    fn multiple_openings() {
        let size = [6., 3., 0.2];
        let door = [1., 2., 0., 0.];
        for other in [
            door,
            [1., 1., 1., 0.2],
            [1., 1., 1.0005, 0.2],
            [1., 0.2, 0., 2.],
        ] {
            assert!(wall(size, &[door, other]).is_none());
        }
        let m = wall(size, &[door, [1., 1., -1.5, 0.6], [1., 0.5, 0., 2.25]]).unwrap();
        assert!(m.faces.contains(&17));
        assert!(wall(size, &[door; MAX_OPENINGS + 1]).is_none());
        let row: Vec<_> = (0..MAX_OPENINGS)
            .map(|i| [0.1, 0.5, i as f64 * 0.15 - 4.8, 0.])
            .collect();
        assert!(wall([12., 3., 0.25], &row).is_some());
    }
    #[test]
    fn full_budget() {
        let p: Vec<_> = (0..LIMIT)
            .map(|i| {
                let a = (i as f64) * std::f64::consts::TAU / LIMIT as f64;
                [a.cos(), a.sin()]
            })
            .collect();
        assert_eq!(
            extrude_profile(&p, 1.).unwrap().indices.len(),
            4 * LIMIT - 4
        );
    }
}
