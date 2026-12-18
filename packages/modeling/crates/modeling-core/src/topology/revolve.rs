//! Rotate a closed radial profile about local Y, starting in the XY plane.
use super::{sections::stitch, Mesh, Vec3, MAX_TRIANGLES, V};
use crate::solid::{triangulate, LIMIT};

pub(super) fn generate(data: &[V]) -> Option<Mesh> {
    let &[[count, segments, angle], [radius, 0., 0.], ref profile @ ..] = data else {
        return None;
    };
    let n = profile.len();
    if !(3..=LIMIT).contains(&n)
        || count != n as f64
        || segments.fract() != 0.
        || !(3.0..=128.).contains(&segments)
        || !(angle > 0. && angle <= 360.)
        || !(0.0..=10000.).contains(&radius)
    {
        return None;
    }
    let segments = segments as usize;
    let full = angle == 360.;
    let mut points = Vec::with_capacity(n);
    for &[x, y, z] in profile {
        let r = radius + x;
        if y != 0. || !(x.abs() <= 10000. && z.abs() <= 10000. && r >= 0.) {
            return None;
        }
        points.push([r as f32 as f64, z as f32 as f64]);
    }
    // Each off-axis vertex contributes a triangle to both incident strips.
    let moving = points.iter().filter(|p| p[0] > 0.).count();
    let total = 2 * moving * segments + if full { 0 } else { 2 * (n - 2) };
    if total > MAX_TRIANGLES {
        return None;
    }
    let (cap, forward) = triangulate(&points).ok()?;
    let mut turns = Vec::with_capacity(segments + 1);
    for step in 0..=segments {
        // Reuse the exact opening coordinates at the seam, including at large radii.
        let theta = if full && step == segments {
            0.
        } else {
            angle.to_radians() * step as f64 / segments as f64
        };
        turns.push(theta.sin_cos());
    }
    let cap = if full { &[][..] } else { cap.as_slice() };
    stitch(
        [n, segments],
        forward,
        [cap, cap],
        Some(&points),
        |step, j| {
            let (sin, cos) = turns[step];
            let [r, y] = points[j];
            Vec3::new(r * cos, y, -r * sin)
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    const RECT: [V; 6] = [
        [4., 8., 360.],
        [1., 0., 0.],
        [0., 0., -1.],
        [1., 0., -1.],
        [1., 0., 1.],
        [0., 0., 1.],
    ];

    #[test]
    fn full_turn_welds_seam_and_hides_diagonals() {
        let mut data = RECT;
        for _ in 0..2 {
            let mesh = generate(&data).unwrap();
            assert_eq!(mesh.indices.len(), 64);
            assert_eq!(mesh.faces.iter().collect::<BTreeSet<_>>().len(), 18);
            assert_eq!(mesh.edges.len(), 48);
            data[2..].reverse();
        }
    }

    #[test]
    fn cylinder_and_sector_share_axis_vertices() {
        let mut data = RECT;
        data[1][0] = 0.;
        for (angle, triangles, faces) in [(360., 32, 10), (90., 36, 12)] {
            data[0][2] = angle;
            let mesh = generate(&data).unwrap();
            assert_eq!(mesh.indices.len(), triangles);
            assert_eq!(mesh.faces.iter().collect::<BTreeSet<_>>().len(), faces);
            if angle == 90. {
                assert!(mesh.positions.iter().all(|p| p[0] >= 0. && p[2] <= 0.));
            }
        }
    }

    #[test]
    fn offset_profile_touches_axis_after_adding_radius() {
        let mut data = RECT;
        data[0][2] = 90.;
        data[1][0] = 2.5;
        for p in &mut data[2..] {
            p[0] -= 2.5;
        }
        for _ in 0..2 {
            let mesh = generate(&data).unwrap();
            for y in [-1., 1.] {
                assert!(mesh.positions.contains(&[0., y, 0.]));
                assert!(mesh.positions.contains(&[1., y, 0.]));
                assert!(mesh
                    .positions
                    .iter()
                    .any(|p| p[0].abs() < 1e-6 && p[1] == y && p[2] == -1.));
            }
            assert_eq!(mesh.faces.iter().collect::<BTreeSet<_>>().len(), 12);
            data[2..].reverse();
        }
    }

    #[test]
    fn cone_faces_use_dense_patch_ids() {
        let mut data = RECT;
        data[0][0] = 3.;
        data[1][0] = 0.;
        data[4][0] = 0.;
        let mesh = generate(&data[..5]).unwrap();
        let base = crate::topology::PATCH;
        assert_eq!(mesh.indices.len(), 16);
        assert_eq!(
            mesh.faces.into_iter().collect::<BTreeSet<_>>(),
            (base..base + 9).collect()
        );
    }

    #[test]
    fn partial_turn_caps_concave_profile_in_either_winding() {
        let mut data = RECT.to_vec();
        data[0] = [6., 5., 270.];
        data[4..].copy_from_slice(&[[1., 0., 0.], [0.5, 0., 0.]]);
        data.extend([[0.5, 0., 1.], [0., 0., 1.]]);
        for _ in 0..2 {
            let mesh = generate(&data).unwrap();
            assert_eq!(mesh.indices.len(), 68);
            assert_eq!(mesh.faces.iter().collect::<BTreeSet<_>>().len(), 20);
            data[2..].reverse();
        }
    }

    #[test]
    fn rejects_invalid_parameters_profiles_and_excess_triangles() {
        for (row, col, bad) in [
            (0, 0, 3.),
            (0, 1, 3.5),
            (0, 1, 2.),
            (0, 1, 129.),
            (0, 2, 0.),
            (0, 2, 361.),
            (1, 0, -1.),
            (1, 2, 1.),
            (2, 0, -2.),
            (2, 1, 2.),
            (2, 2, f64::NAN),
            (2, 0, -1.), // A single point on the axis pinches the full shell.
        ] {
            let mut data = RECT;
            data[row][col] = bad;
            assert!(generate(&data).is_none(), "{data:?}");
        }
        let mut crossed = RECT;
        crossed.swap(4, 5);
        assert!(generate(&crossed).is_none());
        let count = MAX_TRIANGLES / (2 * 128) + 1;
        let mut large = vec![[count as f64, 128., 360.], [2., 0., 0.]];
        for i in 0..count {
            let t = std::f64::consts::TAU * i as f64 / count as f64;
            large.push([t.cos(), 0., t.sin()]);
        }
        assert!(generate(&large).is_none());
    }
}
