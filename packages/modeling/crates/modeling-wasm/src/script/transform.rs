use super::mesh_cost;
use crate::{
    args::Args,
    mesh::{PolyMesh, Vec3},
    ops,
};
use serde_json::Value;

fn axis(args: &Args, index: usize, default: &str) -> Result<Vec3, String> {
    match args.string(index, "axis", default)?.as_str() {
        "x" => Ok(Vec3::X),
        "y" => Ok(Vec3::Y),
        "z" => Ok(Vec3::Z),
        _ => Err("Expected axis x, y or z".into()),
    }
}

fn components(a: &Args, scale: bool) -> Result<Vec3, String> {
    let key = if scale { "factor" } else { "offset" };
    if a.get(0, key).is_some_and(Value::is_array) || (!scale && a.named.contains_key(key)) {
        return a.vec3(0, key, Vec3::NAN);
    }
    if scale && ((a.pos.len() == 1 && a.named.is_empty()) || a.named.contains_key(key)) {
        return Ok(Vec3::splat(a.num(0, key, f64::NAN)?));
    }
    let default = if scale { 1. } else { 0. };
    Ok(Vec3::new(
        a.num(0, "x", default)?,
        a.num(1, "y", default)?,
        a.num(2, "z", default)?,
    ))
}

fn join(mut result: PolyMesh, next: PolyMesh, union: bool) -> Result<PolyMesh, String> {
    if union {
        ops::apply(
            result,
            "union",
            &Args {
                tool: Some(next),
                ..Args::default()
            },
        )
    } else {
        result.append_mesh(&next);
        Ok(result)
    }
}

fn array(base: PolyMesh, a: &Args, radial: bool, work: usize) -> Result<PolyMesh, String> {
    let count = a.count(0, "count", 0, 128)?;
    if count < 2 || mesh_cost(&base, count)? > work {
        return Err("Invalid or oversized array".into());
    }
    let union = a.flag(if radial { 3 } else { 2 }, "union", true)?;
    let (step, pivot, angles) = if radial {
        let pivot = a.vec3(2, "center", Vec3::ZERO)?;
        let angles = axis(a, 1, "z")? * (360. / count as f64);
        (Vec3::ZERO, pivot, angles)
    } else {
        let step = a.vec3(1, "step", Vec3::NAN)?;
        if step == Vec3::ZERO {
            return Err("Zero array spacing".into());
        }
        (step, Vec3::ZERO, Vec3::ZERO)
    };
    let mut result = base.clone();
    for i in 1..count {
        let mut next = base.clone();
        if radial {
            let r = angles * i as f64;
            next.translate(-pivot);
            next.rotate_deg(r.x, r.y, r.z);
            next.translate(pivot);
        } else {
            next.translate(step * i as f64);
        }
        result = join(result, next, union)?;
    }
    if !union {
        result.placement_count = base.placement_count.max(1).saturating_mul(count);
    }
    Ok(result)
}

pub(super) fn apply(
    mut mesh: PolyMesh,
    name: &str,
    a: Args,
    work: usize,
) -> Result<PolyMesh, String> {
    match name {
        "move" | "translate" => mesh.translate(components(&a, false)?),
        "scale" => {
            let v = components(&a, true)?;
            if v.abs().min_element() == 0. || !v.recip().as_vec3().is_finite() {
                return Err("Scale must be invertible".into());
            }
            mesh.scale(v);
        }
        "rotate" => {
            let r = if a.get(0, "axis").is_some_and(Value::is_string) {
                axis(&a, 0, "z")? * a.num(1, "angle", f64::NAN)?
            } else {
                components(&a, false)?
            };
            mesh.rotate_deg(r.x, r.y, r.z);
        }
        "on" => {
            let (lo, hi) = mesh.bounds();
            let (min, max) = a.tool.as_ref().ok_or("Expected supporting solid")?.bounds();
            let mut offset = (min + max - lo - hi) * 0.5;
            offset.z = max.z - lo.z + a.num(1, "gap", 0.)?;
            mesh.translate(offset);
        }
        "tag" => {
            let (tag, selector) = if a.pos.len() == 2 {
                (a.string(1, "name", "")?, a.string(0, "faces", "")?)
            } else {
                (a.string(0, "name", "")?, a.string(1, "faces", "all")?)
            };
            let selected = mesh.select(&selector);
            if tag.is_empty()
                || tag.len() > 128
                || selected.is_empty()
                || selected.len() * (tag.len() + 24) > work
            {
                return Err("Invalid tag or empty selection".into());
            }
            for fi in selected {
                mesh.faces[fi].add_tag(&tag);
            }
        }
        "mirror" => {
            let normal = axis(&a, 0, "x")?;
            let union = a.flag(1, "union", true)?;
            if union && mesh_cost(&mesh, 2)? > work {
                return Err("Mirror exceeds work budget".into());
            }
            let original = union.then(|| mesh.clone());
            mesh.scale(Vec3::ONE - normal * 2.);
            mesh.translate(normal * (2. * a.num(2, "offset", 0.)?));
            if let Some(original) = original {
                return join(original, mesh, true);
            }
        }
        "array" | "radial" => return array(mesh, &a, name == "radial", work),
        _ => return Err(format!("Unknown transform {name}")),
    }
    Ok(mesh)
}
