//! Solid generators in the local, Z-up recipe frame. A ring runs counterclockwise
//! when viewed from above. Neighbouring strips share the same vertex indices.
mod profiles;
#[cfg(test)]
mod tests;
mod text;

use crate::{
    args::Args,
    mesh::{make_box, PolyMesh, Vec3},
};
use modeling_core::topology::MAX_TRIANGLES;
use std::{collections::BTreeMap, f64::consts::TAU};

type Solid = Result<PolyMesh, String>;

fn positive(a: &Args, i: usize, key: &str) -> Result<f64, String> {
    let value = a.num(i, key, f64::NAN)?;
    if value <= 0. {
        return Err(format!("Expected positive {key}"));
    }
    Ok(value)
}

fn segments(a: &Args, pos: usize, default: usize) -> Result<usize, String> {
    let count = a.count(pos, "segs", default, 128)?;
    if count < 3 {
        return Err("Expected at least three segments".into());
    }
    Ok(count)
}

fn budget(triangles: usize) -> Result<(), String> {
    if triangles > MAX_TRIANGLES {
        return Err("Primitive exceeds triangle limit".into());
    }
    Ok(())
}

pub(crate) fn create(name: &str, a: &Args) -> Solid {
    let mut m = match name {
        "box" | "cube" => {
            let x = positive(a, 0, "x")?;
            let y = a.num(1, "y", x)?;
            let z = a.num(2, "z", x)?;
            if y <= 0. || z <= 0. {
                return Err("Expected positive box dimensions".into());
            }
            make_box(x, y, z, 0)
        }
        "cyl" | "cylinder" | "cone" => {
            let r = positive(a, 0, "r")?;
            let cone = name == "cone";
            let top = if cone { a.num(1, "top", 0.)? } else { r };
            if top < 0. {
                return Err("Negative top radius".into());
            }
            let h = if cone { 2 } else { 1 };
            frustum(r, top, positive(a, h, "h")?, segments(a, h + 1, 32)?)
        }
        "sphere" => sphere(positive(a, 0, "r")?, segments(a, 1, 32)?),
        "icosphere" => icosphere(positive(a, 0, "r")?, a.count(1, "subdiv", 1, 4)?),
        "torus" => {
            let r = positive(a, 0, "r")?;
            let t = positive(a, 1, "tube")?;
            if t >= r {
                return Err("Tube must be smaller than the major radius".into());
            }
            torus(r, t, segments(a, 2, 32)?)
        }
        "pipe" => {
            let outer = positive(a, 0, "outer")?;
            let inner = positive(a, 1, "inner")?;
            let h = positive(a, 2, "h")?;
            let n = segments(a, 3, 32)?;
            annulus(
                (0..n).map(|i| radial(i, n) * outer).collect(),
                inner,
                h,
                true,
            )?
        }
        "gear" => gear(a)?,
        "thread" => thread(a)?,
        "text3d" => text::build(a)?,
        "extrude2d" => profiles::extrude(a)?,
        "loft" => profiles::loft(a)?,
        "sweep" => profiles::sweep(a)?,
        _ => return Err(format!("Unknown primitive {name}")),
    };
    if matches!(
        name,
        "box" | "cube" | "cyl" | "cylinder" | "cone" | "gear" | "thread" | "pipe"
    ) {
        let z0 = a.num(usize::MAX, "z0", 0.)?;
        m.translate(Vec3::Z * (z0 - m.bounds().0.z));
    }
    m.tag_directions();
    Ok(m)
}

// Exact axis samples keep later plane cuts from creating slivers near zero.
fn angle(i: usize, n: usize) -> (f64, f64) {
    if (4 * i).is_multiple_of(n) {
        [(0., 1.), (1., 0.), (0., -1.), (-1., 0.)][4 * i / n % 4]
    } else {
        (TAU * i as f64 / n as f64).sin_cos()
    }
}

fn radial(i: usize, n: usize) -> Vec3 {
    let (s, c) = angle(i, n);
    Vec3::new(c, s, 0.)
}

fn ring(m: &mut PolyMesh, points: impl IntoIterator<Item = Vec3>) -> Vec<usize> {
    points.into_iter().map(|p| m.add_vert(p)).collect()
}

fn circle(m: &mut PolyMesh, r: f64, z: f64, n: usize) -> Vec<usize> {
    ring(m, (0..n).map(|i| radial(i, n) * r + Vec3::Z * z))
}

fn bridge(m: &mut PolyMesh, a: &[usize], b: &[usize], cyl: bool) {
    debug_assert_eq!(a.len(), b.len());
    for i in 0..a.len() {
        let j = (i + 1) % a.len();
        let id = m.add_face(vec![a[i], a[j], b[j], b[i]], 0, None);
        if cyl {
            m.faces[id].add_tag("cylinder");
        }
    }
}

fn fan(m: &mut PolyMesh, ids: &[usize], tip: Vec3, top: bool) {
    let v = m.add_vert(tip);
    for i in 0..ids.len() {
        let j = (i + 1) % ids.len();
        let mut tri = vec![ids[i], ids[j], v];
        if !top {
            tri.reverse();
        }
        m.add_face(tri, 0, None);
    }
}

fn cap(m: &mut PolyMesh, ids: &[usize], top: bool) {
    let mut face = ids.to_vec();
    if !top {
        face.reverse();
    }
    m.add_face(face, 0, None);
}

fn frustum(r: f64, top: f64, h: f64, n: usize) -> PolyMesh {
    let mut m = PolyMesh::new();
    let low = circle(&mut m, r, -h / 2., n);
    cap(&mut m, &low, false);
    if top == 0. {
        fan(&mut m, &low, Vec3::Z * (h / 2.), true);
    } else {
        let high = circle(&mut m, top, h / 2., n);
        bridge(&mut m, &low, &high, top == r);
        cap(&mut m, &high, true);
    }
    m
}

fn sphere(r: f64, n: usize) -> PolyMesh {
    let mut m = PolyMesh::new();
    let bands = (n / 2).max(3);
    let mut prev = Vec::new();
    for i in 1..bands {
        let (s, c) = angle(i, 2 * bands);
        let row = circle(&mut m, r * s, -r * c, n);
        if i == 1 {
            fan(&mut m, &row, -Vec3::Z * r, false);
        } else {
            bridge(&mut m, &prev, &row, false);
        }
        prev = row;
    }
    fan(&mut m, &prev, Vec3::Z * r, true);
    m
}

fn torus(r: f64, t: f64, n: usize) -> PolyMesh {
    let mut m = PolyMesh::new();
    let minor = (n / 2).max(3);
    let first = circle(&mut m, r + t, 0., n);
    let mut prev = first.clone();
    for i in 1..minor {
        let (s, c) = angle(i, minor);
        let row = circle(&mut m, r + t * c, t * s, n);
        bridge(&mut m, &prev, &row, false);
        prev = row;
    }
    bridge(&mut m, &prev, &first, false);
    m
}

fn icosphere(r: f64, levels: usize) -> PolyMesh {
    let mut m = PolyMesh::new();
    let z = r / 5f64.sqrt();
    let bottom = circle(&mut m, 2. * z, -z, 5);
    let top = ring(
        &mut m,
        (0..5).map(|i| radial(i * 2 + 1, 10) * (2. * z) + Vec3::Z * z),
    );
    fan(&mut m, &bottom, -Vec3::Z * r, false);
    fan(&mut m, &top, Vec3::Z * r, true);
    for i in 0..5 {
        let j = (i + 1) % 5;
        m.add_face(vec![bottom[i], bottom[j], top[i]], 0, None);
        m.add_face(vec![top[i], bottom[j], top[j]], 0, None);
    }
    for _ in 0..levels {
        let mut splits = BTreeMap::new();
        for old in std::mem::take(&mut m.faces) {
            let [a, b, c] = [old.verts[0], old.verts[1], old.verts[2]];
            let [x, y, z] = [(a, b), (b, c), (c, a)].map(|(i, j)| {
                *splits
                    .entry((i.min(j), i.max(j)))
                    .or_insert_with(|| m.add_vert((m.verts[i] + m.verts[j]).normalize() * r))
            });
            for tri in [[a, x, z], [b, y, x], [c, z, y], [x, y, z]] {
                m.add_face(tri.to_vec(), 0, None);
            }
        }
    }
    m
}

// Match bore samples to outer angles, so each annular sector is a quad.
fn annulus(outline: Vec<Vec3>, inner: f64, h: f64, cyl: bool) -> Solid {
    if inner < 0. || outline.iter().any(|v| v.length() <= inner) {
        return Err("Invalid bore radius".into());
    }
    let mut m = PolyMesh::new();
    let dz = Vec3::Z * (h / 2.);
    let low = ring(&mut m, outline.iter().map(|v| *v - dz));
    let high = ring(&mut m, outline.iter().map(|v| *v + dz));
    bridge(&mut m, &low, &high, cyl);
    if inner == 0. {
        fan(&mut m, &low, -dz, false);
        fan(&mut m, &high, dz, true);
    } else {
        let bore = outline.iter().map(|v| v.normalize() * inner);
        let bottom = ring(&mut m, bore.clone().map(|v| v - dz));
        let top = ring(&mut m, bore.map(|v| v + dz));
        bridge(&mut m, &top, &bottom, true);
        bridge(&mut m, &bottom, &low, false);
        bridge(&mut m, &high, &top, false);
    }
    Ok(m)
}

fn gear(a: &Args) -> Solid {
    let teeth = a.count(0, "teeth", 0, 128)?;
    if teeth < 3 {
        return Err("Expected at least three teeth".into());
    }
    let module = positive(a, 1, "module")?;
    let height = positive(a, 2, "h")?;
    let bore = a.num(3, "bore", 0.)?;
    let pitch = teeth as f64 * module / 2.;
    let root = (pitch - 1.25 * module).max(pitch * 0.4);
    let mut outline = Vec::with_capacity(teeth * 4);
    // Trapezoidal teeth with a flat land at the tip and the root.
    for i in 0..teeth {
        for (offset, r) in [
            (0, root),
            (2, pitch + module),
            (5, pitch + module),
            (7, root),
        ] {
            outline.push(radial(i * 10 + offset, teeth * 10) * r);
        }
    }
    annulus(outline, bore, height, false)
}

fn thread(a: &Args) -> Solid {
    let inner = positive(a, 0, "inner")?;
    let outer = positive(a, 1, "outer")?;
    let pitch = positive(a, 2, "pitch")?;
    let turns = a.count(3, "turns", 0, 128)?;
    if turns == 0 || inner >= outer {
        return Err("Invalid thread dimensions".into());
    }
    // Equal angular and axial sample counts align a triangular helical ridge
    // with the strip diagonals. Reduce resolution for long screws.
    let n = ((MAX_TRIANGLES as f64 / (2 * turns + 1) as f64).sqrt() as usize).min(32);
    let steps = n * turns;
    budget(2 * n * steps + 2 * (n - 2))?;
    let mut m = PolyMesh::new();
    let mut prev = Vec::new();
    for j in 0..=steps {
        let z = pitch * (j as f64 / n as f64 - turns as f64 / 2.);
        let row = ring(
            &mut m,
            (0..n).map(|i| {
                let phase = (i + n - j % n) % n;
                let tooth = 1. - phase.min(n - phase) as f64 / (n / 2) as f64;
                radial(i, n) * (inner + (outer - inner) * tooth) + Vec3::Z * z
            }),
        );
        if j == 0 {
            cap(&mut m, &row, false);
        } else {
            for i in 0..n {
                let k = (i + 1) % n;
                m.add_face(vec![prev[i], prev[k], row[k]], 0, None);
                m.add_face(vec![prev[i], row[k], row[i]], 0, None);
            }
        }
        prev = row;
    }
    cap(&mut m, &prev, true);
    Ok(m)
}
