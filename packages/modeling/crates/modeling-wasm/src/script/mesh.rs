// SPDX-License-Identifier: Apache-2.0
//! Keep names scoped to one constructor. Until an ordinary polygon operation
//! consumes the result, all vertices and edges live in an editable mesh.
use super::{BTreeMap, PolyMesh, Recipe, Token, Value};
use crate::mesh::Vec3;
use modeling_core::editable::EditableMesh;

impl Recipe<'_> {
    pub(super) fn mesh(&mut self, depth: usize) -> Result<PolyMesh, String> {
        let mut names = BTreeMap::new();
        let mut topology = EditableMesh::default();
        while let [Token::Symbol(b'|'), Token::Name(name @ ("vertex" | "connect" | "face")), ..] =
            self.tokens[self.pos..]
        {
            self.pos += 2;
            let args = self.arguments(name, depth)?;
            let vertex = |label: &str| {
                names
                    .get(label)
                    .copied()
                    .ok_or_else(|| format!("{name}: unknown vertex {label:?}"))
            };
            let invalid = |error| format!("{name}: {error:?}");
            match name {
                "vertex" => {
                    let label = args.string(0, "name", "")?;
                    if label.trim().is_empty() || names.contains_key(&label) {
                        return Err(format!("vertex: missing or duplicate name {label:?}"));
                    }
                    let p = [
                        args.num(1, "x", f64::NAN)?,
                        args.num(2, "y", f64::NAN)?,
                        args.num(3, "z", f64::NAN)?,
                    ];
                    names.insert(label, topology.add_vertex(p).map_err(invalid)?);
                }
                "connect" => {
                    let a = vertex(&args.string(0, "a", "")?)?;
                    let b = vertex(&args.string(1, "b", "")?)?;
                    topology.connect(a, b).map_err(invalid)?;
                }
                _ => {
                    let ring = args
                        .get(0, "vertices")
                        .and_then(Value::as_array)
                        .ok_or("face: expected ordered vertex names")?
                        .iter()
                        .map(|v| vertex(v.as_str().ok_or("face: expected a vertex name")?))
                        .collect::<Result<Vec<_>, _>>()?;
                    topology.fill(&ring).map_err(invalid)?;
                }
            }
        }
        if topology.faces().is_empty()
            || topology.vertices().values().any(|v| v.first_edge.is_none())
            || topology.edges().values().any(|e| e.first_loop.is_none())
        {
            return Err(
                "mesh: every vertex and edge must belong to a face before solid operations".into(),
            );
        }
        let mut out = PolyMesh::new();
        let mut indices = BTreeMap::new();
        for (&id, v) in topology.vertices() {
            indices.insert(id, out.add_vert(Vec3::from_array(v.position)));
        }
        for &face in topology.faces().keys() {
            let ring = topology
                .face_vertices(face)
                .iter()
                .map(|v| indices[v])
                .collect();
            out.add_face(ring, 0, None);
        }
        Ok(out)
    }
}
