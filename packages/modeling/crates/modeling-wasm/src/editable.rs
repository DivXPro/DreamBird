// SPDX-License-Identifier: Apache-2.0
//! Shared evaluator for editable topology. Persistent IDs are kept
//! separate from runtime handles and are never inferred from coordinates.
use modeling_core::editable::attributes::EditableAttributes;
use modeling_core::editable::{
    DeleteMode, EdgeId, EditRemap, EditableMesh, Extrusion, FaceId, Falloff, Proportional, VertexId,
};
use modeling_core::topology::MAX_TRIANGLES;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
mod output;
mod pattern;
use output::Evaluation;

type R<T> = Result<T, String>;
fn array<'a>(v: &'a Value, name: &str) -> R<&'a Vec<Value>> {
    v.get(name)
        .and_then(Value::as_array)
        .ok_or_else(|| format!("missing or invalid {name}"))
}
fn fields(v: &Value, allowed: &[&str]) -> R<()> {
    let obj = v.as_object().ok_or("expected object")?;
    if let Some(key) = obj.keys().find(|key| !allowed.contains(&key.as_str())) {
        return Err(format!("unknown field {key}"));
    }
    Ok(())
}
fn signed_option(c: &Value, key: &str) -> R<i32> {
    c.get(key).map_or(Ok(0), |v| {
        v.as_i64()
            .and_then(|n| i32::try_from(n).ok())
            .ok_or_else(|| format!("invalid {key}"))
    })
}
fn num(v: &Value) -> R<u64> {
    v.as_u64()
        .filter(|&x| x > 0 && x <= 4_294_967_295)
        .ok_or_else(|| "invalid element ID".into())
}
fn vector<const N: usize>(v: &Value) -> R<[f64; N]> {
    let a = v
        .as_array()
        .filter(|a| a.len() == N)
        .ok_or("invalid vector")?;
    let mut out = [0.; N];
    for (i, x) in a.iter().enumerate() {
        out[i] = x
            .as_f64()
            .filter(|x| x.is_finite() && x.abs() <= f32::MAX as f64)
            .ok_or("invalid number")?;
    }
    Ok(out)
}
fn proportional(v: &Value) -> R<Proportional> {
    fields(v, &["radius", "falloff", "connected"])?;
    let radius = v["radius"].as_f64().ok_or("invalid proportional radius")?;
    let falloff = match v.get("falloff") {
        None => Falloff::Smooth,
        Some(value) => match value.as_str() {
            Some("smooth") => Falloff::Smooth,
            Some("linear") => Falloff::Linear,
            Some("constant") => Falloff::Constant,
            _ => return Err("invalid proportional falloff".into()),
        },
    };
    let connected = match v.get("connected") {
        None => false,
        Some(value) => value.as_bool().ok_or("invalid connected option")?,
    };
    Ok(Proportional {
        radius,
        falloff,
        connected,
    })
}
fn translation_only(m: &[f64; 16]) -> bool {
    [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]] == [1., 0., 0., 0., 1., 0., 0., 0., 1.]
}
fn err(e: impl std::fmt::Debug) -> String {
    format!("{e:?}")
}

#[derive(Clone)]
struct State {
    mesh: EditableMesh,
    attrs: EditableAttributes,
    vertices: BTreeMap<u64, VertexId>,
    edges: BTreeMap<u64, EdgeId>,
    faces: BTreeMap<u64, FaceId>,
    sources: BTreeMap<FaceId, String>,
    next: u64,
}
impl State {
    fn load(v: &Value) -> R<Self> {
        fields(
            v,
            &[
                "version",
                "generation",
                "nextId",
                "vertices",
                "edges",
                "faces",
            ],
        )?;
        if v["version"] != 1 {
            return Err("unsupported editable version".into());
        }
        let next = num(&v["nextId"])?;
        if array(v, "vertices")?.len() > 3 * MAX_TRIANGLES
            || array(v, "edges")?.len() > 3 * MAX_TRIANGLES
            || array(v, "faces")?.len() > MAX_TRIANGLES
        {
            return Err("topology budget exceeded".into());
        }
        let mut triangles = 0;
        for face in array(v, "faces")? {
            let corners = array(face, "vertices")?.len();
            if corners < 3 {
                return Err("invalid face".into());
            }
            triangles += corners - 2;
            if triangles > MAX_TRIANGLES {
                return Err("triangle budget exceeded".into());
            }
        }
        let mut s = Self {
            mesh: EditableMesh::default(),
            attrs: EditableAttributes::default(),
            vertices: BTreeMap::new(),
            edges: BTreeMap::new(),
            faces: BTreeMap::new(),
            sources: BTreeMap::new(),
            next,
        };
        let mut used = BTreeSet::new();
        let mut id = |v: &Value| -> R<u64> {
            let n = num(&v["id"])?;
            if n >= next || !used.insert(n) {
                return Err("duplicate or out-of-range ID".into());
            }
            Ok(n)
        };
        for v in array(v, "vertices")? {
            fields(v, &["id", "position", "color", "weights"])?;
            if v.get("color").is_some_and(|x| !x.is_array())
                || v.get("weights").is_some_and(|x| !x.is_array())
            {
                return Err("invalid vertex attributes".into());
            }
            let n = id(v)?;
            let position = vector::<3>(&v["position"])?;
            if position.iter().any(|x| x.abs() > 1e5) {
                return Err("position out of range".into());
            }
            let h = s.mesh.add_vertex(position).map_err(err)?;
            if !v["color"].is_null() {
                s.attrs
                    .vertex_color
                    .insert(h, vector::<4>(&v["color"])?.map(|x| x as f32));
            }
            if let Some(w) = v["weights"].as_array() {
                let weights = w
                    .iter()
                    .map(|x| {
                        x.as_f64()
                            .filter(|x| x.is_finite() && x.abs() <= f32::MAX as f64)
                            .map(|x| x as f32)
                            .ok_or("invalid weight".to_string())
                    })
                    .collect::<R<Vec<_>>>()?;
                s.attrs.vertex_weight.insert(h, weights);
            }
            s.vertices.insert(n, h);
        }
        for e in array(v, "edges")? {
            fields(e, &["id", "vertices", "sharp", "seam", "crease"])?;
            if ["sharp", "seam"]
                .iter()
                .any(|k| e.get(*k).is_some_and(|x| !x.is_boolean()))
                || e.get("crease").is_some_and(|x| {
                    x.as_f64()
                        .is_none_or(|n| !n.is_finite() || n.abs() > f32::MAX as f64)
                })
            {
                return Err("invalid edge attributes".into());
            }
            let n = id(e)?;
            let vs = array(e, "vertices")?;
            if vs.len() != 2 {
                return Err("invalid edge".into());
            }
            let a = s.vertex(&vs[0])?;
            let b = s.vertex(&vs[1])?;
            if s.mesh.edge_between(a, b).is_some() {
                return Err("duplicate edge".into());
            }
            let h = s.mesh.add_edge(a, b).map_err(err)?;
            if let Some(x) = e["sharp"].as_bool() {
                s.attrs.edge_sharp.insert(h, x);
            }
            if let Some(x) = e["seam"].as_bool() {
                s.attrs.edge_seam.insert(h, x);
            }
            if let Some(x) = e["crease"].as_f64() {
                s.attrs.edge_crease.insert(h, x as f32);
            }
            s.edges.insert(n, h);
        }
        let mut face_rings = BTreeSet::new();
        for f in array(v, "faces")? {
            fields(
                f,
                &[
                    "id", "vertices", "material", "smooth", "tags", "source", "uv", "normals",
                    "colors",
                ],
            )?;
            if f.get("material")
                .is_some_and(|x| x.as_u64().is_none_or(|n| n > u32::MAX as u64))
                || f.get("smooth").is_some_and(|x| !x.is_boolean())
                || f.get("source").is_some_and(|x| !x.is_string())
                || ["tags", "uv", "normals", "colors"]
                    .iter()
                    .any(|k| f.get(*k).is_some_and(|x| !x.is_array()))
            {
                return Err("invalid face attributes".into());
            }
            let n = id(f)?;
            let vs = array(f, "vertices")?
                .iter()
                .map(|x| s.vertex(x))
                .collect::<R<Vec<_>>>()?;
            if vs.len() >= 3 {
                let min = vs.iter().enumerate().min_by_key(|(_, v)| *v).unwrap().0;
                let forward: Vec<_> = (0..vs.len()).map(|i| vs[(min + i) % vs.len()]).collect();
                let reverse: Vec<_> = (0..vs.len())
                    .map(|i| vs[(min + vs.len() - i) % vs.len()])
                    .collect();
                if !face_rings.insert(forward.min(reverse)) {
                    return Err("duplicate face".into());
                }
            }
            // Every face edge must already be recorded, otherwise the file is incomplete.
            for i in 0..vs.len() {
                if s.mesh.edge_between(vs[i], vs[(i + 1) % vs.len()]).is_none() {
                    return Err("face references missing edge".into());
                }
            }
            let h = s.mesh.add_face(&vs).map_err(err)?;
            if let Some(x) = f["material"].as_u64() {
                s.attrs
                    .face_material
                    .insert(h, u32::try_from(x).map_err(err)?);
            }
            if let Some(x) = f["smooth"].as_bool() {
                s.attrs.face_smooth.insert(h, x);
            }
            if let Some(x) = f["source"].as_str() {
                s.sources.insert(h, x.to_owned());
            }
            if let Some(tags) = f["tags"].as_array() {
                s.attrs.face_tags.insert(
                    h,
                    tags.iter()
                        .map(|x| {
                            x.as_str()
                                .map(str::to_owned)
                                .ok_or("invalid tag".to_string())
                        })
                        .collect::<R<_>>()?,
                );
            }
            let ls = s.mesh.face_loops(h);
            for (key, dim) in [("uv", 2), ("normals", 3), ("colors", 4)] {
                if let Some(values) = f[key].as_array() {
                    if values.len() != ls.len() {
                        return Err(format!("invalid {key} length"));
                    }
                    for (&l, x) in ls.iter().zip(values) {
                        match dim {
                            2 => {
                                s.attrs.loop_uv.insert(l, vector::<2>(x)?.map(|n| n as f32));
                            }
                            3 => {
                                s.attrs
                                    .loop_normal
                                    .insert(l, vector::<3>(x)?.map(|n| n as f32));
                            }
                            _ => {
                                s.attrs
                                    .loop_color
                                    .insert(l, vector::<4>(x)?.map(|n| n as f32));
                            }
                        }
                    }
                }
            }
            s.faces.insert(n, h);
        }
        s.mesh.validate().map_err(err)?;
        Ok(s)
    }
    fn vertex(&self, v: &Value) -> R<VertexId> {
        self.vertices
            .get(&num(v)?)
            .copied()
            .ok_or("unknown vertex".into())
    }
    fn edge(&self, v: &Value) -> R<EdgeId> {
        self.edges
            .get(&num(v)?)
            .copied()
            .ok_or("unknown edge".into())
    }
    fn face(&self, v: &Value) -> R<FaceId> {
        self.faces
            .get(&num(v)?)
            .copied()
            .ok_or("unknown face".into())
    }
    fn vs(&self, v: &Value) -> R<Vec<VertexId>> {
        v.as_array()
            .ok_or("invalid vertices")?
            .iter()
            .map(|v| self.vertex(v))
            .collect()
    }
    fn selection(&self, v: &Value) -> R<(Vec<VertexId>, Vec<EdgeId>, Vec<FaceId>)> {
        fields(v, &["vertices", "edges", "faces"])?;
        if ["vertices", "edges", "faces"]
            .iter()
            .any(|k| v.get(*k).is_some_and(|x| !x.is_array()))
        {
            return Err("invalid selection".into());
        }
        let empty = Vec::new();
        Ok((
            v["vertices"]
                .as_array()
                .unwrap_or(&empty)
                .iter()
                .map(|x| self.vertex(x))
                .collect::<R<_>>()?,
            v["edges"]
                .as_array()
                .unwrap_or(&empty)
                .iter()
                .map(|x| self.edge(x))
                .collect::<R<_>>()?,
            v["faces"]
                .as_array()
                .unwrap_or(&empty)
                .iter()
                .map(|x| self.face(x))
                .collect::<R<_>>()?,
        ))
    }
    fn sync(&mut self, remap: &EditRemap) -> R<(Value, Value)> {
        if self.mesh.vertices().len() > 3 * MAX_TRIANGLES
            || self.mesh.edges().len() > 3 * MAX_TRIANGLES
            || self.mesh.faces().len() > MAX_TRIANGLES
            || self.mesh.loops().len() - 2 * self.mesh.faces().len() > MAX_TRIANGLES
        {
            return Err("topology budget exceeded".into());
        }
        if self
            .mesh
            .vertices()
            .values()
            .any(|v| v.position.iter().any(|x| !x.is_finite() || x.abs() > 1e5))
        {
            return Err("position out of range".into());
        }
        let face_bytes: usize = self
            .attrs
            .face_tags
            .iter()
            .map(|(face, tags)| {
                let copies = remap.faces.get(face).map_or(1, Vec::len);
                tags.iter()
                    .map(|s| s.len().saturating_add(4))
                    .sum::<usize>()
                    .saturating_mul(copies)
            })
            .sum::<usize>()
            .saturating_add(
                self.sources
                    .iter()
                    .map(|(face, s)| {
                        s.len()
                            .saturating_add(16)
                            .saturating_mul(remap.faces.get(face).map_or(1, Vec::len))
                    })
                    .sum(),
            );
        if face_bytes > super::recipe::MAX_REQUEST_BYTES {
            return Err("editable attributes too large".into());
        }
        // A deformation can invalidate normals via changed_faces without
        // changing any handles. Keep the persistent IDs and attributes in
        // place after the same range and budget checks as structural edits.
        if remap.vertices.is_empty()
            && remap.edges.is_empty()
            && remap.faces.is_empty()
            && remap.loops.is_empty()
            && remap.interpolated.is_empty()
            && remap.interpolated_vertices.is_empty()
            && remap.added_vertices.is_empty()
            && remap.added_edges.is_empty()
            && remap.added_faces.is_empty()
            && self.vertices.len() == self.mesh.vertices().len()
            && self.edges.len() == self.mesh.edges().len()
            && self.faces.len() == self.mesh.faces().len()
        {
            return Ok((json!({}), json!({"vertices":[],"edges":[],"faces":[]})));
        }
        let oldv = self.vertices.clone();
        let olde = self.edges.clone();
        let oldf = self.faces.clone();
        self.attrs.remap(remap);
        let mut sources = BTreeMap::new();
        for (&old, source) in &self.sources {
            if let Some(targets) = remap.faces.get(&old) {
                for &target in targets {
                    sources.entry(target).or_insert_with(|| source.clone());
                }
            } else {
                sources.entry(old).or_insert_with(|| source.clone());
            }
        }
        self.sources = sources;
        self.vertices
            .retain(|_, h| self.mesh.vertices().contains_key(h));
        self.edges.retain(|_, h| self.mesh.edges().contains_key(h));
        self.faces.retain(|_, h| self.mesh.faces().contains_key(h));
        let existing: BTreeSet<_> = self.vertices.values().copied().collect();
        for &h in self.mesh.vertices().keys() {
            if !existing.contains(&h) {
                self.vertices.insert(self.next, h);
                self.next += 1;
            }
        }
        let existing: BTreeSet<_> = self.edges.values().copied().collect();
        for &h in self.mesh.edges().keys() {
            if !existing.contains(&h) {
                self.edges.insert(self.next, h);
                self.next += 1;
            }
        }
        let existing: BTreeSet<_> = self.faces.values().copied().collect();
        for &h in self.mesh.faces().keys() {
            if !existing.contains(&h) {
                self.faces.insert(self.next, h);
                self.next += 1;
            }
        }
        if self.next > 4_294_967_295 {
            return Err("ID budget exceeded".into());
        }
        fn ids<K: Copy + Ord>(
            old: &BTreeMap<u64, K>,
            new: &BTreeMap<u64, K>,
            remap: &BTreeMap<K, Vec<K>>,
            result: &mut serde_json::Map<String, Value>,
        ) {
            let reverse: BTreeMap<K, u64> = new.iter().map(|(&id, &h)| (h, id)).collect();
            for (&id, &handle) in old {
                if let Some(targets) = remap.get(&handle) {
                    result.insert(
                        id.to_string(),
                        json!(targets
                            .iter()
                            .filter_map(|h| reverse.get(h).copied())
                            .collect::<Vec<_>>()),
                    );
                }
            }
        }
        let mut mapped = serde_json::Map::new();
        ids(&oldv, &self.vertices, &remap.vertices, &mut mapped);
        ids(&olde, &self.edges, &remap.edges, &mut mapped);
        ids(&oldf, &self.faces, &remap.faces, &mut mapped);
        let selected = json!({"vertices":self.vertices.iter().filter_map(|(&id,h)|if remap.added_vertices.contains(h){Some(id)}else{None}).collect::<Vec<_>>(),"edges":self.edges.iter().filter_map(|(&id,h)|if remap.added_edges.contains(h){Some(id)}else{None}).collect::<Vec<_>>(),"faces":self.faces.iter().filter_map(|(&id,h)|if remap.added_faces.contains(h){Some(id)}else{None}).collect::<Vec<_>>()});
        Ok((Value::Object(mapped), selected))
    }
    fn record(&self, generation: u64) -> R<Value> {
        let revv: BTreeMap<_, _> = self.vertices.iter().map(|(&id, &h)| (h, id)).collect();
        self.record_with_ids(generation, &revv)
    }
    fn record_with_ids(&self, generation: u64, revv: &BTreeMap<VertexId, u64>) -> R<Value> {
        let mut vertices = Vec::with_capacity(self.vertices.len());
        for (&id, &h) in &self.vertices {
            let mut v = json!({"id":id,"position":self.mesh.vertices()[&h].position});
            if let Some(x) = self.attrs.vertex_color.get(&h) {
                v["color"] = json!(x)
            }
            if let Some(x) = self.attrs.vertex_weight.get(&h) {
                v["weights"] = json!(x)
            }
            vertices.push(v);
        }
        let mut edges = Vec::with_capacity(self.edges.len());
        for (&id, &h) in &self.edges {
            let e = &self.mesh.edges()[&h];
            let mut v = json!({"id":id,"vertices":e.vertices.map(|h|revv[&h])});
            if let Some(x) = self.attrs.edge_sharp.get(&h) {
                v["sharp"] = json!(x)
            }
            if let Some(x) = self.attrs.edge_seam.get(&h) {
                v["seam"] = json!(x)
            }
            if let Some(x) = self.attrs.edge_crease.get(&h) {
                v["crease"] = json!(x)
            }
            edges.push(v);
        }
        let mut faces = Vec::with_capacity(self.faces.len());
        for (&id, &h) in &self.faces {
            let ls = self.mesh.face_loops(h);
            let mut v = json!({"id":id,"vertices":self.mesh.face_vertices(h).iter().map(|h|revv[h]).collect::<Vec<_>>()});
            if let Some(x) = self.attrs.face_material.get(&h) {
                v["material"] = json!(x)
            }
            if let Some(x) = self.attrs.face_smooth.get(&h) {
                v["smooth"] = json!(x)
            }
            if let Some(x) = self.attrs.face_tags.get(&h) {
                v["tags"] = json!(x)
            }
            if let Some(x) = self.sources.get(&h) {
                v["source"] = json!(x)
            }
            if ls.iter().all(|l| self.attrs.loop_uv.contains_key(l)) {
                v["uv"] = json!(ls.iter().map(|l| self.attrs.loop_uv[l]).collect::<Vec<_>>())
            }
            if ls.iter().all(|l| self.attrs.loop_normal.contains_key(l)) {
                v["normals"] = json!(ls
                    .iter()
                    .map(|l| self.attrs.loop_normal[l])
                    .collect::<Vec<_>>())
            }
            if ls.iter().all(|l| self.attrs.loop_color.contains_key(l)) {
                v["colors"] = json!(ls
                    .iter()
                    .map(|l| self.attrs.loop_color[l])
                    .collect::<Vec<_>>())
            }
            faces.push(v);
        }
        // json! serializes interpolated Values recursively. Move the finished
        // arrays into the record instead of duplicating every element.
        let mut record = json!({"version":1,"generation":generation,"nextId":self.next});
        record["vertices"] = Value::Array(vertices);
        record["edges"] = Value::Array(edges);
        record["faces"] = Value::Array(faces);
        Ok(record)
    }
    fn result(self, generation: u64, selection: Value, remap: Value) -> R<Evaluation> {
        let reve: BTreeMap<_, _> = self.edges.iter().map(|(&id, &h)| (h, id)).collect();
        let d = self.mesh.diagnostics();
        let revv: BTreeMap<_, _> = self.vertices.iter().map(|(&id, &h)| (h, id)).collect();
        let mut candidates = Vec::new();
        let mut tris = Vec::new();
        for (&id, &h) in &self.faces {
            let vs = self.mesh.face_vertices(h);
            for t in self.mesh.triangulate(h).map_err(err)? {
                candidates.push(crate::intersections::Triangle::new(
                    id,
                    t.map(|v| revv[&v]),
                    t.map(|v| glam::DVec3::from_array(self.mesh.vertices()[&v].position)),
                ));
                let [a, b, c] = t.map(|v| vs.iter().position(|item| *item == v).unwrap() as u64);
                tris.push([id, a, b, c]);
            }
        }
        let (pairs, incomplete) = crate::intersections::scan(candidates, false);
        let diagnostics = json!({"solid":pairs.is_empty() && !incomplete && d == modeling_core::editable::Diagnostics::default() && self.mesh.solid_soup().is_ok(),
                "intersections":pairs,"incomplete":incomplete,
                "inconsistent":d.inconsistent_edges.iter().map(|h|reve[h]).collect::<Vec<_>>(),
                "nonManifoldVertices":d.non_manifold_vertices.iter().map(|h|revv[h]).collect::<Vec<_>>(),"boundary":d.boundary_edges.iter().map(|h|reve[h]).collect::<Vec<_>>(),"nonManifold":d.non_manifold_edges.iter().map(|h|reve[h]).collect::<Vec<_>>()});
        Ok(Evaluation {
            state: self,
            generation,
            diagnostics,
            selection,
            remap,
            revv,
            triangles: tris,
        })
    }
}

pub(crate) fn evaluate(input: &[u8]) -> R<Vec<u8>> {
    if input.len() > super::recipe::MAX_REQUEST_BYTES {
        return Err("editable request too large".into());
    }
    let request: Value = serde_json::from_slice(input).map_err(err)?;
    let output = serde_json::to_vec(&apply(request)?).map_err(err)?;
    if output.len() > super::recipe::MAX_RESPONSE_BYTES {
        return Err("editable result too large".into());
    }
    Ok(output)
}

struct Snapshot {
    bytes: Vec<u8>,
    cost: usize,
    generation: u64,
    state: State,
}

thread_local! {
    static BASE: std::cell::RefCell<Option<Snapshot>> = const { std::cell::RefCell::new(None) };
}

pub(super) fn evaluate_binary(input: &[u8]) -> R<Vec<u8>> {
    BASE.with_borrow_mut(|base| {
        let previous = base.as_ref().map(|s| (s.bytes.as_slice(), s.cost));
        let (request, frame) = crate::binary::decode_edit(input, previous)?;
        let (state, generation) = if frame.is_some_and(|f| f.reused) {
            let snapshot = base.as_ref().unwrap();
            fields(&request, &["mesh", "commands", "expectedGeneration"])?;
            check_generation(&request, snapshot.generation)?;
            (snapshot.state.clone(), snapshot.generation)
        } else {
            // One bounded, immutable input per instance. Drop the old state
            // before building another. Never checkpoint partially applied edits.
            let candidate = frame
                .filter(|f| f.bytes.len() <= 1024 * 1024 && f.cost <= 300_000)
                .map(|f| (f.bytes.to_vec(), f.cost));
            *base = None;
            let (state, generation) = load(&request)?;
            if let Some((bytes, cost)) = candidate {
                *base = Some(Snapshot {
                    bytes,
                    cost,
                    generation,
                    state: state.clone(),
                });
            }
            (state, generation)
        };
        execute(request, state, generation)?.binary()
    })
}

fn check_generation(request: &Value, generation: u64) -> R<()> {
    if request["expectedGeneration"].as_u64() != Some(generation) {
        return Err("stale generation".into());
    }
    Ok(())
}

fn load(request: &Value) -> R<(State, u64)> {
    fields(request, &["mesh", "commands", "expectedGeneration"])?;
    let generation = request["mesh"]["generation"]
        .as_u64()
        .filter(|n| *n <= 9_007_199_254_740_990)
        .ok_or("invalid generation")?;
    check_generation(request, generation)?;
    Ok((State::load(&request["mesh"])?, generation))
}

pub(super) fn apply(request: Value) -> R<Value> {
    let (state, generation) = load(&request)?;
    execute(request, state, generation)?.json()
}

fn execute(mut request: Value, mut state: State, generation: u64) -> R<Evaluation> {
    // State owns every attribute and ID. Release the transport tree before
    // command expansion, triangulation and result allocation.
    request["mesh"] = Value::Null;
    let commands = array(&request, "commands")?;
    if commands.len() > 1024 {
        return Err("too many commands".into());
    }
    // Keep the persistent-ID and attribute remap of each dissolve step.
    // The whole request still returns a single generation or no result.
    let mut expanded = Vec::new();
    for (index, c) in commands.iter().enumerate() {
        if c["op"] == "dissolve" {
            let ids = array(c, "edges")?;
            if ids.is_empty() || ids.len() + expanded.len() > 1024 {
                return Err("invalid dissolve count".into());
            }
            for id in ids {
                expanded.push((index, c, Some(id)))
            }
        } else {
            expanded.push((index, c, None))
        }
    }
    if expanded.len() > 1024 {
        return Err("too many commands".into());
    }
    let mut selection = json!({});
    let mut mapping = json!({});
    let mut changed = false;
    let mut dissolved = BTreeSet::new();
    let mut previous_index = None;
    for (index, c, dissolve) in expanded {
        if previous_index != Some(index) {
            dissolved.clear()
        }
        previous_index = Some(index);
        let op = c["op"]
            .as_str()
            .ok_or_else(|| format!("command {index}: invalid operation"))?;
        if matches!(op, "mirror" | "linearArray" | "radialArray") {
            state = pattern::apply(&state, c, op).map_err(|e| format!("command {index}: {e}"))?;
            changed = true;
            continue;
        }
        let result: R<Option<EditRemap>> = (|| {
            let m = match op {
                "inspect" | "validate" => return Ok(None),
                "createVertex" => {
                    let p = vector::<3>(&c["position"])?;
                    if p.iter().any(|x| x.abs() > 1e5) {
                        return Err("position out of range".into());
                    }
                    let v = state.mesh.add_vertex(p).map_err(err)?;
                    let mut r = EditRemap::default();
                    r.added_vertices.push(v);
                    r
                }
                "connect" => {
                    let vs = state.vs(&c["vertices"])?;
                    if vs.len() != 2 {
                        return Err("connect requires two vertices".into());
                    }
                    state.mesh.connect(vs[0], vs[1]).map_err(err)?
                }
                "fill" => {
                    if c.get("vertices").is_some() {
                        let vs = state.vs(&c["vertices"])?;
                        state.mesh.fill(&vs).map_err(err)?
                    } else {
                        let es = array(c, "edges")?
                            .iter()
                            .map(|x| state.edge(x))
                            .collect::<R<Vec<_>>>()?;
                        state.mesh.fill_edges(&es).map_err(err)?
                    }
                }
                "bridge" | "gridFill" | "bevel" => {
                    let es = array(c, "edges")?
                        .iter()
                        .map(|x| state.edge(x))
                        .collect::<R<Vec<_>>>()?;
                    match op {
                        "bridge" => {
                            fields(c, &["op", "edges", "cuts", "twist"])?;
                            let cuts = c.get("cuts").map_or(Ok(0), |v| {
                                v.as_u64()
                                    .and_then(|n| usize::try_from(n).ok())
                                    .ok_or("invalid bridge cuts")
                            })?;
                            state
                                .mesh
                                .bridge_loops(&es, cuts, signed_option(c, "twist")?)
                        }
                        "gridFill" => {
                            fields(c, &["op", "edges", "span", "offset"])?;
                            let span = c
                                .get("span")
                                .map(|v| {
                                    v.as_u64()
                                        .and_then(|n| usize::try_from(n).ok())
                                        .ok_or("invalid grid span")
                                })
                                .transpose()?;
                            state
                                .mesh
                                .grid_fill_with(&es, span, signed_option(c, "offset")?)
                        }
                        _ => {
                            fields(c, &["op", "edges", "amount", "segments", "profile"])?;
                            let segments = c.get("segments").map_or(Ok(1), |v| {
                                v.as_u64()
                                    .and_then(|n| usize::try_from(n).ok())
                                    .ok_or("invalid bevel segments")
                            })?;
                            let profile = c
                                .get("profile")
                                .map_or(Ok(0.5), |v| v.as_f64().ok_or("invalid bevel profile"))?;
                            state.mesh.bevel_profile(
                                &es,
                                c["amount"].as_f64().ok_or("invalid bevel amount")?,
                                segments,
                                profile,
                            )
                        }
                    }
                    .map_err(err)?
                }
                "dissolve" => {
                    let e = state.edge(dissolve.ok_or("missing edge")?)?;
                    let mut r = state.mesh.dissolve_edge(e).map_err(err)?;
                    for (&old, targets) in &r.faces {
                        for new in targets {
                            if state.attrs.face_material.get(&old)
                                != state.attrs.face_material.get(new)
                                || state.attrs.face_tags.get(&old) != state.attrs.face_tags.get(new)
                                || state.attrs.face_smooth.get(&old)
                                    != state.attrs.face_smooth.get(new)
                            {
                                return Err("conflicting face attributes".into());
                            }
                        }
                        dissolved.remove(&old);
                    }
                    dissolved.extend(r.changed_faces.iter().copied());
                    r.added_faces.extend(dissolved.iter().copied());
                    r
                }
                "extrude" if c.get("faces").is_some() => {
                    let faces = array(c, "faces")?
                        .iter()
                        .map(|x| state.face(x))
                        .collect::<R<Vec<_>>>()?;
                    let extrusion = match c["mode"].as_str() {
                        Some("region") => {
                            fields(c, &["op", "faces", "mode", "delta"])?;
                            Extrusion::Region(vector(&c["delta"])?)
                        }
                        Some(mode @ ("individual" | "normal")) => {
                            fields(c, &["op", "faces", "mode", "distance"])?;
                            let d = c["distance"].as_f64().ok_or("invalid extrusion distance")?;
                            if mode == "individual" {
                                Extrusion::Individual(d)
                            } else {
                                Extrusion::Normal(d)
                            }
                        }
                        _ => return Err("invalid extrusion mode".into()),
                    };
                    state.mesh.extrude_faces(&faces, extrusion).map_err(err)?
                }
                "extrude" => {
                    fields(c, &["op", "face", "delta"])?;
                    let f = state.face(&c["face"])?;
                    state.mesh.extrude(f, vector(&c["delta"])?).map_err(err)?
                }
                "delete" => {
                    let (v, e, f) = state.selection(&c["selection"])?;
                    let mode = match c["mode"].as_str() {
                        Some("vertices") => DeleteMode::Vertices,
                        Some("edges") => DeleteMode::Edges,
                        Some("faces") => DeleteMode::Faces,
                        Some("onlyFaces") => DeleteMode::OnlyFaces,
                        Some("onlyEdgesAndFaces") => DeleteMode::OnlyEdgesAndFaces,
                        Some("loose") => DeleteMode::Loose,
                        _ => return Err("invalid delete mode".into()),
                    };
                    state.mesh.delete(mode, &v, &e, &f).map_err(err)?
                }
                "duplicate" => {
                    let (v, e, f) = state.selection(&c["selection"])?;
                    let r = state.mesh.duplicate(&v, &e, &f).map_err(err)?;
                    if let Some(matrix) = c.get("matrix") {
                        state
                            .mesh
                            .transform(&r.added_vertices, &[], &[], vector(matrix)?)
                            .map_err(err)?;
                    }
                    r
                }
                "merge" => {
                    let vs = state.vs(&c["vertices"])?;
                    if c.get("distance").is_some_and(|v| v.as_f64().is_none()) {
                        return Err("invalid merge distance".into());
                    }
                    if let Some(d) = c["distance"].as_f64() {
                        state.mesh.merge_by_distance(&vs, d).map_err(err)?
                    } else {
                        let (&first, rest) = vs.split_first().ok_or("merge requires vertices")?;
                        state.mesh.weld(first, rest).map_err(err)?
                    }
                }
                "transform" | "slide" => {
                    let (v, e, f) = state.selection(&c["selection"])?;
                    let (r, reset_normals) = if op == "slide" {
                        fields(c, &["op", "selection", "factor"])?;
                        if !f.is_empty() {
                            return Err("slide requires vertices or edges".into());
                        }
                        let factor = c["factor"].as_f64().ok_or("invalid slide factor")?;
                        (state.mesh.slide(&v, &e, factor).map_err(err)?, true)
                    } else {
                        let matrix = vector(&c["matrix"])?;
                        if let Some(options) = c.get("proportional") {
                            (
                                state
                                    .mesh
                                    .transform_proportional(
                                        &v,
                                        &e,
                                        &f,
                                        matrix,
                                        proportional(options)?,
                                    )
                                    .map_err(err)?,
                                true,
                            )
                        } else {
                            (
                                state.mesh.transform(&v, &e, &f, matrix).map_err(err)?,
                                !translation_only(&matrix),
                            )
                        }
                    };
                    if reset_normals {
                        for face in &r.changed_faces {
                            for corner in state.mesh.face_loops(*face) {
                                state.attrs.loop_normal.remove(&corner);
                            }
                        }
                    }
                    r
                }
                _ => return Err("unknown operation".into()),
            };
            Ok(Some(m))
        })();
        if let Some(r) = result.map_err(|e| format!("command {index}: {e}"))? {
            if matches!(op, "merge" | "dissolve") {
                state.attrs.check_merge(&r).map_err(|_| {
                    format!("command {index}: conflicting vertex or edge attributes")
                })?;
            }
            let (m, s) = state
                .sync(&r)
                .map_err(|e| format!("command {index}: {e}"))?;
            // Side walls and fillets have different normals from their source faces.
            if matches!(op, "bevel" | "extrude") {
                for &f in &r.added_faces {
                    for l in state.mesh.face_loops(f) {
                        state.attrs.loop_normal.remove(&l);
                    }
                }
            }
            if op == "duplicate"
                && c.get("matrix").is_some()
                && !translation_only(&vector(&c["matrix"])?)
            {
                let added: BTreeSet<_> = r.added_vertices.iter().copied().collect();
                let loops: Vec<_> = state
                    .mesh
                    .loops()
                    .iter()
                    .filter_map(|(&id, l)| added.contains(&l.vertex).then_some(id))
                    .collect();
                for id in loops {
                    state.attrs.loop_normal.remove(&id);
                }
            }
            if let (Some(existing), Some(next)) = (mapping.as_object_mut(), m.as_object()) {
                for values in existing.values_mut() {
                    if let Some(ids) = values.as_array() {
                        let expanded: Vec<Value> = ids
                            .iter()
                            .flat_map(|id| {
                                next.get(&id.to_string())
                                    .and_then(Value::as_array)
                                    .cloned()
                                    .unwrap_or_else(|| vec![id.clone()])
                            })
                            .collect();
                        *values = Value::Array(expanded);
                    }
                }
                for (id, targets) in next {
                    existing
                        .entry(id.clone())
                        .or_insert_with(|| targets.clone());
                }
            }
            selection = s;
            changed = true;
        }
    }
    state.result(
        generation
            .checked_add(u64::from(changed))
            .ok_or("generation overflow")?,
        selection,
        mapping,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn triangle_record() -> Value {
        json!({"version":1,"generation":0,"nextId":8,"vertices":[{"id":1,"position":[0,0,0]},{"id":2,"position":[1,0,0]},{"id":3,"position":[0,1,0]}],"edges":[{"id":4,"vertices":[1,2]},{"id":5,"vertices":[2,3]},{"id":6,"vertices":[3,1]}],"faces":[{"id":7,"vertices":[1,2,3]}]})
    }

    #[test]
    fn typed_output_matches_value_encoding_for_plain_and_attributed_edits() {
        let mut mesh = triangle_record();
        let generation = 9_007_199_254_740_990_u64;
        mesh["generation"] = json!(generation);
        mesh["vertices"][0]["position"][0] = json!(-0.125);
        mesh["vertices"].as_array_mut().unwrap().reverse();
        mesh["edges"].as_array_mut().unwrap().reverse();
        mesh["nextId"] = json!(u32::MAX);
        mesh["faces"][0]["id"] = json!(u32::MAX - 1);
        let check = |mesh: &Value| {
            let request = json!({"mesh":mesh,"expectedGeneration":generation,"commands":[
                {"op":"transform","selection":{"vertices":[1]},"matrix":[1,0,0,0,0,1,0,0,0,0,1,0,-0.25,0,0,1]}
            ]});
            let frame = crate::binary::encode(&request).unwrap();
            let expected = crate::binary::encode(&apply(request).unwrap()).unwrap();
            for _ in 0..2 {
                assert_eq!(evaluate_binary(&frame).unwrap(), expected);
            }
        };
        check(&mesh);
        mesh["faces"][0]["source"] = json!("边界");
        check(&mesh);
        mesh["edges"][0]["seam"] = json!(false);
        mesh["vertices"][0]["weights"] = json!([0.15, 0.85]);
        check(&mesh);
    }

    #[test]
    fn binary_snapshot_reuses_only_the_validated_input() {
        let edit = |request: &Value| {
            let frame = crate::binary::encode(request)?;
            evaluate_binary(&frame)
        };
        let mut request = json!({"mesh":triangle_record(),"commands":[],"expectedGeneration":0});
        let original = edit(&request).unwrap();
        BASE.with_borrow(|base| {
            let snapshot = base.as_ref().unwrap();
            let bytes = crate::binary::encode(&request).unwrap();
            let (_, frame) =
                crate::binary::decode_edit(&bytes, Some((&snapshot.bytes, snapshot.cost))).unwrap();
            assert!(frame.unwrap().reused);
            assert!(
                crate::binary::decode_edit(&bytes, Some((&snapshot.bytes, usize::MAX))).is_err()
            );
        });
        request["commands"] = json!([{"op":"createVertex","position":[0,0,1]}]);
        assert_eq!(
            edit(&request).unwrap(),
            crate::binary::encode(&apply(request.clone()).unwrap()).unwrap()
        );
        request["commands"]
            .as_array_mut()
            .unwrap()
            .push(json!({"op":"invalid"}));
        assert!(edit(&request).is_err());
        request["commands"] = json!([]);
        request["expectedGeneration"] = json!(1);
        assert_eq!(edit(&request).unwrap_err(), "stale generation");
        request["expectedGeneration"] = json!(0);
        assert_eq!(edit(&request).unwrap(), original);

        request["mesh"]["vertices"][0]["position"][2] = json!(1);
        let changed = edit(&request).unwrap();
        assert_ne!(changed, original);
        assert_eq!(
            changed,
            crate::binary::encode(&apply(request.clone()).unwrap()).unwrap()
        );
        request["mesh"]["edges"][0]["id"] = json!(1);
        assert!(edit(&request).is_err());
    }

    #[test]
    fn bridge_with_cuts_reopens_and_failed_batches_return_no_result() {
        let mut mesh = triangle_record();
        mesh["faces"] = json!([]);
        mesh["nextId"] = json!(15);
        for (i, position) in [[0., 0., 2.], [1., 0., 2.], [1., 1., 2.], [0., 1., 2.]]
            .iter()
            .enumerate()
        {
            mesh["vertices"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id":7+i,"position":position}));
            mesh["edges"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id":11+i,"vertices":[7+i,7+(i+1)%4]}));
        }
        let bridge = json!({"op":"bridge","edges":[4,5,6,11,12,13,14],"cuts":1,"twist":0});
        let apply = |commands: Value| {
            evaluate(
                json!({"mesh":mesh,"commands":commands,"expectedGeneration":0})
                    .to_string()
                    .as_bytes(),
            )
        };
        let failure =
            apply(json!([bridge,{"op":"gridFill","edges":[11,12,13,14],"span":2}])).unwrap_err();
        assert!(failure.contains("command 1"), "{failure}");
        let result: Value = serde_json::from_slice(&apply(json!([bridge])).unwrap()).unwrap();
        assert_eq!(result["mesh"]["generation"], 1);
        assert_eq!(result["selection"]["vertices"].as_array().unwrap().len(), 4);
        assert_eq!(result["selection"]["faces"].as_array().unwrap().len(), 8);
        let reopened = State::load(&result["mesh"]).unwrap();
        reopened.mesh.validate_geometry().unwrap();
        for invalid in [
            json!({"cuts":-1}),
            json!({"twist":0.2}),
            json!({"offset":1}),
        ] {
            let mut command = bridge.clone();
            command
                .as_object_mut()
                .unwrap()
                .extend(invalid.as_object().unwrap().clone());
            assert!(apply(json!([command])).is_err());
        }
    }
    #[test]
    fn malformed_archive_is_rejected() {
        let base = triangle_record();
        let mut cases = Vec::new();
        let mut x = base.clone();
        x["version"] = json!(2);
        cases.push(x);
        let mut x = base.clone();
        x["extra"] = json!(1);
        cases.push(x);
        let mut x = base.clone();
        x["vertices"][0]["color"] = json!([1, 2]);
        cases.push(x);
        let mut x = base.clone();
        x["vertices"][0]["weights"] = json!(["bad"]);
        cases.push(x);
        let mut x = base.clone();
        x["edges"][0]["crease"] = json!(1e100);
        cases.push(x);
        let mut x = base.clone();
        x["faces"][0]["uv"] = json!([[0, 0]]);
        cases.push(x);
        let mut x = base.clone();
        x["faces"][0]["material"] = json!(4294967296u64);
        cases.push(x);
        let mut x = base.clone();
        x["faces"][0]["surprise"] = json!(true);
        cases.push(x);
        let mut x = base.clone();
        x["nextId"] = json!(9);
        x["edges"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":8,"vertices":[2,1]}));
        cases.push(x);
        let mut x = base.clone();
        x["nextId"] = json!(9);
        x["faces"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":8,"vertices":[2,1,3]}));
        cases.push(x);
        for record in cases {
            assert!(State::load(&record).is_err(), "accepted {record}");
        }
        let request = json!({"mesh":base,"expectedGeneration":0,"commands":[{"op":"duplicate","selection":{"vertices":42}}]});
        assert!(evaluate(&serde_json::to_vec(&request).unwrap())
            .unwrap_err()
            .contains("selection"));
    }
    #[test]
    fn coincident_pattern_surface_is_not_a_solid() {
        let request = json!({"mesh":triangle_record(),"expectedGeneration":0,"commands":[{"op":"extrude","face":7,"delta":[0,0,1]},{"op":"mirror","axis":"X","offset":0,"keep":true}]});
        let result: Value =
            serde_json::from_slice(&evaluate(&serde_json::to_vec(&request).unwrap()).unwrap())
                .unwrap();
        assert_eq!(result["diagnostics"]["solid"], false);
    }

    #[test]
    fn proportional_then_slide_reopens_the_same_polygon_and_attributes() {
        let mut mesh = triangle_record();
        mesh["faces"][0]["normals"] = json!([[0., 0., 1.], [0., 0., 1.], [0., 0., 1.]]);
        mesh["faces"][0]["uv"] = json!([[0., 0.], [1., 0.], [0., 1.]]);
        let run = |record: &Value, command: Value| -> Value {
            let request = json!({"mesh":record,"expectedGeneration":record["generation"],"commands":[command]});
            serde_json::from_slice(&evaluate(&serde_json::to_vec(&request).unwrap()).unwrap())
                .unwrap()
        };
        let first = run(
            &mesh,
            json!({
                "op":"transform","selection":{"vertices":[1]},
                "matrix":[1,0,0,0,0,1,0,0,0,0,1,0,0,0,2,1],
                "proportional":{"radius":2, "connected":true}
            }),
        );
        assert_eq!(
            first["mesh"]["vertices"][0]["position"],
            json!([0., 0., 2.])
        );
        assert_eq!(
            first["mesh"]["vertices"][1]["position"],
            json!([1., 0., 1.])
        );
        assert!(first["mesh"]["faces"][0].get("normals").is_none());
        let next = run(
            &first["mesh"],
            json!({"op":"slide","selection":{"edges":[4]},"factor":0.5}),
        );
        assert_eq!(next["mesh"]["generation"], 2);
        assert_eq!(next["mesh"]["nextId"], 8);
        assert_eq!(
            next["mesh"]["vertices"][0]["position"],
            json!([0., 0.5, 1.5])
        );
        assert_eq!(
            next["mesh"]["vertices"][1]["position"],
            json!([0.5, 0.5, 1.])
        );
        assert_eq!(next["mesh"]["edges"], mesh["edges"]);
        assert_eq!(next["mesh"]["faces"], first["mesh"]["faces"]);
        assert_eq!(next["mesh"]["faces"][0]["uv"], mesh["faces"][0]["uv"]);
        assert_eq!(next["remap"], json!({}));
    }

    #[test]
    fn malformed_deformations_report_the_failing_command() {
        let mesh = triangle_record();
        let reject = |command: Value| {
            let request =
                json!({"mesh":mesh,"expectedGeneration":0,"commands":[{"op":"inspect"},command]});
            let error = evaluate(&serde_json::to_vec(&request).unwrap()).unwrap_err();
            assert!(error.starts_with("command 1:"), "{error}");
        };
        for options in [
            json!({}),
            json!({"radius":0}),
            json!({"radius":1,"falloff":"cubic"}),
            json!({"radius":1,"connected":0}),
            json!({"radius":1,"extra":true}),
        ] {
            reject(json!({"op":"transform","selection":{"vertices":[1]},
                "matrix":[1,0,0,0,0,1,0,0,0,0,1,0,0,0,2,1], "proportional":options}));
        }
        for selection in [
            json!({"faces":[7]}),
            json!({"vertices":[99]}),
            json!({"vertices":[1],"edges":[4]}),
        ] {
            reject(json!({"op":"slide","selection":selection,"factor":0.25}));
        }
        reject(json!({"op":"slide","selection":{"edges":[4]},"factor":1}));
    }

    #[test]
    fn duplicate_with_matrix_is_one_atomic_command() {
        let mut mesh = triangle_record();
        mesh["faces"][0]["normals"] = json!([[0., 0., 1.], [0., 0., 1.], [0., 0., 1.]]);
        let request = json!({"mesh":mesh,"expectedGeneration":0,"commands":[{"op":"duplicate","selection":{"faces":[7]},"matrix":[1,0,0,0,0,1,0,0,0,0,1,0,3,0,0,1]}]});
        let result: Value =
            serde_json::from_slice(&evaluate(&serde_json::to_vec(&request).unwrap()).unwrap())
                .unwrap();
        assert_eq!(result["mesh"]["generation"], 1);
        assert_eq!(result["mesh"]["vertices"].as_array().unwrap().len(), 6);
        assert_eq!(
            result["mesh"]["vertices"][3]["position"],
            json!([3., 0., 0.])
        );
        assert_eq!(
            result["mesh"]["faces"][1]["normals"],
            json!([[0., 0., 1.], [0., 0., 1.], [0., 0., 1.]])
        );
        let mut invalid = request;
        invalid["commands"][0]["matrix"] = json!([1, 2]);
        assert!(evaluate(&serde_json::to_vec(&invalid).unwrap()).is_err());
    }

    #[test]
    fn create_extrude_reopen_and_delete_top() {
        let request = json!({"mesh":{"version":1,"generation":0,"nextId":1,"vertices":[],"edges":[],"faces":[]},"expectedGeneration":0,"commands":[
            {"op":"createVertex","position":[0,0,0]}, {"op":"createVertex","position":[2,0,0]}, {"op":"createVertex","position":[2,1,0]}, {"op":"createVertex","position":[0,1,0]},
            {"op":"connect","vertices":[1,2]}, {"op":"connect","vertices":[2,3]}, {"op":"connect","vertices":[3,4]}, {"op":"connect","vertices":[4,1]},
            {"op":"fill","vertices":[1,2,3,4]}, {"op":"extrude","face":9,"delta":[0,0,0.2]}
        ]});
        let first: Value =
            serde_json::from_slice(&evaluate(&serde_json::to_vec(&request).unwrap()).unwrap())
                .unwrap();
        assert_eq!(first["diagnostics"]["solid"], true);
        assert_eq!(first["mesh"]["generation"], 1);
        let reopened = json!({"mesh":first["mesh"],"expectedGeneration":1,"commands":[{"op":"delete","mode":"onlyFaces","selection":{"faces":[9]}}]});
        let second: Value =
            serde_json::from_slice(&evaluate(&serde_json::to_vec(&reopened).unwrap()).unwrap())
                .unwrap();
        assert_eq!(second["mesh"]["vertices"].as_array().unwrap().len(), 8);
        assert_eq!(second["mesh"]["edges"].as_array().unwrap().len(), 12);
        assert_eq!(second["mesh"]["faces"].as_array().unwrap().len(), 5);
        assert_eq!(second["diagnostics"]["solid"], false);
    }
    #[test]
    fn region_then_chain_reopens_with_corner_data_and_surface_sources() {
        let mut input = triangle_record();
        let face = &mut input["faces"][0];
        face["material"] = json!(7);
        face["tags"] = json!(["cabinet"]);
        face["source"] = json!("panel");
        face["uv"] = json!([[0, 0], [1, 0], [0, 1]]);
        face["colors"] = json!([[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]]);
        input["edges"][0]["sharp"] = json!(true);
        let edit = |mesh: &Value, commands: Value| {
            let request =
                json!({"mesh":mesh,"expectedGeneration":mesh["generation"],"commands":commands});
            evaluate(&serde_json::to_vec(&request).unwrap())
                .map(|bytes| serde_json::from_slice::<Value>(&bytes).unwrap())
        };
        let region = json!({"op":"extrude","mode":"region","faces":[7],"delta":[0,0,1]});
        let bevel = json!({"op":"bevel","edges":[4,5],"amount":0.1,"segments":3,"profile":0.5});
        let result = edit(&input, json!([region, bevel])).unwrap();
        assert_eq!(result["mesh"]["generation"], 1);
        assert_eq!(result["diagnostics"]["solid"], true);
        assert_eq!(result["selection"]["faces"].as_array().unwrap().len(), 6);
        for f in result["mesh"]["faces"].as_array().unwrap() {
            assert_eq!(f["source"], "panel");
            assert_eq!(f["material"], 7);
            assert_eq!(f["tags"], json!(["cabinet"]));
            for key in ["uv", "colors"] {
                assert_eq!(
                    f[key].as_array().unwrap().len(),
                    f["vertices"].as_array().unwrap().len()
                );
            }
        }
        assert_eq!(
            result["mesh"]["edges"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|e| e["sharp"] == true)
                .count(),
            5
        );
        let opened = edit(&result["mesh"], json!([{"op":"inspect"}])).unwrap();
        assert_eq!(opened["mesh"], result["mesh"]);
        for invalid in [
            json!({"segments":0}),
            json!({"segments":1.5}),
            json!({"profile":1.5}),
            json!({"profile":null}),
        ] {
            let mut bad = bevel.clone();
            bad.as_object_mut()
                .unwrap()
                .extend(invalid.as_object().unwrap().clone());
            assert!(edit(&input, json!([region, bad]))
                .unwrap_err()
                .contains("command 1"));
        }
        for mode in ["individual", "normal"] {
            let command = json!({"op":"extrude","faces":[7],"mode":mode,"distance":0.2});
            assert_eq!(
                edit(&input, json!([command])).unwrap()["diagnostics"]["solid"],
                true
            );
        }
        assert!(edit(
            &input,
            json!([{"op":"extrude","mode":"normal","faces":[7],"distance":0.1,"delta":[0,0,1]}])
        )
        .is_err());
    }

    #[test]
    fn rejects_stale_and_duplicate_ids() {
        let mut r = json!({"mesh":{"version":1,"generation":1,"nextId":2,"vertices":[{"id":1,"position":[0,0,0]},{"id":1,"position":[0,0,0]}],"edges":[],"faces":[]},"expectedGeneration":0,"commands":[]});
        assert!(evaluate(&serde_json::to_vec(&r).unwrap())
            .unwrap_err()
            .contains("stale"));
        r["expectedGeneration"] = json!(1);
        assert!(evaluate(&serde_json::to_vec(&r).unwrap())
            .unwrap_err()
            .contains("duplicate"));
    }
}
