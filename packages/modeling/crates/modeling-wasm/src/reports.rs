use crate::mesh::{MeshInvariants, PolyMesh, Vec3};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

const EPS: f64 = 1e-9;
const MAX_PAIRS: usize = 5_000_000;

type Triangle = [Vec3; 3];

fn triangles(m: &PolyMesh) -> Result<Vec<Triangle>, String> {
    let mut out = Vec::new();
    for i in 0..m.faces.len() {
        let ts = m.triangulate_face(i);
        if out.len().saturating_add(ts.len()) > modeling_core::topology::MAX_TRIANGLES {
            return Err("report triangle limit exceeded".into());
        }
        out.extend(
            ts.into_iter()
                .map(|t| [m.verts[t[0]], m.verts[t[1]], m.verts[t[2]]]),
        );
    }
    Ok(out)
}

fn point_triangle(p: Vec3, t: Triangle) -> f64 {
    let [a, b, c] = t;
    let ab = b - a;
    let ac = c - a;
    let ap = p - a;
    let d1 = ab.dot(ap);
    let d2 = ac.dot(ap);
    if d1 <= 0.0 && d2 <= 0.0 {
        return ap.length_squared();
    }
    let bp = p - b;
    let d3 = ab.dot(bp);
    let d4 = ac.dot(bp);
    if d3 >= 0.0 && d4 <= d3 {
        return bp.length_squared();
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        return (p - (a + ab * (d1 / (d1 - d3)))).length_squared();
    }
    let cp = p - c;
    let d5 = ab.dot(cp);
    let d6 = ac.dot(cp);
    if d6 >= 0.0 && d5 <= d6 {
        return cp.length_squared();
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        return (p - (a + ac * (d2 / (d2 - d6)))).length_squared();
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 {
        return (p - (b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6))))).length_squared();
    }
    let n = ab.cross(ac);
    let n2 = n.length_squared();
    if n2 < EPS * EPS {
        return segment_distance(p, p, a, b)
            .min(segment_distance(p, p, b, c))
            .min(segment_distance(p, p, c, a));
    }
    ap.dot(n).powi(2) / n2
}

fn segment_distance(p: Vec3, q: Vec3, a: Vec3, b: Vec3) -> f64 {
    let u = q - p;
    let v = b - a;
    let w = p - a;
    let aa = u.length_squared();
    let bb = u.dot(v);
    let cc = v.length_squared();
    let dd = u.dot(w);
    let ee = v.dot(w);
    if aa < EPS * EPS && cc < EPS * EPS {
        return w.length_squared();
    }
    if aa < EPS * EPS {
        return (p - (a + v * (ee / cc).clamp(0.0, 1.0))).length_squared();
    }
    if cc < EPS * EPS {
        return ((p + u * (-dd / aa).clamp(0.0, 1.0)) - a).length_squared();
    }
    let denom = aa * cc - bb * bb;
    let mut s = if denom.abs() > EPS * EPS {
        ((bb * ee - cc * dd) / denom).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let mut t = (bb * s + ee) / cc;
    if t < 0.0 {
        t = 0.0;
        s = (-dd / aa).clamp(0.0, 1.0);
    } else if t > 1.0 {
        t = 1.0;
        s = ((bb - dd) / aa).clamp(0.0, 1.0);
    }
    (w + u * s - v * t).length_squared()
}

// Segment piercing catches intersections where neither triangle has a vertex on the other.
fn pierces(a: Vec3, b: Vec3, t: Triangle) -> bool {
    let dir = b - a;
    let e1 = t[1] - t[0];
    let e2 = t[2] - t[0];
    let h = dir.cross(e2);
    let det = e1.dot(h);
    if det.abs() < EPS {
        return false;
    }
    let inv = 1.0 / det;
    let s = a - t[0];
    let u = s.dot(h) * inv;
    if !(-EPS..=1.0 + EPS).contains(&u) {
        return false;
    }
    let q = s.cross(e1);
    let v = dir.dot(q) * inv;
    if v < -EPS || u + v > 1.0 + EPS {
        return false;
    }
    let z = e2.dot(q) * inv;
    (-EPS..=1.0 + EPS).contains(&z)
}
fn crosses(a: Vec3, b: Vec3, t: Triangle) -> bool {
    let dir = b - a;
    let e1 = t[1] - t[0];
    let e2 = t[2] - t[0];
    let h = dir.cross(e2);
    let det = e1.dot(h);
    if det.abs() < EPS {
        return false;
    }
    let inv = 1.0 / det;
    let s = a - t[0];
    let u = s.dot(h) * inv;
    let q = s.cross(e1);
    let v = dir.dot(q) * inv;
    let k = e2.dot(q) * inv;
    u > EPS && v > EPS && u + v < 1.0 - EPS && k > EPS && k < 1.0 - EPS
}

fn triangle_distance(a: Triangle, b: Triangle) -> f64 {
    for i in 0..3 {
        if pierces(a[i], a[(i + 1) % 3], b) || pierces(b[i], b[(i + 1) % 3], a) {
            return 0.0;
        }
    }
    let mut d = f64::INFINITY;
    for i in 0..3 {
        d = d.min(point_triangle(a[i], b)).min(point_triangle(b[i], a));
        for j in 0..3 {
            d = d.min(segment_distance(a[i], a[(i + 1) % 3], b[j], b[(j + 1) % 3]));
        }
    }
    d
}
pub(crate) fn inside(p: Vec3, tris: &[Triangle]) -> bool {
    // Solid angle is insensitive to shared edges and vertices, unlike ray counting.
    let mut angle = 0.0;
    for t in tris {
        let a = t[0] - p;
        let b = t[1] - p;
        let c = t[2] - p;
        let denom = a.length() * b.length() * c.length()
            + a.dot(b) * c.length()
            + b.dot(c) * a.length()
            + c.dot(a) * b.length();
        angle += 2.0 * a.dot(b.cross(c)).atan2(denom);
    }
    angle.abs() > std::f64::consts::TAU
}
#[derive(Clone, Copy)]
struct Bounds {
    lo: Vec3,
    hi: Vec3,
}
impl Bounds {
    fn empty() -> Self {
        Self {
            lo: Vec3::splat(f64::INFINITY),
            hi: Vec3::splat(f64::NEG_INFINITY),
        }
    }
    fn add(&mut self, p: Vec3) {
        self.lo = self.lo.min(p);
        self.hi = self.hi.max(p);
    }
    fn distance2(self, b: Self) -> f64 {
        ((b.lo - self.hi).max(self.lo - b.hi).max(Vec3::ZERO)).length_squared()
    }
}
struct Node {
    bounds: Bounds,
    start: usize,
    end: usize,
    children: Option<(usize, usize)>,
}
fn tree(tris: &[Triangle]) -> (Vec<Node>, Vec<usize>) {
    fn build(tris: &[Triangle], ids: &mut [usize], start: usize, nodes: &mut Vec<Node>) -> usize {
        let mut bounds = Bounds::empty();
        for &i in ids.iter() {
            for &p in &tris[i] {
                bounds.add(p);
            }
        }
        let index = nodes.len();
        nodes.push(Node {
            bounds,
            start,
            end: start + ids.len(),
            children: None,
        });
        if ids.len() > 8 {
            let size = bounds.hi - bounds.lo;
            let axis = if size.x >= size.y && size.x >= size.z {
                0
            } else if size.y >= size.z {
                1
            } else {
                2
            };
            ids.sort_unstable_by(|&i, &j| {
                let a = (tris[i][0] + tris[i][1] + tris[i][2])[axis];
                let b = (tris[j][0] + tris[j][1] + tris[j][2])[axis];
                a.total_cmp(&b)
            });
            let mid = ids.len() / 2;
            let (l, r) = ids.split_at_mut(mid);
            let left = build(tris, l, start, nodes);
            let right = build(tris, r, start + mid, nodes);
            nodes[index].children = Some((left, right));
        }
        index
    }
    let mut ids: Vec<usize> = (0..tris.len()).collect();
    let mut nodes = Vec::new();
    build(tris, &mut ids, 0, &mut nodes);
    (nodes, ids)
}
fn strictly_inside(p: Vec3, tris: &[Triangle]) -> bool {
    !tris.iter().any(|&t| point_triangle(p, t) <= EPS * EPS) && inside(p, tris)
}
fn clearance(a: &[Triangle], b: &[Triangle]) -> Result<Value, String> {
    if a.is_empty() || b.is_empty() {
        return Err("empty mesh in clearance report".into());
    }
    let (an, ai) = tree(a);
    let (bn, bi) = tree(b);
    let mut stack = vec![(0, 0)];
    let mut d = f64::INFINITY;
    let mut checked = 0usize;
    let mut crossing = false;
    while let Some((x, y)) = stack.pop() {
        let aa = &an[x];
        let bb = &bn[y];
        if aa.bounds.distance2(bb.bounds) > d {
            continue;
        }
        match (aa.children, bb.children) {
            (None, None) => {
                for &i in &ai[aa.start..aa.end] {
                    for &j in &bi[bb.start..bb.end] {
                        checked += 1;
                        if checked > MAX_PAIRS {
                            return Err("clearance comparison limit exceeded".into());
                        }
                        d = d.min(triangle_distance(a[i], b[j]));
                        if d <= EPS * EPS && !crossing {
                            for k in 0..3 {
                                if crosses(a[i][k], a[i][(k + 1) % 3], b[j])
                                    || crosses(b[j][k], b[j][(k + 1) % 3], a[i])
                                {
                                    crossing = true;
                                    break;
                                }
                            }
                        }
                    }
                }
            }
            (Some((l, r)), _) => {
                stack.push((l, y));
                stack.push((r, y));
            }
            (None, Some((l, r))) => {
                stack.push((x, l));
                stack.push((x, r));
            }
        }
    }
    let sample_inside = |x: &[Triangle], y: &[Triangle]| {
        x.iter()
            .step_by((x.len() / 64).max(1))
            .any(|t| strictly_inside((t[0] + t[1] + t[2]) / 3.0, y))
    };
    let overlap = crossing || sample_inside(a, b) || sample_inside(b, a);
    let touching = d <= EPS * EPS;
    Ok(
        json!({"min_distance": if overlap || touching {0.0} else {d.sqrt()}, "intersecting":overlap || touching, "overlapping":overlap,"touching":touching && !overlap}),
    )
}

fn section(tris: &[Triangle], h: f64) -> Value {
    // At the upper boundary use the limiting section from inside the solid.
    let upper = tris
        .iter()
        .flat_map(|t| t.iter().map(|p| p.z))
        .fold(f64::NEG_INFINITY, f64::max);
    let lower = tris
        .iter()
        .flat_map(|t| t.iter().map(|p| p.z))
        .fold(f64::INFINITY, f64::min);
    let h = if (h - upper).abs() <= EPS && upper > lower {
        upper - ((upper - lower) * 1e-10).max(EPS * 0.1)
    } else {
        h
    };
    let mut perimeter = 0.0;
    let mut area = 0.0;
    let mut count = 0usize;
    for t in tris {
        let mut hits = Vec::new();
        for i in 0..3 {
            let a = t[i];
            let b = t[(i + 1) % 3];
            if (a.z <= h && b.z > h) || (b.z <= h && a.z > h) {
                hits.push(a + (b - a) * ((h - a.z) / (b.z - a.z)));
            }
        }
        if hits.len() == 2 {
            let mut a = hits[0];
            let mut b = hits[1];
            if (b - a).length_squared() < EPS * EPS {
                continue;
            }
            // Tangent z-cross-normal gives consistently oriented contours, including holes.
            let normal = (t[1] - t[0]).cross(t[2] - t[0]);
            if (b - a).dot(Vec3::Z.cross(normal)) < 0.0 {
                std::mem::swap(&mut a, &mut b);
            }
            perimeter += (b - a).length();
            area += a.x * b.y - b.x * a.y;
            count += 1;
        }
    }
    json!({"area":area.abs()*0.5,"perimeter":perimeter,"segments":count})
}

fn ray_distance(origin: Vec3, dir: Vec3, t: Triangle) -> Option<f64> {
    let e1 = t[1] - t[0];
    let e2 = t[2] - t[0];
    let h = dir.cross(e2);
    let det = e1.dot(h);
    if det.abs() < EPS {
        return None;
    }
    let inv = 1.0 / det;
    let q = origin - t[0];
    let u = q.dot(h) * inv;
    if !(-EPS..=1.0 + EPS).contains(&u) {
        return None;
    }
    let r = q.cross(e1);
    let v = dir.dot(r) * inv;
    if v < -EPS || u + v > 1.0 + EPS {
        return None;
    }
    let distance = e2.dot(r) * inv;
    if distance > EPS {
        Some(distance)
    } else {
        None
    }
}
fn measurements(tris: &[Triangle], min: Vec3, max: Vec3) -> (Value, Value) {
    let step = (tris.len().div_ceil(128)).max(1);
    let mut thickness = Vec::new();
    let mut errors = [0.0_f64; 3];
    let mut sampled = 0;
    let center = (min + max) * 0.5;
    for (i, t) in tris.iter().enumerate().step_by(step) {
        let p = (t[0] + t[1] + t[2]) / 3.0;
        let n = (t[1] - t[0]).cross(t[2] - t[0]).normalize_or_zero();
        if n.length_squared() > 0.0 {
            let nearest = tris
                .iter()
                .enumerate()
                .filter(|(j, _)| *j != i)
                .filter_map(|(_, other)| ray_distance(p, -n, *other))
                .fold(f64::INFINITY, f64::min);
            if nearest.is_finite() {
                thickness.push(nearest);
            }
        }
        for axis in 0..3 {
            let mut reflected = p;
            reflected[axis] = 2.0 * center[axis] - p[axis];
            let d = tris
                .iter()
                .map(|&other| point_triangle(reflected, other))
                .fold(f64::INFINITY, f64::min)
                .sqrt();
            errors[axis] = errors[axis].max(d);
        }
        sampled += 1;
    }
    let tolerance = (max - min).length().max(1.0) * 1e-6;
    let min_t = thickness.iter().copied().reduce(f64::min);
    let max_t = thickness.iter().copied().reduce(f64::max);
    (
        json!({"samples":thickness.len(),"min":min_t,"max":max_t}),
        json!({"samples":sampled,"tolerance":tolerance,"x":{"symmetric":errors[0]<=tolerance,"max_error":errors[0]},"y":{"symmetric":errors[1]<=tolerance,"max_error":errors[1]},"z":{"symmetric":errors[2]<=tolerance,"max_error":errors[2]}}),
    )
}

fn features(m: &PolyMesh) -> Value {
    let mut adjacent: HashMap<(usize, usize), Vec<usize>> = HashMap::new();
    for (i, f) in m.faces.iter().enumerate() {
        for j in 0..f.verts.len() {
            let a = f.verts[j];
            let b = f.verts[(j + 1) % f.verts.len()];
            adjacent.entry((a.min(b), a.max(b))).or_default().push(i);
        }
    }
    let planes: Vec<_> = m
        .faces
        .iter()
        .enumerate()
        .filter_map(|(i, f)| {
            let n = m.face_normal(i);
            if n.length_squared() < EPS * EPS
                || f.verts.len() < 3
                || f.has_tag("cylinder")
                || f.has_tag("bore")
            {
                return None;
            }
            let offset = n.dot(m.verts[f.verts[0]]);
            if f.verts
                .iter()
                .any(|&v| (n.dot(m.verts[v]) - offset).abs() > 1e-8)
            {
                return None;
            }
            // Isolated triangular facets do not establish a plane feature. Require
            // a coplanar neighbour, while accepting authored planar polygons.
            if f.verts.len() == 3
                && !(0..3).any(|j| {
                    let a = f.verts[j];
                    let b = f.verts[(j + 1) % 3];
                    adjacent
                        .get(&(a.min(b), a.max(b)))
                        .into_iter()
                        .flatten()
                        .any(|&other| other != i && n.dot(m.face_normal(other)) > 1.0 - 1e-8)
                })
            {
                return None;
            }
            Some(json!({"normal":n.to_array(),"offset":offset,"face":i}))
        })
        .collect();
    // Components share an edge; op ids distinguish separately authored bores.
    let mut parent: Vec<usize> = (0..m.faces.len()).collect();
    fn root(p: &mut [usize], mut x: usize) -> usize {
        while p[x] != x {
            p[x] = p[p[x]];
            x = p[x];
        }
        x
    }
    let mut edges: HashMap<(u32, usize, usize), usize> = HashMap::new();
    for (i, f) in m.faces.iter().enumerate() {
        if !f.has_tag("bore") && !f.has_tag("cylinder") {
            continue;
        }
        for j in 0..f.verts.len() {
            let a = f.verts[j];
            let b = f.verts[(j + 1) % f.verts.len()];
            let key = (f.op_id, a.min(b), a.max(b));
            if let Some(&other) = edges.get(&key) {
                let x = root(&mut parent, i);
                let y = root(&mut parent, other);
                parent[x] = y;
            } else {
                edges.insert(key, i);
            }
        }
    }
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (i, f) in m.faces.iter().enumerate() {
        if f.has_tag("bore") || f.has_tag("cylinder") {
            let r = root(&mut parent, i);
            groups.entry(r).or_default().push(i);
        }
    }
    let cylinders: Vec<_> = groups
        .values()
        .map(|faces| {
            let kind = if faces.iter().any(|&i| m.faces[i].has_tag("bore")) {
                "bore"
            } else {
                "cylinder"
            };
            let n0=m.face_normal(faces[0]);
            let mut axis=Vec3::ZERO;
            for &i in faces.iter().skip(1) {
                let cross=n0.cross(m.face_normal(i));
                if cross.length_squared()>axis.length_squared() { axis=cross; }
            }
            let axis=axis.normalize_or_zero();
            json!({"kind":kind,"faces":faces,"axis":if axis.length_squared()>0.0 {Some(axis.to_array())} else {None}})
        })
        .collect();
    json!({"planes":planes,"cylinders":cylinders})
}

pub fn report(m: &PolyMesh, height: f64, peer: Option<&PolyMesh>) -> Result<Vec<u8>, String> {
    if !height.is_finite() {
        return Err("invalid section height".into());
    }
    let inv = MeshInvariants::compute(m);
    let (min, max) = m.bounds();
    let tris = triangles(m)?;
    let (thickness, symmetry) = measurements(&tris, min, max);
    let mut lint = Vec::new();
    if !inv.watertight {
        lint.push(json!({"code":"not_watertight"}));
    }
    if !inv.consistent_winding {
        lint.push(json!({"code":"inconsistent_winding"}));
    }
    if inv.degenerate_faces > 0 {
        lint.push(json!({"code":"degenerate_faces","count":inv.degenerate_faces}));
    }
    if inv.signed_volume < -EPS {
        lint.push(json!({"code":"inverted_winding"}));
    }
    let mut result = json!({"metrics":{"watertight":inv.watertight,"consistent_winding":inv.consistent_winding,"degenerate_faces":inv.degenerate_faces,"signed_volume":inv.signed_volume,"volume":inv.volume,"surface_area":inv.surface_area,"genus":inv.genus,"size":inv.size,"bbox_min":min.to_array(),"bbox_max":max.to_array()},"section":section(&tris,height),"features":features(m),"thickness":thickness,"symmetry":symmetry,"lint":lint});
    if let Some(p) = peer {
        let c = clearance(&tris, &triangles(p)?)?;
        let dist = c["min_distance"].as_f64().unwrap_or(0.0);
        let intersects = c["overlapping"].as_bool().unwrap_or(false);
        let touching = c["touching"].as_bool().unwrap_or(false);
        result["contact"] = json!({"kind":if intersects {"intersecting"} else if touching {"touching"} else if dist<=0.02 {"near"} else {"separate"},"distance":dist});
        result["clearance"] = c;
    }
    serde_json::to_vec(&result).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::make_box;

    #[test]
    fn cube_sections_include_both_boundaries() {
        let mesh = make_box(1.0, 1.0, 1.0, 0);
        let tris = triangles(&mesh).unwrap();
        for height in [-0.5, 0.0, 0.5] {
            let value = section(&tris, height);
            assert!((value["area"].as_f64().unwrap() - 1.0).abs() < 1e-8);
            assert!((value["perimeter"].as_f64().unwrap() - 4.0).abs() < 1e-8);
        }
        assert_eq!(section(&tris, 1.0)["area"], 0.0);
    }
    #[test]
    fn clearance_uses_triangles_and_detects_containment() {
        let a = make_box(1.0, 1.0, 1.0, 0);
        let mut b = make_box(1.0, 1.0, 1.0, 0);
        b.translate(Vec3::new(3.0, 0.0, 0.0));
        let c = clearance(&triangles(&a).unwrap(), &triangles(&b).unwrap()).unwrap();
        assert!((c["min_distance"].as_f64().unwrap() - 2.0).abs() < 1e-8);
        assert_eq!(c["intersecting"], false);
        let inner = make_box(0.2, 0.2, 0.2, 0);
        assert_eq!(
            clearance(&triangles(&a).unwrap(), &triangles(&inner).unwrap()).unwrap()
                ["intersecting"],
            true
        );
        let x = [
            Vec3::new(0., 0., 0.),
            Vec3::new(1., 0., 0.),
            Vec3::new(0., 1., 0.),
        ];
        let y = [
            Vec3::new(0.8, 0.8, 0.),
            Vec3::new(1., 0.8, 0.),
            Vec3::new(0.8, 1., 0.),
        ];
        assert!(triangle_distance(x, y) > 0.1);
    }
    #[test]
    fn cube_report_has_metrics_and_no_lint() {
        let mesh = make_box(1.0, 1.0, 1.0, 0);
        let v: Value = serde_json::from_slice(&report(&mesh, 0.0, None).unwrap()).unwrap();
        assert!((v["metrics"]["volume"].as_f64().unwrap() - 1.0).abs() < 1e-8);
        assert!(!v["features"]["planes"].as_array().unwrap().is_empty());
        assert!(v["lint"].as_array().unwrap().is_empty());
    }
    #[test]
    fn section_accounts_for_an_oriented_hole() {
        let mut outer = make_box(2.0, 2.0, 2.0, 0);
        let mut inner = make_box(1.0, 1.0, 2.0, 1);
        for face in &mut inner.faces {
            face.reverse();
        }
        outer.append_mesh(&inner);
        let value = section(&triangles(&outer).unwrap(), 0.0);
        assert!((value["area"].as_f64().unwrap() - 3.0).abs() < 1e-8);
        assert!((value["perimeter"].as_f64().unwrap() - 12.0).abs() < 1e-8);
    }
    #[test]
    fn rotated_cylinder_keeps_its_axis_and_is_not_a_plane() {
        let args = crate::args::Args {
            pos: vec![json!(0.5), json!(2.0)],
            ..Default::default()
        };
        let mut cylinder = crate::primitives::create("cyl", &args).unwrap();
        cylinder.rotate_deg(0.0, 90.0, 0.0);
        let f = features(&cylinder);
        let cylinders = f["cylinders"].as_array().unwrap();
        assert_eq!(cylinders.len(), 1);
        let axis = cylinders[0]["axis"].as_array().unwrap();
        assert!(axis[0].as_f64().unwrap().abs() > 0.999);
        assert_eq!(f["planes"].as_array().unwrap().len(), 2);
    }
    #[test]
    fn multiple_bores_are_distinct_features() {
        let base = make_box(1.0, 1.0, 1.0, 0);
        let result = crate::script::run(
            base,
            "result = base | cut(cyl(0.1,2), at=[(-0.25,0,0),(0.25,0,0)])",
        )
        .unwrap();
        let f = features(&result);
        let bores = f["cylinders"].as_array().unwrap();
        assert_eq!(bores.len(), 2, "{f}");
        assert!(bores.iter().all(|b| b["kind"] == "bore"));
    }
    #[test]
    fn contact_and_lint_reflect_geometry() {
        let base = make_box(1.0, 1.0, 1.0, 0);
        let mut near = base.clone();
        near.translate(Vec3::new(1.01, 0.0, 0.0));
        let v: Value = serde_json::from_slice(&report(&base, 0.0, Some(&near)).unwrap()).unwrap();
        assert_eq!(v["contact"]["kind"], "near");
        assert!((v["clearance"]["min_distance"].as_f64().unwrap() - 0.01).abs() < 1e-8);
        let mut open = base.clone();
        open.faces.pop();
        let v: Value = serde_json::from_slice(&report(&open, 0.0, None).unwrap()).unwrap();
        assert!(v["lint"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["code"] == "not_watertight"));
    }
    #[test]
    fn sampled_thickness_and_symmetry() {
        let base = make_box(1.0, 1.0, 1.0, 0);
        let v: Value = serde_json::from_slice(&report(&base, 0.0, None).unwrap()).unwrap();
        assert!((v["thickness"]["min"].as_f64().unwrap() - 1.0).abs() < 1e-8);
        assert_eq!(v["symmetry"]["x"]["symmetric"], true);
        let mut skew = base.clone();
        skew.verts[0].x -= 0.3;
        let v: Value = serde_json::from_slice(&report(&skew, 0.0, None).unwrap()).unwrap();
        assert_eq!(v["symmetry"]["x"]["symmetric"], false);
    }
    #[test]
    fn touching_is_distinct_from_overlap() {
        let base = make_box(1.0, 1.0, 1.0, 0);
        let mut peer = base.clone();
        peer.translate(Vec3::new(1.0, 0.0, 0.0));
        let v: Value = serde_json::from_slice(&report(&base, 0.0, Some(&peer)).unwrap()).unwrap();
        assert_eq!(v["contact"]["kind"], "touching");
        peer.translate(Vec3::new(-0.25, 0.0, 0.0));
        let v: Value = serde_json::from_slice(&report(&base, 0.0, Some(&peer)).unwrap()).unwrap();
        assert_eq!(v["contact"]["kind"], "intersecting");
    }
}
