//! ABI 12. The worker reserves input by point count and copies one packed
//! result before release. No host-provided pointers, no borrowed JS buffers.
use modeling_core::{
    bevel::{beveled_box, beveled_profile},
    extrude_rectangle,
    solid::{extrude_profile, wall, Cut, Mesh, Point, ProfileError, LIMIT, MAX_OPENINGS},
};
use std::cell::RefCell;
mod poly;
mod recipe;

thread_local! {
    static STREAM: RefCell<Vec<[f64;3]>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
    static CUTS: RefCell<Vec<Cut>> = const { RefCell::new(Vec::new()) };
    static INPUT: RefCell<Vec<Point>> = const { RefCell::new(Vec::new()) };
}
#[no_mangle]
pub extern "C" fn abi_version() -> u32 {
    12
}
#[no_mangle]
pub extern "C" fn packet_bytes() -> usize {
    OUTPUT.with(|s| s.borrow().len() * 4)
}

fn emit(result: Option<Mesh>) -> *const u32 {
    OUTPUT.with(|slot| {
        let mut out = slot.borrow_mut();
        out.clear();
        let Some(mesh) = result else {
            return std::ptr::null();
        };
        out.extend([
            mesh.positions.len() as u32,
            mesh.faces.len() as u32,
            mesh.edges.len() as u32,
        ]);
        out.extend(
            mesh.positions
                .into_iter()
                .flatten()
                .chain(mesh.normals.into_iter().flatten())
                .chain(mesh.uv.into_iter().flatten())
                .map(f32::to_bits),
        );
        out.extend(mesh.indices.into_iter().flatten());
        out.extend(mesh.faces);
        out.extend(mesh.edges.into_iter().flatten());
        out.as_ptr()
    })
}
#[no_mangle]
pub extern "C" fn evaluate_box(w: f64, h: f64, d: f64) -> *const u32 {
    emit(extrude_rectangle(w, h, d).map(Mesh::from))
}
#[no_mangle]
pub extern "C" fn reserve_openings(n: usize) -> *mut Cut {
    CUTS.with(|slot| {
        let mut cuts = slot.borrow_mut();
        cuts.clear();
        if !(1..=MAX_OPENINGS).contains(&n) {
            return std::ptr::null_mut();
        }
        cuts.resize(n, [0.; 4]);
        cuts.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn evaluate_wall(w: f64, h: f64, d: f64) -> *const u32 {
    emit(CUTS.with(|c| wall([w, h, d], &c.borrow())))
}
#[no_mangle]
pub extern "C" fn reserve_points(n: usize) -> *mut Point {
    INPUT.with(|slot| {
        let mut points = slot.borrow_mut();
        points.clear();
        if !(3..=LIMIT).contains(&n) {
            return std::ptr::null_mut();
        }
        points.resize(n, [0., 0.]);
        points.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn evaluate_bevel(w: f64, h: f64, d: f64, width: f64) -> *const u32 {
    emit(CUTS.with(|c| beveled_box([w, h, d], &c.borrow(), width)))
}
#[no_mangle]
pub extern "C" fn evaluate_profile(height: f64, bevel: f64) -> *const u32 {
    match INPUT.with(|p| {
        if bevel == 0. {
            extrude_profile(&p.borrow(), height)
        } else {
            beveled_profile(&p.borrow(), height, bevel)
        }
    }) {
        Ok(mesh) => emit(Some(mesh)),
        Err(ProfileError::Degenerate) => emit(None),
        Err(ProfileError::Crossing(a, b)) => {
            // A null pointer with two diagnostic words identifies intersecting edges.
            OUTPUT.with(|slot| {
                let mut out = slot.borrow_mut();
                out.clear();
                out.extend([a as u32, b as u32]);
            });
            std::ptr::null()
        }
    }
}
#[no_mangle]
pub extern "C" fn crossing_edges() -> *const u32 {
    OUTPUT.with(|slot| {
        let out = slot.borrow();
        if out.len() == 2 {
            out.as_ptr()
        } else {
            std::ptr::null()
        }
    })
}
#[no_mangle]
pub extern "C" fn release() {
    recipe::clear();
    STREAM.with(|s| s.borrow_mut().clear());
    CUTS.with(|c| c.borrow_mut().clear());
    INPUT.with(|p| p.borrow_mut().clear());
    OUTPUT.with(|o| o.borrow_mut().clear());
}
#[test]
fn reusable_output_slot() {
    for _ in 0..100 {
        assert!(!evaluate_box(1., 2., 3.).is_null());
        assert_eq!(packet_bytes(), 1068);
        assert!(!reserve_openings(1).is_null());
        CUTS.with(|s| s.borrow_mut()[0] = [1., 2.25, 0., 0.]);
        assert!(!evaluate_wall(4., 3., 0.25).is_null());
        assert!(packet_bytes() > 1068);
        release();
        release();
        assert!(evaluate_box(0., 2., 3.).is_null());
        assert!(reserve_points(LIMIT + 1).is_null());
        assert!(evaluate_profile(2., 0.).is_null());
        assert_eq!(packet_bytes(), 0);
    }
}

#[no_mangle]
pub extern "C" fn reserve_stream(n: usize) -> *mut [f64; 3] {
    STREAM.with(|s| {
        let mut data = s.borrow_mut();
        data.clear();
        if !(1..=6 * modeling_core::topology::MAX_TRIANGLES + 1).contains(&n) {
            return std::ptr::null_mut();
        }
        data.resize(n, [0.; 3]);
        data.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn modify(op: u32, split: usize) -> *const u32 {
    emit(STREAM.with(|s| {
        let mut stream = s.borrow_mut();
        let (a, b) = stream.split_at_mut_checked(split)?;
        modeling_core::topology::modify(a, b, op)
    }))
}
