//! Resolve saved face selections directly on the current frame. Never select
//! a subset of a patch, or guess between coincident or equally tagged faces.
use super::{recipe, Frame};
use crate::{lineage, poly};
use modeling_core::topology::{self, PATCH};
use sculta_core::{
    ops::{extrude_faces, inset_faces},
    FaceSelector, PolyMesh,
};
use std::collections::{BTreeMap, BTreeSet};

impl Frame {
    pub(super) fn selection(&self, tool: &[[f64; 3]]) -> Option<(Vec<u32>, f64, f64)> {
        let (&[n, a, b], data) = tool.split_last()?;
        if n == 0. {
            let names = recipe::names()?;
            let [tag] = names.as_slice() else {
                return None;
            };
            let mut matches = self
                .roles
                .iter()
                .zip(&self.model.faces)
                .filter_map(|(&role, f)| f.has_tag(tag).then_some(role));
            let role = matches.next()?;
            return (data.is_empty() && matches.all(|id| id == role)).then_some((vec![role], a, b));
        }
        if n.fract() != 0. || !(1.0..=64.).contains(&n) {
            return None;
        }
        let (mut points, sizes) = data.split_at_checked(data.len().checked_sub(n as usize)?)?;
        let mut patches = BTreeMap::<u32, BTreeSet<_>>::new();
        for (&role, tri) in self.view.faces.iter().zip(&self.view.indices) {
            let set = patches.entry(role).or_default();
            for &i in tri {
                set.insert(self.view.positions[i as usize].map(|x| (x as f64 + 0.).to_bits()));
            }
        }
        let mut lookup = BTreeMap::new();
        for (id, set) in patches {
            lookup
                .entry(set)
                .and_modify(|r| *r = None)
                .or_insert(Some(id));
        }
        let mut roles = Vec::new();
        for &[size, _, _] in sizes {
            if size.fract() != 0. || size < 3. {
                return None;
            }
            let (anchors, rest) = points.split_at_checked(size as usize)?;
            points = rest;
            let set: BTreeSet<_> = anchors
                .iter()
                .map(|p| p.map(|x| (x + 0.).to_bits()))
                .collect();
            let id = (*lookup.get(&set)?)?;
            if set.len() != anchors.len() || roles.contains(&id) {
                return None;
            }
            roles.push(id);
        }
        points.is_empty().then_some((roles, a, b))
    }

    pub(super) fn detail(&self, tool: &[[f64; 3]]) -> Result<Self, String> {
        let (roles, inset, depth) = self.selection(tool).ok_or("Missing or ambiguous face")?;
        if ![inset, depth]
            .iter()
            .all(|&v| v == 0. || (0.001..=10000.).contains(&v))
            || inset + depth == 0.
        {
            return Err("Invalid face detail".into());
        }
        let selected: BTreeSet<_> = roles.into_iter().collect();
        let polygons: Vec<_> = self
            .roles
            .iter()
            .enumerate()
            .filter_map(|(i, r)| selected.contains(r).then_some(i))
            .collect();
        let &first = polygons.first().ok_or("Missing polygon")?;
        // A connected coplanar patch can contain several polygons, including
        // triangles around a hole. Its internal seams must not create walls.
        if polygons.len() > 1 {
            let groups = poly::patches(
                &self.model,
                |i| u32::from(selected.contains(&self.roles[i])),
                1e-7,
            );
            if polygons.iter().any(|&i| groups[i] != groups[first]) {
                return Err("Expected one planar region".into());
            }
        }
        if inset == 0. {
            return self.raise(&selected, depth);
        }
        let (flat, caps) = if polygons.len() == 1 {
            let mut source = self.model.clone();
            let id = mark(&mut source, &self.roles, &selected)?;
            let mut model = inset_faces(&source, &FaceSelector::Op(id), inset, 0., id)?;
            // Re-project authored UVs and vertex colors onto split faces.
            // Sculta emits the rim quads followed by the inner polygon.
            let edges = source.faces[first].verts.len();
            if model.faces.len() != source.faces.len() + edges {
                return Err("Invalid inset".into());
            }
            if source.faces[first].colors.len() + source.faces[first].uvs.len() > 0 {
                lineage::inherit(&self.model, &mut model);
                for face in &mut model.faces[first..first + edges] {
                    face.add_tag("rim");
                }
                model.faces[first + edges].add_tag("inner");
            }
            let mut roles = self.roles.clone();
            roles.splice(first..first, std::iter::repeat_n(u32::MAX, edges));
            let roles = renumber(&roles);
            let caps = BTreeSet::from([roles[first + edges]]);
            (Self::project(model, roles)?, caps)
        } else {
            // Pipe's inset offsets each polygon separately. Studio's group
            // inset offsets only the common outer and inner boundary loops.
            let (view, caps) = topology::inset_region(&self.view, &selected, inset)
                .ok_or("Invalid region inset")?;
            (
                Self::from_view(view, Some(&self.model), !self.colors.is_empty())?,
                caps,
            )
        };
        if depth == 0. {
            Ok(flat)
        } else {
            flat.raise(&caps, depth)
        }
    }

    fn raise(&self, selected: &BTreeSet<u32>, depth: f64) -> Result<Self, String> {
        let mut source = self.model.clone();
        let id = mark(&mut source, &self.roles, selected)?;
        let model = extrude_faces(&source, &FaceSelector::Op(id), depth, None, id)?;
        if model.faces.len() <= self.roles.len() {
            return Err("Missing walls".into());
        }
        // Keep cap and pre-existing seams, merge only adjacent coplanar walls.
        let walls = poly::patches(&model, |i| u32::from(i < self.roles.len()), 1e-10);
        let mut roles = renumber(&self.roles);
        let mut next = roles.iter().max().copied().unwrap_or(PATCH) + 1;
        let mut ids = BTreeMap::new();
        for &wall in &walls[roles.len()..] {
            roles.push(*ids.entry(wall).or_insert_with(|| {
                next += 1;
                next - 1
            }));
        }
        Self::project(model, roles)
    }
}

fn mark(model: &mut PolyMesh, roles: &[u32], selected: &BTreeSet<u32>) -> Result<u32, String> {
    let id = model
        .faces
        .iter()
        .map(|f| f.op_id)
        .max()
        .unwrap_or(0)
        .checked_add(1)
        .ok_or("Operation id overflow")?;
    for (face, role) in model.faces.iter_mut().zip(roles) {
        if selected.contains(role) {
            face.op_id = id;
        }
    }
    Ok(id)
}

pub(super) fn renumber(roles: &[u32]) -> Vec<u32> {
    let mut ids = BTreeMap::new();
    roles
        .iter()
        .map(|r| {
            let next = PATCH + ids.len() as u32;
            *ids.entry(*r).or_insert(next)
        })
        .collect()
}
