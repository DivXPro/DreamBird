// Each stage has its own bounded scene and variables. Keep lineage, UVs,
// analytic surfaces and materials between adjacent stages of one evaluation.
use super::{emit, poly, OUTPUT, STREAM};
use sculta_core::{export, features, import, render, spatial, MeshInvariants, PolyMesh, Scene};
use sculta_lang::{eval_script, Dialect};
use serde_json::json;
use std::cell::RefCell;

const LIMIT: usize = modeling_core::topology::MAX_TRIANGLES;
thread_local! {
    static REQUEST:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
    static RESPONSE:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
    static PREVIOUS:RefCell<Option<PolyMesh>>=const{RefCell::new(None)};
}
pub(super) fn clear() {
    PREVIOUS.with(|p| *p.borrow_mut() = None);
    REQUEST.with(|b| b.borrow_mut().clear());
    RESPONSE.with(|b| b.borrow_mut().clear());
}
#[no_mangle]
pub extern "C" fn reserve_recipe(n: usize) -> *mut u8 {
    REQUEST.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        if !(1..=1179648).contains(&n) {
            return std::ptr::null_mut();
        }
        b.resize(n, 0);
        b.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn response_bytes() -> usize {
    RESPONSE.with(|b| b.borrow().len())
}
#[no_mangle]
pub extern "C" fn response_ptr() -> *const u8 {
    RESPONSE.with(|b| b.borrow().as_ptr())
}
fn response(bytes: Vec<u8>) {
    RESPONSE.with(|b| *b.borrow_mut() = bytes)
}
fn mesh(previous: bool) -> Result<PolyMesh, String> {
    if previous {
        return PREVIOUS.with(|p| {
            p.borrow_mut()
                .take()
                .ok_or_else(|| "Missing upstream mesh".into())
        });
    }
    STREAM.with(|s| {
        let s = s.borrow();
        if s.is_empty() || s.len() % 4 != 0 || s.len() / 4 > LIMIT {
            return Err("Invalid input mesh".into());
        }
        let (points, roles) = s.split_at(3 * (s.len() / 4));
        let labels = roles.iter().map(|p| p[0] as usize).collect::<Vec<_>>();
        poly::input(points, &labels)
    })
}
fn scene() -> Scene {
    let mut s = Scene::new();
    s.allow_fs_import = false;
    s.max_faces_per_part = LIMIT;
    s.max_statements = 64;
    s
}
fn run(base: PolyMesh, code: &str) -> Result<PolyMesh, String> {
    if code.is_empty() || code.len() > 32768 || code.contains('\0') {
        return Err("Invalid recipe length".into());
    }
    let mut s = scene();
    // An open input can be solidified, but a stage may only return a solid.
    s.set_part("base", base).map_err(|e| e.to_string())?;
    s.strict_manifold = true;
    eval_script(&mut s, Dialect::Pipe, code)?;
    if s.unit != Default::default() {
        return Err("Studio recipes use metres".into());
    }
    let result = s.get_part("result").map_err(|e| e.to_string())?;
    if !s
        .get_invariants("result")
        .map_err(|e| e.to_string())?
        .is_valid_solid()
    {
        return Err("Expected a closed solid named result".into());
    }
    Ok((**result).clone())
}
#[no_mangle]
pub extern "C" fn evaluate_recipe(previous: bool, asset: usize, format: usize) -> *const u32 {
    let result = REQUEST.with(|r| -> Result<_, String> {
        let r = r.borrow();
        let (bytes, text) = r.split_at_checked(asset).ok_or("Invalid input")?;
        let code = std::str::from_utf8(text).map_err(|e| e.to_string())?;
        let base = if asset == 0 {
            mesh(previous)?
        } else {
            import::import_mesh_bytes(
                bytes,
                ["glb", "obj", "stl"].get(format).ok_or("Invalid format")?,
            )?
        };
        let result = run(base, code)?;
        let (m, colors) = poly::output(&result)?;
        if m.positions.len() != colors.len() {
            return Err("Invalid color buffer".into());
        }
        PREVIOUS.with(|p| *p.borrow_mut() = Some(result));
        emit(Some(m));
        Ok(OUTPUT.with(|b| {
            let mut b = b.borrow_mut();
            b.extend(colors.into_iter().flatten().map(f32::to_bits));
            b.as_ptr()
        }))
    });
    result.unwrap_or_else(|e| {
        response(e.into_bytes());
        emit(None)
    })
}

// Output never accepts a path or URL. Reports use metres in the local
// Sculta frame (x, -z, y). Peer vertices are already in the same frame.
fn artifact(m: &PolyMesh, kind: usize, height: f64, other: &[[f64; 3]]) -> Result<Vec<u8>, String> {
    match kind {
        0 => {
            if !height.is_finite() {
                return Err("Invalid section height".into());
            }
            let mut scene = scene();
            scene
                .set_part("result", m.clone())
                .map_err(|e| e.to_string())?;
            let mut report = json!({
                "metrics":MeshInvariants::compute(m),
                "features":features::extract_features(m),
                "section":spatial::section_z(m,height),
            });
            if !other.is_empty() {
                if !other.len().is_multiple_of(3) || other.len() > LIMIT * 3 {
                    return Err("Invalid peer".into());
                }
                let peer = poly::input(other, &(0..other.len() / 3).collect::<Vec<_>>())?;
                report["clearance"] = json!(spatial::clearance(m, &peer));
                report["contact"] = json!(spatial::classify_contact(m, &peer, 0.02, None).0);
                scene.set_part("peer", peer).map_err(|e| e.to_string())?;
            }
            report["lint"] = json!(scene.lint(Default::default()));
            serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())
        }
        1 => render::render_blueprint_svg_string(m, "Theatre Studio").map(String::into_bytes),
        2 => render::render_quad_png_bytes(m, 1024),
        3..=7 => export::export_mesh_bytes(m, ["obj", "stl", "3mf", "step", "glb"][kind - 3]),
        _ => Err("Invalid output format".into()),
    }
}
#[no_mangle]
pub extern "C" fn geometry_output(
    previous: bool,
    kind: usize,
    height: f64,
    peer_points: usize,
) -> bool {
    let result = mesh(previous).and_then(|m| {
        REQUEST.with(|b| {
            let b = b.borrow();
            if peer_points > LIMIT * 3 || peer_points * 24 > b.len() {
                return Err("Invalid peer size".into());
            }
            let other: Vec<_> = b[..peer_points * 24]
                .as_chunks::<24>()
                .0
                .iter()
                .map(|p| {
                    std::array::from_fn(|i| {
                        let mut a = [0; 8];
                        a.copy_from_slice(&p[8 * i..8 * i + 8]);
                        f64::from_le_bytes(a)
                    })
                })
                .collect();
            artifact(&m, kind, height, &other)
        })
    });
    match result {
        Ok(bytes) if !bytes.is_empty() && bytes.len() <= 32 * 1024 * 1024 => {
            response(bytes);
            true
        }
        Ok(_) => {
            response(b"Invalid export size".to_vec());
            false
        }
        Err(e) => {
            response(e.into_bytes());
            false
        }
    }
}
