// SPDX-License-Identifier: Apache-2.0
//! Bounded broad phase for disjoint-index triangle pairs. A shared vertex
//! implies expected contact, so incident pairs are outside this diagnostic.
use glam::DVec3 as V;
use std::collections::BTreeSet;

pub(crate) struct Triangle {
    face: u64,
    ids: [u64; 3],
    points: [V; 3],
    min: V,
    max: V,
}
impl Triangle {
    pub(crate) fn new(face: u64, ids: [u64; 3], points: [V; 3]) -> Self {
        let [a, b, c] = points;
        Self {
            face,
            ids,
            points,
            min: a.min(b).min(c),
            max: a.max(b).max(c),
        }
    }
}

fn contact(a: [V; 3], b: [V; 3], proper: bool) -> bool {
    let edges = |p: [V; 3]| [p[1] - p[0], p[2] - p[1], p[0] - p[2]];
    let x = edges(a);
    let y = edges(b);
    let n = x[0].cross(x[1]);
    let m = y[0].cross(y[1]);
    let eps = 1e-10 * x.iter().chain(&y).map(|e| e.length()).fold(0., f64::max);
    let project = |p: [V; 3], axis: V| {
        let [i, j, k] = p.map(|v| (v - a[0]).dot(axis));
        (i.min(j).min(k), i.max(j).max(k))
    };
    let overlaps = |axis: V, strict: bool| {
        let Some(axis) = axis.try_normalize() else {
            return !strict;
        };
        let (lo, hi) = project(a, axis);
        let (other_lo, other_hi) = project(b, axis);
        let gap = (lo - other_hi).max(other_lo - hi);
        if strict {
            gap < -eps
        } else {
            gap <= eps
        }
    };
    // Face normals, edge cross products and in-plane axes for coplanar faces.
    overlaps(n, proper)
        && overlaps(m, proper)
        && x.iter()
            .all(|u| y.iter().all(|v| overlaps(u.cross(*v), false)))
        && x.iter().all(|u| overlaps(u.cross(n), false))
        && y.iter().all(|v| overlaps(v.cross(m), false))
}

pub(crate) fn scan(mut triangles: Vec<Triangle>, proper: bool) -> (BTreeSet<[u64; 2]>, bool) {
    triangles.sort_unstable_by(|a, b| a.min.x.total_cmp(&b.min.x).then(a.face.cmp(&b.face)));
    let mut pairs = BTreeSet::new();
    let mut budget = 1_000_000;
    for (i, a) in triangles.iter().enumerate() {
        for b in &triangles[i + 1..] {
            if b.min.x > a.max.x {
                break;
            }
            if budget == 0 {
                return (pairs, true);
            }
            budget -= 1;
            if a.face == b.face
                || a.min.cmpgt(b.max).any()
                || b.min.cmpgt(a.max).any()
                || a.ids.iter().any(|v| b.ids.contains(v))
            {
                continue;
            }
            let pair = [a.face.min(b.face), a.face.max(b.face)];
            if !pairs.contains(&pair) && contact(a.points, b.points, proper) {
                pairs.insert(pair);
                if pairs.len() >= 128 {
                    return (pairs, true);
                }
            }
        }
    }
    (pairs, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_crossing_coplanar_and_incident_pairs() {
        let a = [V::ZERO, V::X, V::Y];
        let b = [
            V::new(0.2, 0.2, -1.),
            V::new(0.2, 0.2, 1.),
            V::new(0.9, 0.2, 0.),
        ];
        assert!(contact(a, b, true));
        assert!(contact(a, a, false));
        assert!(!contact(a, a, true));
        assert!(!contact(a, a.map(|v| v + V::new(0.7, 0.7, 0.)), false));
        let (pairs, incomplete) = scan(
            vec![
                Triangle::new(7, [1, 2, 3], a),
                Triangle::new(19, [4, 5, 6], b),
                Triangle::new(8, [1, 2, 3], a),
            ],
            false,
        );
        assert!(!incomplete);
        assert_eq!(pairs, BTreeSet::from([[7, 19], [8, 19]]));
    }
}
