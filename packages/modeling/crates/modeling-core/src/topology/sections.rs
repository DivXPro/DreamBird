//! Join corresponding profile vertices for sweeps, lofts and revolutions.
mod curves;
use super::{manifold, point, render, Mesh, Vec3, MAX_TRIANGLES, V};
use crate::solid::{triangulate, Point, GAP, LIMIT};
use std::collections::BTreeMap;

fn section(ring: &[V]) -> Option<(Vec<[usize; 3]>, bool)> {
    let p: Vec<Point> = ring
        .iter()
        .map(|v| [v[0] as f32 as f64, v[2] as f32 as f64])
        .collect();
    triangulate(&p).ok()
}

pub(super) fn generate(data: &[V], op: u32) -> Option<Mesh> {
    generate_with_rings(data, op, |_, _, _| {})
}

// Report actual rail samples before welding, independently of manifold ordering.
pub fn generate_with_rings(
    data: &[V],
    op: u32,
    mut sample: impl FnMut(usize, usize, V),
) -> Option<Mesh> {
    let (&[n, segments, _], data) = data.split_first()?;
    if n.fract() != 0.
        || !(3.0..=LIMIT as f64).contains(&n)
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
    if op != 15 {
        let rings = curves::sweep(base, rest, op, spans)?;
        for (step, ring) in rings.iter().enumerate() {
            for (j, p) in ring.iter().enumerate() {
                sample(step, j, p.to_array());
            }
        }
        return stitch([n, spans], forward, [&bottom, &bottom], None, |step, j| {
            rings[step][j]
        });
    }

    // Preserve authored vertex correspondence, including nonuniform scales.
    let mut top = Vec::new();
    if !rest.len().is_multiple_of(n) {
        return None;
    }
    let mut previous = base;
    for ring in rest.chunks_exact(n) {
        let y = ring[0][1];
        if y - previous[0][1] < GAP * 0.9999 || ring.iter().any(|p| p[1] != y) {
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
            .zip(previous)
            .map(|(&p, &q)| point(q).lerp(point(p), 0.5).to_array())
            .collect();
        if section(&mid)?.1 != forward {
            return None;
        }
        previous = ring;
    }
    stitch([n, spans], forward, [&bottom, &top], None, |step, j| {
        point(data[step * n + j])
    })
}

// Start and end can require different ear clipping even with matching vertices.
// Only a radial profile can contain stationary rails, which collapse to poles.
pub(super) fn stitch(
    [n, spans]: [usize; 2],
    forward: bool,
    [start, end]: [&[[usize; 3]]; 2],
    radial: Option<&[Point]>,
    at: impl Fn(usize, usize) -> Vec3,
) -> Option<Mesh> {
    // Many collinear vertices on the rotation axis may contribute no triangles.
    let capacity = (start.len() + end.len() + 2 * n * spans).min(MAX_TRIANGLES);
    let mut triangles = Vec::with_capacity(3 * capacity);
    let mut groups = radial.map(|_| {
        let mut ids = Vec::with_capacity(capacity);
        ids.resize(start.len(), 0);
        ids.resize(start.len() + end.len(), 1);
        ids
    });
    for tri in start {
        triangles.extend(tri.map(|j| at(0, j).to_array()));
    }
    for &[a, b, c] in end {
        triangles.extend([a, c, b].map(|j| at(spans, j).to_array()));
    }
    for step in 0..spans {
        for i in 0..n {
            let next = (i + 1) % n;
            let (j, k) = if forward { (i, next) } else { (next, i) };
            let (a, b, c, d) = (at(step, j), at(step + 1, j), at(step + 1, k), at(step, k));
            let (first, second) = match radial {
                Some(p) => (p[j][0] > 0., p[k][0] > 0.),
                None => (true, true),
            };
            if first && second && (b - a).cross(c - a).dot((c - a).cross(d - a)) <= 0. {
                return None;
            }
            if first {
                triangles.extend([a, b, c].map(|v| v.to_array()));
            }
            if second {
                triangles.extend([a, c, d].map(|v| v.to_array()));
            }
            if let Some(groups) = &mut groups {
                // Horizontal edges trace a single disk or annulus, even across the seam.
                let group = 2 + i + if a.y == d.y { 0 } else { step * n };
                groups.resize(triangles.len() / 3, group);
            }
        }
    }
    let mut m = manifold(&mut triangles)?;
    if let Some(groups) = groups {
        // Pack authored patches after dropping collapsed axis strips.
        let mut ids = BTreeMap::new();
        for (id, &src) in m.coplanar.iter_mut().zip(&m.original_idx) {
            let next_id = ids.len() as i32;
            *id = *ids.entry(groups[src]).or_insert(next_id);
        }
    }
    render(m)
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
    fn straight_sweeps_and_exact_loft_share_faces_and_edges() {
        let mut profile = vec![
            [6., 3., 0.],
            [-1., 0., -1.],
            [2., 0., -1.],
            [2., 0., 0.],
            [0., 0., 0.],
            [0., 0., 2.],
            [-1., 0., 2.],
        ];
        let legs = [[0., 1., 0.], [0., 2., 0.], [0., 3., 0.]];
        for _ in 0..2 {
            let mut loft = profile.clone();
            for [_, y, _] in legs {
                loft.extend(profile[1..].iter().map(|&[x, _, z]| [x, y, z]));
            }
            let expected = generate(&loft, 15).unwrap();
            let mut sweep = profile.clone();
            sweep.extend(legs);
            for op in [14, 16] {
                let mesh = generate(&sweep, op).unwrap();
                assert_eq!(mesh.positions, expected.positions);
                assert_eq!(mesh.faces, expected.faces);
                assert_eq!(mesh.edges, expected.edges);
            }
            profile[1..].reverse();
        }
    }

    #[test]
    fn descending_polyline_and_composite_keep_the_same_miter_and_roll() {
        let mut base = square();
        for p in &mut base[1..] {
            p[2] += 1.;
        }
        let elbow = [
            [0., -1., 0.],
            [0., -2., 0.],
            [0., -3., 0.],
            [1., -3., 0.],
            [2., -3., 0.],
            [3., -3., 0.],
        ];
        let line = curves::sweep(&base[1..], &[elbow[2], elbow[5]], 14, 2).unwrap();
        let cubic = curves::sweep(&base[1..], &elbow, 20, 6).unwrap();
        for (i, ring) in line.iter().enumerate() {
            assert_eq!(*ring, cubic[3 * i]);
        }
        assert_eq!(line[0][0], Vec3::new(-0.5, 0., -0.5));
        assert_eq!(line[1][0], Vec3::new(-0.5, -3.5, -0.5));
    }

    #[test]
    fn loft_keeps_unequal_xz_scales_and_authored_correspondence() {
        let mut data = square();
        for (sx, y, sz) in [(2., 1., 0.5), (0.5, 3., 3.)] {
            data.extend(square()[1..].iter().map(|&[x, _, z]| [x * sx, y, z * sz]));
        }
        let mesh = generate(&data, 15).unwrap();
        assert_eq!(mesh.indices.len(), 20);
        for p in &data[1..] {
            assert!(mesh.positions.contains(&p.map(|v| v as f32)));
        }
        // A half-turn reverses the winding halfway up. Do not realign it.
        data[9..].rotate_left(2);
        assert!(generate(&data, 15).is_none());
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
