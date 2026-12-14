//! Sweep rigid sections normal to the analytic tangent, without Frenet-frame
//! flips at inflections. Positions and tangents are in the local sweep frame.
mod nurbs;
use super::{point, Vec3, GAP, V};

struct Sample {
    center: Vec3,
    tangent: Vec3,
    outgoing: Option<Vec3>,
}

impl Sample {
    fn smooth(center: Vec3, tangent: Vec3) -> Self {
        Self {
            center,
            tangent,
            outgoing: None,
        }
    }

    fn normal(&self) -> Vec3 {
        self.outgoing
            .map_or(self.tangent, |next| (self.tangent + next).normalize())
    }
}

// Minimal rotation carrying the previous tangent to the next one.
// Transport both axes without choosing a new up vector at every corner.
fn transport(v: Vec3, from: Vec3, to: Vec3) -> Vec3 {
    let cross = from.cross(to);
    v + cross.cross(v) + cross.cross(cross.cross(v)) / (1. + from.dot(to))
}

fn initial_frame(tangent: Vec3) -> (Vec3, Vec3) {
    // Deterministic initial roll even for a downward first leg.
    let sign = if tangent.y < -1. + 1e-10 { -1. } else { 1. };
    let from = Vec3::Y * sign;
    (
        transport(Vec3::X, from, tangent),
        transport(Vec3::Z * sign, from, tangent),
    )
}

fn polyline(controls: &[V]) -> Option<Vec<Sample>> {
    let mut path: Vec<Sample> = Vec::with_capacity(controls.len() + 1);
    let mut center = Vec3::ZERO;
    for &target in controls {
        let leg = point(target) - center;
        if leg.length() < GAP {
            return None;
        }
        let tangent = leg.normalize();
        if let Some(joint) = path.last_mut() {
            if joint.tangent.dot(joint.tangent + tangent) < 1e-6 {
                return None;
            }
            joint.outgoing = Some(tangent);
        } else {
            // Project the opening profile onto its start plane too. This keeps
            // solid-v1 anchors stable for oblique starts near the negative Y axis.
            path.push(Sample {
                center,
                tangent,
                outgoing: Some(tangent),
            });
        }
        center = point(target);
        path.push(Sample::smooth(center, tangent));
    }
    Some(path)
}

fn cubic(a: Vec3, b: Vec3, end: Vec3, spans: usize, trim: [f64; 2]) -> Option<Vec<Sample>> {
    let mut path = Vec::with_capacity(spans + 1);
    let mut previous = Vec3::ZERO;
    let mut velocity = Vec3::ZERO;
    let mut previous_t = 0.;
    for i in 0..=spans {
        let t = if i == 0 {
            0.
        } else if i == spans {
            1.
        } else {
            trim[0] + (1. - trim[0] - trim[1]) * i as f64 / spans as f64
        };
        let u = 1. - t;
        let center = a * (3. * u * u * t) + b * (3. * u * t * t) + end * (t * t * t);
        let derivative = (a * (u * u) + (b - a) * (2. * u * t) + (end - b) * (t * t)) * 3.;
        if i > 0 {
            // The derivative is quadratic. Its three Bézier coefficients
            // average to the secant velocity on this interval. If all point
            // forward, a cusp or reversal cannot hide between samples.
            let chord = center - previous;
            let middle = chord * (3. / (t - previous_t)) - velocity - derivative;
            if chord.length() < GAP
                || [velocity, middle, derivative]
                    .iter()
                    .any(|v| v.dot(chord) <= 0.)
            {
                return None;
            }
        }
        path.push(Sample::smooth(center, derivative.try_normalize()?));
        previous_t = t;
        previous = center;
        velocity = derivative;
    }
    Some(path)
}

fn composite(base: &[V], controls: &[V], spans: usize) -> Option<Vec<Sample>> {
    let (pieces, tail) = controls.as_chunks::<3>();
    let count = pieces.len();
    if !tail.is_empty() || !(2..=8).contains(&count) || spans < count * 3 {
        return None;
    }
    let radius = base.iter().map(|p| p[0].hypot(p[2])).fold(0., f64::max);
    let mut trim = vec![[0.; 2]; count];
    for (i, pair) in pieces.windows(2).enumerate() {
        let joint = point(pair[0][2]);
        let incoming = joint - point(pair[0][1]);
        let outgoing = point(pair[1][0]) - joint;
        let (a, b) = (incoming.try_normalize()?, outgoing.try_normalize()?);
        if a.dot(b) <= -1. + 1e-6 {
            return None;
        }
        // A miter extends by at most radius * tan(turn / 2). Reserve
        // parameter space using endpoint speeds, then verify actual rails.
        let extent = radius * (a - b).length() / (a + b).length();
        trim[i][1] = extent / (3. * incoming.length());
        trim[i + 1][0] = extent / (3. * outgoing.length());
    }
    let mut path: Vec<Sample> = Vec::with_capacity(spans + 1);
    let mut start = Vec3::ZERO;
    for (i, &[a, b, end]) in pieces.iter().enumerate() {
        if trim[i][0] + trim[i][1] >= 1. {
            return None;
        }
        let steps = spans / count + usize::from(i < spans % count);
        let mut part = cubic(
            point(a) - start,
            point(b) - start,
            point(end) - start,
            steps,
            trim[i],
        )?;
        for sample in &mut part {
            sample.center += start;
        }
        if let Some(joint) = path.last_mut() {
            joint.outgoing = Some(part[0].tangent);
        }
        path.extend(part.into_iter().skip(usize::from(i > 0)));
        start = point(end);
    }
    Some(path)
}

fn arc(via: Vec3, end: Vec3, spans: usize) -> Option<Vec<Sample>> {
    let cross = via.cross(end);
    if via.length() < GAP
        || (end - via).length() < GAP
        || cross.length() <= 1e-9 * via.length() * end.length()
    {
        return None;
    }
    let center = (end.cross(cross) * via.length_squared()
        + cross.cross(via) * end.length_squared())
        / (2. * cross.length_squared());
    let radial = -center.normalize();
    let forward = cross.normalize().cross(radial);
    // Twice the exterior angle at 'via' also handles arcs longer than π.
    let angle = 2. * cross.length().atan2(via.dot(end - via));
    let mut path = Vec::with_capacity(spans + 1);
    for i in 0..=spans {
        let t = angle * i as f64 / spans as f64;
        let (s, c) = t.sin_cos();
        // Half-angle form avoids cancellation on shallow arcs.
        let offset = center * (2. * (0.5 * t).sin().powi(2)) + forward * (center.length() * s);
        path.push(Sample::smooth(
            if i == spans { end } else { offset },
            forward * c - radial * s,
        ));
    }
    Some(path)
}

// A separating plane between the convex hulls of two spans also separates
// all their triangles. Try tangent and chord axes even for overlapping boxes.
fn separated(a: &[Vec<Vec3>], b: &[Vec<Vec3>], axis: Vec3) -> bool {
    let upper = a
        .iter()
        .flatten()
        .map(|p| p.dot(axis))
        .fold(f64::NEG_INFINITY, f64::max);
    b.iter().flatten().all(|p| p.dot(axis) > upper)
}

pub(super) fn sweep(base: &[V], controls: &[V], op: u32, spans: usize) -> Option<Vec<Vec<Vec3>>> {
    let path = match (op, controls) {
        (14, _) => polyline(controls)?,
        (16, &[a, b, end]) => cubic(point(a), point(b), point(end), spans, [0.; 2])?,
        (17, &[via, end]) => arc(point(via), point(end), spans)?,
        (19, _) => nurbs::sample(controls, spans)?,
        (20, _) => composite(base, controls, spans)?,
        _ => return None,
    };
    let linear = op == 14;
    if !linear && path.last()?.center.length() < GAP {
        return None;
    }
    let mut rings = Vec::with_capacity(path.len());
    let mut last = path.first()?.tangent;
    let (mut x, mut z) = initial_frame(last);
    for sample in &path {
        let Sample {
            center,
            tangent,
            outgoing,
        } = sample;
        // Preserve the original projection arithmetic for each path format.
        let normal = if linear {
            *tangent + outgoing.unwrap_or(Vec3::ZERO)
        } else {
            sample.normal()
        };
        if last.dot(*tangent) <= -1. + 1e-6 {
            return None;
        }
        x = transport(x, last, *tangent);
        z = transport(z, last, *tangent);
        rings.push(
            base.iter()
                .map(|p| {
                    let offset = x * p[0] + z * p[2];
                    let mut v = *center + offset;
                    if outgoing.is_some() {
                        // Incoming and outgoing rails meet on the bisector.
                        v -= *tangent * (offset.dot(normal) / tangent.dot(normal));
                    }
                    if linear {
                        v
                    } else {
                        point(v.to_array().map(|q| q as f32 as f64))
                    }
                })
                .collect::<Vec<_>>(),
        );
        last = outgoing.unwrap_or(*tangent);
        if outgoing.is_some() {
            x = transport(x, *tangent, last);
            z = transport(z, *tangent, last);
        }
    }
    let mut bounds = Vec::new();
    for (i, pair) in rings.windows(2).enumerate() {
        // Every rail must advance through both end planes. Adjacent spans
        // can then meet only at their shared section.
        let (start, finish) = if linear {
            // Straight rails advance along the leg, even at acute miters.
            let leg = path[i + 1].tangent;
            (leg, leg)
        } else {
            (path[i].normal(), path[i + 1].normal())
        };
        if pair[0].iter().zip(&pair[1]).any(|(a, b)| {
            let rail = *b - *a;
            rail.dot(start).min(rail.dot(finish)) < GAP * 0.9999
        }) {
            return None;
        }
        let mut lo = Vec3::splat(f64::INFINITY);
        let mut hi = -lo;
        for &p in pair.iter().flatten() {
            lo = lo.min(p);
            hi = hi.max(p);
        }
        for (j, &(min, max)) in bounds.iter().take(i.saturating_sub(1)).enumerate() {
            if lo.cmpgt(max).any() || hi.cmplt(min).any() {
                continue;
            }
            // Polyline sweeps conservatively reject overlapping span boxes.
            if linear {
                return None;
            }
            let axes = [
                start,
                path[j + 1].normal(),
                path[i].center - path[j + 1].center,
            ];
            if !axes
                .iter()
                .any(|&axis| separated(&rings[j..=j + 1], pair, axis))
            {
                return None;
            }
        }
        bounds.push((lo, hi));
    }
    Some(rings)
}
