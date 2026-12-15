// SPDX-License-Identifier: Apache-2.0
//! The polygon cage and the editable topology use the same Z-up coordinates.
//! Import by index, never by position. A face source indexes the input cage
//! (including tags, surface and lineage), not its potentially shared op_id.
use super::{Face, PolyMesh, Vec3};
use modeling_core::editable::{
    attributes::EditableAttributes, EditableMesh, FaceId, MeshError, VertexId,
};
use std::collections::BTreeMap;

struct Cage<'a> {
    source: &'a PolyMesh,
    topology: EditableMesh,
    attributes: EditableAttributes,
}

impl PolyMesh {
    fn to_editable(&self) -> Result<Cage<'_>, MeshError> {
        let mut topology = EditableMesh::default();
        let mut attributes = EditableAttributes::default();
        for p in &self.verts {
            topology.add_vertex(p.to_array())?;
        }
        for (i, face) in self.faces.iter().enumerate() {
            let ring: Vec<_> = face.verts.iter().copied().map(VertexId).collect();
            let id = topology.add_face(&ring)?;
            attributes.face_source.insert(id, i as u32);
            attributes.face_material.insert(id, face.mat_id);
            if (!face.uvs.is_empty() && face.uvs.len() != ring.len())
                || (!face.colors.is_empty() && face.colors.len() != ring.len())
            {
                return Err(MeshError::InvalidInput);
            }
            if !face.uvs.is_empty() || !face.colors.is_empty() {
                for (j, corner) in topology.face_loops(id).into_iter().enumerate() {
                    if let Some(&uv) = face.uvs.get(j) {
                        attributes.loop_uv.insert(corner, uv);
                    }
                    if let Some(&color) = face.colors.get(j) {
                        attributes.loop_color.insert(corner, color);
                    }
                }
            }
        }
        Ok(Cage {
            source: self,
            topology,
            attributes,
        })
    }

    pub(crate) fn extrude_polygon(
        &self,
        index: usize,
        delta: Vec3,
        op: u32,
    ) -> Result<Self, MeshError> {
        let mut cage = self.to_editable()?;
        let mapping = cage.topology.extrude(FaceId(index), delta.to_array())?;
        cage.attributes.remap(&mapping);
        let n = self.faces[index].verts.len();
        // Generated walls have their own lineage and default material. A
        // standalone profile also gains a bottom that retains its attributes.
        for wall in &mapping.added_faces[..n] {
            cage.attributes.face_source.remove(wall);
            cage.attributes.face_material.remove(wall);
        }
        let mut out = cage.into_poly()?;
        let cap = &mut out.faces[index];
        cap.op_id = op;
        cap.surface = None;
        cap.add_tag("cap");
        for wall in &mut out.faces[self.faces.len()..self.faces.len() + n] {
            wall.op_id = op;
            wall.add_tag("wall");
        }
        if let Some(bottom) = out.faces.get_mut(self.faces.len() + n) {
            bottom.surface = None;
            bottom.add_tag("bottom");
        }
        Ok(out)
    }
}

impl Cage<'_> {
    fn into_poly(self) -> Result<PolyMesh, MeshError> {
        let Self {
            source,
            topology,
            attributes,
        } = self;
        // A polygon-only projection cannot represent a loose edge. Never
        // silently drop it. Standalone vertices, including duplicates, survive.
        if topology.edges().values().any(|e| e.first_loop.is_none()) {
            return Err(MeshError::InvalidTopology);
        }
        let mut out = PolyMesh {
            verts: Vec::with_capacity(topology.vertices().len()),
            faces: Vec::with_capacity(topology.faces().len()),
            materials: source.materials.clone(),
            surfaces: source.surfaces.clone(),
            smooth_angle_deg: source.smooth_angle_deg,
            weighted_normals: source.weighted_normals,
            placement_count: source.placement_count,
            last_lineage: source.last_lineage,
        };
        let mut dense = BTreeMap::new();
        for (&id, v) in topology.vertices() {
            dense.insert(id, out.add_vert(Vec3::from_array(v.position)));
        }
        for &id in topology.faces().keys() {
            let mut face = Face::default();
            if let Some(&i) = attributes.face_source.get(&id) {
                let parent = source.faces.get(i as usize).ok_or(MeshError::InvalidFace)?;
                face.op_id = parent.op_id;
                face.lineage = parent.lineage;
                face.tags.clone_from(&parent.tags);
                face.surface = parent.surface;
            } else {
                face.lineage = out.alloc_lineage();
            }
            face.mat_id = attributes
                .face_material
                .get(&id)
                .copied()
                .unwrap_or_default();
            for corner in topology.face_loops(id) {
                face.verts.push(dense[&topology.loops()[&corner].vertex]);
                if let Some(&uv) = attributes.loop_uv.get(&corner) {
                    face.uvs.push(uv);
                }
                if let Some(&color) = attributes.loop_color.get(&corner) {
                    face.colors.push(color);
                }
            }
            if (!face.uvs.is_empty() && face.uvs.len() != face.verts.len())
                || (!face.colors.is_empty() && face.colors.len() != face.verts.len())
            {
                return Err(MeshError::InvalidInput);
            }
            out.faces.push(face);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::{make_box, Material, MeshInvariants};

    fn marked() -> PolyMesh {
        let mut mesh = make_box(2., 1., 1., 7);
        mesh.smooth_angle_deg = Some(42.);
        mesh.weighted_normals = true;
        mesh.placement_count = 2;
        mesh.add_material(Material::default());
        mesh.add_material(Material {
            name: "ink".into(),
            color: [0., 0., 0., 1.],
        });
        let f = &mut mesh.faces[1];
        f.mat_id = 1;
        f.add_tag("inked");
        f.uvs = vec![[0., 0.], [1., 0.], [1., 1.], [0., 1.]];
        f.colors = vec![[0.; 4], [1.; 4], [0.5; 4], [0.8; 4]];
        mesh.faces[2].uvs = vec![[2.; 2]; 4];
        mesh
    }

    #[test]
    fn round_trip_preserves_channels_identical_positions_and_lineage_counter() {
        let mut m = marked();
        m.add_vert(m.verts[0]);
        m.alloc_lineage();
        let mut copy = m.to_editable().unwrap().into_poly().unwrap();
        assert_eq!(copy, m);
        assert_eq!(copy.alloc_lineage(), m.alloc_lineage());
        let mut invalid = marked();
        invalid.faces[1].colors.pop();
        assert!(invalid.to_editable().is_err());
    }

    #[test]
    fn split_edge_interpolates_each_side_of_a_seam_independently() {
        let m = marked();
        let mut cage = m.to_editable().unwrap();
        let edge = cage
            .topology
            .edge_between(VertexId(4), VertexId(5))
            .unwrap();
        let changes = cage.topology.split_edge(edge, 0.5).unwrap();
        cage.attributes.remap(&changes);
        let out = cage.into_poly().unwrap();
        assert_eq!(out.faces[1].uvs[1], [0.5, 0.]);
        assert_eq!(out.faces[1].colors[1], [0.5; 4]);
        assert_eq!(out.faces[2].uvs, vec![[2.; 2]; 5]);
        assert_eq!(out.faces[1].surface, m.faces[1].surface);
        assert_eq!(out.faces[1].lineage, m.faces[1].lineage);
        assert_eq!(out.faces[3], m.faces[3]);
    }

    #[test]
    fn extrusion_keeps_pipe_order_and_caps_and_allocates_new_wall_lineages() {
        let m = marked();
        let out = m.extrude_polygon(1, Vec3::Z, 8).unwrap();
        assert_eq!(out.faces[1].verts, vec![8, 9, 10, 11]);
        assert_eq!(out.faces[1].uvs, m.faces[1].uvs);
        assert_eq!(out.faces[1].colors, m.faces[1].colors);
        assert_eq!(out.faces[1].mat_id, 1);
        assert!(out.faces[1].has_tag("cap") && out.faces[1].has_tag("inked"));
        assert!(out.faces[1].surface.is_none());
        assert_eq!(out.faces[1].lineage, m.faces[1].lineage);
        assert_eq!(out.faces[7].verts, vec![7, 4, 8, 11]);
        for wall in &out.faces[6..] {
            assert!(wall.has_tag("wall") && wall.lineage > m.last_lineage);
            assert_eq!(wall.op_id, 8);
            assert_eq!(wall.mat_id, 0);
        }
        assert_eq!(out.faces[2..6], m.faces[2..6]);
    }

    #[test]
    fn standalone_profile_extrudes_to_outward_closed_solid_in_both_directions() {
        let mut m = marked();
        m.faces = vec![m.faces[1].clone()];
        m.compact_unused_verts();
        for depth in [-0.2, 0.2] {
            let out = m.extrude_polygon(0, Vec3::Z * depth, 8).unwrap();
            let stats = MeshInvariants::compute(&out);
            assert!(stats.watertight && stats.consistent_winding);
            assert!((stats.signed_volume - 0.4).abs() < 1e-10);
            assert_eq!(out.faces[5].colors.len(), 4);
            assert_eq!(out.faces[5].mat_id, 1);
        }
    }
}
