//! Boundary-only extrusion. Work in an oriented 2D plane and split render
//! vertices at sharp edges. No internal faces or triangulation diagonals.
use crate::BoxMesh;

pub type Point = [f64; 2];
pub const LIMIT: usize = 4096;
const GAP: f64 = 0.001;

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
fn triangulate(p: &[Point]) -> Result<(Vec<[usize; 3]>, bool), ProfileError> {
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
enum Plane {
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
struct Prism {
    plane: Plane,
    low: f64,
    high: f64,
    mesh: Mesh,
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
    fn side(&mut self, a: Point, b: Point, role: u32, corner: bool) {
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
        prism.side(p[a], p[b], 16 + i as u32, cross(p[prev], p[a], p[b]) != 0.);
    }
    Ok(prism.mesh)
}

/// One rectangular through-cut on the XY plane. Split both caps at the same
/// coordinates, emit only exposed sides. A sill of zero opens the lower ring.
pub fn opening([w, h, d]: [f64; 3], [width, height, cx, sill]: [f64; 4]) -> Option<Mesh> {
    if ![w, h, d, width, height]
        .iter()
        .all(|v| (GAP..=10000.).contains(v))
        || !cx.is_finite()
        || !sill.is_finite()
    {
        return None;
    }
    let (l, r, t) = (cx - width / 2., cx + width / 2., sill + height);
    if l < -w / 2. + GAP || r > w / 2. - GAP || t > h - GAP || (sill != 0. && sill < GAP) {
        return None;
    }
    let xs = [-w / 2., l, r, w / 2.];
    let ys = if sill == 0. {
        vec![0., t, h]
    } else {
        vec![0., sill, t, h]
    };
    if xs
        .windows(2)
        .chain(ys.windows(2))
        .any(|s| s[0] as f32 >= s[1] as f32)
    {
        return None;
    }
    let mut solid = Prism {
        plane: Plane::Wall,
        low: -d / 2.,
        high: d / 2.,
        mesh: Mesh::default(),
    };
    for (i, x) in xs.windows(2).enumerate() {
        for y in ys.windows(2) {
            if i == 1 && y[0] == sill {
                continue;
            }
            let [a, b, c, e] = [[x[0], y[0]], [x[1], y[0]], [x[1], y[1]], [x[0], y[1]]];
            solid.caps(&[a, b, c, e], &[[0, 1, 2], [0, 2, 3]]);
            if y[0] == 0. {
                solid.side(a, b, 5, i == 0 || (i == 2 && sill == 0.))
            }
            if y[1] == h {
                solid.side(c, e, 4, i == 2)
            }
            if i == 0 {
                solid.side(e, a, 3, y[1] == h)
            }
            if i == 2 {
                solid.side(b, c, 2, y[0] == 0.)
            }
            if i == 0 && y[0] == sill {
                solid.side(b, c, 6, true)
            }
            if i == 2 && y[0] == sill {
                solid.side(e, a, 7, true)
            }
            if i == 1 && y[0] == t {
                solid.side(a, b, 8, true)
            }
            if i == 1 && y[1] == sill {
                solid.side(c, e, 9, true)
            }
        }
    }
    Some(solid.mesh)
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
            assert!(opening([4., 3., 0.25], cut).is_none())
        }
        assert!(extrude_profile(&vec![[0., 0.]; LIMIT + 1], 1.).is_err())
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
