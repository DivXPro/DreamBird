// SPDX-License-Identifier: Apache-2.0
//! Versioned, little-endian topology record. Each domain carries its next
//! persistent ID. Faces store ordered (corner ID, vertex ID) pairs. Edges
//! store endpoints, so wires survive and no adjacency handles are serialized.
use super::{EditableMesh, MeshError};
use crate::topology::MAX_TRIANGLES;
use std::collections::{BTreeMap, BTreeSet};
use MeshError::InvalidInput;

const FORMAT: &[u8; 8] = b"DBEM\x01\0\0\0";

fn word(input: &mut &[u8]) -> Result<u64, MeshError> {
    let (bytes, rest) = input.split_first_chunk::<8>().ok_or(InvalidInput)?;
    *input = rest;
    Ok(u64::from_le_bytes(*bytes))
}

fn id(input: &mut &[u8], limit: u64) -> Result<u64, MeshError> {
    let n = word(input)?;
    if n >= limit {
        return Err(InvalidInput);
    }
    Ok(n)
}

impl EditableMesh {
    pub fn to_bytes(&self) -> Result<Vec<u8>, MeshError> {
        self.validate()?;
        if self.loops.len() - 2 * self.faces.len() > MAX_TRIANGLES {
            return Err(MeshError::Capacity);
        }
        let mut bytes = FORMAT.to_vec();
        let mut push = |x: u64| bytes.extend(x.to_le_bytes());
        for n in [
            self.vertices.next_id,
            self.edges.next_id,
            self.faces.next_id,
            self.loops.next_id,
        ] {
            push(n);
        }
        for n in [self.vertices.len(), self.edges.len(), self.faces.len()] {
            push(n as u64);
        }
        let vertex = |v| self.vertices.persistent_id(v).unwrap();
        for (&v, record) in &self.vertices {
            push(vertex(v));
            for x in record.position {
                push(x.to_bits());
            }
        }
        for (&e, record) in &self.edges {
            push(self.edges.persistent_id(e).unwrap());
            for v in record.vertices {
                push(vertex(v));
            }
        }
        for (&f, record) in &self.faces {
            self.triangulate(f)?;
            push(self.faces.persistent_id(f).unwrap());
            push(record.len as u64);
            for i in self.face_loops(f) {
                push(self.loops.persistent_id(i).unwrap());
                push(vertex(self.loops[&i].vertex));
            }
        }
        Ok(bytes)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, MeshError> {
        let mut input = bytes.strip_prefix(FORMAT).ok_or(InvalidInput)?;
        let mut mesh = Self::default();
        let nv = word(&mut input)?;
        let ne = word(&mut input)?;
        let nf = word(&mut input)?;
        let nl = word(&mut input)?;
        let vertices = word(&mut input)?;
        let edges = word(&mut input)?;
        let faces = word(&mut input)?;
        let mut ids = BTreeMap::new();
        for _ in 0..vertices {
            let persistent = id(&mut input, nv)?;
            let mut p = [0.; 3];
            for x in &mut p {
                *x = f64::from_bits(word(&mut input)?);
            }
            let v = mesh.add_vertex(p)?;
            if ids.insert(persistent, v).is_some() {
                return Err(InvalidInput);
            }
            mesh.vertices.set_persistent(v, persistent);
        }
        let vertex = |input: &mut &[u8]| ids.get(&word(input)?).copied().ok_or(InvalidInput);
        let mut used = BTreeSet::new();
        for _ in 0..edges {
            let persistent = id(&mut input, ne)?;
            let a = vertex(&mut input)?;
            let b = vertex(&mut input)?;
            if !used.insert(persistent) || mesh.edge_between(a, b).is_some() {
                return Err(InvalidInput);
            }
            let e = mesh.add_edge(a, b)?;
            mesh.edges.set_persistent(e, persistent);
        }
        used.clear();
        let mut loops = BTreeSet::new();
        let mut budget = MAX_TRIANGLES;
        for _ in 0..faces {
            let persistent = id(&mut input, nf)?;
            if !used.insert(persistent) {
                return Err(InvalidInput);
            }
            let n = usize::try_from(word(&mut input)?).map_err(|_| InvalidInput)?;
            if n < 3 || n - 2 > budget {
                return Err(InvalidInput);
            }
            budget -= n - 2;
            let mut ring = Vec::with_capacity(n);
            let mut corners = Vec::with_capacity(n);
            for _ in 0..n {
                let corner = id(&mut input, nl)?;
                if !loops.insert(corner) {
                    return Err(InvalidInput);
                }
                corners.push(corner);
                ring.push(vertex(&mut input)?);
            }
            let f = mesh.add_face(&ring)?;
            if mesh.edges.len() as u64 != edges {
                return Err(InvalidInput);
            }
            mesh.faces.set_persistent(f, persistent);
            for (i, pid) in mesh.face_loops(f).into_iter().zip(corners) {
                mesh.loops.set_persistent(i, pid);
            }
            mesh.triangulate(f)?;
        }
        if !input.is_empty() {
            return Err(InvalidInput);
        }
        mesh.vertices.next_id = nv;
        mesh.edges.next_id = ne;
        mesh.faces.next_id = nf;
        mesh.loops.next_id = nl;
        mesh.validate()?;
        Ok(mesh)
    }
}
