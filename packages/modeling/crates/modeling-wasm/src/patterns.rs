//! Native patterns retain the Studio convention of disjoint copies, arbitrary
//! angular steps and local pivots. Sculta owns all polygon transformations.
use modeling_core::topology::MAX_TRIANGLES;
use sculta_core::{
    math::Vec3,
    ops::{array_linear_bounded, mirror_mesh},
    PolyMesh,
};

const AXES: [Vec3; 3] = [Vec3::X, Vec3::Z, Vec3::new(0., -1., 0.)];

fn span(vertices: &[Vec3], axis: Vec3) -> (f64, f64) {
    vertices
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), p| {
            let d = Vec3::from_array(p.to_f32_array().map(f64::from)).dot(axis);
            (lo.min(d), hi.max(d))
        })
}

// Equal steps are rigid transforms. Testing (0,j-i) covers every (i,j).
fn check_gap(a: &[Vec3], b: &[Vec3], pivot: Vec3, angles: Vec3) -> Result<(), String> {
    let rotate = |p: Vec3| p.rotate_euler_xyz_deg(angles.x, angles.y, angles.z);
    let separated = AXES
        .into_iter()
        .chain(AXES.map(rotate))
        .chain([(pivot - rotate(pivot)).normalized()])
        .any(|axis| {
            let (amin, amax) = span(a, axis);
            let (bmin, bmax) = span(b, axis);
            amax + 1e-6 < bmin || bmax + 1e-6 < amin
        });
    if !separated {
        return Err("Pattern instances overlap or touch".into());
    }
    Ok(())
}

pub(super) fn apply(base: &PolyMesh, op: u32, tool: &[[f64; 3]]) -> Result<PolyMesh, String> {
    let &[[axis, count, value], [step, first, second]] = tool else {
        return Err("Invalid pattern".into());
    };
    if axis.fract() != 0.
        || !(0.0..=2.).contains(&axis)
        || !(-360.0..=360.).contains(&first)
        || !(-360.0..=360.).contains(&second)
        || count.fract() != 0.
        || !(1.0..=128.).contains(&count)
        || !(-10000.0..=10000.).contains(&value)
    {
        return Err("Invalid pattern parameters".into());
    }
    let axis = axis as usize;
    let count = count as usize;
    let triangles: usize = base.faces.iter().map(|f| f.verts.len() - 2).sum();
    if triangles * count > MAX_TRIANGLES {
        return Err("Pattern exceeds triangle limit".into());
    }
    // Orient the complete pattern frame, including the radial pivot. Work
    // in that frame so Sculta's mirror, rotations and gap tests share axes.
    // Old tools with zero tilt take exactly the original path.
    let a = AXES[(axis + 1) % 3] * first;
    let b = AXES[(axis + 2) % 3] * second;
    let mut local;
    let base = if first != 0. || second != 0. {
        local = base.clone();
        local.rotate_deg(-b.x, -b.y, -b.z);
        local.rotate_deg(-a.x, -a.y, -a.z);
        &local
    } else {
        base
    };
    let direction = AXES[axis];
    let mut result = match op {
        11 if count <= 2 => {
            let mut mirrored = mirror_mesh(base, ['x', 'z', 'y'][axis], false, 0)?;
            mirrored.translate(direction * (2. * value));
            if count == 1 {
                mirrored
            } else {
                check_gap(&base.verts, &mirrored.verts, Vec3::ZERO, Vec3::ZERO)?;
                let mut both = base.clone();
                both.append_mesh(&mirrored);
                both
            }
        }
        12 if count >= 2 && value.abs() >= 0.001 => {
            let result =
                array_linear_bounded(base, count, direction * value, false, MAX_TRIANGLES, 0)?;
            for copy in result.verts.chunks_exact(base.verts.len()).skip(1) {
                check_gap(&base.verts, copy, Vec3::ZERO, Vec3::ZERO)?;
            }
            result
        }
        13 if count >= 2
            && value >= 0.001
            && (0.001..=360.).contains(&step.abs())
            && step.abs() * ((count - 1) as f64) < 360. =>
        {
            // Pipe's radial preset always spans a full circle. The Studio
            // document also supports partial arcs and negative signed steps.
            let pivot = if axis == 0 { AXES[2] } else { AXES[0] } * value;
            let mut result = base.clone();
            for i in 1..count {
                let angles = direction * (step * i as f64);
                let mut copy = base.clone();
                copy.translate(-pivot);
                copy.rotate_deg(angles.x, angles.y, angles.z);
                copy.translate(pivot);
                check_gap(&base.verts, &copy.verts, pivot, angles)?;
                result.append_mesh(&copy);
            }
            result
        }
        _ => return Err("Invalid pattern parameters".into()),
    };
    if first != 0. || second != 0. {
        result.rotate_deg(a.x, a.y, a.z);
        result.rotate_deg(b.x, b.y, b.z);
    }
    // solid-v1 construction paths and saved welded anchors use f32 after
    // each native pattern. Keep the polygons and their attributes in place.
    for v in &mut result.verts {
        *v = Vec3::from_array(v.to_f32_array().map(|x| f64::from(x + 0.)));
    }
    result.placement_count = base.placement_count.max(1).saturating_mul(count);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::poly;
    use sculta_core::primitives::make_box;
    #[test]
    fn tilted_frames_rotate_direction_normal_and_radial_pivot() {
        let base = make_box(1., 1., 1., 0);
        let n = base.verts.len();
        let run = |op, tool: [[f64; 3]; 2]| apply(&base, op, &tool);
        // Studio X tilted 30° around Y and 45° around Z.
        let a = AXES[0]
            .rotate_euler_xyz_deg(0., 0., 30.)
            .rotate_euler_xyz_deg(0., -45., 0.);
        let linear = run(12, [[0., 2., 3.], [0., 30., 45.]]).unwrap();
        let mirror = run(11, [[0., 2., 3.], [0., 30., 45.]]).unwrap();
        for (i, &v) in base.verts.iter().enumerate() {
            assert!((linear.verts[n + i] - v - a * 3.).len_sq() < 1e-12);
            assert!((mirror.verts[n + i] - v - a * (2. * (3. - v.dot(a)))).len_sq() < 1e-12);
        }
        // Rotating Y around Studio Z by +90 gives -X and pivots about +Y.
        let radial = run(13, [[1., 2., 3.], [90., 90., 0.]]).unwrap();
        let pivot = AXES[1] * 3.;
        for (i, &v) in base.verts.iter().enumerate() {
            let expected = (v - pivot).rotate_euler_xyz_deg(-90., 0., 0.) + pivot;
            assert!((radial.verts[n + i] - expected).len_sq() < 1e-12);
        }
        assert!(run(12, [[0., 2., 1.1], [0., 45., 0.]]).is_err());
        assert!(run(11, [[0., 1., 1.], [0., f64::NAN, 0.]]).is_err());
        assert!(run(13, [[1., 2., 3.], [90., 0., 361.]]).is_err());
    }

    #[test]
    fn repeated_shells_keep_separate_faces() {
        let base = make_box(1., 1., 1., 0);
        let repeat = |op, axis, count, value, step| {
            apply(&base, op, &[[axis, count, value], [step, 0., 0.]])
                .and_then(|m| poly::output(&m).map(|(v, _)| v))
        };
        let mirrored = repeat(11, 0., 2., 1., 0.).unwrap();
        assert_eq!(
            mirrored
                .faces
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len(),
            12
        );
        assert!(repeat(11, 0., 2., 0., 0.).is_err());
        assert_eq!(repeat(12, 2., 3., -1.2, 0.).unwrap().indices.len(), 36);
        assert!(repeat(12, 2., 129., 2., 0.).is_err());
        assert!(repeat(12, 0., 2., 1., 0.).is_err());
        assert_eq!(repeat(13, 1., 4., 2., 90.).unwrap().edges.len(), 48);
        assert!(repeat(13, 1., 5., 2., 90.).is_err());
    }
}
