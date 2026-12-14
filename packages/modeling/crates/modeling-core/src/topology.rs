//! Flat triangle streams at the ABI boundary. Weld UV/normal seams before
//! building half-edges. All final checks run at render (f32) precision.
mod features;
use crate::solid::Mesh;
use golf_boolmesh::{prelude::*, Vec3};
use std::collections::BTreeSet;

pub const MAX_TRIANGLES: usize = 16384;
pub const PATCH: u32 = 65536;
type V = [f64; 3];

fn point(v: V) -> Vec3 {
    Vec3::from_array(v)
}
fn normal(t: &[V]) -> Vec3 {
    (point(t[1]) - point(t[0])).cross(point(t[2]) - point(t[0]))
}

fn manifold(soup: &mut [V]) -> Option<Manifold> {
    if !(12..=3 * MAX_TRIANGLES).contains(&soup.len()) || !soup.len().is_multiple_of(3) {
        return None;
    }
    for x in soup.iter_mut().flatten() {
        if !(-100000.0..=100000.0).contains(x) {
            return None;
        }
        *x = (*x as f32) as f64 + 0.;
    }
    let mut directed = BTreeSet::new();
    let mut volume = 0.;
    let origin = point(soup[0]);
    for tri in soup.as_chunks::<3>().0.iter() {
        let n = normal(tri);
        if n.length_squared() < 1e-24 {
            return None;
        }
        volume += (point(tri[0]) - origin).dot(n);
        for j in 0..3 {
            if !directed.insert((tri[j].map(f64::to_bits), tri[(j + 1) % 3].map(f64::to_bits))) {
                return None;
            }
        }
    }
    if volume <= 0. || directed.iter().any(|(a, b)| !directed.contains(&(*b, *a))) {
        return None;
    }
    let m = Manifold::new(soup.as_flattened(), &(0..soup.len()).collect::<Vec<_>>()).ok()?;
    // An isolated vertex shared by two shells has two disjoint one-rings.
    let mut visited = vec![false; m.hs.len()];
    let mut vertices = vec![false; m.ps.len()];
    for (i, h) in m.hs.iter().enumerate() {
        if visited[i] {
            continue;
        }
        if vertices[h.tail] {
            return None;
        }
        vertices[h.tail] = true;
        let mut k = i;
        while !visited[k] {
            visited[k] = true;
            let pair = m.hs[k].pair;
            k = pair / 3 * 3 + (pair + 1) % 3;
        }
        if k != i {
            return None;
        }
    }
    Some(m)
}

fn render(m: Manifold) -> Option<Mesh> {
    let mut out = Mesh::default();
    for (i, tri) in m.hs.as_chunks::<3>().0.iter().enumerate() {
        let n = m.fns[i];
        if !n.is_finite() {
            return None;
        }
        let u = n.any_orthonormal_vector();
        let v = n.cross(u);
        let base = (i * 3) as u32;
        for (j, h) in tri.iter().enumerate() {
            let p = m.ps[h.tail];
            out.positions.push(p.to_array().map(|x| x as f32));
            out.normals.push(n.to_array().map(|x| x as f32));
            out.uv.push([p.dot(u) as f32, p.dot(v) as f32]);
            if i < h.pair / 3 && m.coplanar[i] != m.coplanar[h.pair / 3] {
                out.edges
                    .push([base + j as u32, base + ((j + 1) % 3) as u32]);
            }
        }
        out.indices.push([base, base + 1, base + 2]);
        out.faces.push(PATCH + m.coplanar[i] as u32);
    }
    (!out.edges.is_empty()).then_some(out)
}

/// 0/1/2 = union, difference, intersection. 3 = translate selected welded
/// vertices (last vector is the delta). 4 = bisect both halves of a crease.
pub fn modify(a: &mut [V], b: &mut [V], op: u32) -> Option<Mesh> {
    let m = manifold(a)?;
    let mut result = match op {
        5 => return features::face(&m, b),
        6 => return features::chamfer(&m, b),
        0..=2 => {
            let tool = manifold(b)?;
            let kind = [OpType::Add, OpType::Subtract, OpType::Intersect]
                .into_iter()
                .nth(op as usize)?;
            let r = compute_boolean(&m, &tool, kind).ok()?;
            if r.nf > MAX_TRIANGLES {
                return None;
            }
            r.hs.iter().map(|h| r.ps[h.tail].to_array()).collect()
        }
        3 => {
            let (delta, anchors) = b.split_last()?;
            let mut missing: BTreeSet<_> = anchors.iter().map(|a| a.map(f64::to_bits)).collect();
            if missing.is_empty() || missing.len() != anchors.len() {
                return None;
            }
            let selected = missing.clone();
            let mut moved = a.to_vec();
            for (old, new) in a
                .as_chunks::<3>()
                .0
                .iter()
                .zip(moved.as_chunks_mut::<3>().0.iter_mut())
            {
                for p in new.iter_mut() {
                    let key = p.map(f64::to_bits);
                    if selected.contains(&key) {
                        missing.remove(&key);
                        *p = (point(*p) + point(*delta)).to_array();
                    }
                }
                if normal(old).dot(normal(new)) <= 0. {
                    return None;
                }
            }
            if !missing.is_empty() {
                return None;
            }
            moved
        }
        4 if b.len() == 2 => {
            let mid = ((point(b[0]) + point(b[1])) * 0.5).to_array();
            let mut split = Vec::new();
            for t in a.as_chunks::<3>().0.iter() {
                if let Some(i) = (0..3).find(|&j| b.contains(&t[j]) && b.contains(&t[(j + 1) % 3]))
                {
                    let c = t[(i + 2) % 3];
                    split.extend([t[i], mid, c, mid, t[(i + 1) % 3], c]);
                } else {
                    split.extend_from_slice(t);
                }
            }
            if split.len() != a.len() + 6 {
                return None;
            }
            split
        }
        _ => return None,
    };
    render(manifold(&mut result)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cube(x: f64) -> Vec<V> {
        let m = crate::extrude_rectangle(1., 1., 1.).unwrap();
        m.indices
            .into_iter()
            .flatten()
            .map(|i| {
                let mut p = m.positions[i as usize].map(f64::from);
                p[0] += x;
                p
            })
            .collect()
    }
    #[test]
    fn csg_and_degenerate_operands() {
        for (op, want) in [(0, 1.5), (1, 0.5), (2, 0.5)] {
            let r = modify(&mut cube(0.), &mut cube(0.5), op).unwrap();
            let vol: f64 = r
                .positions
                .chunks(3)
                .map(|tri| {
                    let t: Vec<_> = tri.iter().map(|p| p.map(f64::from)).collect();
                    normal(&t).dot(point(t[0])) / 6.
                })
                .sum();
            assert!((vol - want).abs() < 1e-6);
            let perimeter: f64 = r
                .edges
                .iter()
                .map(|e| {
                    let [a, b] = e.map(|i| point(r.positions[i as usize].map(f64::from)));
                    a.distance(b)
                })
                .sum();
            assert!((perimeter - 4. * (want + 2.)).abs() < 1e-6);
        }
        assert!(modify(&mut cube(0.), &mut cube(0.), 1).is_none());
        assert!(modify(&mut cube(0.), &mut cube(2.), 2).is_none());
        assert!(modify(&mut cube(0.), &mut cube(1.), 0).is_some());
        assert!(modify(&mut cube(0.), &mut cube(2.)[..33], 0).is_none());
    }
    #[test]
    fn welded_edits() {
        let mut anchors = [[-0.5, 0., 0.5], [0.5, 0., 0.5]];
        let r = modify(&mut cube(0.), &mut anchors, 4).unwrap();
        assert_eq!(r.faces.len(), 14);
        assert_eq!(r.edges.len(), 13);
        assert!(modify(&mut cube(0.), &mut [anchors[0], [0., 0.1, 0.]], 3).is_some());
        assert!(modify(&mut cube(0.), &mut [anchors[0], [1., 0., 0.]], 3).is_none());
    }

    #[test]
    fn inset_extrude_and_chamfer() {
        let mut front = [[0., 0., 0.], [1., 0., 0.], [0.1, 0., 0.]];
        let inset = modify(&mut cube(0.), &mut front, 5).unwrap();
        assert_eq!(inset.edges.len(), 16);
        assert_eq!(inset.faces.iter().collect::<BTreeSet<_>>().len(), 7);
        front[2] = [0.1, 0.3, 0.];
        let raised = modify(&mut cube(0.), &mut front, 5).unwrap();
        assert!(raised.positions.iter().any(|v| v[2] == 0.8));
        front[2] = [0.51, 0., 0.];
        assert!(modify(&mut cube(0.), &mut front, 5).is_none());
        let mut edge = [[-0.5, 0., 0.5], [0.5, 0., 0.5], [0.1, 0., 0.]];
        let clipped = modify(&mut cube(0.), &mut edge, 6).unwrap();
        assert!(clipped.positions.iter().all(|p| p[2] - p[1] <= 0.40001));
        edge[2][0] = 1.;
        assert!(modify(&mut cube(0.), &mut edge, 6).is_none());
    }
}
