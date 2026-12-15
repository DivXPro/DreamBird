//! Geometry and shading operations exposed by the Workbench recipe templates.
mod deform;
mod reduce;
mod refine;
mod voxel;

use crate::args::Args;
use crate::mesh::{Face, Material, PolyMesh, Vec3};
use crate::ops::triangle_count;
use modeling_core::topology::MAX_TRIANGLES;
use std::collections::BTreeMap;

const LIMIT_ERROR: &str = "Modifier exceeds mesh budget";

pub(crate) fn apply(mut m: PolyMesh, name: &str, a: &Args) -> Result<PolyMesh, String> {
    triangle_count(&m)?;
    match name {
        "subsurf" => refine::subsurf(&mut m, a)?,
        "solidify" => refine::solidify(&mut m, a.num(0, "thickness", f64::NAN)?)?,
        "deform" => deform::apply(&mut m, a)?,
        "decimate" => reduce::decimate(&mut m, a.num(0, "ratio", 0.5)?)?,
        "remesh" => m = voxel::remesh(&m, a.num(0, "voxel_size", f64::NAN)?)?,
        "unwrap" => unwrap(&mut m, a.num(0, "angle", 45.)?, a.num(1, "margin", 0.01)?)?,
        "flat" => {
            m.smooth_angle_deg = None;
            m.weighted_normals = false;
        }
        "smooth" => {
            m.smooth_angle_deg = Some(a.num(0, "angle", 35.)?.clamp(0., 180.));
            m.weighted_normals = a.flag(1, "weighted", false)?;
        }
        "mat" | "vcolor" => paint(&mut m, a, name == "mat")?,
        _ => return Err(format!("Unknown modifier {name}")),
    }
    triangle_count(&m)?;
    if m.verts.iter().any(|v| !v.is_finite()) {
        return Err("Invalid modifier result".into());
    }
    Ok(m)
}

fn paint(m: &mut PolyMesh, a: &Args, material: bool) -> Result<(), String> {
    let slot = usize::from(material);
    let rgb = a.vec3(slot, "color", Vec3::ONE)?;
    if !rgb.is_finite() || rgb.min_element() < 0. || rgb.max_element() > 1. {
        return Err("Invalid color".into());
    }
    let color = [rgb.x as f32, rgb.y as f32, rgb.z as f32, 1.];
    let selected = m.select(&a.string(slot + 1, "faces", "all")?);
    if selected.is_empty() {
        return Err("No faces selected".into());
    }
    if material {
        let name = a.string(0, "name", "material")?;
        if m.materials.is_empty() {
            m.add_material(Material::default());
        }
        let id = m.add_material(Material { name, color });
        for i in selected {
            m.faces[i].mat_id = id;
        }
    } else {
        for i in selected {
            let f = &mut m.faces[i];
            f.colors = vec![color; f.verts.len()];
        }
    }
    Ok(())
}

// Traverse neighbours across seams whose normals fit the seed's projection.
// Limiting the cone to a hemisphere prevents folds on cylinders and spheres.
pub(crate) fn unwrap(m: &mut PolyMesh, angle: f64, margin: f64) -> Result<(), String> {
    triangle_count(m)?;
    if !angle.is_finite() || !(0.0..0.5).contains(&margin) {
        return Err("Invalid UV parameters".into());
    }
    let threshold = angle.clamp(0., 89.).to_radians().cos() - 1e-10;
    let normals: Vec<_> = (0..m.faces.len()).map(|i| m.face_normal(i)).collect();
    let mut directed = BTreeMap::new();
    for (i, f) in m.faces.iter().enumerate() {
        for edge in edges(f) {
            directed.insert(edge, i);
        }
    }
    let mut charts = Vec::new();
    let mut visited = vec![false; m.faces.len()];
    for seed in 0..m.faces.len() {
        if visited[seed] {
            continue;
        }
        visited[seed] = true;
        let mut chart = vec![seed];
        let mut cursor = 0;
        while cursor < chart.len() {
            let i = chart[cursor];
            cursor += 1;
            for (a, b) in edges(&m.faces[i]) {
                if let Some(&j) = directed.get(&(b, a)) {
                    if !visited[j]
                        && normals[seed].dot(normals[j]) >= threshold
                        && normals[i].dot(normals[j]) >= threshold
                    {
                        visited[j] = true;
                        chart.push(j);
                    }
                }
            }
        }
        charts.push(chart);
    }

    // Pack islands into square cells with a uniform scale in both UV axes.
    let columns = (charts.len() as f64).sqrt().ceil() as usize;
    let cell = 1. / columns as f64;
    for (idx, chart) in charts.into_iter().enumerate() {
        let n = normals[chart[0]];
        let u = n
            .cross(if n.x.abs() < 0.9 { Vec3::X } else { Vec3::Y })
            .normalize_or_zero();
        let v = n.cross(u);
        let project = |p: Vec3| glam::DVec2::new(u.dot(p), v.dot(p));
        let mut min = glam::DVec2::splat(f64::INFINITY);
        let mut max = -min;
        for &i in &chart {
            for &id in &m.faces[i].verts {
                let uv = project(m.verts[id]);
                min = min.min(uv);
                max = max.max(uv);
            }
        }
        let extent = max - min;
        if extent.min_element() <= 0. || !extent.is_finite() {
            return Err("Degenerate UV island".into());
        }
        let scale = (cell - 2. * margin.min(cell * 0.25)) / extent.max_element();
        let center =
            glam::DVec2::new((idx % columns) as f64 + 0.5, (idx / columns) as f64 + 0.5) * cell;
        for i in chart {
            let f = &mut m.faces[i];
            f.uvs = f
                .verts
                .iter()
                .map(|&id| {
                    (center + (project(m.verts[id]) - (min + max) * 0.5) * scale)
                        .as_vec2()
                        .to_array()
                })
                .collect();
        }
    }
    Ok(())
}

fn edges(f: &Face) -> impl Iterator<Item = (usize, usize)> + '_ {
    f.verts
        .iter()
        .copied()
        .zip(f.verts.iter().copied().cycle().skip(1))
}

// A single tagged polygon can expand into thousands of faces. Bound cloned
// tag storage before allocation, independently of the triangle count.
const TAG_BUDGET: usize = 64 * 1024 * 1024;
fn reserve_tags(left: &mut usize, f: &Face) -> Result<(), String> {
    for tag in &f.tags {
        *left = left.checked_sub(tag.len() + 24).ok_or(LIMIT_ERROR)?;
    }
    Ok(())
}

// Build child polygons without repeatedly cloning a potentially large parent ring.
fn child(f: &Face, tag_budget: &mut usize) -> Result<Face, String> {
    reserve_tags(tag_budget, f)?;
    Ok(Face {
        tags: f.tags.clone(),
        lineage: f.lineage,
        op_id: f.op_id,
        mat_id: f.mat_id,
        ..Default::default()
    })
}
fn interpolate<const N: usize>(a: [f32; N], b: [f32; N], t: f64) -> [f32; N] {
    std::array::from_fn(|i| (a[i] as f64 * (1. - t) + b[i] as f64 * t) as f32)
}

#[cfg(test)]
mod tests;
