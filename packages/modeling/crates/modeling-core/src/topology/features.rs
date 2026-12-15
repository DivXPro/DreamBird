//! Local face and edge operations on the welded half-edge mesh.
use super::{manifold, regions, render, Mesh, Vec3, V};
use std::collections::BTreeMap;

pub(super) fn quad(out: &mut Vec<V>, a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
    out.extend([a, b, c, a, c, d].map(|p| p.to_array()));
}

// Studio's connected inset follows the outer boundary and any holes as
// one region. Return the preserved cap roles for the subsequent extrusion.
pub fn inset_region(
    view: &Mesh,
    roles: &std::collections::BTreeSet<u32>,
    inset: f64,
) -> Option<(Mesh, std::collections::BTreeSet<u32>)> {
    if !(0.001..=10000.).contains(&inset) {
        return None;
    }
    let mut points = Vec::new();
    for &i in view.indices.iter().flatten() {
        points.push(view.positions.get(i as usize)?.map(f64::from));
    }
    let m = &manifold(&mut points)?;
    if m.nf != view.faces.len() {
        return None;
    }
    let labels = &view.faces;
    let selected: Vec<_> = labels.iter().map(|id| roles.contains(id)).collect();
    let triangles = m.hs.as_chunks::<3>().0;
    let cap = regions::sorted(m, &selected);
    let first = cap.iter().position(|&v| v)?;
    let n = m.fns[first];
    // An extrusion is one connected planar region. Shared edges generate
    // no walls. The cap keeps the original faces for subsequent edits.
    let mut reached = vec![false; m.nf];
    regions::flood(m, first, |i| {
        if reached[i] || !cap[i] || n.dot(m.fns[i]) < 1. - 1e-7 {
            return false;
        }
        reached[i] = true;
        true
    });
    if reached != cap {
        return None;
    }
    let mut prev = BTreeMap::new();
    let mut next = BTreeMap::new();
    for i in regions::boundary(m, &cap) {
        let h = &m.hs[i];
        if cap[i / 3]
            && (next.insert(h.tail, h.head).is_some() || prev.insert(h.head, h.tail).is_some())
        {
            return None;
        }
    }
    if next.len() < 3 {
        return None;
    }
    let mut inner = m.ps.clone();
    for (&j, &k) in &next {
        let a = (m.ps[j] - m.ps[*prev.get(&j)?]).normalize();
        let b = (m.ps[k] - m.ps[j]).normalize();
        let denom = 1. + a.dot(b);
        if denom < 1e-8 {
            return None;
        }
        inner[j] += n.cross(a + b) * (inset / denom);
    }
    let mut result = Vec::new();
    for (&a, &b) in &next {
        if (inner[b] - inner[a]).dot(m.ps[b] - m.ps[a]) <= 0. {
            return None;
        }
        quad(&mut result, m.ps[a], m.ps[b], inner[b], inner[a]);
    }
    let mut groups = vec![usize::MAX; result.len() / 3];
    for (i, t) in triangles.iter().enumerate() {
        if !cap[i] {
            groups.push(labels[m.original_idx[i]] as usize);
            result.extend(t.iter().map(|h| m.ps[h.tail].to_array()));
        }
    }

    let mut caps = Vec::new();
    for (i, t) in triangles.iter().enumerate() {
        if !cap[i] {
            continue;
        }
        caps.push(labels[m.original_idx[i]] as usize);
        let [a, b, c] = t.each_ref().map(|h| inner[h.tail]);
        if (b - a).cross(c - a).dot(n) <= 1e-12 {
            return None;
        }
        result.extend([a, b, c].map(|p| p.to_array()));
    }
    render_patches(&mut result, &groups, &caps)
}

// Splitting at the cap also prevents f32 rounding from turning a single
// angled chamfer into several nearly coplanar selectable facets.
pub(super) fn render_groups(result: &mut [V], labels: &[usize]) -> Option<Mesh> {
    render_patches(result, labels, &[]).map(|(view, _)| view)
}

fn render_patches(
    result: &mut [V],
    labels: &[usize],
    caps: &[usize],
) -> Option<(Mesh, std::collections::BTreeSet<u32>)> {
    let mut rebuilt = manifold(result)?;
    let mut groups = BTreeMap::new();
    for (i, id) in rebuilt.coplanar.iter_mut().enumerate() {
        // Preserve authored seams across subsequent edits. Geometry can
        // further split an old group if a vertex move breaks planarity.
        // Trailing cap triangles retain their grouping even after f32 rounding.
        let src = rebuilt.original_idx[i];
        let group = match labels.get(src) {
            Some(&role) => (role, *id),
            None => (caps.get(src - labels.len()).copied().unwrap_or(0), -1),
        };
        *id = *groups.entry(group).or_insert(i as i32);
    }
    let cap_ids = groups
        .into_iter()
        .filter_map(|((_, plane), id)| (plane == -1).then_some(super::PATCH + id as u32))
        .collect();
    Some((render(rebuilt)?, cap_ids))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn inset_keeps_authored_seams_without_interior_walls() {
        let mut source = Mesh::from(crate::extrude_rectangle(1., 1., 1.).unwrap());
        assert_eq!(source.faces[0], source.faces[1]);
        source.faces[1] = 100;
        let roles = BTreeSet::from([source.faces[0], 100]);
        let (mesh, caps) = inset_region(&source, &roles, 0.125).unwrap();
        assert_eq!(mesh.indices.len(), source.indices.len() + 8);
        assert_eq!(caps.len(), 2);
        assert_eq!(mesh.faces.iter().filter(|id| caps.contains(id)).count(), 2);
        assert!(inset_region(&source, &BTreeSet::from([999]), 0.1).is_none());
    }
}
