use super::*;
use crate::{mesh::MeshInvariants, poly, script};

fn evaluate(expr: &str) -> PolyMesh {
    let m = script::run(PolyMesh::new(), &format!("result = {expr}"))
        .unwrap_or_else(|e| panic!("{expr}: {e}"));
    poly::output(&m).unwrap_or_else(|e| panic!("{expr}: {e}"));
    m
}

#[test]
fn solid_templates_project_to_closed_render_meshes() {
    for (expr,genus) in [
        ("box(0.5,0.5,2,z0=-0.5)",0),
        ("cyl(0.5,1,segs=8)",0),
        ("cone(0.5,0,1)",0),
        ("cone(1,0.5,2,segs=3)",0),
        ("sphere(0.5)",0),
        ("icosphere(0.5,subdiv=2)",0),
        ("torus(0.5,0.1)",1),
        ("pipe(0.5,0.4,1)",1),
        ("gear(16,module=0.05,h=0.1,bore=0.1)",1),
        ("gear(3,module=0.05,h=0.1,bore=0)",0),
        ("thread(0.4,0.5,0.2,3)",0),
        ("loft([(0,[(-1,-1),(1,-1),(1,1),(-1,1)]),(1,[(0,-0.5),(0.5,0.5),(-0.5,0.5)])],segs=24)",0),
        ("sweep([(-0.1,-0.1),(0.1,-0.1),(0.1,0.1),(-0.1,0.1)],[(0,0,0),(0,0,1),(0.5,0,2)],twist=45,scale_end=0.5,closed=false)",0),
        ("sweep([(-0.1,-0.1),(0.1,-0.1),(0.1,0.1),(-0.1,0.1)],[(0,0,0),(2,0,0),(2,2,0),(0,2,0)],closed=true)",1),
        ("text3d(\"TEXT\",height=0.5,depth=0.1)",0),
        ("text3d(\"O\",height=1,depth=0.25)",1),
    ]{
        let m=evaluate(expr);
        assert_eq!(MeshInvariants::compute(&m).genus,genus,"{expr}");
    }
}

#[test]
fn dimensions_topology_and_volume() {
    let m = evaluate("box(1,2,3,z0=-1)");
    assert_eq!(
        m.bounds(),
        (Vec3::new(-0.5, -1., -1.), Vec3::new(0.5, 1., 2.))
    );
    let m = evaluate("cyl(1,2,segs=4)");
    assert_eq!(m.select("tag:cylinder").len(), 4);
    assert!((m.signed_volume() - 4.).abs() < 1e-9);
    let m = evaluate("icosphere(2,subdiv=3)");
    assert_eq!(m.faces.len(), 20 * 64);
    assert!(m.verts.iter().all(|p| (p.length() - 2.).abs() < 1e-9));
    let m=evaluate("extrude2d([(0,0),(0,6),(6,6),(6,0)],-1,1,holes=[[(1,1),(2,1),(2,2),(1,2)],[(3,3),(3,4),(4,4),(4,3)]])");
    assert_eq!(MeshInvariants::compute(&m).genus, 2);
    assert!((m.signed_volume() - 68.).abs() < 1e-9);
    let m = evaluate("text3d(\"Workbench\",height=1,depth=0.25)");
    assert_eq!(MeshInvariants::compute(&m).size[1..], [0.25, 1.]);
}

#[test]
fn malformed_and_excessive_inputs_are_rejected() {
    for expr in [
        "cyl(1,1,segs=2)",
        "icosphere(1,subdiv=9999)",
        "gear(30000,module=1,h=1)",
        "thread(1,2,1,100000)",
        "pipe(1,2,1)",
        "torus(1,2)",
        "text3d(\"界\",height=1,depth=1)",
        "extrude2d([(0,0),(1,1),(1,0),(0,1)],0,1)",
        "extrude2d([(0,0),(0,6),(6,6),(6,0)],0,1,holes=[[(0,0),(2,0),(2,1)]])",
        "sweep([(0,0),(1,0),(1,1)],[(0,0,0),(0,0,0)])",
    ] {
        assert!(
            script::run(PolyMesh::new(), &format!("result = {expr}")).is_err(),
            "{expr}"
        );
    }
}

#[test]
fn loft_retains_corners_when_subdividing_sloped_edges() {
    for n in [3, 4, 7, 8, 16, 24, 32, 64, 128] {
        evaluate(&format!(
            "loft([(0,[(0,0),(3,1),(1,2)]),(1,[(0,0),(2,0),(2,2),(0,2)])],segs={n})"
        ));
    }
}

#[test]
fn aligned_and_staggered_holes() {
    for expr in [
        "extrude2d([(-1,-1),(1,-1),(1,1),(-1,1)],0,0.5,holes=[[(-0.3,-0.3),(-0.3,0.3),(0.3,0.3),(0.3,-0.3)]])",
        "extrude2d([(0,0),(6,0),(6,6),(0,6)],0,1,holes=[[(1,1),(2,1),(2,2),(1,2)],[(3,1),(3,2),(4,2),(4,1)]])",
        "extrude2d([(0,0),(6,0),(6,6),(0,6)],0,1,holes=[[(1,1),(2,1),(2,2),(1,2)],[(1,3),(1,4),(2,4),(2,3)]])",
    ]{evaluate(expr);}
}

#[test]
fn every_display_glyph_is_a_solid() {
    for c in '!'..='~' {
        let a = Args {
            pos: vec![c.to_string().into(), 1.into(), 1.into()],
            ..Default::default()
        };
        poly::output(&create("text3d", &a).unwrap()).unwrap_or_else(|e| panic!("{c}: {e}"));
    }
}

#[test]
fn largest_workbench_primitives_fit_the_render_budget() {
    for expr in [
        "sphere(1,segs=128)",
        "torus(1,0.2,segs=128)",
        "icosphere(1,subdiv=4)",
        "thread(0.4,0.5,0.01,128)",
        "gear(128,module=0.01,h=0.2,bore=0.1)",
    ] {
        evaluate(expr);
    }
}
#[test]
fn loft_aligns_loops_starting_on_opposite_sides() {
    let a=evaluate("loft([(0,[(-0.5,0.5),(0.5,0.5),(0.5,-0.5),(-0.5,-0.5)]),(1,[(0,-0.25),(0.25,0.25),(-0.25,0.25)])],segs=24)");
    assert!(a.signed_volume() > 0.125);
    let b = evaluate("loft([(0,[(0,0),(1,0),(1,1),(0,1)]),(1,[(1,1),(0,1),(0,0),(1,0)])],segs=24)");
    assert!((b.signed_volume() - 1.).abs() < 1e-8);
}
