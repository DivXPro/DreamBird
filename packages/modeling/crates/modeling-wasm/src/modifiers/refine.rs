use super::{
    child, edges, interpolate, triangle_count, Args, PolyMesh, Vec3, LIMIT_ERROR, MAX_TRIANGLES,
};
use crate::mesh::edge_key;
use serde_json::Value;
use std::collections::BTreeMap;

pub(super) fn solidify(m: &mut PolyMesh, thickness: f64) -> Result<(), String> {
    if !thickness.is_finite() || thickness <= 0. {
        return Err("Thickness must be positive".into());
    }
    let n = m.verts.len();
    let faces = m.faces.len();
    let count = triangle_count(m)?;
    if count * 2 > MAX_TRIANGLES || n * 2 > 3 * MAX_TRIANGLES {
        return Err(LIMIT_ERROR.into());
    }

    let mut directed = BTreeMap::new();
    let mut normals = vec![Vec3::ZERO; n];
    for (i, f) in m.faces.iter().enumerate() {
        let normal = m.face_normal(i);
        for (a, b) in edges(f) {
            normals[a] += normal;
            if directed.insert((a, b), i).is_some() {
                return Err("Inconsistent winding".into());
            }
        }
    }
    let rim: Vec<_> = directed
        .iter()
        .filter(|((a, b), _)| !directed.contains_key(&(*b, *a)))
        .collect();
    if 2 * (count + rim.len()) > MAX_TRIANGLES {
        return Err(LIMIT_ERROR.into());
    }

    // Project the displacement onto the adjacent planes. For a right angle,
    // this offsets both planes by the requested thickness along their normals.
    let mut projection = vec![0.; n];
    let mut valence = vec![0; n];
    for normal in &mut normals {
        *normal = normal.normalize_or_zero();
    }
    for (i, f) in m.faces.iter().enumerate() {
        let normal = m.face_normal(i);
        for &v in &f.verts {
            projection[v] += normals[v].dot(normal);
            valence[v] += 1;
        }
    }
    for v in 0..n {
        let miter = if valence[v] == 0 {
            1.
        } else {
            (projection[v] / valence[v] as f64).max(0.25)
        };
        m.add_vert(m.verts[v] + normals[v] * (thickness / miter));
    }
    let mut tag_budget = super::TAG_BUDGET;
    for i in 0..faces {
        super::reserve_tags(&mut tag_budget, &m.faces[i])?;
        let mut outside = m.faces[i].clone();
        outside.surface = None;
        outside.lineage = m.alloc_lineage();
        for v in &mut outside.verts {
            *v += n;
        }
        m.faces.push(outside);
        let inner = &mut m.faces[i];
        inner.reverse();
        inner.surface = None;
    }
    for (&(a, b), &i) in rim {
        let mut wall = child(&m.faces[i], &mut tag_budget)?;
        wall.lineage = m.alloc_lineage();
        wall.verts = vec![a, b, b + n, a + n];
        m.faces.push(wall);
    }
    Ok(())
}

pub(super) fn subsurf(m: &mut PolyMesh, a: &Args) -> Result<(), String> {
    let levels = a.count(0, "levels", 1, 128)?;
    let crease = match a.get(1, "crease") {
        None | Some(Value::Bool(false)) => None,
        Some(Value::Bool(true)) => Some(45_f64.to_radians().cos()),
        _ => Some(
            a.num(1, "crease", f64::NAN)?
                .clamp(0., 180.)
                .to_radians()
                .cos(),
        ),
    };
    // The first pass generates one quad per corner. Subsequent passes
    // quadruple that count. Reject excessive depth before refining anything.
    let mut count = m.faces.iter().map(|f| f.verts.len()).sum::<usize>() * 2;
    for _ in 0..levels {
        if count > MAX_TRIANGLES {
            return Err(LIMIT_ERROR.into());
        }
        count *= 4;
    }
    for _ in 0..levels {
        refine(m, crease)?;
    }
    Ok(())
}

#[derive(Default)]
struct Star {
    face_sum: Vec3,
    midpoint_sum: Vec3,
    sharp_sum: Vec3,
    degree: usize,
    sharp: usize,
}

fn refine(m: &mut PolyMesh, threshold: Option<f64>) -> Result<(), String> {
    let mut next = m.verts.clone();
    let mut stars: Vec<Star> = (0..next.len()).map(|_| Star::default()).collect();
    let center_start = next.len();
    let mut edge_faces = BTreeMap::<_, Vec<usize>>::new();
    let mut normals = Vec::with_capacity(m.faces.len());
    for (i, f) in m.faces.iter().enumerate() {
        let center = f.verts.iter().map(|&v| m.verts[v]).sum::<Vec3>() / f.verts.len() as f64;
        next.push(center);
        normals.push(m.face_normal(i));
        for (a, b) in edges(f) {
            stars[a].face_sum += center;
            edge_faces.entry(edge_key(a, b)).or_default().push(i);
        }
    }
    if next.len() + edge_faces.len() > 3 * MAX_TRIANGLES {
        return Err(LIMIT_ERROR.into());
    }
    let mut edge_ids = BTreeMap::new();
    for ((a, b), faces) in edge_faces {
        if faces.len() > 2 {
            return Err("Non-manifold subdivision edge".into());
        }
        let midpoint = (m.verts[a] + m.verts[b]) * 0.5;
        let sharp = faces.len() == 1
            || threshold
                .is_some_and(|limit| normals[faces[0]].dot(normals[faces[1]]) < limit - 1e-10);
        let p = if sharp {
            midpoint
        } else {
            midpoint * 0.5 + (next[center_start + faces[0]] + next[center_start + faces[1]]) * 0.25
        };
        edge_ids.insert((a, b), next.len());
        next.push(p);
        for (v, w) in [(a, b), (b, a)] {
            let s = &mut stars[v];
            s.degree += 1;
            s.midpoint_sum += midpoint;
            if sharp {
                s.sharp += 1;
                s.sharp_sum += m.verts[w];
            }
        }
    }
    // Catmull-Clark vertex rule, with cubic boundary and fixed corner rules.
    for (i, s) in stars.iter().enumerate() {
        let p = m.verts[i];
        let n = s.degree as f64;
        next[i] = match s.sharp {
            0 | 1 if s.degree >= 3 => ((s.face_sum + 2. * s.midpoint_sum) / n + (n - 3.) * p) / n,
            2 => 0.75 * p + 0.125 * s.sharp_sum,
            _ => p,
        };
    }

    let mut tag_budget = super::TAG_BUDGET;
    let mut quads = Vec::new();
    for (i, f) in m.faces.iter().enumerate() {
        let n = f.verts.len();
        let uv = mean(&f.uvs, n);
        let color = mean(&f.colors, n);
        for j in 0..n {
            let k = (j + 1) % n;
            let h = (j + n - 1) % n;
            let v = f.verts[j];
            let mut quad = child(f, &mut tag_budget)?;
            quad.verts = vec![
                v,
                edge_ids[&edge_key(v, f.verts[k])],
                center_start + i,
                edge_ids[&edge_key(f.verts[h], v)],
            ];
            if let Some(center) = uv {
                quad.uvs = attributes(&f.uvs, center, j, k, h);
            }
            if let Some(center) = color {
                quad.colors = attributes(&f.colors, center, j, k, h);
            }
            quads.push(quad);
        }
    }
    m.verts = next;
    m.faces = quads;
    Ok(())
}

fn mean<const N: usize>(values: &[[f32; N]], n: usize) -> Option<[f32; N]> {
    (values.len() == n).then(|| {
        std::array::from_fn(|j| (values.iter().map(|a| a[j] as f64).sum::<f64>() / n as f64) as f32)
    })
}
fn attributes<const N: usize>(
    values: &[[f32; N]],
    center: [f32; N],
    j: usize,
    k: usize,
    h: usize,
) -> Vec<[f32; N]> {
    vec![
        values[j],
        interpolate(values[j], values[k], 0.5),
        center,
        interpolate(values[h], values[j], 0.5),
    ]
}
