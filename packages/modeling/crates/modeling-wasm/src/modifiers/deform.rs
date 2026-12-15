use super::{child, interpolate, Args, PolyMesh, Vec3, LIMIT_ERROR, MAX_TRIANGLES};
use crate::mesh::edge_key;
use glam::DQuat;
use serde_json::Value;
use std::collections::BTreeMap;

fn points(a: &Args, key: &str) -> Result<Vec<Vec3>, String> {
    let list = a
        .get(usize::MAX, key)
        .and_then(Value::as_array)
        .ok_or("Expected control points")?;
    if !(2..=1024).contains(&list.len()) {
        return Err("Invalid control point count".into());
    }
    list.iter()
        .map(|entry| {
            let p = entry
                .as_array()
                .filter(|p| p.len() == 3)
                .ok_or("Expected three coordinates")?;
            let v = Vec3::from_array(std::array::from_fn(|i| p[i].as_f64().unwrap_or(f64::NAN)));
            if !v.is_finite() {
                return Err("Invalid control point".into());
            }
            Ok(v)
        })
        .collect()
}

pub(super) fn apply(m: &mut PolyMesh, a: &Args) -> Result<(), String> {
    let kind = a.string(0, "kind", "")?;
    let (min, max) = m.bounds();
    let center = (min + max) * 0.5;
    let size = max - min;
    for f in &mut m.faces {
        f.surface = None;
    }
    if kind == "lattice" {
        let cage = points(a, "corners")?;
        if cage.len() != 8 || size.min_element() <= 0. {
            return Err("Expected a volume and eight lattice corners".into());
        }
        for p in &mut m.verts {
            let f = (*p - min) / size;
            *p = cage
                .iter()
                .enumerate()
                .map(|(i, q)| {
                    // Bit 0 is X, bit 1 Y, bit 2 Z, matching the viewport handles.
                    let mut weight = 1.;
                    for j in 0..3 {
                        weight *= if i & (1 << j) != 0 { f[j] } else { 1. - f[j] };
                    }
                    *q * weight
                })
                .sum();
        }
        return Ok(());
    }

    let axis = match a.string(1, "axis", "z")?.as_str() {
        "x" => 0,
        "y" => 1,
        "z" => 2,
        _ => return Err("Invalid deformation axis".into()),
    };
    let along = [Vec3::X, Vec3::Y, Vec3::Z][axis];
    let across = if axis == 2 { Vec3::X } else { Vec3::Z };
    let side = along.cross(across);
    let span = size[axis];
    if span <= 0. {
        return Err("Zero deformation span".into());
    }
    let steps = a.count(3, "subdivs", 8, 128)?;
    if steps == 0 {
        return Err("Expected positive subdivisions".into());
    }
    let mut cuts: Vec<_> = (1..steps)
        .map(|j| min[axis] + span * j as f64 / steps as f64)
        .collect();
    let curve = match kind.as_str() {
        "curve" => {
            let path = Curve::new(points(a, "path")?, along)?;
            for &t in &path.distances[1..path.distances.len() - 1] {
                cuts.push(min[axis] + span * t);
            }
            cuts.sort_by(f64::total_cmp);
            cuts.dedup_by(|a, b| (*a - *b).abs() <= span * 1e-8);
            if cuts.len() > 256 {
                return Err(LIMIT_ERROR.into());
            }
            Some(path)
        }
        "taper" | "bend" | "twist" => None,
        _ => return Err("Unknown deformation".into()),
    };
    let amount = if kind == "taper" {
        a.num(2, "factor", 0.5)?.clamp(-0.95, 4.)
    } else if curve.is_none() {
        a.num(2, "angle", 45.)?.to_radians()
    } else {
        0.
    };
    slice(m, &cuts, axis)?;
    for p in &mut m.verts {
        let delta = *p - center;
        let t = delta[axis] / span;
        let lateral = delta - along * delta[axis];
        *p = if let Some(path) = &curve {
            path.sample(t + 0.5, lateral)
        } else if kind == "twist" {
            center + along * delta[axis] + DQuat::from_axis_angle(along, amount * t) * lateral
        } else if kind == "taper" {
            *p + lateral * ((t + 0.5) * amount)
        } else if amount.abs() > 1e-5 {
            let r = span / amount;
            let offset = r - delta.dot(across);
            let (s, c) = (amount * t).sin_cos();
            center + along * (offset * s) + across * (r - offset * c) + side * delta.dot(side)
        } else {
            *p
        };
    }
    Ok(())
}

// Move perpendicular cross sections along arc length. Transporting the frame
// by the shortest rotation avoids roll when a path changes direction.
struct Curve {
    points: Vec<Vec3>,
    distances: Vec<f64>,
    frames: Vec<DQuat>,
}
impl Curve {
    fn new(points: Vec<Vec3>, along: Vec3) -> Result<Self, String> {
        let mut distances = vec![0.];
        let mut total = 0.;
        let mut directions = Vec::new();
        for pair in points.windows(2) {
            let edge = pair[1] - pair[0];
            directions.push(edge.try_normalize().ok_or("Repeated curve point")?);
            total += edge.length();
            distances.push(total);
        }
        if !total.is_finite() {
            return Err("Invalid curve length".into());
        }
        for d in &mut distances {
            *d /= total;
        }
        let mut last = along;
        let mut rotation = DQuat::IDENTITY;
        let mut frames = Vec::new();
        for j in 0..points.len() {
            let tangent = (directions[j.saturating_sub(1)]
                + directions[j.min(directions.len() - 1)])
            .try_normalize()
            .ok_or("Curve reverses direction")?;
            rotation = (DQuat::from_rotation_arc(last, tangent) * rotation).normalize();
            frames.push(rotation);
            last = tangent;
        }
        Ok(Self {
            points,
            distances,
            frames,
        })
    }
    fn sample(&self, t: f64, offset: Vec3) -> Vec3 {
        let t = t.clamp(0., 1.);
        let j = self
            .distances
            .partition_point(|&d| d < t)
            .clamp(1, self.points.len() - 1);
        let u = (t - self.distances[j - 1]) / (self.distances[j] - self.distances[j - 1]);
        self.points[j - 1].lerp(self.points[j], u)
            + self.frames[j - 1].slerp(self.frames[j], u) * offset
    }
}

// Intersect each triangle with consecutive slabs. A crossing is identified
// by its original edge and plane, so both faces share a single mesh vertex
// while retaining independent UV and color values at the seam.
fn slice(m: &mut PolyMesh, cuts: &[f64], axis: usize) -> Result<(), String> {
    if cuts.is_empty() {
        return Ok(());
    }
    // Trigonometric samples can differ from an exact plane by a few ulps.
    // Classify each vertex once to avoid creating slivers at existing rings.
    let (min, max) = m.bounds();
    let tolerance = (max[axis] - min[axis]) * 1e-8;
    for p in &mut m.verts {
        let index = cuts.partition_point(|&d| d < p[axis] - tolerance);
        if let Some(&plane) = cuts.get(index) {
            if (plane - p[axis]).abs() <= tolerance {
                p[axis] = plane;
            }
        }
    }
    let mut tag_budget = super::TAG_BUDGET;
    let mut out = Vec::new();
    let mut crossings = BTreeMap::new();
    let mut count = 0;
    for (fi, f) in m.faces.iter().enumerate() {
        let triangles = m.triangulate_face_corners(fi);
        if triangles.len() != f.verts.len() - 2 {
            return Err("Invalid deformation polygon".into());
        }
        for tri in triangles {
            let z = tri.map(|j| m.verts[f.verts[j]][axis]);
            let first = cuts.partition_point(|&c| c <= z[0].min(z[1]).min(z[2]));
            let last = cuts
                .partition_point(|&c| c < z[0].max(z[1]).max(z[2]))
                .max(first);
            if count + last - first + 1 > MAX_TRIANGLES {
                return Err(LIMIT_ERROR.into());
            }
            for slab in first..=last {
                let low = if slab > 0 {
                    cuts[slab - 1]
                } else {
                    f64::NEG_INFINITY
                };
                let high = cuts.get(slab).copied().unwrap_or(f64::INFINITY);
                let mut part = child(f, &mut tag_budget)?;
                for j in 0..3 {
                    let k = (j + 1) % 3;
                    let (a, b) = (tri[j], tri[k]);
                    let (v, w) = (f.verts[a], f.verts[b]);
                    let mut corner = |id, t| {
                        part.verts.push(id);
                        if f.uvs.len() == f.verts.len() {
                            part.uvs.push(interpolate(f.uvs[a], f.uvs[b], t));
                        }
                        if f.colors.len() == f.verts.len() {
                            part.colors.push(interpolate(f.colors[a], f.colors[b], t));
                        }
                    };
                    if z[j] >= low && z[j] <= high {
                        corner(v, 0.);
                    }
                    let mut planes = [(slab, low), (slab + 1, high)];
                    if z[j] > z[k] {
                        planes.reverse();
                    }
                    for (index, plane) in planes {
                        if plane > z[j].min(z[k]) && plane < z[j].max(z[k]) {
                            let t = (plane - z[j]) / (z[k] - z[j]);
                            let id =
                                *crossings.entry((edge_key(v, w), index)).or_insert_with(|| {
                                    let mut p = m.verts[v].lerp(m.verts[w], t);
                                    p[axis] = plane;
                                    m.verts.push(p);
                                    m.verts.len() - 1
                                });
                            corner(id, t);
                        }
                    }
                }
                if part.verts.len() >= 3 {
                    count += part.verts.len() - 2;
                    if count > MAX_TRIANGLES || m.verts.len() > 3 * MAX_TRIANGLES {
                        return Err(LIMIT_ERROR.into());
                    }
                    out.push(part);
                }
            }
        }
    }
    m.faces = out;
    Ok(())
}
