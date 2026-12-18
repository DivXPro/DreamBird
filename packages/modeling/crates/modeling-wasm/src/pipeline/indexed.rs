// Editable mesh bases are snapshots in the active object's local frame. A
// render vertex may be split at UV/paint seams. Weld by position only, then
// recover corner attributes per authored face, never across its boundary.
use super::{poly, Frame, PATCH};
use std::collections::BTreeMap;

type Input = (Vec<[f32; 8]>, Vec<[usize; 4]>, Vec<Vec<String>>);

fn srgb(c: f32) -> f32 {
    if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * c.powf(1. / 2.4) - 0.055
    }
}

fn evaluate(bytes: &[u8]) -> Result<Frame, String> {
    let (vertices, triangles, tags): Input =
        serde_json::from_slice(bytes).map_err(|_| "Invalid mesh base")?;
    build((vertices, triangles, tags))
}

fn build((vertices, triangles, tags): Input) -> Result<Frame, String> {
    if !(1..=modeling_core::topology::MAX_TRIANGLES).contains(&triangles.len())
        || vertices.len() > 3 * triangles.len()
        || tags.len() > triangles.len()
        || tags.iter().flatten().any(|s| s.is_empty() || s.len() > 48)
    {
        return Err("Invalid mesh limits".into());
    }
    let mut labels = Vec::new();
    let mut points = Vec::new();
    let mut corners = BTreeMap::new();
    let key = |p: [f32; 3]| p.map(|x| (x + 0.).to_bits());
    for [i, j, k, role] in triangles {
        if role >= tags.len() {
            return Err("Invalid face".into());
        }
        labels.push(role + PATCH as usize);
        for v in [i, j, k] {
            let &[x, y, z, u, v, r, g, b] = vertices.get(v).ok_or("Invalid corner")?;
            let p = [x, y, z];
            points.push(p.map(f64::from));
            if ![u, v, r, g, b].iter().all(|x| x.is_finite()) {
                return Err("Invalid corner attributes".into());
            }
            let attributes = ([u, v], [r, g, b]);
            if corners
                .insert((role, key(p)), attributes)
                .is_some_and(|old| old != attributes)
            {
                return Err("Ambiguous face corner".into());
            }
        }
    }
    if !modeling_core::topology::valid_surface(&mut points) {
        return Err("Invalid mesh topology".into());
    }
    let (mut model, roles) = poly::indexed_input(&points, &labels)?;
    for (face, &label) in model.faces.iter_mut().zip(&roles) {
        let role = (label - PATCH) as usize;
        face.tags.clear();
        for name in &tags[role] {
            face.add_tag(name);
        }
        for &vi in &face.verts {
            let [x, y, z] = model.verts[vi].as_vec3().to_array();
            let &(uv, rgb) = corners
                .get(&(role, key([x, z, -y])))
                .ok_or("Missing corner")?;
            face.uvs.push(uv);
            let [r, g, b] = rgb.map(srgb);
            face.colors.push([r, g, b, 1.]);
        }
    }
    Frame::project_with_boundary(model, roles, true)
}

#[no_mangle]
pub extern "C" fn evaluate_mesh() -> u32 {
    super::clear();
    super::publish(super::recipe::REQUEST.with_borrow(|data| evaluate(data)))
}

#[no_mangle]
pub extern "C" fn evaluate_mesh_binary() -> u32 {
    super::clear();
    super::publish(super::recipe::REQUEST.with_borrow(|data| {
        let input = serde_json::from_value(crate::binary::decode(data)?)
            .map_err(|_| "Invalid mesh base")?;
        build(input)
    }))
}

#[test]
fn open_sheet_is_editable_and_malformed_corners_are_rejected() {
    let sheet = br#"[[[0,0,0,0,0,1,0,0],[1,0,0,1,0,1,0,0],[1,1,0,1,1,1,0,0],[0,1,0,0,1,1,0,0]],[[0,1,2,0],[0,2,3,0]],[["paint"]]]"#;
    let frame = evaluate(sheet).unwrap();
    assert_eq!(frame.view.edges.len(), 4);
    assert_eq!(frame.model.faces.len(), 1);
    assert_eq!(frame.view.faces, [PATCH, PATCH]);
    assert!(frame.colors.iter().all(|c| c[0] > 0.99 && c[1] == 0.));
    assert!(evaluate(br#"[[],[[0,1,2,0]],[[]]]"#).is_err());
    assert!(evaluate(br#"[[],[],[]]"#).is_err());
}
