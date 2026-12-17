//! A new corner is the intersection of the patches incident on it. Preserve
//! their actual owners through clipping and CSG, not output polygon numbers.
use super::{key, local, Key, Mesh, Origins, Vec3};
use crate::mesh::PolyMesh;
use modeling_core::topology::BevelSource;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub(crate) struct Patches {
    names: Vec<Option<String>>,
    surviving: BTreeSet<Key>,
    corners: BTreeMap<Key, BTreeSet<usize>>,
}

fn vertex(p: Vec3) -> Key {
    key(p.to_array().map(|x| x as f32))
}

// Escape path and patch delimiters. No digest or input/output index is
// authoritative. An overlong dependency simply cannot form a saved path.
fn patch(kind: &str, names: impl Iterator<Item = Option<String>>) -> Option<String> {
    let mut parts = Vec::new();
    let mut size = kind.len();
    for name in names {
        let token = name?
            .replace('%', "%25")
            .replace('/', "%2F")
            .replace(':', "%3A")
            .replace(',', "%2C")
            .replace(';', "%3B");
        size += token.len() + 1;
        if size > 1024 {
            return None;
        }
        parts.push(token);
    }
    parts.sort_unstable();
    Some(format!("{kind},{}", parts.join(",")))
}

impl Patches {
    pub(crate) fn bevel(&mut self, base: &Origins, points: &[Vec3], source: BevelSource) {
        let path = |p: &Vec3| base.0.get(&vertex(*p)).cloned();
        let name = match source {
            BevelSource::Face(corners) => patch("f", corners.iter().map(path)),
            BevelSource::Cut(edge, i, n) => {
                // The manifold may choose the opposite half-edge on rebuild.
                // Orient the arc by source name, never by traversal order.
                let [a, b] = edge.each_ref().map(path);
                let segment = if a < b { i } else { n - 1 - i };
                patch(&format!("e{segment}-{n}"), [a, b].into_iter())
            }
        };
        for &p in points {
            self.corners
                .entry(vertex(p))
                .or_default()
                .insert(self.names.len());
        }
        self.names.push(name);
    }

    pub(crate) fn boolean(
        &mut self,
        base: &Origins,
        model: &PolyMesh,
        cutter: &PolyMesh,
        result: &PolyMesh,
        owners: &[Option<(bool, usize)>],
    ) {
        // A cutter is a triangle snapshot, without persistent point IDs.
        // Identify its polygon by exact, order-independent snapshot corners.
        for (source, mesh) in [(false, model), (true, cutter)] {
            for face in &mesh.faces {
                let name = patch(
                    if source { "t" } else { "f" },
                    face.verts.iter().map(|&v| {
                        let p = mesh.verts[v];
                        if source {
                            let [x, y, z] = p.to_array().map(|v| (v + 0.).to_bits());
                            Some(format!("{x:016x}{y:016x}{z:016x}"))
                        } else {
                            base.0.get(&local(p)).cloned()
                        }
                    }),
                );
                self.names.push(name);
            }
        }
        self.names.push(None);
        let mut original = BTreeSet::new();
        for (fi, face) in model.faces.iter().enumerate() {
            for &v in &face.verts {
                original.insert((fi, local(model.verts[v])));
            }
        }
        for (face, &owner) in result.faces.iter().zip(owners) {
            let index = match owner {
                Some((true, i)) => model.faces.len() + i,
                Some((false, i)) => i,
                None => self.names.len() - 1,
            };
            for &v in &face.verts {
                let p = local(result.verts[v]);
                // A cutter can replace a removed corner at exactly the same
                // position. Require a surviving incident source polygon.
                if original.contains(&(index, p)) {
                    self.surviving.insert(p);
                }
                self.corners.entry(p).or_default().insert(index);
            }
        }
    }

    pub(crate) fn finish(self, base: &Origins, view: &Mesh, id: u32, op: u32) -> Origins {
        let Some(parent) = base.0.values().min() else {
            return Origins::default();
        };
        let retained = base
            .0
            .iter()
            .filter(|(p, _)| op > 2 || self.surviving.contains(*p))
            .map(|(&p, name)| (p, format!("{name}/op{id}:keep:{op}")));
        let generated = self.corners.into_iter().filter_map(|(p, owners)| {
            if base.0.contains_key(&p) || (op <= 2 && owners.len() < 3) {
                return None;
            }
            let mut parts = Vec::new();
            let mut size = parent.len();
            for owner in owners {
                let name = self.names[owner].as_deref()?;
                size += name.len() + 1;
                if size > 1024 {
                    return None;
                }
                parts.push(name);
            }
            parts.sort_unstable();
            Some((
                p,
                format!("{parent}/op{id}:corner:{op}:{}", parts.join(";")),
            ))
        });
        Origins::collect(retained.chain(generated), view)
    }
}
