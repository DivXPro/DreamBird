use super::{
    features::render_groups,
    normal,
    regions::{flood, id},
    Mesh, MAX_TRIANGLES, V,
};
use golf_boolmesh::{Mat3, Vec3};
use std::collections::{BTreeMap, BTreeSet};

// Mode 0 is the original local-space transform about the mean. Extended
// transforms carry a linear basis, independent of the current scene, and
// resolve centers from the current (possibly rebound) anchors.
fn frame(data: &[V], mode: usize) -> Option<(&[V], Mat3, Vec<Vec3>)> {
    let (anchors, payload, basis) = if mode == 0 {
        (data, &[][..], Mat3::IDENTITY)
    } else {
        let [body @ .., x, y, z, [n, 0., 0.]] = data else {
            return None;
        };
        let (anchors, payload) = body.split_at_checked(id(*n)?)?;
        let basis = Mat3::from_cols_array_2d(&[*x, *y, *z]);
        if !basis.is_finite() || basis.determinant() == 0. {
            return None;
        }
        (anchors, payload, basis)
    };
    let n = anchors.len();
    if n == 0 || (mode != 2 && n == 1) {
        return None;
    }
    let centers = match mode {
        0 | 1 if payload.is_empty() => {
            let center = anchors.iter().copied().map(super::point).sum::<Vec3>() / n as f64;
            vec![center; n]
        }
        2 if payload.len() == 1
            && payload[0]
                .iter()
                .all(|x| (-100000.0..=100000.0).contains(x)) =>
        {
            vec![super::point(payload[0]); n]
        }
        3 | 4 if payload.len() == n.div_ceil(3) => {
            let labels = &payload.as_flattened()[..n];
            let mut groups = vec![(Vec3::ZERO, 0usize); n];
            for (&p, &label) in anchors.iter().zip(labels) {
                let index = if mode == 3 {
                    if label == 0. {
                        continue;
                    }
                    if label != 1. {
                        return None;
                    }
                    0
                } else {
                    id(label)?
                };
                let (sum, count) = groups.get_mut(index)?;
                *sum += super::point(p);
                *count += 1;
            }
            if mode == 3 && groups[0].1 == 0 {
                return None;
            }
            labels
                .iter()
                .map(|&label| {
                    let (sum, count) = groups[if mode == 3 { 0 } else { label as usize }];
                    sum / count as f64
                })
                .collect()
        }
        _ => return None,
    };
    Some((anchors, basis, centers))
}

pub(super) fn transform(input: &mut [V], labels: &[usize], tool: &[V], op: u32) -> Option<Mesh> {
    let mut surface = super::boundary::Surface::new(input)?;
    let closed = surface.is_closed();
    let (op, tool, radius) = if (43..=45).contains(&op) {
        let (&[r, 0., 0.], args) = tool.split_last()? else {
            return None;
        };
        if !(0.001..=10000.).contains(&r) {
            return None;
        }
        ([3, 23, 24][(op - 43) as usize], args, r)
    } else {
        (op, tool, 0.)
    };
    let (last, data) = tool.split_last()?;
    let (axis, amount, mode) = match (op, last) {
        (3, _) if last.iter().all(|x| x.is_finite()) => (0, 0.0, 0),
        (23 | 24, &[axis, amount, mode]) => (id(axis)?, amount, id(mode)?),
        _ => return None,
    };
    let (anchors, basis, centers) = if op == 3 {
        (data, Mat3::IDENTITY, vec![Vec3::ZERO; data.len()])
    } else {
        frame(data, mode)?
    };
    let inverse = basis.inverse();
    if anchors.is_empty()
        || !amount.is_finite()
        || (op == 23 && (axis > 2 || amount.abs() > 360. || amount % 360. == 0.))
        || (op == 24 && (axis > 6 || !(0.001..=10000.).contains(&amount) || amount == 1.))
    {
        return None;
    }
    let key = |p: &V| p.map(|x| (x + 0.).to_bits());
    let selected: BTreeMap<_, _> = anchors.iter().map(key).zip(centers).collect();
    if selected.len() != anchors.len() {
        return None;
    }
    let mut missing: BTreeSet<_> = selected.keys().copied().collect();
    // Evaluate each welded point once, including points outside the falloff.
    let mut weights = BTreeMap::new();
    let mut budget = 16_777_216usize;
    if radius > 0. {
        for p in &surface.points {
            let k = key(p);
            if selected.contains_key(&k) {
                continue;
            }
            budget = budget.checked_sub(anchors.len())?;
            let mut nearest = radius * radius;
            let mut center = Vec3::ZERO;
            for a in anchors {
                let d = super::point(*p).distance_squared(super::point(*a));
                if d < nearest {
                    nearest = d;
                    center = selected[&key(a)];
                }
            }
            let t = 1. - nearest.sqrt() / radius;
            weights.insert(k, (center, t * t * (3. - 2. * t)));
        }
    }
    let (s, c) = amount.to_radians().sin_cos();
    let mut changed = false;
    let mut constrained = vec![false; surface.points.len()];
    for (vertex, p) in surface.points.iter_mut().enumerate() {
        let k = key(p);
        let (center, weight) = if let Some(&center) = selected.get(&k) {
            missing.remove(&k);
            constrained[vertex] = true;
            (center, 1.)
        } else if let Some(&(center, w)) = weights.get(&k) {
            if w <= 0. {
                continue;
            }
            (center, w)
        } else {
            continue;
        };
        let original = *p;
        if op == 3 {
            for i in 0..3 {
                p[i] += last[i] * weight;
            }
        } else {
            let offset = basis * (super::point(*p) - center);
            let mut next = offset;
            if op == 23 {
                let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
                let (s, c) = if weight == 1. {
                    (s, c)
                } else {
                    (amount * weight).to_radians().sin_cos()
                };
                next[u] = offset[u] * c - offset[v] * s;
                next[v] = offset[u] * s + offset[v] * c;
            } else {
                for i in 0..3 {
                    // 4..=6 exclude X, Y, Z respectively for planar scaling.
                    if axis == 3 || axis == i || (axis >= 4 && axis - 4 != i) {
                        next[i] *= if weight == 1. {
                            amount
                        } else {
                            1. + (amount - 1.) * weight
                        };
                    }
                }
            }
            // Preserve untouched coordinates exactly on the legacy path.
            if mode == 0 {
                for i in 0..3 {
                    if next[i] != offset[i] {
                        p[i] = center[i] + next[i];
                    }
                }
            } else {
                *p = (center + inverse * next).to_array();
            }
        }
        *p = p.map(|x| (x as f32) as f64);
        changed |= *p != original;
    }
    let mut output: Vec<_> = surface.corners.iter().map(|&i| surface.points[i]).collect();
    for ((old, new), ids) in input
        .as_chunks::<3>()
        .0
        .iter()
        .zip(output.as_chunks::<3>().0.iter())
        .zip(surface.corners.as_chunks::<3>().0.iter())
    {
        let complete = ids.iter().all(|&i| constrained[i]);
        // A complete face can rotate past 90 degrees. A partially constrained
        // triangle must not fold over its stationary neighbours.
        if !complete && normal(old).dot(normal(new)) <= 0. {
            return None;
        }
    }
    if !changed || !missing.is_empty() {
        return None;
    }
    let mesh = if closed {
        render_groups(&mut output, labels)?
    } else {
        super::boundary::render(&mut output, labels)?
    };
    input.copy_from_slice(&output);
    Some(mesh)
}

// Split triangles on both sides, keeping the solid closed. Compute each
// shared intersection in increasing axis order so both triangles get the
// same rounded point even when traversing their common edge in reverse.
pub(super) fn cut(input: &[V], labels: &[usize], tool: &[V]) -> Option<Mesh> {
    let &[[axis, distance, 0.]] = tool else {
        return None;
    };
    let k = id(axis)?;
    if k > 2 || !(-100000.0..=100000.).contains(&distance) {
        return None;
    }
    let d = distance as f32 as f64;
    let mut output = Vec::new();
    let mut groups = Vec::new();
    let mut crossed = false;
    for (triangle, &label) in input.as_chunks::<3>().0.iter().zip(labels) {
        let low = triangle.iter().any(|p| p[k] < d);
        let high = triangle.iter().any(|p| p[k] > d);
        if !low || !high {
            output.extend_from_slice(triangle);
            groups.push((label, high));
            continue;
        }
        crossed = true;
        for upper in [false, true] {
            let mut polygon = Vec::with_capacity(4);
            for j in 0..3 {
                let a = triangle[j];
                let b = triangle[(j + 1) % 3];
                if a[k] == d || (a[k] > d) == upper {
                    polygon.push(a)
                }
                let (l, h) = if a[k] < b[k] { (a, b) } else { (b, a) };
                if l[k] < d && d < h[k] {
                    let t = (d - l[k]) / (h[k] - l[k]);
                    let mut p: V = std::array::from_fn(|i| l[i] + (h[i] - l[i]) * t);
                    p[k] = d;
                    polygon.push(p);
                }
            }
            for i in 2..polygon.len() {
                output.extend([polygon[0], polygon[i - 1], polygon[i]]);
                groups.push((label, upper));
            }
        }
        if groups.len() > MAX_TRIANGLES {
            return None;
        }
    }
    if !crossed || groups.len() > MAX_TRIANGLES {
        return None;
    }
    // A cut cannot bend a patch. Flood by source and side across welded
    // edges, independent of rounded normals. A concave patch may split
    // into multiple disconnected islands on the same side of the plane.
    let mut mesh = super::manifold(&mut output)?;
    let mut patches = std::mem::take(&mut mesh.coplanar);
    patches.fill(-1);
    for root in 0..mesh.nf {
        if patches[root] >= 0 {
            continue;
        }
        let group = groups[mesh.original_idx[root]];
        flood(&mesh, root, |i| {
            if patches[i] >= 0 || groups[mesh.original_idx[i]] != group {
                return false;
            }
            patches[i] = root as i32;
            true
        });
    }
    mesh.coplanar = patches;
    super::render(mesh)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cube() -> (Vec<V>, Vec<usize>) {
        let m = crate::extrude_rectangle(1., 1., 1.).unwrap();
        (
            m.indices
                .into_iter()
                .flatten()
                .map(|i| m.positions[i as usize].map(f64::from))
                .collect(),
            m.triangle_to_face.into_iter().map(|v| v as usize).collect(),
        )
    }
    #[test]
    fn transform_welds_and_rejects_stale_or_collapsed_selection() {
        let (input, labels) = cube();
        let mut tool = Vec::new();
        for &p in &input {
            if !tool.contains(&p) {
                tool.push(p)
            }
        }
        tool.push([1., 180., 0.]);
        assert!(transform(&mut input.clone(), &labels, &tool, 23).is_some());
        *tool.last_mut().unwrap() = [3., 2., 0.];
        assert!(transform(&mut input.clone(), &labels, &tool, 24).is_some());
        tool[0][0] = 123.;
        assert!(transform(&mut input.clone(), &labels, &tool, 24).is_none());
        assert!(transform(&mut input.clone(), &labels, &[[0., 0., 0.]], 23).is_none());
    }
    #[test]
    fn extended_frame_checks_anchor_count_membership_and_invertibility() {
        let mut data = vec![
            [-1., 0., 0.],
            [1., 0., 0.],
            [3., 0., 0.],
            [0., 1., 1.],
            [1., 0., 0.],
            [0., 1., 0.],
            [0., 0., 1.],
            [3., 0., 0.],
        ];
        let (_, _, centers) = frame(&data, 4).unwrap();
        assert_eq!(centers, vec![-Vec3::X, 2. * Vec3::X, 2. * Vec3::X]);
        assert_eq!(frame(&data, 3).unwrap().2, vec![2. * Vec3::X; 3]);
        data[3][1] = 3.;
        assert!(frame(&data, 4).is_none());
        data[3] = [0.; 3];
        assert!(frame(&data, 3).is_none());
        data[7][0] = 99.;
        assert!(frame(&data, 2).is_none());
        data[7][0] = 3.;
        data[4] = data[5];
        assert!(frame(&data, 2).is_none());
    }
    #[test]
    fn planar_scale_keeps_the_excluded_coordinate_and_rejects_unknown_planes() {
        let (input, labels) = cube();
        let mut tool = Vec::new();
        for &p in &input {
            if !tool.contains(&p) {
                tool.push(p)
            }
        }
        for axis in 0..3 {
            let mut out = input.clone();
            tool.push([(axis + 4) as f64, 2., 0.]);
            assert!(transform(&mut out, &labels, &tool, 24).is_some());
            tool.pop();
            for (a, b) in input.iter().zip(&out) {
                assert_eq!(a[axis], b[axis]);
            }
            for i in 0..3 {
                if i != axis {
                    assert!(input.iter().zip(&out).any(|(a, b)| a[i] != b[i]));
                }
            }
        }
        tool.push([7., 2., 0.]);
        assert!(transform(&mut input.clone(), &labels, &tool, 24).is_none());
    }
    #[test]
    fn cutting_a_u_separates_disconnected_arms_on_each_cap() {
        let points = [
            [-2., -2.],
            [2., -2.],
            [2., 2.],
            [1., 2.],
            [1., -1.],
            [-1., -1.],
            [-1., 2.],
            [-2., 2.],
        ];
        let source = crate::solid::extrude_profile(&points, 1.).unwrap();
        let input: Vec<_> = source
            .indices
            .iter()
            .flatten()
            .map(|&i| source.positions[i as usize].map(f64::from))
            .collect();
        let labels: Vec<_> = source.faces.iter().map(|&id| id as usize).collect();
        let m = cut(&input, &labels, &[[2., 0., 0.]]).unwrap();
        assert_eq!(m.faces.iter().collect::<BTreeSet<_>>().len(), 18);
        for y in [0., 1.] {
            let arms: BTreeSet<_> = m
                .positions
                .as_chunks::<3>()
                .0
                .iter()
                .zip(&m.faces)
                .filter(|(tri, _)| tri.iter().all(|p| p[1] == y && p[2] >= 0.))
                .map(|(_, face)| *face)
                .collect();
            assert_eq!(arms.len(), 2);
        }
    }
    #[test]
    fn cut_preserves_volume_and_authored_seams() {
        let (input, labels) = cube();
        for x in [-0.25, 0., 0.123] {
            let m = cut(&input, &labels, &[[0., x, 0.]]).unwrap();
            assert_eq!(m.faces.iter().collect::<BTreeSet<_>>().len(), 10);
            let volume: f64 = m
                .positions
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| {
                    let tri: Vec<V> = t.iter().map(|p| p.map(f64::from)).collect();
                    normal(&tri).dot(super::super::point(tri[0])) / 6.
                })
                .sum();
            assert!((volume - 1.).abs() < 1e-6);
        }
        assert!(cut(&input, &labels, &[[1., 1., 0.]]).is_none());
        assert!(cut(&input, &labels, &[[4., 0., 0.]]).is_none());
    }
}
