use super::run;
use crate::mesh::{make_box, PolyMesh, Vec3};

fn evaluate(source: &str) -> Result<PolyMesh, String> {
    let mut base = make_box(1., 1., 1., 0);
    base.translate(Vec3::Z * 0.5);
    run(base, source)
}

#[test]
fn checkpoint_restores_parts_and_parameters_locally() {
    let m = evaluate(
        r#"
        r = .5 # metres
        checkpoint("start")
        base = sphere(r)
        r = 99
        rollback("start")
        result = cyl(r / 2, 2.5e-1)
            | on(base)
        "#,
    )
    .unwrap();
    assert_eq!(
        m.bounds(),
        (Vec3::new(-0.25, -0.25, 1.), Vec3::new(0.25, 0.25, 1.25))
    );
    assert!(evaluate("rollback('start'); result = base").is_err());
}

#[test]
fn mirror_and_array_preserve_corner_attributes_and_face_tags() {
    let m = evaluate(
        r#"result = base
            | tag("top", "帽#面")
            | vcolor(color=[1,0,0])
            | mirror(y,union=false) | array(3,(0,0,1.5),union=false)"#,
    )
    .unwrap();
    assert_eq!(m.select("tag:帽#面").len(), 3);
    assert!(m
        .faces
        .iter()
        .all(|f| f.colors.len() == f.verts.len() && f.colors[0][0] == 1.));
    assert_eq!(m.bounds().1.z, 4.);
    assert!((m.signed_volume() - 3.).abs() < 1e-9);
}

#[test]
fn rotation_scale_translation_and_radial_pattern() {
    let m = evaluate(
        r#"p = (2, 0, 0)
        result = base | scale(1 + 2 * 0.5) | rotate(z,90)
         | move(p) | radial(4,z,union=false)"#,
    )
    .unwrap();
    assert_eq!(m.faces.len(), 24);
    assert!((m.bounds().0 - Vec3::new(-3., -3., 0.)).length() < 1e-9);
    assert!((m.signed_volume() - 32.).abs() < 1e-9);
}

#[test]
fn nested_arguments_mix_json_arrays_and_tuples() {
    let m = evaluate(
        r#"points = [(-1,-1), [1,-1],
          (1,1), (-1,1)]
        result = extrude2d(points, 0, 1, holes=[]) | on(base | move(x=1))"#,
    )
    .unwrap();
    assert_eq!(m.bounds(), (Vec3::new(0., -1., 1.), Vec3::new(2., 1., 2.)));
}

#[test]
fn rejects_invalid_or_unbounded_recipes() {
    for invalid in [
        "result = base\0",
        "result =",
        "other = base",
        "result = load('mesh.obj')",
        "result = base | import()",
        "result = base | bogus()",
        "result = base | tag(\"unterminated",
        "result = base | scale(1/0)",
        "result = base | scale(1e999)",
        "result = base | move((1,2,3]",
        "result = base | move(x=1,x=2)",
        "result = base | array(0,(1,0,0))",
        "result = base | array(999999999,(1,0,0))",
        "result = base | array(128,(2,0,0),union=false) | array(128,(0,2,0),union=false)",
        "units('mm'); result = base",
        "result = base; unknown()",
        "result = base; result = 1",
    ] {
        assert!(evaluate(invalid).is_err(), "{invalid}");
    }
    let deep = format!("result = {}base{}", "(".repeat(256), ")".repeat(256));
    assert!(evaluate(&deep).is_err());
    assert!(evaluate(&format!("result = base #{}", "😀".repeat(4096))).is_err());
    assert!(evaluate(&format!("a=1;{}result=base", "a=[a,a];".repeat(30))).is_err());
    assert!(evaluate(&"result=base;".repeat(65)).is_err());
    assert!(evaluate(&"result=base;".repeat(64)).is_ok());
}

#[test]
fn checks_operator_signatures_including_tool_position() {
    for invalid in [
        "sphere(1,segments=32)",
        "sphere(1,r=1)",
        "box(1,2,3,4)",
        "base | move(offset=3)",
        "base | mirror(x,unoin=false)",
        "base | deform('taper', angle=1)",
        "base | extrude('top',.1,extra=1)",
        "base | cut(0,base)",
        "base | solidify(0.1, tool=base)",
        "base | flat(unknown=true)",
        "base | tag('x',faces='tag:unknown')",
    ] {
        assert!(
            evaluate(&format!("result = {invalid}")).is_err(),
            "{invalid}"
        );
    }
    let tool = "box(0.5, 0.5, 2, z0=-0.5)";
    let cut = evaluate(&format!("result = base | cut(tool={tool})")).unwrap();
    assert!((cut.signed_volume() - 0.75).abs() < 1e-7);
}

#[test]
fn selector_subsets_survive_neighboring_edits() {
    let m = evaluate(
        r#"result = base | inset("top",0.1) | tag("panel",faces="tag:inner")
            | extrude("tag:panel",0.25) | vcolor(color=[1,0,0], faces="tag:wall")"#,
    )
    .unwrap();
    assert_eq!(m.faces.iter().filter(|f| !f.colors.is_empty()).count(), 4);
    assert!((m.signed_volume() - 1.16).abs() < 1e-7);
}

#[test]
fn bounds_depth_and_calls_and_recovers_from_truncation() {
    let nested = |n| format!("result = {}base{}", "base|on(".repeat(n), ")".repeat(n));
    assert_eq!(evaluate(&nested(24)).unwrap().bounds().1.z, 25.);
    assert!(evaluate(&nested(300)).is_err());
    assert!(evaluate(&format!("result = base{}", "|move(z=1)".repeat(129))).is_err());
    let text = r##"u = "x\"#雪"; result = base | tag(u, faces="top")"##;
    for (end, _) in text.char_indices() {
        assert!(evaluate(&text[..end]).is_err() || text[..end].trim_end().ends_with("base"));
    }
    assert_eq!(evaluate(text).unwrap().select("tag:x\"#雪").len(), 1);
}

#[test]
fn plate_from_named_vertices_is_a_closed_prism() {
    let code = include_str!("../../../../../../examples/pipe/plate.pipe");
    for script in [
        code.to_owned(),
        code.replace("| face", "| connect(\"a\", \"b\") | face"),
    ] {
        let plate = evaluate(&script).unwrap();
        assert_eq!((plate.verts.len(), plate.faces.len()), (8, 6));
        assert_eq!(plate.bounds(), (Vec3::ZERO, Vec3::new(2., 1., 0.2)));
        assert!((plate.signed_volume() - 0.4).abs() < 1e-9);
        crate::poly::validate_closed(&plate).unwrap();
    }
}

#[test]
fn named_mesh_rejects_ambiguous_connections_and_loose_geometry() {
    let start = "result = mesh() | vertex('a',0,0,0) | vertex('b',1,0,0) | vertex('c',0,1,0) | ";
    for invalid in [
        "vertex('a',1,1,1)",
        "vertex('d',1,1,1) | face(['a','b','c'])",
        "vertex('d',1,1,1) | connect('b','d') | face(['a','b','c'])",
        "connect('a','b') | connect('b','a')",
        "face(['a','b','unknown'])",
        "face(['a','b','a'])",
        "vertex('d',1,1,1) | face(['a','b','d','c'])",
    ] {
        assert!(evaluate(&format!("{start}{invalid}")).is_err(), "{invalid}");
    }
}
