//! Open polyline sweep and straight-sided loft with matching section vertices.
use super::{manifold, point, render, Mesh, Vec3, MAX_TRIANGLES, V};
use crate::solid::{triangulate, Point, GAP};

fn section(ring: &[V]) -> Option<(Vec<[usize; 3]>, bool)> {
    let p: Vec<Point> = ring
        .iter()
        .map(|v| [v[0] as f32 as f64, v[2] as f32 as f64])
        .collect();
    triangulate(&p).ok()
}

// Minimal rotation carrying the previous tangent to the next one.
// Transport both axes without choosing a new up vector at every corner.
fn transport(v: Vec3, from: Vec3, to: Vec3) -> Vec3 {
    let cross = from.cross(to);
    v + cross.cross(v) + cross.cross(cross.cross(v)) / (1. + from.dot(to))
}

fn sweep(base: &[V], path: &[V]) -> Option<Vec<Vec<Vec3>>> {
    let mut rings = Vec::new();
    let mut origin = Vec3::ZERO;
    let mut last = Vec3::Y;
    let (mut x, mut z) = (Vec3::X, Vec3::Z);
    for (i, &target) in path.iter().enumerate() {
        let leg = point(target) - origin;
        if leg.length() < GAP {
            return None;
        }
        let next = leg.normalize();
        if i == 0 {
            if next.dot(last) < -1. + 1e-10 {
                // Deterministic initial roll even for a downward first leg.
                last = -Vec3::Y;
                z = -Vec3::Z;
            }
            x = transport(x, last, next);
            z = transport(z, last, next);
            last = next;
        }
        let bisector = last + next;
        let denom = last.dot(bisector);
        if denom < 1e-6 {
            return None;
        }
        // Intersect each incoming rail with the corner bisector plane.
        rings.push(
            base.iter()
                .map(|p| {
                    let v = x * p[0] + z * p[2];
                    origin + v - last * (v.dot(bisector) / denom)
                })
                .collect::<Vec<_>>(),
        );
        x = transport(x, last, next);
        z = transport(z, last, next);
        origin = point(target);
        last = next;
    }
    rings.push(base.iter().map(|p| origin + x * p[0] + z * p[2]).collect());
    let mut bounds = Vec::new();
    for (i, pair) in rings.windows(2).enumerate() {
        let d = (point(path[i])
            - if i == 0 {
                Vec3::ZERO
            } else {
                point(path[i - 1])
            })
        .normalize();
        if pair[0]
            .iter()
            .zip(&pair[1])
            .any(|(a, b)| (*b - *a).dot(d) < GAP * 0.9999)
        {
            return None;
        }
        let mut lo = Vec3::splat(f64::INFINITY);
        let mut hi = -lo;
        for &p in pair.iter().flatten() {
            lo = lo.min(p);
            hi = hi.max(p)
        }
        // Adjacent spans share their bisector, others must be separated.
        for &(a, b) in bounds.iter().take(i.saturating_sub(1)) {
            if !lo.cmpgt(b).any() && !hi.cmplt(a).any() {
                return None;
            }
        }
        bounds.push((lo, hi));
    }
    Some(rings)
}

pub(super) fn generate(data: &[V], op: u32) -> Option<Mesh> {
    let (&[n, _, _], data) = data.split_first()?;
    if n.fract() != 0.
        || !(3.0..=4096.).contains(&n)
        || data
            .iter()
            .flatten()
            .any(|v| !v.is_finite() || v.abs() > 10000.)
    {
        return None;
    }
    let n = n as usize;
    let (base, rest) = data.split_at_checked(n)?;
    if base.iter().any(|p| p[1] != 0.) {
        return None;
    }
    let spans = if op == 14 { rest.len() } else { rest.len() / n };
    if !(1..=64).contains(&spans) || 2 * (n - 2) + 2 * n * spans > MAX_TRIANGLES {
        return None;
    }
    let (bottom, forward) = section(base)?;
    let mut top = bottom.clone();
    let rings = if op == 14 {
        sweep(base, rest)?
    } else {
        if !rest.len().is_multiple_of(n) {
            return None;
        }
        let mut rings = vec![base.iter().copied().map(point).collect::<Vec<_>>()];
        for (i, ring) in rest.chunks_exact(n).enumerate() {
            let y = ring[0][1];
            if y - rings[i][0].y < GAP * 0.9999 || ring.iter().any(|p| p[1] != y) {
                return None;
            }
            let (cap, winding) = section(ring)?;
            if winding != forward {
                return None;
            }
            top = cap;
            // The side strip is triangulated along a fixed diagonal.
            // Reject a folded correspondence between successive rings.
            let mid: Vec<_> = ring
                .iter()
                .enumerate()
                .map(|(j, &p)| rings[i][j].lerp(point(p), 0.5).to_array())
                .collect();
            if section(&mid)?.1 != forward {
                return None;
            }
            rings.push(ring.iter().copied().map(point).collect());
        }
        rings
    };
    let mut triangles = Vec::new();
    for tri in bottom {
        triangles.extend(tri.map(|j| rings[0][j].to_array()))
    }
    for [a, b, c] in top {
        triangles.extend([a, c, b].map(|j| rings[spans][j].to_array()))
    }
    for pair in rings.windows(2) {
        for j in 0..n {
            let k = (j + 1) % n;
            let (j, k) = if forward { (j, k) } else { (k, j) };
            let (a, b, c, d) = (pair[0][j], pair[1][j], pair[1][k], pair[0][k]);
            if (b - a).cross(c - a).dot((c - a).cross(d - a)) <= 0. {
                return None;
            }
            triangles.extend([a, b, c, a, c, d].map(|v| v.to_array()));
        }
    }
    render(manifold(&mut triangles)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn square() -> Vec<V> {
        vec![
            [4., 0., 0.],
            [-0.5, 0., -0.5],
            [0.5, 0., -0.5],
            [0.5, 0., 0.5],
            [-0.5, 0., 0.5],
        ]
    }
    #[test]
    fn sweep_turn_and_fold() {
        let mut data = square();
        data.extend([[0., 2., 0.], [2., 2., 0.]]);
        assert_eq!(generate(&data, 14).unwrap().indices.len(), 20);
        data[6] = [0., 1., 0.];
        assert!(generate(&data, 14).is_none());
        data[6] = [0.1, 2., 0.];
        assert!(generate(&data, 14).is_none());
    }
    #[test]
    fn loft_requires_ordered_equal_rings() {
        let mut data = square();
        data.extend(square()[1..].iter().map(|[x, _, z]| [x * 0.6, 1., z * 0.6]));
        assert_eq!(generate(&data, 15).unwrap().indices.len(), 12);
        data[6][1] = 0.;
        assert!(generate(&data, 15).is_none());
        data.pop();
        assert!(generate(&data, 15).is_none());
    }
}
