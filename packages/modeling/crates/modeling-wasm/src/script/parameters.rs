//! Call signatures in positional order. Operators read named parameters first,
//! so reject redundant or misspelled names before they can be silently ignored.
use super::Args;
use serde_json::Value;

pub(super) fn check(name: &str, a: &mut Args) -> Result<(), String> {
    if let Some((positional, named_only)) = super::mesh::signature(name, a) {
        check_arguments(name, a, positional, named_only)?;
        // Resolve positional selectors once. Index zero can mean e.g. a
        // vertex list, a face list, a delete mode or a slide factor.
        for (key, value) in positional.iter().zip(a.pos.drain(..)) {
            a.named.insert((*key).to_owned(), value);
        }
        return Ok(());
    }
    let positional: &[&str] = match name {
        "mesh" => &[],
        "box" | "cube" => &["x", "y", "z"],
        "cyl" | "cylinder" => &["r", "h", "segs"],
        "cone" => &["r", "top", "h", "segs"],
        "sphere" => &["r", "segs"],
        "icosphere" => &["r", "subdiv"],
        "torus" => &["r", "tube", "segs"],
        "pipe" => &["outer", "inner", "h", "segs"],
        "gear" => &["teeth", "module", "h", "bore"],
        "thread" => &["inner", "outer", "pitch", "turns"],
        "text3d" => &["text", "height", "depth"],
        "extrude2d" => &["profile", "z0", "z1", "holes"],
        "loft" => &["sections", "segs"],
        "sweep" => &["profile", "path", "twist", "scale_end", "closed"],
        "move" | "translate"
            if a.named.contains_key("offset") || a.pos.first().is_some_and(Value::is_array) =>
        {
            &["offset"]
        }
        "scale" if a.named.contains_key("factor") || a.pos.first().is_some_and(Value::is_array) => {
            &["factor"]
        }
        "rotate" if a.get(0, "axis").is_some_and(Value::is_string) => &["axis", "angle"],
        "rotate" if a.pos.first().is_some_and(Value::is_array) => &["angles"],
        "move" | "translate" | "scale" | "rotate" => &["x", "y", "z"],
        "on" => &["tool", "gap"],
        "tag" if a.pos.len() == 2 => &["faces", "name"],
        "tag" => &["name", "faces"],
        "mirror" => &["axis", "union", "offset"],
        "array" => &["count", "step", "union"],
        "radial" => &["count", "axis", "center", "union"],
        "inset" => &["faces", "amount", "depth"],
        "extrude" => &["faces", "depth", "direction"],
        "bevel" => &["edges", "width", "segs"],
        "bisect" => &["normal", "offset", "clear_inner", "clear_outer"],
        "cut" => &["tool", "at"],
        "boolean" => &["tool", "op"],
        "difference" | "union" | "intersect" => &["tool"],
        "subsurf" => &["levels", "crease"],
        "solidify" => &["thickness"],
        "deform" => match a.get(0, "kind").and_then(Value::as_str) {
            Some("lattice") => &["kind"],
            Some("curve") => &["kind", "axis"],
            Some("taper") => &["kind", "axis", "factor", "subdivs"],
            _ => &["kind", "axis", "angle", "subdivs"],
        },
        "decimate" => &["ratio"],
        "remesh" => &["voxel_size"],
        "unwrap" => &["angle", "margin"],
        "flat" => &[],
        "smooth" => &["angle", "weighted"],
        "mat" => &["name", "color", "faces"],
        "vcolor" => &["color", "faces"],
        _ => return Err(format!("Unknown recipe call {name}")),
    };
    let named_only: &[&str] = match name {
        "box" | "cube" | "cyl" | "cylinder" | "cone" | "pipe" | "gear" | "thread" => &["z0"],
        "deform" => match a.get(0, "kind").and_then(Value::as_str) {
            Some("lattice") => &["corners"],
            Some("curve") => &["path", "subdivs"],
            _ => &[],
        },
        _ => &[],
    };
    check_arguments(name, a, positional, named_only)
}

fn check_arguments(
    name: &str,
    a: &Args,
    positional: &[&str],
    named_only: &[&str],
) -> Result<(), String> {
    let Some(remaining) = positional.get(a.pos.len()..) else {
        return Err(format!("Too many arguments to {name}"));
    };
    for key in a.named.keys() {
        if !remaining.contains(&key.as_str()) && !named_only.contains(&key.as_str()) {
            return Err(format!("Unknown or repeated argument {key} to {name}"));
        }
    }
    if positional.first() == Some(&"tool") {
        if !a.get(0, "tool").is_some_and(Value::is_null) || a.tool.is_none() {
            return Err(format!("Expected a mesh as the first argument to {name}"));
        }
    } else if a.tool.is_some() {
        return Err(format!("Unexpected mesh argument to {name}"));
    }
    Ok(())
}
