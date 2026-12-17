// SPDX-License-Identifier: Apache-2.0
//! Release-only measurement harness. Run each fixture in its own process.
use modeling_core::editable::{EditableMesh, VertexId};
use std::{collections::BTreeMap, time::Instant};

fn prism() -> EditableMesh {
    let mut mesh = EditableMesh::default();
    let ring = [[0., 0., 0.], [2., 0., 0.], [2., 1., 0.], [0., 1., 0.]]
        .map(|p| mesh.add_vertex(p).unwrap());
    let face = mesh.add_face(&ring).unwrap();
    mesh.extrude(face, [0., 0., 0.2]).unwrap();
    mesh
}

fn grid(split: bool) -> EditableMesh {
    let mut mesh = EditableMesh::default();
    for y in 0..=50 {
        for x in 0..=100 {
            mesh.add_vertex([x as f64 / 50., y as f64 / 50., 0.])
                .unwrap();
        }
    }
    for y in 0..50 {
        for x in 0..100 {
            let ring = [0, 1, 102, 101].map(|d| VertexId(y * 101 + x + d));
            if split {
                mesh.add_face(&ring[..3]).unwrap();
                mesh.add_face(&[ring[0], ring[2], ring[3]]).unwrap();
            } else {
                mesh.add_face(&ring).unwrap();
            }
        }
    }
    mesh
}

fn report(name: &str, mut ns: Vec<u128>) {
    ns.sort_unstable();
    let p95 = ns[(ns.len() * 95).div_ceil(100) - 1];
    println!("{name} n={} p95_ns={p95}", ns.len());
}

fn main() {
    let sample = std::env::args().nth(1).expect("prism | grid | triangles");
    let (mut mesh, vertex, triangles) = match sample.as_str() {
        "prism" => (prism(), VertexId(0), 12),
        "grid" => (grid(false), VertexId(0), 10000),
        "triangles" => (grid(true), VertexId(25 * 101 + 50), 10000),
        _ => panic!("unknown fixture"),
    };

    // Cache only triangle positions for topology-preserving moves. Do not
    // assume dense face IDs. A connectivity edit must invalidate this index.
    let mut cache = mesh.to_soup().unwrap();
    assert_eq!(cache.len(), 3 * triangles);
    let mut offset = 0;
    let mut ranges = BTreeMap::new();
    for (&id, face) in mesh.faces().iter() {
        let end = offset + (face.len - 2) * 3;
        ranges.insert(id, offset..end);
        offset = end;
    }
    let mut edits = vec![];
    let mut full = vec![];
    let mut local = vec![];
    for i in 0..110 {
        let x = if i % 2 == 0 { -0.01 } else { 0.01 };
        let start = Instant::now();
        mesh.transform(
            &[vertex],
            &[],
            &[],
            [
                1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., x, 0., 0., 1.,
            ],
        )
        .unwrap();
        let edit_ns = start.elapsed().as_nanos();

        let start = Instant::now();
        for face in mesh.vertex_faces(vertex) {
            let dst = &mut cache[ranges[&face].clone()];
            let tris = mesh.triangulate(face).unwrap();
            assert_eq!(dst.len(), 3 * tris.len());
            for (chunk, tri) in dst.as_chunks_mut::<3>().0.iter_mut().zip(tris) {
                *chunk = tri.map(|v| mesh.vertices()[&v].position);
            }
        }
        let local_ns = start.elapsed().as_nanos();
        let start = Instant::now();
        let rebuilt = mesh.to_soup().unwrap();
        let full_ns = start.elapsed().as_nanos();
        assert_eq!(cache, rebuilt);
        if i >= 10 {
            edits.push(edit_ns);
            full.push(full_ns);
            local.push(local_ns);
        }
    }
    mesh.validate_geometry().unwrap();
    println!(
        "{sample} triangles={triangles} incident_faces={} cache_bytes={}",
        mesh.vertex_faces(vertex).len(),
        std::mem::size_of_val(cache.as_slice())
    );
    report("transform", edits);
    report("to_soup", full);
    report("incident", local);
    if let Ok(status) = std::fs::read_to_string("/proc/self/status") {
        println!(
            "{}",
            status.lines().find(|s| s.starts_with("VmHWM:")).unwrap()
        );
    }
}
