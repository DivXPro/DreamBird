// SPDX-License-Identifier: Apache-2.0
use super::*;

const TRI: [[f64; 3]; 3] = [[0., 0., 0.], [2., 0., 0.], [0., 1., 0.]];
fn triangle() -> EditableMesh {
    EditableMesh::from_soup(&TRI).unwrap()
}

fn radial(count: usize) -> (EditableMesh, EdgeId) {
    let mut m = EditableMesh::default();
    let [a, b, c] = TRI.map(|p| m.add_vertex(p).unwrap());
    let e = m.add_edge(a, b).unwrap();
    let d = m.add_vertex([0., -1., 0.]).unwrap();
    let z = m.add_vertex([0., 0., 1.]).unwrap();
    for ring in [[a, b, c], [b, a, d], [a, b, z]].iter().take(count) {
        m.add_face(ring).unwrap();
    }
    m.validate().unwrap();
    (m, e)
}

#[test]
fn isolated_and_coincident_vertices() {
    let mut mesh = EditableMesh::default();
    let a = mesh.add_vertex(TRI[0]).unwrap();
    let b = mesh.add_vertex(TRI[0]).unwrap();
    assert_ne!(a, b);
    assert!(mesh.vertex_edges(a).is_empty());
    assert!(mesh.vertex_faces(a).is_empty());
    assert_eq!(mesh.diagnostics().isolated_vertices, [a, b]);
    assert_eq!(mesh.connected_components(), [vec![a], vec![b]]);
    let restored = EditableMesh::from_bytes(&mesh.to_bytes().unwrap()).unwrap();
    assert_eq!(restored.vertices.len(), 2);
}

#[test]
fn edge_is_undirected_but_preserves_endpoint_order() {
    let (mut m, e) = radial(0);
    let [a, b] = m.edge_vertices(e).unwrap();
    assert_eq!(m.add_edge(b, a), Ok(e));
    assert_eq!(m.edge_vertices(e), Some([a, b]));
    assert_eq!(m.vertex_edges(a), [e]);
    assert_eq!(m.vertex_edges(b), [e]);
    assert_eq!(m.diagnostics().wire_edges, [e]);
    assert_eq!(m.connected_components().len(), 4);
    assert!(m.boundary_loops().unwrap().is_empty());
}

#[test]
fn radial_zero_through_three_and_back() {
    let (mut m, e) = radial(3);
    assert_eq!(m.diagnostics().non_manifold_edges, [e]);
    assert_eq!(
        m.diagnostics().non_manifold_vertices,
        [VertexId(0), VertexId(1)]
    );
    assert_eq!(m.boundary_loops(), Err(MeshError::AmbiguousBoundary));
    assert_eq!(m.face_neighbors(FaceId(0)), [FaceId(1), FaceId(2)]);
    for count in (1..=3).rev() {
        assert_eq!(m.edge_faces(e).len(), count);
        let first = m.edge_faces(e)[0];
        m.remove_face(first).unwrap();
        m.validate().unwrap();
        assert_eq!(m.edge_loops(e).len(), count - 1);
        assert_eq!(m.diagnostics().boundary_edges.contains(&e), count == 2);
    }
    assert_eq!(m.edge_faces(e), []);
    assert!(m.diagnostics().wire_edges.contains(&e));
}

#[test]
fn boundary_order_and_neighbors() {
    let (m, e) = radial(2);
    let [a, b, c, d] = [0, 1, 2, 3].map(VertexId);
    assert_eq!(m.vertex_faces(a), [FaceId(0), FaceId(1)]);
    assert_eq!(m.face_vertices(FaceId(0)), [a, b, c]);
    assert_eq!(m.face_edges(FaceId(0))[0], e);
    assert_eq!(m.face_neighbors(FaceId(1)), [FaceId(0)]);
    assert_eq!(m.edge_faces(e), [FaceId(0), FaceId(1)]);
    assert_eq!(m.boundary_loops().unwrap(), [vec![a, c, b, d]]);
    assert_eq!(m.diagnostics().boundary_edges.len(), 4);
}

#[test]
fn inconsistent_winding_is_not_structural_corruption() {
    let (mut m, e) = radial(2);
    m.replace_face(FaceId(1), &[VertexId(0), VertexId(1), VertexId(3)])
        .unwrap();
    m.validate().unwrap();
    assert_eq!(m.diagnostics().inconsistent_edges, [e]);
    assert_eq!(m.boundary_loops(), Err(MeshError::AmbiguousBoundary));
}

#[test]
fn bow_tie_and_two_disconnected_boundaries() {
    let mut m = triangle();
    let [a, b, c] = TRI.map(|p| m.add_vertex(p).unwrap());
    let f = m.add_face(&[a, b, c]).unwrap();
    assert_eq!(m.connected_components().len(), 2);
    assert_eq!(m.boundary_loops().unwrap().len(), 2);
    m.replace_face(f, &[VertexId(0), b, c]).unwrap();
    m.validate().unwrap();
    assert_eq!(m.diagnostics().non_manifold_vertices, [VertexId(0)]);
    assert_eq!(m.boundary_loops(), Err(MeshError::AmbiguousBoundary));
}

#[test]
fn handles_and_persistent_ids_are_not_recycled() {
    let mut m = triangle();
    let [a, b, c] = [0, 1, 2].map(VertexId);
    let e = m.edge_between(a, b).unwrap();
    let f = FaceId(0);
    let old_loops = m.face_loops(f);
    m.remove_face(f).unwrap();
    m.remove_edge(e).unwrap();
    m.remove_edge(m.edge_between(c, a).unwrap()).unwrap();
    m.remove_vertex(a).unwrap();
    let v = m.add_vertex(TRI[0]).unwrap();
    let g = m.add_face(&[v, b, c]).unwrap();
    let new_edge = m.edge_between(c, v).unwrap();
    macro_rules! check {
        ($domain:ident,$old:expr,$new:expr) => {{
            let old = $old;
            let new = $new;
            assert_eq!(old.slot(), new.slot());
            assert_eq!(old.generation() + 1, new.generation());
            assert!(m.$domain.get(&old).is_none());
            assert!(m.$domain.resolve(old.0 as u64).is_none());
            let persistent = m.$domain.persistent_id(new).unwrap();
            assert_eq!(m.$domain.resolve(persistent), Some(new));
        }};
    }
    check!(vertices, a, v);
    check!(edges, e, new_edge);
    check!(faces, f, g);
    for (old, new) in old_loops.into_iter().rev().zip(m.face_loops(g)) {
        check!(loops, old, new);
    }
    assert!(m.remove_vertex(a).is_err());
    assert!(m.remove_edge(e).is_err());
    assert!(m.remove_face(f).is_err());
    m.validate().unwrap();
}

#[test]
fn compact_remaps_all_live_handles_and_preserves_order() {
    let (mut m, e) = radial(3);
    m.remove_face(FaceId(1)).unwrap();
    let wire = m.edge_between(VertexId(3), VertexId(0)).unwrap();
    m.remove_edge(wire).unwrap();
    let orphan = m.add_vertex(TRI[0]).unwrap();
    m.remove_vertex(orphan).unwrap();
    let bytes = m.to_bytes().unwrap();
    let before = m.clone();
    let map = m.compact().unwrap();
    macro_rules! check {
        ($domain:ident) => {{
            assert_eq!(m.$domain.slot_count(), m.$domain.len());
            for old in before.$domain.keys() {
                let key = map.$domain[old][0];
                assert_eq!(
                    before.$domain.persistent_id(*old),
                    m.$domain.persistent_id(key)
                );
                assert!(m.$domain.get(old).is_none());
            }
        }};
    }
    check!(vertices);
    check!(edges);
    check!(faces);
    check!(loops);
    assert_eq!(bytes, m.to_bytes().unwrap());
    assert_eq!(
        m.edge_loops(map.edges[&e][0]),
        before
            .edge_loops(e)
            .into_iter()
            .map(|l| map.loops[&l][0])
            .collect::<Vec<_>>()
    );
    let new = m.add_vertex(TRI[0]).unwrap();
    assert_ne!(new, orphan);
    m.validate().unwrap();
}

#[test]
fn compact_empty_arena_does_not_resurrect_old_handles() {
    let mut mesh = EditableMesh::default();
    let old = mesh.add_vertex(TRI[0]).unwrap();
    mesh.remove_vertex(old).unwrap();
    mesh.compact().unwrap();
    let v = mesh.add_vertex(TRI[0]).unwrap();
    assert_ne!(v, old);
    assert!(!mesh.vertices.contains_key(&old));
}

#[test]
fn binary_roundtrip_keeps_corner_ids_and_all_domains() {
    let (mut mesh, _) = radial(3);
    let a = mesh.add_vertex(TRI[0]).unwrap();
    let b = mesh.add_vertex(TRI[1]).unwrap();
    mesh.add_edge(a, b).unwrap();
    mesh.replace_face(FaceId(0), &[VertexId(1), VertexId(2), VertexId(0)])
        .unwrap();
    let dead = mesh.add_vertex(TRI[2]).unwrap();
    let retired = mesh.vertices.persistent_id(dead).unwrap();
    mesh.remove_vertex(dead).unwrap();
    let bytes = mesh.to_bytes().unwrap();
    let mut restored = EditableMesh::from_bytes(&bytes).unwrap();
    assert_eq!(restored.to_bytes().unwrap(), bytes);
    assert_eq!(restored.diagnostics(), mesh.diagnostics());
    let new = restored.add_vertex(TRI[0]).unwrap();
    assert!(restored.vertices.persistent_id(new).unwrap() > retired);
}

#[test]
fn truncated_overlong_and_unknown_records_are_rejected() {
    let mut bytes = triangle().to_bytes().unwrap();
    for n in 0..bytes.len() {
        assert!(EditableMesh::from_bytes(&bytes[..n]).is_err(), "{n}");
    }
    bytes.push(0);
    assert!(EditableMesh::from_bytes(&bytes).is_err());
    bytes.pop();
    bytes[4] = 2;
    assert!(EditableMesh::from_bytes(&bytes).is_err());
}

macro_rules! reject_word {
    ($name:ident,$word:expr,$value:expr) => {
        #[test]
        fn $name() {
            let mut bytes = triangle().to_bytes().unwrap();
            bytes[8 * $word..8 * ($word + 1)].copy_from_slice(&($value as u64).to_le_bytes());
            assert!(EditableMesh::from_bytes(&bytes).is_err());
        }
    };
}
// Triangle v1 layout: header 8 words, vertices 3×4, edges 3×3,
// face ID + corner count + 3×(corner ID, vertex ID).
reject_word!(persistent_vertex_above_watermark, 1, 2);
reject_word!(persistent_edge_above_watermark, 2, 2);
reject_word!(persistent_face_above_watermark, 3, 0);
reject_word!(persistent_corner_above_watermark, 4, 2);
reject_word!(oversized_vertex_count, 5, u64::MAX);
reject_word!(oversized_edge_count, 6, u64::MAX);
reject_word!(oversized_face_count, 7, u64::MAX);
reject_word!(duplicate_vertex_identity, 12, 0);
reject_word!(nonfinite_record_position, 9, f64::NAN.to_bits());
reject_word!(duplicate_edge_identity, 23, 0);
reject_word!(dangling_endpoint, 21, 9);
reject_word!(self_edge, 22, 0);
reject_word!(oversized_corner_count, 30, u64::MAX);
reject_word!(short_record_face, 30, 2);
reject_word!(duplicate_corner_identity, 33, 0);
reject_word!(repeated_corner_vertex, 34, 0);
reject_word!(unknown_corner_vertex, 32, 9);

macro_rules! corrupt {
    ($name:ident,$domain:ident,$key:expr,$($field:tt)+) => {
        #[test]
        fn $name() {
            let mut m=triangle();
            m.$domain.get_mut(&$key).unwrap().$($field)+;
            assert_eq!(m.validate(),Err(MeshError::InvalidTopology));
            assert!(m.boundary_loops().is_err());
            assert!(m.to_bytes().is_err());
            assert!(m.compact().is_err());
            let _=m.face_loops(FaceId(0));
            let _=m.vertex_edges(VertexId(0));
            let _=m.edge_loops(EdgeId(0));
        }
    }
}
corrupt!(missing_disk, vertices, VertexId(0), first_edge = None);
corrupt!(
    unknown_anchor,
    vertices,
    VertexId(0),
    first_edge = Some(EdgeId(99))
);
corrupt!(
    invalid_position,
    vertices,
    VertexId(0),
    position[1] = f64::INFINITY
);
corrupt!(
    broken_disk_forward,
    edges,
    EdgeId(0),
    disk[0].next = EdgeId(0)
);
corrupt!(
    broken_disk_backward,
    edges,
    EdgeId(0),
    disk[1].prev = EdgeId(99)
);
corrupt!(missing_radial, edges, EdgeId(0), first_loop = None);
corrupt!(
    foreign_radial,
    edges,
    EdgeId(0),
    first_loop = Some(LoopId(2))
);
corrupt!(
    unknown_radial,
    edges,
    EdgeId(0),
    first_loop = Some(LoopId(99))
);
corrupt!(self_reference, edges, EdgeId(0), vertices[1] = VertexId(0));
corrupt!(
    foreign_endpoint,
    edges,
    EdgeId(0),
    vertices[1] = VertexId(99)
);
corrupt!(
    duplicate_endpoints,
    edges,
    EdgeId(0),
    vertices[1] = VertexId(2)
);
corrupt!(
    unknown_face_anchor,
    faces,
    FaceId(0),
    first_loop = LoopId(99)
);
corrupt!(wrong_ring_count, faces, FaceId(0), len = usize::MAX);
corrupt!(short_ring_count, faces, FaceId(0), len = 2);
corrupt!(foreign_face, loops, LoopId(0), face = FaceId(1));
corrupt!(foreign_edge, loops, LoopId(0), edge = EdgeId(2));
corrupt!(foreign_vertex, loops, LoopId(0), vertex = VertexId(4));
corrupt!(repeat_vertex, loops, LoopId(0), vertex = VertexId(1));
corrupt!(
    missing_radial_next,
    loops,
    LoopId(0),
    radial.next = LoopId(7)
);
corrupt!(
    missing_radial_prev,
    loops,
    LoopId(0),
    radial.prev = LoopId(7)
);
corrupt!(missing_next, loops, LoopId(0), next = LoopId(9));
corrupt!(missing_prev, loops, LoopId(0), prev = LoopId(9));
corrupt!(broken_face_cycle, loops, LoopId(1), next = LoopId(1));
corrupt!(
    broken_radial_cycle,
    loops,
    LoopId(2),
    radial.next = LoopId(0)
);

#[test]
fn solid_backend_requires_a_closed_mesh_without_loose_elements() {
    for count in 0..=3 {
        let (m, _) = radial(count);
        assert!(m.solid_soup().is_err());
    }
    let mut m = triangle();
    m.extrude(FaceId(0), [0., 0., 1.]).unwrap();
    assert_eq!(m.solid_soup().unwrap().len(), 24);
    let v = m.add_vertex(TRI[0]).unwrap();
    assert!(m.solid_soup().is_err());
    m.add_edge(VertexId(1), v).unwrap();
    assert!(m.solid_soup().is_err());
}

#[test]
#[ignore = "run explicitly in release mode with --nocapture"]
fn bench_10k_triangles_1000_edits() {
    use std::time::Instant;
    fn rss_kib() -> Option<u64> {
        let status = std::fs::read_to_string("/proc/self/status").ok()?;
        status
            .lines()
            .find(|s| s.starts_with("VmRSS:"))?
            .split_whitespace()
            .nth(1)?
            .parse()
            .ok()
    }
    fn report(label: &str, mut samples: Vec<u128>) {
        samples.sort_unstable();
        eprintln!(
            "{} n={} p50={}us p95={}us",
            label,
            samples.len(),
            samples[samples.len() / 2],
            samples[(samples.len() * 95).div_ceil(100) - 1]
        );
    }
    let mut soup = Vec::new();
    for x in 0..100 {
        for y in 0..50 {
            let (x, y) = (f64::from(x), f64::from(y));
            let [a, b, c, d] = [
                [x, y, 0.],
                [x + 1., y, 0.],
                [x + 1., y + 1., 0.],
                [x, y + 1., 0.],
            ];
            soup.extend([a, b, c, a, c, d]);
        }
    }
    let mut build = Vec::new();
    for i in 0..35 {
        let start = Instant::now();
        let mesh = EditableMesh::from_soup(&soup).unwrap();
        if i >= 5 {
            build.push(start.elapsed().as_micros());
        }
        assert_eq!(mesh.faces.len(), 10000);
    }
    report("build", build);
    let mut mesh = EditableMesh::from_soup(&soup).unwrap();
    let sizes = |m: &EditableMesh| {
        [
            m.vertices.slot_count(),
            m.edges.slot_count(),
            m.faces.slot_count(),
            m.loops.slot_count(),
        ]
    };
    let initial = sizes(&mesh);
    let mut local = Vec::new();
    let mut edit = Vec::new();
    for i in 0..1020 {
        let z = if i % 2 == 0 { 0.25 } else { -0.25 };
        let start = Instant::now();
        mesh.transform(
            &[VertexId(500)],
            &[],
            &[],
            [
                1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., z, 1.,
            ],
        )
        .unwrap();
        if i >= 20 {
            edit.push(start.elapsed().as_micros());
        }
        let ring = mesh.face_vertices(FaceId(500));
        let start = Instant::now();
        mesh.replace_face(FaceId(500), &ring).unwrap();
        if i >= 20 {
            local.push(start.elapsed().as_nanos());
        }
        if [19, 269, 519, 769, 1019].contains(&i) {
            eprintln!(
                "edits={} RSS KiB={:?}, slots={:?}",
                i - 19,
                rss_kib(),
                sizes(&mesh)
            );
        }
        assert_eq!(sizes(&mesh), initial);
    }
    mesh.validate_geometry().unwrap();
    report("transactional single-vertex move", edit);
    local.sort_unstable();
    eprintln!(
        "local ring replacement n={} p50={}ns p95={}ns",
        local.len(),
        local[500],
        local[949]
    );
}

#[test]
fn invalid_insertions_leave_all_arenas_and_allocators_untouched() {
    let mut m = triangle();
    let before = m.clone();
    let [a, b, c] = [0, 1, 2].map(VertexId);
    let dead = VertexId(99);
    assert!(m.add_vertex([0., f64::INFINITY, 0.]).is_err());
    assert!(m.add_edge(a, a).is_err());
    assert!(m.add_edge(a, dead).is_err());
    assert!(m.add_face(&[a, b, dead]).is_err());
    assert!(m.add_face(&[a, b, a]).is_err());
    assert!(m.add_face(&[a, b]).is_err());
    assert!(m.replace_face(FaceId(77), &[a, b, c]).is_err());
    assert!(m.replace_face(FaceId(0), &[a, b, b]).is_err());
    assert!(m.remove_edge(EdgeId(0)).is_err());
    assert!(m.remove_vertex(a).is_err());
    assert_eq!(m, before);
}

#[test]
fn adapter_welds_only_exact_coordinates_in_first_occurrence_order() {
    let mut input = TRI.to_vec();
    input.extend([TRI[1], [-0., 0., 0.], [0., 1. + f64::EPSILON, 0.]]);
    let mesh = EditableMesh::from_soup(&input).unwrap();
    assert_eq!(mesh.vertices.len(), 4);
    assert_eq!(
        mesh.face_loops(FaceId(1)),
        [LoopId(3), LoopId(4), LoopId(5)]
    );
    assert_eq!(
        mesh.face_vertices(FaceId(1)),
        [VertexId(1), VertexId(0), VertexId(3)]
    );
    assert_eq!(mesh.to_soup().unwrap(), input);
    assert_eq!(EditableMesh::from_soup(&input).unwrap(), mesh);
}

#[test]
fn rejects_invalid_soup() {
    for bad in [
        vec![],
        TRI[..2].to_vec(),
        vec![TRI[0]; 3],
        vec![TRI[0], TRI[1], [1., 0., 0.]],
        vec![TRI[0], TRI[1], [0., 1., f64::NAN]],
        TRI.repeat(crate::topology::MAX_TRIANGLES + 1),
    ] {
        assert!(EditableMesh::from_soup(&bad).is_err());
    }
}

#[test]
fn triangulation_preserves_concavity_collinear_corners_and_winding() {
    let mut m = EditableMesh::default();
    let mut ring = [[0., 0.], [1., 0.], [2., 0.], [2., 2.], [1., 1.], [0., 2.]]
        .map(|[x, z]| m.add_vertex([x, 5., z]).unwrap());
    for sign in [1., -1.] {
        let f = m.add_face(&ring).unwrap();
        let tri = m.triangulate(f).unwrap();
        assert_eq!(tri.len(), 4);
        assert_eq!(tri, m.triangulate(f).unwrap());
        let area: f64 = tri
            .into_iter()
            .map(|ids| {
                let [a, b, c] = ids.map(|v| m.vertices[&v].position);
                let area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
                assert!(sign * area > 0.);
                area
            })
            .sum();
        assert_eq!(area, sign * 6.);
        assert_eq!(m.edges.len(), 6);
        m.remove_face(f).unwrap();
        ring.reverse();
    }
}

#[test]
fn geometric_errors_are_separate_from_structural_corruption() {
    for points in [
        [[0., 0.], [1., 0.], [2., 0.], [3., 0.]],
        [[0., 0.], [2., 2.], [0., 2.], [1., 0.]],
        [[0., 0.], [2., 0.], [2., 0.], [0., 1.]],
    ] {
        let mut m = EditableMesh::default();
        let ring = points.map(|[x, y]| m.add_vertex([x, y, 0.]).unwrap());
        m.add_face(&ring).unwrap();
        assert!(m.validate().is_ok());
        assert_eq!(m.validate_geometry(), Err(MeshError::Degenerate));
        assert_eq!(m.to_bytes(), Err(MeshError::Degenerate));
    }
}

fn replay(seed: u64) -> Vec<u8> {
    let mut m = EditableMesh::default();
    let mut rng = seed;
    for step in 0..160 {
        let mut draw = |len: usize| {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng as usize % len.max(1)
        };
        let mut vertices: Vec<_> = m.vertices.keys().copied().collect();
        let edge = m.edges.keys().nth(draw(m.edges.len())).copied();
        let face = m.faces.keys().nth(draw(m.faces.len())).copied();
        for i in 0..vertices.len().min(3) {
            let j = i + draw(vertices.len() - i);
            vertices.swap(i, j);
        }
        let op = draw(12);
        match (op, vertices.as_slice()) {
            (0, [a, ..]) => {
                let _ = m.remove_vertex(*a);
            }
            (1, [a, b, ..]) => {
                m.add_edge(*a, *b).unwrap();
            }
            (2, [a, b, c, ..]) => {
                m.add_face(&[*a, *b, *c]).unwrap();
            }
            (3, _) if edge.is_some() => {
                let _ = m.remove_edge(edge.unwrap());
            }
            (4, _) if face.is_some() => {
                m.remove_face(face.unwrap()).unwrap();
            }
            (5, _) if edge.is_some() => {
                let _ = m.split_edge(edge.unwrap(), 0.5);
            }
            (6, _) => {
                m.compact().unwrap();
            }
            (7, _) => {
                if let Ok(bytes) = m.to_bytes() {
                    m = EditableMesh::from_bytes(&bytes).unwrap();
                }
            }
            (8, _) if face.is_some() => {
                let _ = m.delete(DeleteMode::Faces, &[], &[], &[face.unwrap()]);
            }
            (9, _) if face.is_some() => {
                let _ = m.duplicate(&[], &[], &[face.unwrap()]);
            }
            _ => {
                m.add_vertex([step as f64, draw(31) as f64, draw(17) as f64])
                    .unwrap();
            }
        }
        assert_eq!(m.validate(), Ok(()), "seed={seed} step={step} op={op}");
        let connected = m.connected_components();
        assert_eq!(
            connected.iter().map(Vec::len).sum::<usize>(),
            m.vertices.len(),
            "seed={seed} step={step}"
        );
        let _ = m.diagnostics();
    }
    // The low-level insertion paths permit geometrically degenerate triangles.
    // Remove those before asserting the deterministic persistence round-trip.
    let invalid: Vec<_> = m
        .faces
        .keys()
        .copied()
        .filter(|&f| m.triangulate(f).is_err())
        .collect();
    for f in invalid {
        m.remove_face(f).unwrap();
    }
    m.to_bytes().unwrap()
}

#[test]
fn seeded_edit_sequences_are_reproducible() {
    for seed in 1..=16 {
        let data = replay(seed);
        assert_eq!(data, replay(seed), "seed={seed}");
        let restored = EditableMesh::from_bytes(&data).unwrap();
        assert_eq!(restored.to_bytes().unwrap(), data, "seed={seed}");
    }
}

#[test]
fn only_enclosed_shells_can_have_inverted_winding() {
    let cube = |size: f64, x: f64| {
        let mesh = crate::extrude_rectangle(size, size, size).unwrap();
        mesh.indices
            .into_iter()
            .flatten()
            .map(|i| {
                let [a, b, c] = mesh.positions[i as usize].map(f64::from);
                [a + x, b - size / 2., c]
            })
            .collect::<Vec<_>>()
    };
    for (offset, valid) in [(0., true), (5., false)] {
        let mut soup = cube(3., 0.);
        soup.extend(cube(1., offset).into_iter().rev());
        let mesh = EditableMesh::from_soup(&soup).unwrap();
        mesh.validate().unwrap();
        assert_eq!(mesh.solid_soup().is_ok(), valid);
    }
}
