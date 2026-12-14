//! Sweep rigid sections normal to the analytic tangent, without Frenet-frame
//! flips at inflections. Positions and tangents are in the local sweep frame.
use super::{initial_frame, point, transport, Vec3, GAP, V};

struct Sample {
    center: Vec3,
    tangent: Vec3,
}

fn cubic(a: Vec3, b: Vec3, end: Vec3, spans: usize) -> Option<Vec<Sample>> {
    let mut path = Vec::with_capacity(spans + 1);
    let mut previous = Vec3::ZERO;
    let mut velocity = Vec3::ZERO;
    for i in 0..=spans {
        let t = i as f64 / spans as f64;
        let u = 1. - t;
        let center = a * (3. * u * u * t) + b * (3. * u * t * t) + end * (t * t * t);
        let derivative = (a * (u * u) + (b - a) * (2. * u * t) + (end - b) * (t * t)) * 3.;
        if i > 0 {
            // The derivative is quadratic. Its three Bézier coefficients
            // average to the secant velocity on this interval. If all point
            // forward, a cusp or reversal cannot hide between samples.
            let chord = center - previous;
            let middle = chord * (3. * spans as f64) - velocity - derivative;
            if chord.length() < GAP
                || [velocity, middle, derivative]
                    .iter()
                    .any(|v| v.dot(chord) <= 0.)
            {
                return None;
            }
        }
        path.push(Sample {
            center,
            tangent: derivative.try_normalize()?,
        });
        previous = center;
        velocity = derivative;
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
        path.push(Sample {
            center: if i == spans { end } else { offset },
            tangent: forward * c - radial * s,
        });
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
    if point(*controls.last()?).length() < GAP {
        return None;
    }
    let path = match (op, controls) {
        (16, &[a, b, end]) => cubic(point(a), point(b), point(end), spans)?,
        (17, &[via, end]) => arc(point(via), point(end), spans)?,
        _ => return None,
    };
    let mut rings = Vec::with_capacity(path.len());
    let mut last = path[0].tangent;
    let (mut x, mut z) = initial_frame(last);
    for Sample { center, tangent } in &path {
        if last.dot(*tangent) <= -1. + 1e-6 {
            return None;
        }
        x = transport(x, last, *tangent);
        z = transport(z, last, *tangent);
        last = *tangent;
        rings.push(
            base.iter()
                .map(|p| {
                    let v = *center + x * p[0] + z * p[2];
                    point(v.to_array().map(|q| q as f32 as f64))
                })
                .collect::<Vec<_>>(),
        );
    }
    for (i, pair) in rings.windows(2).enumerate() {
        // Every rail must advance through both end planes. Adjacent spans
        // can then meet only at their shared section.
        let start = path[i].tangent;
        let finish = path[i + 1].tangent;
        if pair[0].iter().zip(&pair[1]).any(|(a, b)| {
            let rail = *b - *a;
            rail.dot(start).min(rail.dot(finish)) < GAP * 0.9999
        }) {
            return None;
        }
        for j in 0..i.saturating_sub(1) {
            let axes = [
                start,
                path[j + 1].tangent,
                path[i].center - path[j + 1].center,
            ];
            if !axes
                .iter()
                .any(|&axis| separated(&rings[j..=j + 1], pair, axis))
            {
                return None;
            }
        }
    }
    Some(rings)
}
