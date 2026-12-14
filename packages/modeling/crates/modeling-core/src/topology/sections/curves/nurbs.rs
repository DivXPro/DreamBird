//! Clamped rational B-splines. Work in homogeneous coordinates until the
//! final projection, so nonuniform weights affect both position and tangent.
use super::{point, Sample, Vec3, GAP, V};

struct Spline {
    degree: usize,
    controls: Vec<(Vec3, f64)>,
    knots: Vec<f64>,
}

impl Spline {
    fn parse(data: &[V]) -> Option<Self> {
        let (&[degree, count, reserved], data) = data.split_first()?;
        if count.fract() != 0.
            || !(3.0..=32.).contains(&count)
            || degree.fract() != 0.
            || !(2.0..=5.).contains(&degree)
            || degree >= count
            || reserved != 0.
        {
            return None;
        }
        let (count, degree) = (count as usize, degree as usize);
        let (points, data) = data.split_at_checked(count)?;
        let (weights, knots) = data.split_at_checked(count)?;
        if points[0] != [0.; 3]
            || knots.len() != count + degree + 1
            || weights
                .iter()
                .chain(knots)
                .any(|v| v[1] != 0. || v[2] != 0.)
            || weights.iter().any(|v| !(0.001..=1000.).contains(&v[0]))
        {
            return None;
        }
        let knots: Vec<_> = knots.iter().map(|v| v[0]).collect();
        if knots[..=degree].iter().any(|&u| u != 0.)
            || knots[count..].iter().any(|&u| u != 1.)
            || knots[degree..=count].windows(2).any(|w| w[0] >= w[1])
        {
            return None;
        }
        let controls = points
            .iter()
            .zip(weights)
            .map(|(&p, w)| (point(p) * w[0], w[0]))
            .collect();
        Some(Self {
            degree,
            controls,
            knots,
        })
    }

    // Generalized de Boor recursion (blossoming). Repeating a and b in
    // complementary counts extracts the Bézier controls of [a, b] inside
    // one knot span. Equal arguments give the ordinary spline evaluation.
    fn control(&self, span: usize, a: f64, b: f64, index: usize) -> Vec3 {
        let p = self.degree;
        let mut work = [(Vec3::ZERO, 0.); 6];
        work[..=p].copy_from_slice(&self.controls[span - p..=span]);
        for r in 1..=p {
            let u = if r <= p - index { a } else { b };
            for j in (r..=p).rev() {
                let i = span - p + j;
                let t = (u - self.knots[i]) / (self.knots[i + p + 1 - r] - self.knots[i]);
                let (v, w) = work[j - 1];
                let (next, weight) = work[j];
                work[j] = (v.lerp(next, t), (1. - t) * w + t * weight);
            }
        }
        work[p].0 / work[p].1
    }
}

pub(super) fn sample(data: &[V], spans: usize) -> Option<Vec<Sample>> {
    let spline = Spline::parse(data)?;
    let mut path = Vec::with_capacity(spans + 1);
    let mut span = spline.degree;
    let mut a = 0.;
    for i in 1..=spans {
        let end = i as f64 / spans as f64;
        let mut polygon = Vec::new();
        while a < end {
            let b = end.min(spline.knots[span + 1]);
            for index in usize::from(!polygon.is_empty())..=spline.degree {
                polygon.push(spline.control(span, a, b, index));
            }
            a = b;
            if a == spline.knots[span + 1] {
                span += 1;
            }
        }
        let last = polygon.len() - 1;
        let chord = polygon[last] - polygon[0];
        // Positive weights and strictly advancing control edges guarantee
        // forward motion even when several knots lie between two rings.
        if chord.length() < GAP || polygon.windows(2).any(|w| (w[1] - w[0]).dot(chord) <= 0.) {
            return None;
        }
        if i == 1 {
            path.push(Sample::smooth(
                polygon[0],
                (polygon[1] - polygon[0]).try_normalize()?,
            ));
        }
        path.push(Sample::smooth(
            polygon[last],
            (polygon[last] - polygon[last - 1]).try_normalize()?,
        ));
    }
    Some(path)
}
