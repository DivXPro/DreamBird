// SPDX-License-Identifier: Apache-2.0
//! Editable polygon topology. Handles are local to one mesh. Use persistent
//! IDs across serialization or compaction. An edge belongs to two vertex disks, and its radial
//! cycle may have any length (including zero for a wire). Each face has one
//! oriented ring of corners. Cycle order records insertion, not spatial angle.

mod actions;
pub use actions::*;
pub mod attributes;
pub mod incidence;
mod storage;
pub use storage::{Arena, Handle};
pub mod ops;
mod persistence;
mod polygon;
mod query;
mod validation;

pub use ops::*;
use std::collections::{BTreeMap, BTreeSet};
pub use validation::Diagnostics;

macro_rules! id {
    ($name:ident) => {
        #[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub struct $name(pub usize);
    };
}
id!(VertexId);
id!(EdgeId);
id!(FaceId);
id!(LoopId);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum MeshError {
    Capacity,
    NonPlanar,
    AmbiguousBoundary,
    Duplicate,
    FaceCollapse,
    InvalidVertex,
    InvalidEdge,
    InvalidFace,
    InvalidLoop,
    Degenerate,
    NonManifold,
    InvalidInput,
    InvalidTopology,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Vertex {
    pub position: [f64; 3],
    pub first_edge: Option<EdgeId>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Link<I> {
    pub next: I,
    pub prev: I,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Edge {
    pub vertices: [VertexId; 2],
    /// Indexed by the corresponding endpoint in `vertices`.
    pub disk: [Link<EdgeId>; 2],
    pub first_loop: Option<LoopId>,
}

impl Edge {
    fn side(&self, vertex: VertexId) -> usize {
        usize::from(self.vertices[1] == vertex)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Face {
    pub first_loop: LoopId,
    pub len: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Loop {
    pub vertex: VertexId,
    /// Undirected edge from this corner to the next.
    pub edge: EdgeId,
    pub face: FaceId,
    pub next: LoopId,
    pub prev: LoopId,
    pub radial: Link<LoopId>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EditableMesh {
    vertices: Arena<VertexId, Vertex>,
    edges: Arena<EdgeId, Edge>,
    faces: Arena<FaceId, Face>,
    loops: Arena<LoopId, Loop>,
    by_pair: BTreeMap<[VertexId; 2], EdgeId>,
}

fn pair(a: VertexId, b: VertexId) -> [VertexId; 2] {
    [a.min(b), a.max(b)]
}

fn cycle<I: Copy + Eq>(first: Option<I>, bound: usize, next: impl Fn(I) -> Option<I>) -> Vec<I> {
    let Some(first) = first else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut i = first;
    for _ in 0..bound {
        out.push(i);
        let Some(step) = next(i) else { break };
        if step == first {
            return out;
        }
        i = step;
    }
    Vec::new()
}

impl EditableMesh {
    pub fn vertices(&self) -> &Arena<VertexId, Vertex> {
        &self.vertices
    }
    pub fn edges(&self) -> &Arena<EdgeId, Edge> {
        &self.edges
    }
    pub fn faces(&self) -> &Arena<FaceId, Face> {
        &self.faces
    }
    pub fn loops(&self) -> &Arena<LoopId, Loop> {
        &self.loops
    }

    pub fn vertex_edges(&self, v: VertexId) -> Vec<EdgeId> {
        cycle(
            self.vertices.get(&v).and_then(|vertex| vertex.first_edge),
            self.edges.len(),
            |i| {
                let e = self.edges.get(&i)?;
                Some(e.disk[e.side(v)].next)
            },
        )
    }

    pub fn edge_loops(&self, e: EdgeId) -> Vec<LoopId> {
        cycle(
            self.edges.get(&e).and_then(|edge| edge.first_loop),
            self.loops.len(),
            |i| Some(self.loops.get(&i)?.radial.next),
        )
    }

    pub fn face_loops(&self, face: FaceId) -> Vec<LoopId> {
        cycle(
            self.faces.get(&face).map(|f| f.first_loop),
            self.loops.len(),
            |i| Some(self.loops.get(&i)?.next),
        )
    }

    pub fn face_vertices(&self, face: FaceId) -> Vec<VertexId> {
        self.face_loops(face)
            .into_iter()
            .map(|i| self.loops[&i].vertex)
            .collect()
    }

    pub fn edge_between(&self, a: VertexId, b: VertexId) -> Option<EdgeId> {
        self.by_pair.get(&pair(a, b)).copied()
    }

    pub fn add_vertex(&mut self, position: [f64; 3]) -> Result<VertexId, MeshError> {
        if !position.into_iter().all(f64::is_finite) {
            return Err(MeshError::InvalidInput);
        }
        self.vertices.check_capacity(1)?;
        let id = self.vertices.allocate();
        self.vertices.insert(
            id,
            Vertex {
                position,
                first_edge: None,
            },
        );
        Ok(id)
    }

    fn disk_mut(&mut self, edge: EdgeId, v: VertexId) -> &mut Link<EdgeId> {
        let e = self.edges.get_mut(&edge).unwrap();
        &mut e.disk[e.side(v)]
    }

    /// Ensure a single undirected edge exists, initially a wire when new.
    pub fn add_edge(&mut self, a: VertexId, b: VertexId) -> Result<EdgeId, MeshError> {
        if let Some(e) = self.edge_between(a, b) {
            return Ok(e);
        }
        if a == b {
            return Err(MeshError::Degenerate);
        }
        if !self.vertices.contains_key(&a) || !self.vertices.contains_key(&b) {
            return Err(MeshError::InvalidVertex);
        }
        self.edges.check_capacity(1)?;
        let id = self.edges.allocate();
        let vertices = [a, b];
        let disk = vertices.map(|v| {
            if let Some(first) = self.vertices[&v].first_edge {
                let prev = self.disk_mut(first, v).prev;
                self.disk_mut(first, v).prev = id;
                self.disk_mut(prev, v).next = id;
                Link { next: first, prev }
            } else {
                self.vertices.get_mut(&v).unwrap().first_edge = Some(id);
                Link { next: id, prev: id }
            }
        });
        self.edges.insert(
            id,
            Edge {
                vertices,
                disk,
                first_loop: None,
            },
        );
        self.by_pair.insert(pair(a, b), id);
        Ok(id)
    }

    fn check_ring(&self, ring: &[VertexId]) -> Result<(), MeshError> {
        let simple = match ring {
            [a, b, c] => a != b && b != c && a != c,
            _ => {
                ring.len() >= 3 && ring.iter().copied().collect::<BTreeSet<_>>().len() == ring.len()
            }
        };
        if !simple {
            return Err(MeshError::Degenerate);
        }
        if ring.iter().any(|v| !self.vertices.contains_key(v)) {
            return Err(MeshError::InvalidVertex);
        }
        self.loops.check_capacity(ring.len())?;
        // At ordinary sizes even an all-new ring fits. Avoid a second
        // lookup of every edge unless we are close to the storage limit.
        if self.edges.check_capacity(ring.len()).is_ok() {
            return Ok(());
        }
        let missing = ring
            .iter()
            .zip(ring.iter().cycle().skip(1))
            .filter(|&(&a, &b)| self.edge_between(a, b).is_none())
            .count();
        self.edges.check_capacity(missing)
    }

    /// Topological insertion only. Use triangulate for geometric validation.
    pub fn add_face(&mut self, ring: &[VertexId]) -> Result<FaceId, MeshError> {
        self.check_ring(ring)?;
        self.faces.check_capacity(1)?;
        let face = self.faces.allocate();
        self.insert_ring(face, ring);
        Ok(face)
    }

    /// Keep the face handle and allocate fresh corners. Edges no longer
    /// participating in any face remain available as wires.
    pub fn replace_face(&mut self, face: FaceId, ring: &[VertexId]) -> Result<(), MeshError> {
        self.check_ring(ring)?;
        self.unlink_ring(face)?;
        self.insert_ring(face, ring);
        Ok(())
    }

    fn insert_ring(&mut self, face: FaceId, ring: &[VertexId]) {
        let len = ring.len();
        let ids: Vec<_> = (0..len).map(|_| self.loops.allocate()).collect();
        self.faces.insert(
            face,
            Face {
                first_loop: ids[0],
                len,
            },
        );
        for (i, &vertex) in ring.iter().enumerate() {
            let id = ids[i];
            let next = (i + 1) % len;
            let edge = self.add_edge(vertex, ring[next]).expect("checked ring");
            let anchor = &mut self.edges.get_mut(&edge).unwrap().first_loop;
            let radial = if let Some(start) = *anchor {
                let prev = self.loops[&start].radial.prev;
                self.loops.get_mut(&start).unwrap().radial.prev = id;
                self.loops.get_mut(&prev).unwrap().radial.next = id;
                Link { next: start, prev }
            } else {
                *anchor = Some(id);
                Link { next: id, prev: id }
            };
            self.loops.insert(
                id,
                Loop {
                    vertex,
                    edge,
                    face,
                    next: ids[next],
                    prev: ids[(i + len - 1) % len],
                    radial,
                },
            );
        }
    }

    pub fn remove_face(&mut self, face: FaceId) -> Result<(), MeshError> {
        self.unlink_ring(face)?;
        self.faces.remove(&face);
        Ok(())
    }

    fn unlink_ring(&mut self, face: FaceId) -> Result<(), MeshError> {
        let f = self.faces.get(&face).ok_or(MeshError::InvalidFace)?;
        let mut id = f.first_loop;
        for _ in 0..f.len {
            let corner = self.loops.remove(&id).unwrap();
            let Link { next, prev } = corner.radial;
            let anchor = &mut self.edges.get_mut(&corner.edge).unwrap().first_loop;
            if next == id {
                *anchor = None;
            } else {
                if *anchor == Some(id) {
                    *anchor = Some(next);
                }
                self.loops.get_mut(&prev).unwrap().radial.next = next;
                self.loops.get_mut(&next).unwrap().radial.prev = prev;
            }
            id = corner.next;
        }
        Ok(())
    }

    /// Only wire edges can be removed directly.
    pub fn remove_edge(&mut self, id: EdgeId) -> Result<(), MeshError> {
        let edge = *self.edges.get(&id).ok_or(MeshError::InvalidEdge)?;
        if edge.first_loop.is_some() {
            return Err(MeshError::InvalidEdge);
        }
        let [a, b] = edge.vertices;
        self.edges.remove(&id);
        self.by_pair.remove(&pair(a, b));
        for (v, Link { next, prev }) in edge.vertices.into_iter().zip(edge.disk) {
            let anchor = &mut self.vertices.get_mut(&v).unwrap().first_edge;
            if next == id {
                *anchor = None;
            } else {
                if *anchor == Some(id) {
                    *anchor = Some(next);
                }
                self.disk_mut(prev, v).next = next;
                self.disk_mut(next, v).prev = prev;
            }
        }
        Ok(())
    }

    pub fn remove_vertex(&mut self, id: VertexId) -> Result<(), MeshError> {
        if self
            .vertices
            .get(&id)
            .ok_or(MeshError::InvalidVertex)?
            .first_edge
            .is_some()
        {
            return Err(MeshError::InvalidVertex);
        }
        self.vertices.remove(&id);
        Ok(())
    }
}
#[cfg(test)]
mod tests;
