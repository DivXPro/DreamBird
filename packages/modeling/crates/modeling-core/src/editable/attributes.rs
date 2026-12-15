// SPDX-License-Identifier: Apache-2.0
//! Corner and face attributes kept independently from editable topology.
use super::{EdgeId, EditableMesh, FaceId, LoopId, MeshError, VertexId};
use crate::solid;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EditableAttributes {
    pub vertex_color: BTreeMap<VertexId, [f32; 4]>,
    pub vertex_weight: BTreeMap<VertexId, Vec<f32>>,
    pub edge_sharp: BTreeMap<EdgeId, bool>,
    pub edge_seam: BTreeMap<EdgeId, bool>,
    pub edge_crease: BTreeMap<EdgeId, f32>,
    pub face_smooth: BTreeMap<FaceId, bool>,
    pub face_tags: BTreeMap<FaceId, Vec<String>>,
    pub face_surface: BTreeMap<FaceId, String>,
    pub loop_uv: BTreeMap<LoopId, [f32; 2]>,
    pub loop_color: BTreeMap<LoopId, [f32; 4]>,
    pub loop_normal: BTreeMap<LoopId, [f32; 3]>,
    pub face_material: BTreeMap<FaceId, u32>,
    pub face_source: BTreeMap<FaceId, u32>,
}

/// Render projection plus provenance for each output triangle.
#[derive(Debug)]
pub struct RenderProjection {
    pub mesh: solid::Mesh,
    pub triangle_to_face: Vec<FaceId>,
    pub triangle_material: Vec<Option<u32>>,
    pub triangle_source: Vec<Option<u32>>,
}

impl EditableAttributes {
    /// Reject merges that would silently discard differing authored attributes.
    pub fn check_merge(&self, mapping: &super::ops::EditRemap) -> Result<(), MeshError> {
        fn check<K: Copy + Ord, V: PartialEq>(
            values: &BTreeMap<K, V>,
            map: &BTreeMap<K, Vec<K>>,
        ) -> Result<(), MeshError> {
            let mut seen = BTreeMap::new();
            for (&id, value) in values {
                let targets = map.get(&id).cloned().unwrap_or_else(|| vec![id]);
                for target in targets {
                    if let Some(previous) = seen.insert(target, value) {
                        if previous != value {
                            return Err(MeshError::InvalidInput);
                        }
                    }
                }
            }
            Ok(())
        }
        check(&self.vertex_color, &mapping.vertices)?;
        check(&self.vertex_weight, &mapping.vertices)?;
        check(&self.edge_sharp, &mapping.edges)?;
        check(&self.edge_seam, &mapping.edges)?;
        check(&self.edge_crease, &mapping.edges)?;
        Ok(())
    }

    /// Transfer attributes through a topology edit. Missing mappings mean identity;
    /// an empty mapping removes an attribute. Interpolated corners use the old values.
    pub fn remap(&mut self, mapping: &super::ops::EditRemap) {
        fn transfer<K: Copy + Ord, V: Clone>(
            old: &BTreeMap<K, V>,
            map: &BTreeMap<K, Vec<K>>,
        ) -> BTreeMap<K, V> {
            let mut out = BTreeMap::new();
            for (&key, value) in old {
                if let Some(ids) = map.get(&key) {
                    for &id in ids {
                        out.entry(id).or_insert_with(|| value.clone());
                    }
                } else {
                    out.entry(key).or_insert_with(|| value.clone());
                }
            }
            out
        }
        fn interpolate<const N: usize>(
            old: &BTreeMap<LoopId, [f32; N]>,
            out: &mut BTreeMap<LoopId, [f32; N]>,
            map: &BTreeMap<LoopId, (LoopId, LoopId, f64)>,
        ) {
            for (&id, &(a, b, t)) in map {
                if let (Some(a), Some(b)) = (old.get(&a), old.get(&b)) {
                    out.insert(
                        id,
                        std::array::from_fn(|i| (a[i] as f64 * (1. - t) + b[i] as f64 * t) as f32),
                    );
                }
            }
        }
        let mut uv = transfer(&self.loop_uv, &mapping.loops);
        let mut normal = transfer(&self.loop_normal, &mapping.loops);
        let mut color = transfer(&self.loop_color, &mapping.loops);
        interpolate(&self.loop_uv, &mut uv, &mapping.interpolated);
        interpolate(&self.loop_normal, &mut normal, &mapping.interpolated);
        interpolate(&self.loop_color, &mut color, &mapping.interpolated);
        self.loop_uv = uv;
        self.loop_normal = normal;
        self.loop_color = color;
        let mut vertex_color = transfer(&self.vertex_color, &mapping.vertices);
        let mut vertex_weight = transfer(&self.vertex_weight, &mapping.vertices);
        for (&id, &(a, b, t)) in &mapping.interpolated_vertices {
            if let (Some(a), Some(b)) = (self.vertex_color.get(&a), self.vertex_color.get(&b)) {
                vertex_color.insert(
                    id,
                    std::array::from_fn(|i| (a[i] as f64 * (1. - t) + b[i] as f64 * t) as f32),
                );
            }
            if let (Some(a), Some(b)) = (self.vertex_weight.get(&a), self.vertex_weight.get(&b)) {
                if a.len() == b.len() {
                    vertex_weight.insert(
                        id,
                        a.iter()
                            .zip(b)
                            .map(|(&x, &y)| (x as f64 * (1. - t) + y as f64 * t) as f32)
                            .collect(),
                    );
                }
            }
        }
        self.vertex_color = vertex_color;
        self.vertex_weight = vertex_weight;
        self.edge_sharp = transfer(&self.edge_sharp, &mapping.edges);
        self.edge_seam = transfer(&self.edge_seam, &mapping.edges);
        self.edge_crease = transfer(&self.edge_crease, &mapping.edges);
        self.face_smooth = transfer(&self.face_smooth, &mapping.faces);
        self.face_tags = transfer(&self.face_tags, &mapping.faces);
        for face in &mapping.changed_faces {
            self.face_surface.remove(face);
        }
        self.face_surface = transfer(&self.face_surface, &mapping.faces);
        self.face_material = transfer(&self.face_material, &mapping.faces);
        self.face_source = transfer(&self.face_source, &mapping.faces);
    }

    /// Import triangles, welding equal positions while retaining corner seams.
    pub fn from_solid(input: &solid::Mesh) -> Result<(EditableMesh, Self), MeshError> {
        if input.positions.len() != input.uv.len()
            || input.positions.len() != input.normals.len()
            || input.indices.len() != input.faces.len()
            || !input
                .positions
                .iter()
                .flatten()
                .chain(input.normals.iter().flatten())
                .chain(input.uv.iter().flatten())
                .all(|x| x.is_finite())
        {
            return Err(MeshError::InvalidInput);
        }
        let mut mesh = EditableMesh::default();
        let mut attrs = Self::default();
        let mut vertices = BTreeMap::new();
        let mut render_vertices = Vec::with_capacity(input.positions.len());
        for &p in &input.positions {
            let key = p.map(|v| if v == 0. { 0 } else { v.to_bits() });
            let id = if let Some(&id) = vertices.get(&key) {
                id
            } else {
                let id = mesh.add_vertex(p.map(f64::from))?;
                vertices.insert(key, id);
                id
            };
            render_vertices.push(id);
        }
        for (i, tri) in input.indices.iter().enumerate() {
            let mut ids = [VertexId(0); 3];
            for j in 0..3 {
                ids[j] = *render_vertices
                    .get(tri[j] as usize)
                    .ok_or(MeshError::InvalidInput)?;
            }
            let face = mesh.add_face(&ids)?;
            attrs.face_source.insert(face, input.faces[i]);
            for (j, l) in mesh.face_loops(face).into_iter().enumerate() {
                let index = tri[j] as usize;
                attrs.loop_uv.insert(l, input.uv[index]);
                attrs.loop_normal.insert(l, input.normals[index]);
            }
        }
        Ok((mesh, attrs))
    }

    /// Project each corner separately so UV and normal seams remain intact.
    pub fn project(&self, topology: &EditableMesh) -> Result<RenderProjection, MeshError> {
        topology.validate()?;
        let mut out = RenderProjection {
            mesh: solid::Mesh::default(),
            triangle_to_face: Vec::new(),
            triangle_material: Vec::new(),
            triangle_source: Vec::new(),
        };
        let mut corner_indices = BTreeMap::new();
        for (&face, _) in topology.faces() {
            let loops = topology.face_loops(face);
            let mut corners = BTreeMap::new();
            for l in loops {
                let v = topology.loops()[&l].vertex;
                let index =
                    u32::try_from(out.mesh.positions.len()).map_err(|_| MeshError::InvalidInput)?;
                let position = topology.vertices()[&v].position.map(|x| x as f32);
                if !position.iter().all(|x| x.is_finite()) {
                    return Err(MeshError::InvalidInput);
                }
                out.mesh.positions.push(position);
                out.mesh.uv.push(*self.loop_uv.get(&l).unwrap_or(&[0.; 2]));
                out.mesh
                    .normals
                    .push(*self.loop_normal.get(&l).unwrap_or(&[0.; 3]));
                corners.insert(v, index);
                corner_indices.entry(v).or_insert(index);
            }
            for tri in topology.triangulate(face)? {
                out.mesh.indices.push(tri.map(|v| corners[&v]));
                let source = self.face_source.get(&face).copied();
                out.mesh.faces.push(source.unwrap_or(face.0 as u32));
                out.triangle_to_face.push(face);
                out.triangle_source.push(source);
                out.triangle_material
                    .push(self.face_material.get(&face).copied());
            }
        }
        for edge in topology.edges().values() {
            if let (Some(&a), Some(&b)) = (
                corner_indices.get(&edge.vertices[0]),
                corner_indices.get(&edge.vertices[1]),
            ) {
                out.mesh.edges.push([a, b]);
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seam_and_source_survive_import_and_projection() {
        let input = solid::Mesh {
            positions: vec![
                [0., 0., 0.],
                [1., 0., 0.],
                [0., 1., 0.],
                [1., 0., 0.],
                [1., 1., 0.],
                [0., 1., 0.],
            ],
            normals: vec![[0., 0., 1.]; 6],
            uv: vec![[0., 0.], [1., 0.], [0., 1.], [2., 0.], [2., 1.], [1., 1.]],
            indices: vec![[0, 1, 2], [3, 4, 5]],
            faces: vec![7, 8],
            edges: vec![],
        };
        let (mesh, attrs) = EditableAttributes::from_solid(&input).unwrap();
        assert_eq!(mesh.vertices().len(), 4);
        let projected = attrs.project(&mesh).unwrap();
        assert_eq!(projected.mesh.uv, input.uv);
        assert_eq!(projected.mesh.faces, input.faces);
        assert_eq!(projected.triangle_source, vec![Some(7), Some(8)]);
    }

    #[test]
    fn split_interpolates_each_corner_and_vertex_attributes() {
        let mut mesh = EditableMesh::default();
        let a = mesh.add_vertex([0., 0., 0.]).unwrap();
        let b = mesh.add_vertex([2., 0., 0.]).unwrap();
        let c = mesh.add_vertex([0., 1., 0.]).unwrap();
        let f = mesh.add_face(&[a, b, c]).unwrap();
        let loops = mesh.face_loops(f);
        let mut attrs = EditableAttributes::default();
        attrs.loop_uv.insert(loops[0], [0., 0.]);
        attrs.loop_uv.insert(loops[1], [2., 0.]);
        attrs.vertex_color.insert(a, [0., 0., 0., 1.]);
        attrs.vertex_color.insert(b, [1., 0., 0., 1.]);
        let edge = mesh.edge_between(a, b).unwrap();
        let remap = mesh.split_edge(edge, 0.5).unwrap();
        attrs.remap(&remap);
        let corner = *remap.interpolated.keys().next().unwrap();
        assert_eq!(attrs.loop_uv[&corner], [1., 0.]);
        assert_eq!(
            attrs.vertex_color[&remap.added_vertices[0]],
            [0.5, 0., 0., 1.]
        );
    }

    #[test]
    fn ngon_projection_is_deterministic() {
        let mut mesh = EditableMesh::default();
        let vertices: Vec<_> = [
            [0., 0., 0.],
            [2., 0., 0.],
            [2., 2., 0.],
            [1., 1., 0.],
            [0., 2., 0.],
        ]
        .into_iter()
        .map(|p| mesh.add_vertex(p).unwrap())
        .collect();
        let face = mesh.add_face(&vertices).unwrap();
        let mut attrs = EditableAttributes::default();
        attrs.face_material.insert(face, 9);
        let a = attrs.project(&mesh).unwrap();
        let b = attrs.project(&mesh).unwrap();
        assert_eq!(a.mesh.indices, b.mesh.indices);
        assert_eq!(a.mesh.indices.len(), 3);
        assert_eq!(a.triangle_material, vec![Some(9); 3]);
    }
}
