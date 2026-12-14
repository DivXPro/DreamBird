//! Transform closed shells. Never silently fuse touching or intersecting copies.
use super::{manifold, point, render, Mesh, Vec3, MAX_TRIANGLES, V};
use std::collections::BTreeMap;

fn span(vertices: &[V], axis: Vec3) -> (f64, f64) {
    vertices
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), v| {
            let d = point(*v).dot(axis);
            (min.min(d), max.max(d))
        })
}

/// The same Studio-space transforms drive mesh construction and face lineage.
#[derive(Clone, Copy)]
pub enum PatternPose {
    Original,
    Move(V),
    Mirror(V, f64),
    Rotate { pivot: V, axis: V, degrees: f64 },
}
impl PatternPose {
    fn rotate(self, p: Vec3) -> Vec3 {
        if let Self::Rotate { axis, degrees, .. } = self {
            let d = point(axis);
            let (sin, cos) = degrees.to_radians().sin_cos();
            p * cos + d.cross(p) * sin + d * (d.dot(p) * (1. - cos))
        } else {
            p
        }
    }
    pub fn transform(self, v: V) -> V {
        let p = point(v);
        let result = match self {
            Self::Original => p,
            Self::Move(d) => p + point(d),
            Self::Mirror(n, offset) => p + point(n) * (2. * (offset - p.dot(point(n)))),
            Self::Rotate { pivot, .. } => point(pivot) + self.rotate(p - point(pivot)),
        };
        result.to_array().map(|x| x as f32 as f64 + 0.)
    }
}
pub fn pattern_poses(tool: &[V], op: u32) -> Option<Vec<PatternPose>> {
    let &[[axis, count, value], [step, _, _]] = tool else {
        return None;
    };
    if axis.fract() != 0.
        || !(0.0..=2.).contains(&axis)
        || count.fract() != 0.
        || !(1.0..=128.).contains(&count)
        || value.abs() > 10000.
        || !value.is_finite()
    {
        return None;
    }
    let count = count as usize;
    let axis = axis as usize;
    let unit = [Vec3::X, Vec3::Y, Vec3::Z];
    let d = unit[axis];
    let pivot = if axis == 0 { Vec3::Z } else { Vec3::X } * value;
    match op {
        11 if count <= 2 => (),
        12 if count >= 2 && value.abs() >= 0.001 => (),
        13 if count >= 2
            && value >= 0.001
            && (0.001..=360.).contains(&step.abs())
            && step.abs() * ((count - 1) as f64) < 360. => {}
        _ => return None,
    }
    Some(
        (0..count)
            .map(|i| match op {
                11 if i + 1 == count => PatternPose::Mirror(d.to_array(), value),
                _ if i == 0 => PatternPose::Original,
                12 => PatternPose::Move((d * (value * i as f64)).to_array()),
                _ => PatternPose::Rotate {
                    pivot: pivot.to_array(),
                    axis: d.to_array(),
                    degrees: step * i as f64,
                },
            })
            .collect(),
    )
}
pub(super) fn repeat(input: &[V], labels: &[usize], tool: &[V], op: u32) -> Option<Mesh> {
    let poses = pattern_poses(tool, op)?;
    let count = poses.len();
    if labels.len() * count > MAX_TRIANGLES {
        return None;
    }
    let mut points = Vec::with_capacity(input.len() * count);
    let mut groups = Vec::with_capacity(labels.len() * count);
    for (i, pose) in poses.into_iter().enumerate() {
        let reflected = matches!(pose, PatternPose::Mirror(..));
        let start = points.len();
        let mut ids = BTreeMap::new();
        for (t, role) in input.as_chunks::<3>().0.iter().zip(labels) {
            let mut tri = *t;
            if reflected {
                tri.swap(1, 2)
            }
            points.extend(tri.map(|v| pose.transform(v)));
            groups.push(*ids.entry(role).or_insert(groups.len() as i32));
        }
        // Equal steps form a rigid sequence: every pair is a rotation or
        // translation of (0, j-i). Test projections in both local frames.
        if i > 0 {
            let unit = [Vec3::X, Vec3::Y, Vec3::Z];
            let delta = match pose {
                PatternPose::Rotate { pivot, .. } => point(pivot) - pose.rotate(point(pivot)),
                _ => Vec3::ZERO,
            };
            let separated = unit
                .into_iter()
                .chain(unit.map(|v| pose.rotate(v)))
                .chain([delta.normalize_or_zero()])
                .any(|u| {
                    let (a, b) = span(input, u);
                    let (c, d) = span(&points[start..], u);
                    b + 1e-6 < c || d + 1e-6 < a
                });
            if !separated {
                return None;
            }
        }
    }
    let mut mesh = manifold(&mut points)?;
    for (i, g) in mesh.coplanar.iter_mut().enumerate() {
        *g = groups[mesh.original_idx[i]]
    }
    render(mesh)
}
