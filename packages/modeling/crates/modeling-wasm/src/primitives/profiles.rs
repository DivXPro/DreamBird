use super::*;
use glam::{DQuat, DVec2 as Point};
use serde_json::Value;

fn list(value: Option<&Value>, min: usize, max: usize) -> Result<&[Value], String> {
    match value {
        Some(Value::Array(v)) if (min..=max).contains(&v.len()) => Ok(v),
        _ => Err(format!("Expected a list of {min} to {max} entries")),
    }
}

fn number(v: &Value) -> Result<f64, String> {
    v.as_f64()
        .filter(|x| x.is_finite() && x.abs() <= 100_000.)
        .ok_or_else(|| "Invalid coordinate".into())
}

fn edges<T: Copy>(points: &[T]) -> impl Iterator<Item = (T, T)> + '_ {
    points
        .iter()
        .copied()
        .zip(points.iter().copied().cycle().skip(1))
}

fn touches(a: Point, b: Point, c: Point, d: Point) -> bool {
    if a.max(b).cmplt(c.min(d)).any() || c.max(d).cmplt(a.min(b)).any() {
        return false;
    }
    let opposite = |a: Point, b: Point, c: Point, d: Point| {
        (b - a).perp_dot(c - a) * (b - a).perp_dot(d - a) <= 0.
    };
    opposite(a, b, c, d) && opposite(c, d, a, b)
}

fn contains(p: &[Point], q: Point) -> bool {
    edges(p)
        .filter(|&(a, b)| {
            (a.y > q.y) != (b.y > q.y) && q.x < a.x + (q.y - a.y) * (b.x - a.x) / (b.y - a.y)
        })
        .count()
        % 2
        == 1
}

fn profile(value: Option<&Value>) -> Result<Vec<Point>, String> {
    let mut p = list(value, 3, 128)?
        .iter()
        .map(|v| {
            let xy = list(Some(v), 2, 2)?;
            Ok::<_, String>(Point::new(number(&xy[0])?, number(&xy[1])?))
        })
        .collect::<Result<Vec<_>, _>>()?;
    if p.first() == p.last() {
        p.pop();
    }
    let area = edges(&p).map(|(a, b)| a.perp_dot(b)).sum::<f64>();
    if area == 0. {
        return Err("Zero-area section".into());
    }
    for (i, (a, b)) in edges(&p).enumerate() {
        let prev = p[(i + p.len() - 1) % p.len()];
        if a == b || ((prev - a).perp_dot(b - a) == 0. && (prev - a).dot(b - a) > 0.) {
            return Err("Invalid profile edge".into());
        }
        for (j, (c, d)) in edges(&p).enumerate().skip(i + 2) {
            if (j + 1) % p.len() != i && touches(a, b, c, d) {
                return Err("Self-crossing section".into());
            }
        }
    }
    if area < 0. {
        p[1..].reverse();
    }
    Ok(p)
}

pub(super) fn extrude(a: &Args) -> Solid {
    let outline = profile(a.get(0, "profile"))?;
    let from = a.num(1, "z0", f64::NAN)?;
    let to = a.num(2, "z1", f64::NAN)?;
    if from == to {
        return Err("Zero extrusion length".into());
    }
    let mut loops = vec![outline];
    let mut total = loops[0].len();
    if let Some(value) = a.get(3, "holes") {
        for v in list(Some(value), 0, 32)? {
            let mut hole = profile(Some(v))?;
            total += hole.len();
            // Bound pairwise visibility and ear tests independently of the mesh budget.
            if total > 1024 {
                return Err("Too many profile points".into());
            }
            if !contains(&loops[0], hole[0])
                || loops
                    .iter()
                    .skip(1)
                    .any(|p| contains(p, hole[0]) || contains(&hole, p[0]))
                || loops
                    .iter()
                    .any(|p| edges(p).any(|(a, b)| edges(&hole).any(|(c, d)| touches(a, b, c, d))))
            {
                return Err("Holes must be disjoint and inside the outline".into());
            }
            hole.reverse();
            loops.push(hole);
        }
    }
    let mut m = PolyMesh::new();
    let points = loops.iter().flatten().copied().collect::<Vec<_>>();
    let low = ring(&mut m, points.iter().map(|p| p.extend(from.min(to))));
    let high = ring(&mut m, points.iter().map(|p| p.extend(from.max(to))));
    let mut start = 0;
    let mut holes = Vec::new();
    for p in &loops {
        let end = start + p.len();
        bridge(&mut m, &low[start..end], &high[start..end], false);
        if start != 0 {
            let right = (start..end)
                .max_by(|&i, &j| points[i].x.total_cmp(&points[j].x))
                .unwrap();
            holes.push((right, start, end));
        }
        start = end;
    }
    let mut face = low[..loops[0].len()].to_vec();
    if holes.is_empty() {
        cap(&mut m, &face, false);
        cap(&mut m, &high, true);
        return Ok(m);
    }
    // Cut a temporary seam from each hole to the nearest visible vertex.
    // Rightmost-first permits a hole to use an already connected hole as its anchor.
    holes.sort_by(|a, b| points[b.0].x.total_cmp(&points[a.0].x));
    for (i, first, end) in holes {
        let p = points[i];
        let mut candidates = (0..face.len())
            .filter(|&j| points[face[j]].x >= p.x)
            .collect::<Vec<_>>();
        candidates.sort_by(|&a, &b| {
            p.distance_squared(points[face[a]])
                .total_cmp(&p.distance_squared(points[face[b]]))
        });
        let anchor = candidates
            .into_iter()
            .find(|&j| {
                let q = points[face[j]];
                let mid = (p + q) * 0.5;
                if !contains(&loops[0], mid) || loops[1..].iter().any(|h| contains(h, mid)) {
                    return false;
                }
                let obstructs = |(a, b): (Point, Point)| {
                    if a == p || a == q || b == p || b == q {
                        let other = if a == p || a == q { b } else { a };
                        (q - p).perp_dot(other - p) == 0. && (other - p).dot(other - q) < 0.
                    } else {
                        touches(p, q, a, b)
                    }
                };
                !loops.iter().any(|r| edges(r).any(obstructs))
                    && !edges(&face).any(|(u, v)| obstructs((points[u], points[v])))
            })
            .ok_or("Cannot connect profile hole")?;
        let q = face[anchor];
        face.splice(anchor + 1..anchor + 1, (i..end).chain(first..=i).chain([q]));
    }
    let count = face.len() - 2;
    let temp = m.add_face(face, 0, None);
    let tris = m.triangulate_face(temp);
    m.faces.pop();
    if tris.len() != count {
        return Err("Failed to cap profile".into());
    }
    for [a, b, c] in tris {
        m.add_face(vec![c, b, a], 0, None);
        m.add_face(vec![high[a], high[b], high[c]], 0, None);
    }
    Ok(m)
}

// If there are spare samples, retain each corner and subdivide the longest
// intervals first. At low resolutions sample uniformly by arc length.
fn resample(p: &[Point], n: usize) -> Vec<Point> {
    let lengths = edges(p).map(|(a, b)| a.distance(b)).collect::<Vec<_>>();
    if n < p.len() {
        let step = lengths.iter().sum::<f64>() / n as f64;
        let (mut i, mut s) = (0, 0.);
        return (0..n)
            .map(|j| {
                let t = j as f64 * step;
                while i + 1 < p.len() && s + lengths[i] < t {
                    s += lengths[i];
                    i += 1;
                }
                p[i].lerp(p[(i + 1) % p.len()], (t - s) / lengths[i])
            })
            .collect();
    }
    let mut counts = vec![1; p.len()];
    for _ in p.len()..n {
        let ratio = |i: usize| lengths[i] / counts[i] as f64;
        let longest = (0..p.len())
            .max_by(|&i, &j| ratio(i).total_cmp(&ratio(j)))
            .unwrap();
        counts[longest] += 1;
    }
    edges(p)
        .zip(counts)
        .flat_map(|((a, b), k)| (0..k).map(move |i| a.lerp(b, i as f64 / k as f64)))
        .collect()
}

// Successive sections may have different orientations. Explicit triangles
// keep the resulting non-planar strips well-defined for selection and export.
fn stitch(m: &mut PolyMesh, rows: &[Vec<usize>], closed: bool) {
    let n = rows[0].len();
    for (a, b) in rows
        .iter()
        .zip(rows.iter().cycle().skip(1))
        .take(rows.len() - usize::from(!closed))
    {
        for i in 0..n {
            let j = (i + 1) % n;
            m.add_face(vec![a[i], a[j], b[j]], 0, None);
            m.add_face(vec![a[i], b[j], b[i]], 0, None);
        }
    }
    if !closed {
        cap(m, &rows[0], false);
        cap(m, rows.last().unwrap(), true);
    }
}

pub(super) fn loft(a: &Args) -> Solid {
    let mut m = PolyMesh::new();
    let sections = list(a.get(0, "sections"), 2, 64)?;
    let n = segments(a, 1, 24)?;
    budget(2 * n * sections.len() - 4)?;
    let mut rows: Vec<Vec<usize>> = Vec::new();
    let mut prev = f64::NEG_INFINITY;
    for section in sections {
        let pair = list(Some(section), 2, 2)?;
        let z = number(&pair[0])?;
        if z <= prev {
            return Err("Expected increasing section heights".into());
        }
        prev = z;
        let outline = profile(Some(&pair[1]))?;
        let mut samples = resample(&outline, n);
        // A loop's first point is an editing detail. Match each ring to
        // its predecessor before stitching, or starting on the far side
        // of a section would make the side triangles cross one another.
        if let Some(last) = rows.last() {
            let error = |shift: usize| {
                last.iter()
                    .enumerate()
                    .map(|(i, &id)| {
                        let p = m.verts[id];
                        Point::new(p.x, p.y).distance_squared(samples[(i + shift) % n])
                    })
                    .sum::<f64>()
            };
            let shift = (0..n)
                .min_by(|&i, &j| error(i).total_cmp(&error(j)))
                .unwrap_or(0);
            samples.rotate_left(shift);
        }
        rows.push(ring(&mut m, samples.into_iter().map(|p| p.extend(z))));
    }
    stitch(&mut m, &rows, false);
    Ok(m)
}

pub(super) fn sweep(a: &Args) -> Solid {
    let shape = profile(a.get(0, "profile"))?;
    let mut path = list(a.get(1, "path"), 2, 128)?
        .iter()
        .map(|p| {
            let xyz = list(Some(p), 3, 3)?;
            Ok::<_, String>(Vec3::new(
                number(&xyz[0])?,
                number(&xyz[1])?,
                number(&xyz[2])?,
            ))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let twist = a.num(2, "twist", 0.)?.to_radians();
    let scale = a.num(3, "scale_end", 1.)?;
    let closed = a.flag(4, "closed", false)?;
    if closed && path.first() == path.last() {
        path.pop();
    }
    let n = path.len();
    if scale <= 0. || (closed && n < 3) {
        return Err("Invalid sweep".into());
    }
    budget(2 * shape.len() * n)?;
    let mut length = vec![0.];
    let mut dirs = Vec::new();
    for (a, b) in edges(&path).take(if closed { n } else { n - 1 }) {
        dirs.push((b - a).try_normalize().ok_or("Repeated path point")?);
        length.push(length.last().unwrap() + a.distance(b));
    }
    let total = *length.last().unwrap();
    let mut tangents = Vec::new();
    for i in 0..n {
        tangents.push(if !closed && i == 0 {
            dirs[0]
        } else if !closed && i == n - 1 {
            dirs[i - 1]
        } else {
            (dirs[(i + n - 1) % n] + dirs[i])
                .try_normalize()
                .ok_or("Sweep reverses direction")?
        });
    }
    // Parallel transport avoids arbitrary flips when crossing a reference axis.
    // On a loop, unwind the residual frame rotation over the whole path.
    let t = tangents[0];
    let seed = if t.x.abs() < 0.9 { Vec3::X } else { Vec3::Y };
    let mut axes = vec![(seed - t * t.dot(seed)).normalize()];
    for (i, (a, b)) in edges(&tangents).enumerate() {
        axes.push(DQuat::from_rotation_arc(a, b) * axes[i]);
    }
    let correction = if closed {
        t.dot(axes[n].cross(axes[0])).atan2(axes[n].dot(axes[0]))
    } else {
        0.
    };
    let mut m = PolyMesh::new();
    let mut rows = Vec::new();
    for i in 0..n {
        let fraction = length[i] / total;
        let x = DQuat::from_axis_angle(tangents[i], (twist + correction) * fraction) * axes[i];
        let y = tangents[i].cross(x);
        let k = 1. + fraction * (scale - 1.);
        rows.push(ring(
            &mut m,
            shape.iter().map(|p| path[i] + (x * p.x + y * p.y) * k),
        ));
    }
    stitch(&mut m, &rows, closed);
    Ok(m)
}
