// Each stage has its own bounded scene and variables. Keep lineage, UVs,
// analytic surfaces and materials between adjacent stages of one evaluation.
use super::{pipeline, poly};
use crate::{formats, mesh::PolyMesh, reports, script};
use std::cell::RefCell;

pub(super) const MAX_REQUEST_BYTES: usize = 16 * 1024 * 1024;
pub(super) const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;
const LIMIT: usize = modeling_core::topology::MAX_TRIANGLES;
thread_local! {
    pub(super) static REQUEST:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
    static RESPONSE:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
}
pub(super) fn clear() {
    REQUEST.with(|b| b.borrow_mut().clear());
    RESPONSE.with(|b| b.borrow_mut().clear());
}
#[no_mangle]
pub extern "C" fn reserve_recipe(n: usize) -> *mut u8 {
    REQUEST.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        if !(1..=MAX_REQUEST_BYTES).contains(&n) {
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
pub(super) fn names() -> Option<Vec<String>> {
    REQUEST.with_borrow(|bytes| serde_json::from_slice(bytes).ok())
}
pub(super) fn response(bytes: Vec<u8>) {
    RESPONSE.with(|b| *b.borrow_mut() = bytes)
}
fn run(base: PolyMesh, code: &str) -> Result<PolyMesh, String> {
    if code.is_empty() || code.len() > 32768 || code.contains('\0') {
        return Err("Invalid recipe length".into());
    }
    let result = script::run(base, code)?;
    poly::validate_closed(&result)?;
    Ok(result)
}
pub(super) fn evaluate(base: &PolyMesh, asset: usize, format: usize) -> Result<PolyMesh, String> {
    REQUEST.with(|r| {
        let r = r.borrow();
        let (bytes, text) = r.split_at_checked(asset).ok_or("Invalid input")?;
        let code = std::str::from_utf8(text).map_err(|e| e.to_string())?;
        let base = if asset == 0 {
            base.clone()
        } else {
            formats::import(
                bytes,
                ["glb", "obj", "stl"].get(format).ok_or("Invalid format")?,
            )?
        };
        run(base, code)
    })
}

// Output never accepts a path or URL. Reports use metres in the local
// Z-up frame (x, -z, y). Peer vertices are already in the same frame.
fn artifact(m: &PolyMesh, kind: usize, height: f64, other: &[[f64; 3]]) -> Result<Vec<u8>, String> {
    match kind {
        0 => {
            if !height.is_finite() {
                return Err("Invalid section height".into());
            }
            let peer = if other.is_empty() {
                None
            } else {
                if !other.len().is_multiple_of(3) || other.len() > LIMIT * 3 {
                    return Err("Invalid peer".into());
                }
                Some(poly::input(
                    other,
                    &(0..other.len() / 3).collect::<Vec<_>>(),
                )?)
            };
            reports::report(m, height, peer.as_ref())
        }
        1..=7 => formats::output(m, kind),
        _ => Err("Invalid output format".into()),
    }
}
#[no_mangle]
pub extern "C" fn geometry_output(kind: usize, height: f64, peer_points: usize) -> bool {
    let result = pipeline::current().and_then(|frame| {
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
            artifact(&frame.model, kind, height, &other)
        })
    });
    match result {
        Ok(bytes) if !bytes.is_empty() && bytes.len() <= MAX_RESPONSE_BYTES => {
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
