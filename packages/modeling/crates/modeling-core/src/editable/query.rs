// SPDX-License-Identifier: Apache-2.0
use super::{EdgeId, EditableMesh, FaceId, MeshError, VertexId};
use std::collections::{BTreeMap, BTreeSet};

impl EditableMesh {
    pub fn vertex_faces(&self, vertex: VertexId) -> Vec<FaceId> {
        self.vertex_edges(vertex)
            .into_iter()
            .flat_map(|e| self.edge_loops(e))
            .filter_map(|i| self.loops.get(&i))
            .filter(|l| l.vertex == vertex)
            .map(|l| l.face)
            .collect()
    }

    pub fn edge_vertices(&self, edge: EdgeId) -> Option<[VertexId; 2]> {
        self.edges.get(&edge).map(|edge| edge.vertices)
    }

    pub fn edge_faces(&self, edge: EdgeId) -> Vec<FaceId> {
        self.edge_loops(edge)
            .into_iter()
            .map(|id| self.loops[&id].face)
            .collect()
    }

    pub fn face_edges(&self, face: FaceId) -> Vec<EdgeId> {
        self.face_loops(face)
            .into_iter()
            .map(|id| self.loops[&id].edge)
            .collect()
    }

    pub fn face_neighbors(&self, face: FaceId) -> Vec<FaceId> {
        let mut seen = BTreeSet::from([face]);
        self.face_edges(face)
            .into_iter()
            .flat_map(|e| self.edge_faces(e))
            .filter(|&f| seen.insert(f))
            .collect()
    }

    /// Includes isolated vertices and connected wire networks.
    pub fn connected_components(&self) -> Vec<Vec<VertexId>> {
        let mut remaining: BTreeSet<_> = self.vertices.keys().copied().collect();
        let mut result = Vec::new();
        while let Some(start) = remaining.pop_first() {
            let mut component = vec![start];
            let mut index = 0;
            while index < component.len() {
                for e in self.vertex_edges(component[index]) {
                    for v in self.edges[&e].vertices {
                        if remaining.remove(&v) {
                            component.push(v);
                        }
                    }
                }
                index += 1;
            }
            result.push(component);
        }
        result
    }

    /// Boundary walks are oriented for filling, opposite existing faces.
    /// Reject forks and open or inconsistently directed paths. Wires have
    /// no surface orientation and are not part of a boundary walk.
    pub fn boundary_loops(&self) -> Result<Vec<Vec<VertexId>>, MeshError> {
        self.validate()?;
        let mut next = BTreeMap::new();
        let mut tails = BTreeSet::new();
        for &edge in self.edges.keys() {
            if let &[i] = self.edge_loops(edge).as_slice() {
                let corner = self.loops[&i];
                let end = self.loops[&corner.next].vertex;
                if !tails.insert(corner.vertex) || next.insert(end, corner.vertex).is_some() {
                    return Err(MeshError::AmbiguousBoundary);
                }
            }
        }
        let mut rings = Vec::new();
        while let Some((&start, _)) = next.first_key_value() {
            let mut v = start;
            let mut ring = Vec::new();
            loop {
                ring.push(v);
                v = next.remove(&v).ok_or(MeshError::AmbiguousBoundary)?;
                if v == start {
                    break;
                }
            }
            rings.push(ring);
        }
        Ok(rings)
    }
}
