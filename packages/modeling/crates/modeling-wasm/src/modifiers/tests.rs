use super::*;
use crate::mesh::make_box;
use crate::poly;
use serde_json::{json, Value};

fn cube() -> PolyMesh {
    make_box(1., 1., 1., 0)
}
fn run(m: PolyMesh, name: &str, args: Value) -> PolyMesh {
    let a = Args {
        named: serde_json::from_value(args).unwrap(),
        ..Args::default()
    };
    let result = apply(m, name, &a).unwrap();
    poly::output(&result).unwrap();
    result
}

#[test]
fn catmull_clark_respects_crease_and_interpolates_corner_channels() {
    let uv = run(cube(), "unwrap", json!({}));
    let colored = run(uv, "vcolor", json!({"color":[1.,0.,0.]}));
    let sharp = run(colored, "subsurf", json!({"levels":2,"crease":45}));
    assert_eq!(sharp.faces.len(), 96);
    assert!((sharp.signed_volume() - 1.).abs() < 1e-9);
    for f in sharp.faces {
        assert_eq!(f.colors, vec![[1., 0., 0., 1.]; 4]);
        assert_eq!(f.uvs.len(), 4);
        assert!(f.uvs.iter().flatten().all(|u| (0.0..=1.).contains(u)));
    }
    let rounded = run(cube(), "subsurf", json!({"levels":1,"crease":false}));
    assert!(rounded.signed_volume() < 1.);
    assert!((rounded.verts[0].x + 5. / 18.).abs() < 1e-9);
}

#[test]
fn shell_closes_open_rims_and_offsets_closed_polygons() {
    let mut open = cube();
    open.faces.truncate(1);
    open.compact_unused_verts();
    let shell = run(open, "solidify", json!({"thickness":0.1}));
    assert_eq!(triangle_count(&shell).unwrap(), 12);
    assert!((shell.signed_volume() - 0.1).abs() < 1e-9);
    let shell = run(cube(), "solidify", json!({"thickness":0.1}));
    assert!((shell.signed_volume() - (1.2_f64.powi(3) - 1.)).abs() < 1e-9);
}

#[test]
fn deformations_remain_closed_and_match_handles() {
    for axis in ["x", "y", "z"] {
        for kind in ["bend", "twist", "taper"] {
            let m = run(
                cube(),
                "deform",
                json!({"kind":kind,"axis":axis,"angle":45,"factor":0.5,"subdivs":8}),
            );
            assert!(m.verts.len() > 8);
            if axis == "z" && kind == "taper" {
                assert_eq!(m.bounds().1, Vec3::new(0.75, 0.75, 0.5));
            }
        }
    }
    let path = json!([[0, 0, 0], [0, 0, 1], [1, 0, 2]]);
    let curve = run(cube(), "deform", json!({"kind":"curve","path":path}));
    assert!(curve.bounds().1.z > 2.);
    let cage = run(
        cube(),
        "deform",
        json!({"kind":"lattice","corners":[
            [-1,-1,-1],[1,-1,-1],[-1,1,-1],[1,1,-1],
            [-1,-1,1],[1,-1,1],[-1,1,1],[1,1,1]
        ]}),
    );
    assert_eq!(cage.signed_volume(), 8.);
}

#[test]
fn voxel_parity_preserves_shell_cavity_and_decimation_reduces_triangle_count() {
    let voxel = run(cube(), "remesh", json!({"voxel_size":0.05}));
    assert_eq!(voxel.faces.len(), 2400);
    assert!((voxel.signed_volume() - 1.).abs() < 1e-9);
    let shell = run(cube(), "solidify", json!({"thickness":0.25}));
    let voxel = run(shell, "remesh", json!({"voxel_size":0.125}));
    assert!((voxel.signed_volume() - (1.5_f64.powi(3) - 1.)).abs() < 1e-9);
    let simplified = run(cube(), "decimate", json!({"ratio":0.5}));
    assert_eq!(triangle_count(&simplified).unwrap(), 6);
}

#[test]
fn surface_attributes_and_material_selection() {
    let painted = run(
        cube(),
        "mat",
        json!({"name":"paint","color":[1,0,0],"faces":"top"}),
    );
    let top = painted.select("top")[0];
    for (i, f) in painted.faces.iter().enumerate() {
        assert_eq!(f.mat_id, u32::from(i == top));
    }
    let smooth = run(painted, "smooth", json!({"angle":180,"weighted":true}));
    assert!(smooth.weighted_normals);
    let flat = run(smooth, "flat", json!({}));
    assert_eq!(flat.smooth_angle_deg, None);
    assert!(!flat.weighted_normals);
}

#[test]
fn modifier_budgets_reject_excessive_grid_and_subdivision() {
    for (name, params) in [
        ("subsurf", json!({"levels":128})),
        ("remesh", json!({"voxel_size":0.0000001})),
        ("deform", json!({"kind":"bend","subdivs":999999})),
        (
            "deform",
            json!({"kind":"lattice","corners":[[0,0,1],[0,1,0]]}),
        ),
    ] {
        let a = Args {
            named: serde_json::from_value(params).unwrap(),
            ..Args::default()
        };
        assert!(apply(cube(), name, &a).is_err());
    }
}

#[test]
fn deformation_on_existing_primitive_rings() {
    for expression in [
        r#"sphere(0.5,segs=16) | deform("twist",axis="z",angle=45,subdivs=8)"#,
        r#"cyl(0.5,1,segs=16) | deform("bend",axis="x",angle=45,subdivs=8)"#,
        r#"cyl(0.5,1,segs=16) | deform("curve",axis="z",path=[(0,0,0),(0,0,1),(1,0,2)])"#,
    ] {
        let m = crate::script::run(cube(), &format!("result = {expression}")).unwrap();
        poly::output(&m).unwrap_or_else(|e| panic!("{expression}: {e}"));
    }
}

#[test]
fn reduction_and_remesh_of_curved_surfaces() {
    for expression in [
        r#"sphere(0.5,segs=16) | remesh(voxel_size=0.05)"#,
        r#"sphere(0.5,segs=16) | decimate(ratio=0.5)"#,
        r#"cyl(0.5,1,segs=16) | remesh(voxel_size=0.05)"#,
        r#"cyl(0.5,1,segs=16) | decimate(ratio=0.5)"#,
    ] {
        let m = crate::script::run(cube(), &format!("result = {expression}")).unwrap();
        poly::output(&m).unwrap_or_else(|e| panic!("{expression}: {e}"));
        assert!(m.signed_volume() > 0.3);
    }
}
