//! Rotate a closed radial profile about local Y, starting in the XY plane.
use super::{manifold, render, Mesh, MAX_TRIANGLES, V};
use crate::solid::{triangulate, LIMIT};
use std::collections::BTreeMap;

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
    let mut soup = Vec::with_capacity(3 * total);
    let mut groups = Vec::with_capacity(total);
    let mut emit = |triangle: [V; 3], group: usize| {
        soup.extend(triangle);
        groups.push(group as i32);
    };
    let ring = |step: usize| {
        // Reuse the exact opening coordinates at the seam, including at large radii.
        let theta = if full && step == segments {
            0.
        } else {
            angle.to_radians() * step as f64 / segments as f64
        };
        let (sin, cos) = theta.sin_cos();
        let points = &points;
        move |i: usize| {
            let [r, y] = points[i];
            [r * cos, y, -r * sin]
        }
    };
    let start = ring(0);
    if !full {
        let end = ring(segments);
        for [a, b, c] in cap {
            emit([a, b, c].map(start), 0);
            emit([a, c, b].map(end), 1);
        }
    }
    let mut prev = start;
    for step in 0..segments {
        let next = ring(step + 1);
        for i in 0..n {
            let j = (i + 1) % n;
            let (a, b) = if forward { (i, j) } else { (j, i) };
            // One face per planar quad, or one disk/annulus for a horizontal edge.
            let horizontal = points[a][1] == points[b][1];
            let group = 2 + i + if horizontal { 0 } else { step * n };
            if points[a][0] > 0. {
                emit([prev(a), next(a), next(b)], group);
            }
            if points[b][0] > 0. {
                emit([prev(a), next(b), prev(b)], group);
            }
        }
        prev = next;
    }
    let mut m = manifold(&mut soup)?;
    // Collapsed axis strips leave gaps in the authored labels. Pack IDs for the mesh ABI.
    let mut ids = BTreeMap::new();
    for (id, &src) in m.coplanar.iter_mut().zip(&m.original_idx) {
        let next_id = ids.len() as i32;
        *id = *ids.entry(groups[src]).or_insert(next_id);
    }
    render(m)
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
        let mut large = vec![[65., 128., 360.], [2., 0., 0.]];
        for i in 0..65 {
            let t = std::f64::consts::TAU * i as f64 / 65.;
            large.push([t.cos(), 0., t.sin()]);
        }
        assert!(generate(&large).is_none());
    }
}
