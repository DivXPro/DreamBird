//! One synchronous job per worker. Scalar inputs avoid an input allocation.
//! Never accept an address from JS. Output borrowed until release or next call.
use modeling_core::{extrude_rectangle, BoxMesh};
use std::cell::RefCell;

thread_local! {
    static OUTPUT: RefCell<Option<BoxMesh>> = const { RefCell::new(None) };
}

#[no_mangle]
pub extern "C" fn abi_version() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn packet_bytes() -> usize {
    std::mem::size_of::<BoxMesh>()
}

#[no_mangle]
pub extern "C" fn evaluate_box(width: f64, height: f64, depth: f64) -> *const BoxMesh {
    OUTPUT.with(|slot| {
        let mut output = slot.borrow_mut();
        *output = extrude_rectangle(width, height, depth);
        output.as_ref().map_or(std::ptr::null(), std::ptr::from_ref)
    })
}

#[no_mangle]
pub extern "C" fn release() {
    OUTPUT.with(|slot| *slot.borrow_mut() = None);
}

#[test]
fn reusable_output_slot() {
    assert_eq!(packet_bytes(), 1056);
    for _ in 0..100 {
        assert!(!evaluate_box(1., 2., 3.).is_null());
        release();
        release();
        assert!(evaluate_box(0., 2., 3.).is_null());
    }
}
