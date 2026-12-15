// SPDX-License-Identifier: Apache-2.0
//! Borrowed polygon incidence for read-only projection. Keep the same keys and
//! radial insertion order as the editable graph without allocating its disks,
//! links and attribute tables just to discover visible edges.
use super::{pair, VertexId};
use std::collections::BTreeMap;

pub fn edge_key(a: usize, b: usize) -> (usize, usize) {
    let [a, b] = pair(VertexId(a), VertexId(b));
    (a.0, b.0)
}

pub fn ring_edges(ring: &[usize]) -> impl Iterator<Item = (usize, usize)> + '_ {
    ring.iter()
        .copied()
        .zip(ring.iter().copied().cycle().skip(1))
}

pub fn edge_faces<'a>(
    rings: impl IntoIterator<Item = &'a [usize]>,
) -> BTreeMap<(usize, usize), Vec<usize>> {
    let mut uses = BTreeMap::<_, Vec<_>>::new();
    for (face, ring) in rings.into_iter().enumerate() {
        for (a, b) in ring_edges(ring) {
            uses.entry(edge_key(a, b)).or_default().push(face);
        }
    }
    uses
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::editable::EditableMesh;

    #[test]
    fn projection_matches_radial_order_for_boundary_manifold_and_branching_edges() {
        let rings = [
            vec![3, 2, 1, 0],
            vec![0, 1, 4],
            vec![1, 0, 5],
            vec![2, 3, 4],
        ];
        let mut mesh = EditableMesh::default();
        for i in 0..6 {
            mesh.add_vertex([i as f64, 0., 0.]).unwrap();
        }
        for ring in &rings {
            mesh.add_face(&ring.iter().copied().map(VertexId).collect::<Vec<_>>())
                .unwrap();
        }
        let uses = edge_faces(rings.iter().map(Vec::as_slice));
        assert_eq!(uses.len(), mesh.edges().len());
        for ((a, b), faces) in uses {
            let edge = mesh.edge_between(VertexId(a), VertexId(b)).unwrap();
            let radial: Vec<_> = mesh
                .edge_loops(edge)
                .into_iter()
                .map(|l| mesh.loops()[&l].face.0)
                .collect();
            assert_eq!(faces, radial);
        }
    }
}
