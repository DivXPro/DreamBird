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

const PANEL: &str = r#"
    panel = mesh() | vertex('a',0,0,0) | vertex('b',1,0,0)
        | vertex('c',1,1,0) | vertex('d',0,1,0)
        | polyline(['a','b','c','d'],closed=true,edges=['ab','bc','cd','da'])
        | face(edges=['bc','cd','da','ab'],name='panel') | validate()
"#;

#[test]
fn named_parts_survive_branches_and_preserve_tags() {
    let source = format!(
        "{PANEL}
        pair = panel | duplicate(faces=['panel'],offset=[0,0,1])
        top = pair | separate(faces=['copy_panel'])
        bottom = pair | delete('faces',faces=['copy_panel'])
    "
    );
    let bottom = evaluate(&format!("{source}result = bottom")).unwrap();
    assert_eq!(bottom, evaluate(&format!("{PANEL}result = panel")).unwrap());
    let top = evaluate(&format!(
        "{source}result = top | transform(edges=['copy_ab'],offset=[0,-1,0])"
    ))
    .unwrap();
    assert_eq!(top.select("tag:copy_panel"), vec![0]);
    assert_eq!(top.bounds(), (Vec3::new(0., -1., 1.), Vec3::ONE));
    let pair = evaluate(&format!("{source}result = pair")).unwrap();
    assert_eq!((pair.verts.len(), pair.faces.len()), (8, 2));
}

#[test]
fn named_extrusion_validates_and_tracks_the_cap() {
    let source = format!(
        "{PANEL}result = panel
        | extrude(face='panel', delta=[0,0,2], name='cap')
        | transform(faces=['cap'],matrix=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,1,1])
        | validate(solid=true)"
    );
    let solid = evaluate(&source).unwrap();
    assert_eq!((solid.verts.len(), solid.faces.len()), (8, 6));
    assert!((solid.signed_volume() - 3.).abs() < 1e-9);
    let cap = evaluate(&format!("{source} | separate(['cap'])")).unwrap();
    assert_eq!(cap.bounds(), (Vec3::new(0., 0., 3.), Vec3::new(1., 1., 3.)));
}

#[test]
fn welded_names_redirect_and_deleted_names_are_reusable() {
    for merge in ["weld(['a','near'])", "merge(['a','near'],distance=.02)"] {
        let result = evaluate(&format!(
            "{PANEL}result = panel
            | vertex('near',0,0,.01) | {merge}
            | transform(vertices=['near'],offset=[-.25,0,0])
            | delete('onlyFaces',faces=['panel'])
            | face(['a','b','c','d'],name='panel')
            | vertex('e',2,2,0) | connect('e','d',name='wire')
            | delete('loose') | validate()"
        ))
        .unwrap();
        assert_eq!(result.verts.len(), 4);
        assert_eq!(result.bounds().0.x, -0.25);
    }
}

#[test]
fn slide_and_proportional_transform_use_named_selections() {
    let m = evaluate(&format!(
        "{PANEL}result = panel
        | transform(vertices=['a'],offset=[0,0,1],radius=2,falloff='linear',connected=true)"
    ))
    .unwrap();
    assert_eq!(
        m.verts.iter().map(|v| v.z).collect::<Vec<_>>(),
        [1., 0.5, 0., 0.5]
    );
    let v = evaluate(&format!(
        "{PANEL}result = panel | slide(vertices=['a'],factor=.25)"
    ))
    .unwrap();
    assert_eq!(v.verts[0], Vec3::new(0., 0.25, 0.));
    let e = evaluate(&format!(
        "{PANEL}result = panel | slide(edges=['ab'],factor=.25)"
    ))
    .unwrap();
    assert_eq!(e.bounds().0.y, 0.25);
}

#[test]
fn invalid_topology_arguments_do_not_cross_the_polygon_boundary() {
    for op in [
        "validate(solid=true)",
        "delete('bad',faces=['panel'])",
        "delete('onlyFaces',faces=['panel']) | separate(['panel'])",
        "duplicate(faces=['panel'],offset=[0,0,1]) | duplicate(faces=['panel'])",
        "duplicate(faces=['panel'],prefix='')",
        "separate(faces=[])",
        "transform(vertices=['a'],offset=[1,2,3],matrix=[1])",
        "transform(vertices=['a'],offset=[1,2,3],connected=true)",
        "transform(vertices=['a'],offset=[1,2,3],radius=1,falloff='oops')",
        "transform(vertices=['a','a'],offset=[1,2,3])",
        "transform(vertices=['a'],matrix=[1])",
        "slide(edges=['ab'],vertices=['a'],factor=.5)",
        "extrude(face='panel',delta=[0,0,0])",
        "extrude(face='panel',depth=1)",
        "face(['a','b','c'],edges=['ab','bc','cd'])",
        "scale(2) | separate(faces=['panel'])",
        "polyline(['a','c'],edges=[])",
        "weld(['a','b'])",
        "merge(['a','b'],distance=-1)",
        "delete('faces',faces=base)",
        "validate(unknown=true)",
    ] {
        assert!(
            evaluate(&format!("{PANEL}result = panel | {op}")).is_err(),
            "{op}"
        );
    }
}

#[test]
fn sliding_plate_example_forms_a_closed_sheared_prism() {
    let plate = evaluate(include_str!(
        "../../../../../../examples/pipe/sliding-plate.pipe"
    ))
    .unwrap();
    assert_eq!((plate.verts.len(), plate.faces.len()), (8, 6));
    assert_eq!(
        plate.bounds(),
        (Vec3::new(0.2, 0.25, 0.), Vec3::new(2.4, 1., 0.2))
    );
    assert!((plate.signed_volume() - 0.3).abs() < 1e-9);
    assert_eq!(plate.select("tag:cap").len(), 1);
    crate::poly::validate_closed(&plate).unwrap();
}

#[test]
fn advanced_named_edges_share_editable_operations() {
    let chamfer = evaluate(include_str!("../../../../../../examples/pipe/chamfer.pipe")).unwrap();
    assert_eq!(chamfer.faces.len(), 8);
    let outline = PANEL.split("| face(").next().unwrap();
    let edges = "'ab','bc','cd','da'";
    let grid = evaluate(&format!(
        "{outline} result = panel | gridFill(edges=[{edges}])"
    ))
    .unwrap();
    assert_eq!(grid.faces.len(), 1);
    let joined=evaluate(&format!("{outline} result = panel | connect('a','c','diag') | face(vertices=['a','b','c']) | face(vertices=['a','c','d']) | dissolveEdges(edges=['diag'])")).unwrap();
    assert_eq!(joined.faces.len(), 1);
    let bridged=evaluate(&format!("{outline} result = panel | duplicate(edges=[{edges}],offset=[0,0,1],prefix='top') | bridgeLoops(edges=[{edges},'topab','topbc','topcd','topda'])")).unwrap();
    assert_eq!(bridged.faces.len(), 4);
}

#[test]
fn profile_and_extrusion_modes_use_the_named_topology() {
    let rounded = evaluate(include_str!(
        "../../../../../../examples/pipe/segmented-chamfer.pipe"
    ))
    .unwrap();
    assert!(rounded.faces.len() > 8);
    crate::poly::validate_closed(&rounded).unwrap();
    for parameters in [
        "mode='region',delta=[0,0,1]",
        "mode='normal',distance=1",
        "mode='individual',distance=1",
    ] {
        let solid = evaluate(&format!(
            "{PANEL}result = panel | extrude(faces=['panel'],{parameters}) | validate(solid=true)"
        ))
        .unwrap();
        assert_eq!(solid.select("tag:panel").len(), 1);
        assert_eq!(solid.faces.len(), 6);
    }
    for parameters in [
        "mode='region',distance=1",
        "mode='normal',delta=[0,0,1]",
        "mode='individual',distance=1,delta=[0,0,1]",
    ] {
        assert!(evaluate(&format!(
            "{PANEL}result = panel | extrude(faces=['panel'],{parameters})"
        ))
        .is_err());
    }
}

#[test]
fn bridge_and_grid_options_work_in_pipe_and_reject_invalid_numbers() {
    let outline = PANEL.split("| face(").next().unwrap();
    let edges = "'ab','bc','cd','da'";
    let bridge = format!("{outline} result = panel | duplicate(edges=[{edges}],offset=[0,0,2],prefix='top') | bridgeLoops(edges=[{edges},'topab','topbc','topcd','topda']");
    let grid = format!("{outline} result = panel | gridFill(edges=[{edges}]");
    let simple = evaluate(&format!("{bridge},twist=1)")).unwrap();
    assert_eq!(simple.verts.len(), 8);
    let twisted = evaluate(&format!("{bridge},cuts=2,twist=-1)")).unwrap();
    assert_eq!((twisted.verts.len(), twisted.faces.len()), (16, 12));
    let filled = evaluate(&format!("{grid},span=1,offset=-2)")).unwrap();
    assert_eq!(filled.faces.len(), 1);
    for invalid in ["cuts=33", "cuts=.5", "twist=-.1", "twist=1025", "span=1"] {
        assert!(evaluate(&format!("{bridge},{invalid})")).is_err());
    }
    for invalid in ["span=0", "span=2", "offset=1.5", "offset=-2049", "cuts=1"] {
        assert!(evaluate(&format!("{grid},{invalid})")).is_err());
    }
}
