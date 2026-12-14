//! Open path sweep and straight-sided loft with matching section vertices.
mod curves;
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

fn initial_frame(tangent: Vec3) -> (Vec3, Vec3) {
    // Deterministic initial roll even for a downward first leg.
    let sign = if tangent.y < -1. + 1e-10 { -1. } else { 1. };
    let from = Vec3::Y * sign;
    (
        transport(Vec3::X, from, tangent),
        transport(Vec3::Z * sign, from, tangent),
    )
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
            (x, z) = initial_frame(next);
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
    let (&[n, segments, _], data) = data.split_first()?;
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
    let spans = match op {
        14 => rest.len(),
        15 => rest.len() / n,
        16 | 17 | 19 | 20 if segments.fract() == 0. && (3.0..=64.).contains(&segments) => {
            segments as usize
        }
        _ => return None,
    };
    if !(1..=64).contains(&spans) || 2 * (n - 2) + 2 * n * spans > MAX_TRIANGLES {
        return None;
    }
    let (bottom, forward) = section(base)?;
    let mut top = bottom.clone();
    let rings = if op == 14 {
        sweep(base, rest)?
    } else if matches!(op, 16 | 17 | 19 | 20) {
        curves::sweep(base, rest, op, spans)?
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
    const CUBIC: [V; 3] = [[0., 2., 0.], [2., 2., 0.], [2., 4., 0.]];
    const ARC: [V; 2] = [
        [2. - std::f64::consts::SQRT_2, std::f64::consts::SQRT_2, 0.],
        [2., 2., 0.],
    ];

    fn curved(op: u32, spans: f64, controls: &[V]) -> Option<Mesh> {
        let mut data = square();
        data[0][1] = spans;
        data.extend_from_slice(controls);
        generate(&data, op)
    }

    #[test]
    fn curves_have_rigid_sections_and_closed_caps() {
        for spans in [3, 16, 32, 64] {
            for (op, controls) in [(16, CUBIC.as_slice()), (17, ARC.as_slice())] {
                let mesh = curved(op, spans as f64, controls).unwrap();
                assert_eq!(mesh.indices.len(), 4 + 8 * spans);
                assert!(mesh
                    .positions
                    .iter()
                    .any(|p| p[0] == -0.5 && p[1].abs() < 1e-6 && p[2] == -0.5));
                let end = if op == 16 {
                    [2.5, 4., 0.5]
                } else {
                    [2., 2.5, 0.5]
                };
                assert!(mesh.positions.contains(&end));
            }
        }
    }

    #[test]
    fn nonplanar_cubic_and_major_arc_follow_the_analytic_path() {
        let controls = [[0., 2., 0.], [2., 2., 0.], [2., 4., 2.]];
        let rings = curves::sweep(&square()[1..], &controls, 16, 32).unwrap();
        let mid = &rings[16];
        let center = mid.iter().copied().sum::<Vec3>() / 4.;
        assert!(center.distance(Vec3::new(1., 2., 0.25)) < 1e-6);
        let tangent = Vec3::new(3., 3., 1.5);
        for v in mid {
            assert!((*v - center).dot(tangent).abs() < 1e-6);
            assert!((v.distance_squared(center) - 0.5).abs() < 1e-6);
        }
        assert!(curved(16, 32., &controls).is_some());
        let major = curved(17, 24., &[[4., 0., 0.], [2., -2., 0.]]).unwrap();
        assert!(major
            .positions
            .iter()
            .any(|p| (p[0] - 4.5).abs() < 1e-6 && p[1].abs() < 1e-6));
    }

    #[test]
    fn curves_reject_malformed_inputs_cusps_and_collisions() {
        for n in [2., 8.5, 65., f64::NAN] {
            assert!(curved(16, n, &CUBIC).is_none());
            assert!(curved(17, n, &ARC).is_none());
        }
        assert!(curved(16, 16., &ARC).is_none());
        assert!(curved(17, 16., &CUBIC).is_none());
        assert!(curved(17, 16., &[[0., 1., 0.], [0., 2., 0.]]).is_none());
        assert!(curved(16, 16., &[[0.; 3], CUBIC[1], CUBIC[2]]).is_none());
        assert!(curved(16, 3., &[[0., 1., 0.], [0., 0., 0.], [0., 1., 0.]]).is_none());
        // Radius smaller than the half-width folds the inner rail.
        assert!(curved(17, 16., &[[0.2, 0.2, 0.], [0.4, 0., 0.]]).is_none());
        // The returning arm crosses an earlier span despite locally smooth tangents.
        assert!(curved(16, 64., &[[0., 10., 0.], [10., 10., 0.], [-2., 1., 0.]]).is_none());
    }

    fn spline(degree: usize, points: &[V], weights: &[f64], knots: &[f64]) -> Vec<V> {
        let mut payload = vec![[degree as f64, points.len() as f64, 0.]];
        payload.extend_from_slice(points);
        payload.extend(weights.iter().chain(knots).map(|&s| [s, 0., 0.]));
        payload
    }

    #[test]
    fn clamped_spline_matches_cubic_and_rational_quarter_circle() {
        let points = [[0.; 3], CUBIC[0], CUBIC[1], CUBIC[2]];
        let cubic = spline(3, &points, &[1.; 4], &[0., 0., 0., 0., 1., 1., 1., 1.]);
        assert_eq!(curved(19, 24., &cubic).unwrap().indices.len(), 196);
        let base = square();
        let a = curves::sweep(&base[1..], &CUBIC, 16, 24).unwrap();
        let b = curves::sweep(&base[1..], &cubic, 19, 24).unwrap();
        for (v, w) in a.iter().flatten().zip(b.iter().flatten()) {
            assert!(v.distance(*w) < 1e-6);
        }
        let arc = spline(
            2,
            &[[0.; 3], [0., 2., 0.], [2., 2., 0.]],
            &[1., std::f64::consts::FRAC_1_SQRT_2, 1.],
            &[0., 0., 0., 1., 1., 1.],
        );
        let rings = curves::sweep(&base[1..], &arc, 19, 32).unwrap();
        for ring in &rings {
            let center = ring.iter().copied().sum::<Vec3>() / 4.;
            assert!((center.distance(Vec3::X * 2.) - 2.).abs() < 1e-6);
        }
        assert!(curved(19, 32., &arc).is_some());
    }

    #[test]
    fn nonuniform_knots_and_invalid_payloads() {
        let points = [[0.; 3], [0., 1., 0.], [0., 3., 0.], [0., 5., 0.]];
        let data = spline(2, &points, &[1.; 4], &[0., 0., 0., 0.25, 1., 1., 1.]);
        let rings = curves::sweep(&square()[1..], &data, 19, 16).unwrap();
        assert!((rings[4][0].y - 1.5).abs() < 1e-6);
        assert!(curved(19, 3., &data).is_some());
        for (i, x) in [
            (0, 1.),
            (0, 4.),
            (0, 2.5),
            (1, 1.),
            (5, 0.),
            (6, 1001.),
            (9, -1.),
            (11, 0.1),
            (12, 0.),
            (12, 1.),
            (15, 0.8),
        ] {
            let mut invalid = data.clone();
            invalid[i][0] = x;
            assert!(curved(19, 16., &invalid).is_none());
        }
        assert!(curved(19, 16., &data[..data.len() - 1]).is_none());
    }

    #[test]
    fn spline_and_composite_limits() {
        let points: Vec<_> = (0..32).map(|i| [0., i as f64, 0.]).collect();
        let mut knots = vec![0.; 6];
        knots.extend((1..27).map(|k| k as f64 / 27.));
        knots.extend([1.; 6]);
        assert!(curved(19, 64., &spline(5, &points, &[1.; 32], &knots)).is_some());
        knots[7] = knots[6];
        assert!(curved(19, 64., &spline(5, &points, &[1.; 32], &knots)).is_none());
        assert!(curved(20, 24., &points[1..=24]).is_some());
        assert!(curved(20, 27., &points[1..=27]).is_none());
    }

    #[test]
    fn composite_preserves_smooth_and_mitered_joins() {
        let smooth = [
            CUBIC[0],
            CUBIC[1],
            CUBIC[2],
            [2., 6., 0.],
            [0., 6., 0.],
            [0., 8., 0.],
        ];
        for segments in [6, 31, 32, 64] {
            let mesh = curved(20, segments as f64, &smooth).unwrap();
            assert_eq!(mesh.indices.len(), 4 + segments * 8);
            assert!(mesh.positions.contains(&[2.5, 4., 0.5]));
        }
        let mut elbow = [
            [0., 1., 0.],
            [0., 2., 0.],
            [0., 3., 0.],
            [1., 3., 0.],
            [2., 3., 0.],
            [3., 3., 0.],
        ];
        let mesh = curved(20, 32., &elbow).unwrap();
        assert!(mesh.positions.contains(&[0.5, 2.5, 0.5]));
        assert!(mesh.positions.contains(&[-0.5, 3.5, 0.5]));
        assert!(curved(20, 5., &elbow).is_none());
        assert!(curved(20, 12., &elbow[..5]).is_none());
        assert!(curved(20, 12., &CUBIC).is_none());
        elbow[3] = [0., 2., 0.];
        assert!(curved(20, 12., &elbow).is_none());
        elbow[3] = [0.01, 3., 0.];
        assert!(curved(20, 12., &elbow).is_none());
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
