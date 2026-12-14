//! Flat chamfers. Keep the six box faces and cut reveals addressable after
//! a rebuild. An outer chamfer never reduces the clear width of an opening.
use super::solid::{
    cut_bounds, extrude_profile, wall_caps, Cut, Mesh, Plane, Point, Prism, ProfileError, GAP,
    LIMIT,
};
use std::collections::BTreeMap;
pub const BEVEL: u32 = 8192;
type V = [f64; 3];

fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn unit(a: V) -> V {
    let length = dot(a, a).sqrt();
    a.map(|v| v / length)
}

// The perimeter patches are convex, with no intermediate collinear points.
fn patch(mesh: &mut Mesh, p: &[V], outward: V, role: u32) {
    let start = mesh.positions.len() as u32;
    let n = unit(outward);
    let u = unit(sub(p[1], p[0]));
    let v = cross(n, u);
    for &q in p {
        mesh.positions.push(q.map(|x| x as f32));
        mesh.normals.push(n.map(|x| x as f32));
        let a = sub(q, p[0]);
        mesh.uv.push([dot(a, u) as f32, dot(a, v) as f32]);
    }
    let forward = dot(sub(p[2], p[0]), v) > 0.;
    for i in 1..p.len() as u32 - 1 {
        let j = start + i;
        mesh.indices.push(if forward {
            [start, j, j + 1]
        } else {
            [start, j + 1, j]
        });
        mesh.faces.push(role);
    }
}

// Weld by rendered position only for crease extraction. Keep UV seams and
// hard normals in the render mesh. Reject any unpaired or inverted half-edge.
fn creases(mesh: &mut Mesh) -> Option<()> {
    let mut edges = BTreeMap::new();
    mesh.edges.clear();
    for (tri, &face) in mesh.indices.iter().zip(&mesh.faces) {
        for i in 0..3 {
            let (a, b) = (tri[i], tri[(i + 1) % 3]);
            let key =
                |k: u32| mesh.positions[k as usize].map(|v| if v == 0. { 0 } else { v.to_bits() });
            let (x, y) = (key(a), key(b));
            if x == y {
                return None;
            }
            if let Some(other) = edges.remove(&(y, x)) {
                if face != other {
                    mesh.edges.push([a, b]);
                }
            } else if edges.insert((x, y), face).is_some() {
                return None;
            }
        }
    }
    edges.is_empty().then_some(())
}

pub fn beveled_box([w, h, d]: V, cuts: &[Cut], b: f64) -> Option<Mesh> {
    if !(GAP..=10000.).contains(&b)
        || ![w, h, d]
            .iter()
            .all(|n| (2. * b + GAP..=10000.).contains(n))
    {
        return None;
    }
    let mut bounds = cut_bounds([w, h, d], cuts)?;
    let (x, z) = (w / 2., d / 2.);
    let (u, v, k) = (x - b, h - b, z - b);
    let mut solid = Prism {
        plane: Plane::Wall,
        low: -z,
        high: z,
        mesh: Mesh::default(),
    };
    let mut xs = vec![-u, u];
    for bound in &mut bounds {
        *bound = bound.map(|x| x as f32 as f64);
        let [l, r, sill, t] = *bound;
        if l < -u + GAP
            || r > u - GAP
            || t > v - GAP
            || (sill != 0. && sill < b + GAP)
            || t < b + GAP
        {
            return None;
        }
        xs.extend([l, r]);
    }
    xs.sort_unstable_by(f64::total_cmp);
    xs.dedup();
    // Left/right outer planes, their four long chamfers, four transverse
    // chamfers, and the eight triangular corner closures.
    for (i, s) in [-1., 1.].into_iter().enumerate() {
        let (a, c) = (x * s, u * s);
        let m = &mut solid.mesh;
        patch(
            m,
            &[[a, b, -k], [a, b, k], [a, v, k], [a, v, -k]],
            [s, 0., 0.],
            3 - i as u32,
        );
        for (j, t) in [-1., 1.].into_iter().enumerate() {
            let role = BEVEL + (i * 2 + j) as u32;
            patch(
                m,
                &[[a, b, k * t], [a, v, k * t], [c, v, z * t], [c, b, z * t]],
                [s, 0., t],
                role,
            );
            let (inner, outer) = if t < 0. { (b, 0.) } else { (v, h) };
            patch(
                m,
                &[[a, inner, -k], [a, inner, k], [c, outer, k], [c, outer, -k]],
                [s, t, 0.],
                role + 4,
            );
            for (q, f) in [-1., 1.].into_iter().enumerate() {
                patch(
                    m,
                    &[[a, inner, k * f], [c, outer, k * f], [c, inner, z * f]],
                    [s, t, f],
                    BEVEL + 12 + (i * 4 + j * 2 + q) as u32,
                );
            }
        }
    }
    for (i, &[l, r, sill, top]) in bounds.iter().enumerate() {
        let role = 6 + 4 * i as u32;
        if sill == 0. {
            for (a, n, id) in [(l, 1., role), (r, -1., role + 1)] {
                patch(
                    &mut solid.mesh,
                    &[
                        [a, top, -z],
                        [a, b, -z],
                        [a, 0., -k],
                        [a, 0., k],
                        [a, b, z],
                        [a, top, z],
                    ],
                    [n, 0., 0.],
                    id,
                );
            }
        } else {
            solid.side([l, sill], [l, top], role, true);
            solid.side([r, top], [r, sill], role + 1, true);
        }
    }
    for pair in xs.windows(2) {
        let (l, r) = (pair[0], pair[1]);
        let mut active: Vec<_> = bounds
            .iter()
            .copied()
            .enumerate()
            .filter(|(_, a)| a[0] <= l && a[1] >= r)
            .collect();
        active.sort_unstable_by(|a, b| a.1[2].total_cmp(&b.1[2]));
        for (y, inner, n, id) in [(h, v, 1., 4), (0., b, -1., 5)] {
            if y == 0. && active.first().is_some_and(|a| a.1[2] == 0.) {
                continue;
            }
            let m = &mut solid.mesh;
            patch(
                m,
                &[[l, y, -k], [r, y, -k], [r, y, k], [l, y, k]],
                [0., n, 0.],
                id,
            );
            for (i, f) in [-1., 1.].into_iter().enumerate() {
                patch(
                    m,
                    &[
                        [l, y, k * f],
                        [r, y, k * f],
                        [r, inner, z * f],
                        [l, inner, z * f],
                    ],
                    [0., n, f],
                    BEVEL + 8 + (id - 4) * 2 + i as u32,
                );
            }
        }
        let mut base = b;
        for (i, [_, _, sill, t]) in active {
            let role = 6 + 4 * i as u32;
            if sill > 0. {
                wall_caps(&mut solid, [l, r, base, sill], &bounds);
                solid.side([r, sill], [l, sill], role + 3, false);
            }
            solid.side([l, t], [r, t], role + 2, false);
            base = t;
        }
        wall_caps(&mut solid, [l, r, base, v], &bounds);
    }
    creases(&mut solid.mesh)?;
    Some(solid.mesh)
}

pub fn beveled_profile(points: &[Point], height: f64, width: f64) -> Result<Mesh, ProfileError> {
    extrude_profile(points, height)?;
    if !(GAP..=10000.).contains(&width) {
        return Err(ProfileError::Degenerate);
    }
    let mut ring = Vec::new();
    let mut roles = Vec::new();
    let n = points.len();
    for (i, &p) in points.iter().enumerate() {
        let a = points[(i + n - 1) % n];
        let c = points[(i + 1) % n];
        if (a[0] - p[0]) * (c[1] - p[1]) == (a[1] - p[1]) * (c[0] - p[0]) {
            ring.push(p);
        } else {
            for other in [a, c] {
                let (dx, dz) = (other[0] - p[0], other[1] - p[1]);
                let len = dx.hypot(dz);
                if len < 2. * width + GAP {
                    return Err(ProfileError::Degenerate);
                }
                ring.push([p[0] + dx * width / len, p[1] + dz * width / len]);
            }
            roles.push(BEVEL + i as u32);
        }
        roles.push(512 + i as u32);
    }
    if ring.len() > LIMIT {
        return Err(ProfileError::Degenerate);
    }
    let mut mesh = extrude_profile(&ring, height).map_err(|_| ProfileError::Degenerate)?;
    for id in &mut mesh.faces {
        if *id >= 512 {
            *id = roles[(*id - 512) as usize];
        }
    }
    Ok(mesh)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn box_shell_and_wall_clearance() {
        let size = [4., 3., 0.5];
        let mesh = beveled_box(size, &[], 0.1).unwrap();
        assert_eq!(mesh.indices.len(), 44);
        assert_eq!(mesh.edges.len(), 48);
        let cuts = [[1., 2., 0., 0.], [0.5, 1., 1.2, 1.]];
        assert!(beveled_box(size, &cuts, 0.1).is_some());
        assert!(beveled_box(size, &[[1., 1., 0., 0.05]], 0.1).is_none());
        for b in [-1., 0., 0.25, f64::NAN] {
            assert!(beveled_box(size, &cuts, b).is_none());
        }
    }
    #[test]
    fn profile_roles_follow_original_edges() {
        let ring = [[0., 0.], [2., 0.], [2., 1.], [1., 1.], [1., 2.], [0., 2.]];
        let mesh = beveled_profile(&ring, 2., 0.1).unwrap();
        for i in 0..6 {
            assert!(mesh.faces.contains(&(512 + i)));
            assert!(mesh.faces.contains(&(BEVEL + i)));
        }
        assert!(beveled_profile(&ring, 2., 0.51).is_err());
    }
}
