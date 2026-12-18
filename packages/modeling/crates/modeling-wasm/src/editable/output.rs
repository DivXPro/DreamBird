// SPDX-License-Identifier: Apache-2.0
//! Keep triangles packed until the transport is known. Plain control cages
//! can be written directly from the same handle maps used by JSON.
use super::{State, VertexId, R};
use crate::binary::Writer;
use modeling_core::editable::attributes::EditableAttributes;
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub(super) struct Evaluation {
    pub(super) state: State,
    pub(super) generation: u64,
    pub(super) revv: BTreeMap<VertexId, u64>,
    pub(super) diagnostics: Value,
    pub(super) selection: Value,
    pub(super) remap: Value,
    pub(super) triangles: Vec<[u64; 4]>,
}

impl Evaluation {
    pub(super) fn json(self) -> R<Value> {
        let mut result = json!({});
        result["diagnostics"] = self.diagnostics;
        result["mesh"] = self.state.record_with_ids(self.generation, &self.revv)?;
        result["selection"] = self.selection;
        result["remap"] = self.remap;
        result["triangles"] = json!(self.triangles);
        Ok(result)
    }

    pub(super) fn binary(self) -> R<Vec<u8>> {
        let mut out = Writer::new();
        // Match serde_json's sorted keys, down to the encoded bytes.
        out.object(5);
        out.key("diagnostics")?;
        out.value(&self.diagnostics)?;
        out.key("mesh")?;
        if self.state.attrs == EditableAttributes::default() && self.state.sources.is_empty() {
            self.plain_mesh(&mut out)?;
        } else {
            out.value(&self.state.record_with_ids(self.generation, &self.revv)?)?;
        }
        out.key("remap")?;
        out.value(&self.remap)?;
        out.key("selection")?;
        out.value(&self.selection)?;
        out.key("triangles")?;
        out.array(self.triangles.len());
        for triangle in self.triangles {
            out.triangle(triangle)?;
        }
        out.finish()
    }

    fn plain_mesh(&self, out: &mut Writer) -> R<()> {
        let state = &self.state;
        out.object(6);
        out.key("edges")?;
        out.array(state.edges.len());
        for (&id, &edge) in &state.edges {
            out.element(id, "vertices", 2)?;
            for vertex in state.mesh.edges()[&edge].vertices {
                out.uint(self.revv[&vertex]);
            }
        }
        out.key("faces")?;
        out.array(state.faces.len());
        for (&id, &face) in &state.faces {
            let vertices = state.mesh.face_vertices(face);
            out.element(id, "vertices", vertices.len())?;
            for vertex in vertices {
                out.uint(self.revv[&vertex]);
            }
        }
        out.key("generation")?;
        out.uint(self.generation);
        out.key("nextId")?;
        out.uint(state.next);
        out.key("version")?;
        out.uint(1);
        out.key("vertices")?;
        out.array(state.vertices.len());
        for (&id, &vertex) in &state.vertices {
            out.element(id, "position", 3)?;
            for x in state.mesh.vertices()[&vertex].position {
                out.value(&Value::from(x))?;
            }
        }
        Ok(())
    }
}
