// SPDX-License-Identifier: Apache-2.0
//! Editable values keep their local names through assignments and checkpoints.
//! Conversion to a polygon part is one-way and requires a fully surfaced mesh.
use super::{Args, BTreeMap, PolyMesh, Value};
use crate::mesh::Vec3;
use modeling_core::editable::{
    DeleteMode, EdgeId, EditRemap, EditableMesh, Extrusion, FaceId, Falloff, MeshError,
    Proportional, VertexId,
};
use std::collections::BTreeSet;

type Names<I> = BTreeMap<String, I>;
type Keys = &'static [&'static str];

/// Positional, then named-only parameters. Ordinary polygon extrusion keeps
/// its existing selector/depth signature.
pub(super) fn signature(name: &str, a: &Args) -> Option<(Keys, Keys)> {
    Some(match name {
        "vertex" => (&["name", "x", "y", "z"], &[]),
        "connect" => (&["a", "b", "name"], &[]),
        "polyline" => (&["vertices", "closed"], &["edges"]),
        "face" => (&["vertices", "name"], &["edges"]),
        "extrude" if a.named.contains_key("faces") && a.named.contains_key("mode") => {
            (&[], &["faces", "mode", "delta", "distance"])
        }
        "extrude"
            if a.named.contains_key("face")
                || a.pos.get(1).is_some_and(Value::is_array)
                || a.named.contains_key("delta") =>
        {
            (&["face", "delta", "name"], &[])
        }
        "delete" => (&["mode"], &["vertices", "edges", "faces"]),
        "duplicate" => (
            &[],
            &["vertices", "edges", "faces", "offset", "matrix", "prefix"],
        ),
        "weld" => (&["vertices"], &[]),
        "merge" => (&["vertices", "distance"], &[]),
        "transform" => (
            &[],
            &[
                "vertices",
                "edges",
                "faces",
                "offset",
                "matrix",
                "radius",
                "falloff",
                "connected",
            ],
        ),
        "bevelEdges" => (&["amount"], &["edges", "segments", "profile"]),
        "bridgeLoops" => (&[], &["edges", "cuts", "twist"]),
        "gridFill" => (&[], &["edges", "span", "offset"]),
        "dissolveEdges" => (&[], &["edges"]),
        "slide" => (&["factor"], &["vertices", "edges"]),
        "separate" => (&["faces"], &[]),
        "validate" => (&["solid"], &[]),
        _ => return None,
    })
}

#[derive(Clone, Default)]
pub(super) struct NamedMesh {
    topology: EditableMesh,
    vertices: Names<VertexId>,
    edges: Names<EdgeId>,
    faces: Names<FaceId>,
}

fn signed_option(a: &Args, key: &str, limit: i32) -> Result<i32, String> {
    let value = a.num(0, key, 0.)?;
    if value.fract() != 0. || value.abs() > limit as f64 {
        return Err(format!("{key} must be an integer in -{limit}..={limit}"));
    }
    Ok(value as i32)
}

fn invalid(e: MeshError) -> String {
    format!("{e:?}")
}

fn bind<I>(names: &mut Names<I>, label: String, id: I) -> Result<(), String> {
    if label.trim().is_empty() || names.contains_key(&label) {
        return Err(format!("missing or duplicate name {label:?}"));
    }
    names.insert(label, id);
    Ok(())
}

fn lookup<I: Copy>(names: &Names<I>, label: &str) -> Result<I, String> {
    names
        .get(label)
        .copied()
        .ok_or_else(|| format!("unknown name {label:?}"))
}

fn select<I: Copy + Ord>(names: &Names<I>, value: Option<&Value>) -> Result<Vec<I>, String> {
    let Some(value) = value else {
        return Ok(Vec::new());
    };
    let list = value
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or("expected a non-empty list of names")?;
    let mut seen = BTreeSet::new();
    list.iter()
        .map(|item| {
            let label = item.as_str().ok_or("expected a name")?;
            let id = lookup(names, label)?;
            if !seen.insert(id) {
                return Err(format!("repeated selection {label:?}"));
            }
            Ok(id)
        })
        .collect()
}

// Deletions invalidate names immediately. Welded elements follow the retained
// representative even when the kernel had to replace a connecting edge.
fn remap<I: Copy + Ord>(names: &mut Names<I>, changes: &BTreeMap<I, Vec<I>>) {
    names.retain(|_, id| match changes.get(id) {
        Some(ids) if ids.is_empty() => false,
        Some(ids) => {
            *id = ids[0];
            true
        }
        None => true,
    });
}

fn copy_names<I: Copy + Ord>(
    names: &mut Names<I>,
    changes: &BTreeMap<I, Vec<I>>,
    prefix: &str,
    budget: &mut usize,
) -> Result<(), String> {
    let mut copies = Vec::new();
    for (name, id) in names.iter() {
        if let Some(copy) = changes.get(id).and_then(|ids| ids.get(1)) {
            *budget = budget
                .checked_sub(80 + prefix.len() + name.len())
                .ok_or("recipe exceeds work budget")?;
            copies.push((format!("{prefix}{name}"), *copy));
        }
    }
    for (name, id) in copies {
        bind(names, name, id)?;
    }
    Ok(())
}

fn matrix(a: &Args) -> Result<[f64; 16], String> {
    if let Some(m) = a.named.get("matrix") {
        if a.named.contains_key("offset") {
            return Err("expected either matrix or offset".into());
        }
        let values = m
            .as_array()
            .filter(|v| v.len() == 16)
            .ok_or("expected a 16-element matrix")?;
        Ok(std::array::from_fn(|i| {
            values[i].as_f64().unwrap_or(f64::NAN)
        }))
    } else {
        let [x, y, z] = a.vec3(0, "offset", Vec3::NAN)?.to_array();
        Ok([1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., x, y, z, 1.])
    }
}

impl NamedMesh {
    pub(super) fn cost(&self) -> usize {
        let t = &self.topology;
        // Include vacant slots retained by arena clones and all label aliases.
        128 * (t.vertices().slot_count()
            + t.edges().slot_count()
            + t.faces().slot_count()
            + t.loops().slot_count())
            + self
                .vertices
                .keys()
                .chain(self.edges.keys())
                .chain(self.faces.keys())
                .map(|s| 80 + s.len())
                .sum::<usize>()
    }

    fn update_names(&mut self, r: EditRemap) {
        remap(&mut self.vertices, &r.vertices);
        remap(&mut self.edges, &r.edges);
        remap(&mut self.faces, &r.faces);
    }

    fn polyline(&mut self, a: &Args, vs: &[VertexId]) -> Result<(), String> {
        let t = &mut self.topology;
        let closed = a.flag(1, "closed", false)?;
        if vs.len() < 2 || (closed && vs.len() < 3) {
            return Err("too few vertices for a polyline".into());
        }
        let count = if closed { vs.len() } else { vs.len() - 1 };
        let labels = a
            .named
            .get("edges")
            .map(|v| {
                v.as_array()
                    .filter(|l| l.len() == count)
                    .ok_or("expected one name per new edge")
            })
            .transpose()?;
        for i in 0..count {
            let r = t.connect(vs[i], vs[(i + 1) % vs.len()]).map_err(invalid)?;
            if let Some(labels) = labels {
                bind(
                    &mut self.edges,
                    labels[i].as_str().ok_or("expected an edge name")?.into(),
                    r.added_edges[0],
                )?;
            }
        }

        Ok(())
    }

    fn separate(&mut self, fs: Vec<FaceId>) -> Result<(), String> {
        let t = &mut self.topology;
        if fs.is_empty() {
            return Err("expected faces".into());
        }
        let keep: BTreeSet<_> = fs.into_iter().collect();
        let remove: Vec<_> = t
            .faces()
            .keys()
            .copied()
            .filter(|id| !keep.contains(id))
            .collect();
        // Face deletion discards only orphaned vertices and edges.
        // Include pre-existing loose elements in that cleanup.
        let loose: Vec<_> = t
            .vertices()
            .iter()
            .filter_map(|(&v, p)| p.first_edge.is_none().then_some(v))
            .collect();
        let wires: Vec<_> = t
            .edges()
            .iter()
            .filter_map(|(&e, p)| p.first_loop.is_none().then_some(e))
            .collect();
        if !remove.is_empty() || !loose.is_empty() || !wires.is_empty() {
            let r = t
                .delete(DeleteMode::Faces, &loose, &wires, &remove)
                .map_err(invalid)?;
            self.update_names(r);
        }

        Ok(())
    }

    pub(super) fn apply(&mut self, name: &str, a: &Args, work_left: usize) -> Result<(), String> {
        let vs = select(&self.vertices, a.named.get("vertices"))?;
        // For polyline, edges names the new edges, rather than selecting existing ones.
        if name == "polyline" {
            return self.polyline(a, &vs);
        }
        let es = select(&self.edges, a.named.get("edges"))?;
        let fs = select(&self.faces, a.named.get("faces"))?;
        let t = &mut self.topology;
        match name {
            "vertex" => {
                let label = a.string(0, "name", "")?;
                let p = [
                    a.num(1, "x", f64::NAN)?,
                    a.num(2, "y", f64::NAN)?,
                    a.num(3, "z", f64::NAN)?,
                ];
                bind(&mut self.vertices, label, t.add_vertex(p).map_err(invalid)?)?;
            }
            "connect" => {
                let v = lookup(&self.vertices, &a.string(0, "a", "")?)?;
                let w = lookup(&self.vertices, &a.string(1, "b", "")?)?;
                let r = t.connect(v, w).map_err(invalid)?;
                if a.get(2, "name").is_some() {
                    bind(&mut self.edges, a.string(2, "name", "")?, r.added_edges[0])?;
                }
            }
            "face" => {
                let r = match (vs.is_empty(), es.is_empty()) {
                    (false, true) => t.fill(&vs),
                    (true, false) => t.fill_edges(&es),
                    _ => return Err("expected either vertices or edges".into()),
                }
                .map_err(invalid)?;
                if a.get(1, "name").is_some() {
                    bind(&mut self.faces, a.string(1, "name", "")?, r.added_faces[0])?;
                }
            }
            "extrude" if !fs.is_empty() => {
                let mode = match a.string(0, "mode", "")?.as_str() {
                    "region" if !a.named.contains_key("distance") => {
                        Extrusion::Region(a.vec3(0, "delta", Vec3::NAN)?.to_array())
                    }
                    "normal" if !a.named.contains_key("delta") => {
                        Extrusion::Normal(a.num(0, "distance", f64::NAN)?)
                    }
                    "individual" if !a.named.contains_key("delta") => {
                        Extrusion::Individual(a.num(0, "distance", f64::NAN)?)
                    }
                    _ => {
                        return Err(
                            "expected region with delta, or normal or individual with distance"
                                .into(),
                        )
                    }
                };
                let r = t.extrude_faces(&fs, mode).map_err(invalid)?;
                self.update_names(r);
            }
            "extrude" => {
                let label = a.string(0, "face", "")?;
                let face = lookup(&self.faces, &label)?;
                t.extrude(face, a.vec3(1, "delta", Vec3::NAN)?.to_array())
                    .map_err(invalid)?;
                if a.get(2, "name").is_some() {
                    self.faces.remove(&label);
                    bind(&mut self.faces, a.string(2, "name", "")?, face)?;
                }
            }
            "delete" => {
                let mode = match a.string(0, "mode", "")?.as_str() {
                    "vertices" => DeleteMode::Vertices,
                    "edges" => DeleteMode::Edges,
                    "faces" => DeleteMode::Faces,
                    "onlyFaces" => DeleteMode::OnlyFaces,
                    "onlyEdgesAndFaces" => DeleteMode::OnlyEdgesAndFaces,
                    "loose" => DeleteMode::Loose,
                    _ => return Err("invalid delete mode".into()),
                };
                let r = t.delete(mode, &vs, &es, &fs).map_err(invalid)?;
                self.update_names(r);
            }
            "duplicate" => {
                let prefix = a.string(0, "prefix", "copy_")?;
                if prefix.trim().is_empty() {
                    return Err("expected a non-empty prefix".into());
                }
                let r = t.duplicate(&vs, &es, &fs).map_err(invalid)?;
                if a.named.contains_key("matrix") || a.named.contains_key("offset") {
                    t.transform(&r.added_vertices, &[], &[], matrix(a)?)
                        .map_err(invalid)?;
                }
                let mut budget = work_left;
                copy_names(&mut self.vertices, &r.vertices, &prefix, &mut budget)?;
                copy_names(&mut self.edges, &r.edges, &prefix, &mut budget)?;
                copy_names(&mut self.faces, &r.faces, &prefix, &mut budget)?;
            }
            "weld" | "merge" => {
                let (&first, rest) = vs.split_first().ok_or("expected vertices")?;
                let r = if name == "weld" {
                    t.weld(first, rest)
                } else {
                    t.merge_by_distance(&vs, a.num(1, "distance", f64::NAN)?)
                }
                .map_err(invalid)?;
                self.update_names(r);
            }
            "transform" => {
                let m = matrix(a)?;
                if a.named.contains_key("radius") {
                    let proportional = Proportional {
                        radius: a.num(0, "radius", f64::NAN)?,
                        connected: a.flag(0, "connected", false)?,
                        falloff: match a.string(0, "falloff", "smooth")?.as_str() {
                            "smooth" => Falloff::Smooth,
                            "linear" => Falloff::Linear,
                            "constant" => Falloff::Constant,
                            _ => return Err("unknown proportional falloff".into()),
                        },
                    };
                    t.transform_proportional(&vs, &es, &fs, m, proportional)
                        .map_err(invalid)?;
                } else {
                    if a.named.contains_key("falloff") || a.named.contains_key("connected") {
                        return Err("proportional transform requires radius".into());
                    }
                    t.transform(&vs, &es, &fs, m).map_err(invalid)?;
                }
            }
            "gridFill" => {
                let span = a
                    .named
                    .get("span")
                    .map(|_| a.count(0, "span", 0, 1023))
                    .transpose()?;
                t.grid_fill_with(&es, span, signed_option(a, "offset", 2048)?)
                    .map_err(invalid)?;
            }
            "bridgeLoops" => {
                t.bridge_loops(
                    &es,
                    a.count(0, "cuts", 0, 32)?,
                    signed_option(a, "twist", 1024)?,
                )
                .map_err(invalid)?;
            }
            "bevelEdges" => {
                let r = t
                    .bevel_profile(
                        &es,
                        a.num(0, "amount", f64::NAN)?,
                        a.count(0, "segments", 1, 32)?,
                        a.num(0, "profile", 0.5)?,
                    )
                    .map_err(invalid)?;
                // A split label has no unique successor. Never guess a rail.
                self.vertices.retain(|_, v| !r.vertices.contains_key(v));
                self.edges
                    .retain(|_, e| !r.edges.get(e).is_some_and(|ids| ids.len() > 1));
                self.update_names(r);
            }
            "dissolveEdges" => {
                if es.is_empty()
                    || es.len() > 64
                    || self.cost().saturating_mul(es.len()) > work_left
                {
                    return Err("invalid dissolve edge count or work budget".into());
                }
                for e in es {
                    let r = self.topology.dissolve_edge(e).map_err(invalid)?;
                    self.update_names(r);
                }
            }
            "slide" => {
                t.slide(&vs, &es, a.num(0, "factor", f64::NAN)?)
                    .map_err(invalid)?;
            }
            "separate" => self.separate(fs)?,
            "validate" => {
                if a.flag(0, "solid", false)? {
                    t.solid_soup().map_err(invalid)?;
                } else {
                    t.validate_geometry().map_err(invalid)?;
                }
            }
            _ => unreachable!(),
        }
        Ok(())
    }

    pub(super) fn into_poly(self) -> Result<PolyMesh, String> {
        let topology = self.topology;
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
        let tags: BTreeMap<_, _> = self
            .faces
            .into_iter()
            .map(|(name, id)| (id, name))
            .collect();
        for &face in topology.faces().keys() {
            let ring = topology
                .face_vertices(face)
                .iter()
                .map(|v| indices[v])
                .collect();
            let index = out.add_face(ring, 0, None);
            if let Some(tag) = tags.get(&face) {
                out.faces[index].add_tag(tag);
            }
        }
        super::mesh_cost(&out, 1)?;
        Ok(out)
    }
}
