//! Local face and edge operations on the welded half-edge mesh.
use super::{manifold, point, render, Manifold, Mesh, Vec3, V};
use std::collections::BTreeMap;

fn quad(out: &mut Vec<V>, a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
    out.extend([a, b, c, a, c, d].map(|p| p.to_array()));
}

// Move the selected cap along its normal. The ring between the old and
// inset boundary stays on the original plane. Paired internal edges never
// generate side walls, including on triangulated, concave caps.
pub(super) fn face(m: &Manifold, labels: &[usize], tool: &[V]) -> Option<Mesh> {
    let (&[inset, depth, _], anchors) = tool.split_last()?;
    if ![inset, depth]
        .iter()
        .all(|v| *v == 0. || (0.001..=10000.).contains(v))
        || inset + depth == 0.
    {
        return None;
    }
    // The TS adapter resolves the persistent anchors to one exact face
    // before handing over original triangle ordinals. The manifold sorts faces.
    let mut selected = vec![false; m.nf];
    for &[i, _, _] in anchors {
        if i.fract() != 0. || i < 0. {
            return None;
        }
        let slot = selected.get_mut(i as usize)?;
        if *slot {
            return None;
        }
        *slot = true;
    }
    let triangles = m.hs.as_chunks::<3>().0;
    let cap: Vec<_> = m.original_idx.iter().map(|&i| selected[i]).collect();
    let first = cap.iter().position(|&v| v)?;
    let n = m.fns[first];
    // An extrusion is one connected planar region. Shared edges generate
    // no walls. The cap keeps the original faces for subsequent edits.
    let mut stack = vec![first];
    let mut reached = vec![false; m.nf];
    while let Some(i) = stack.pop() {
        if reached[i] {
            continue;
        }
        reached[i] = true;
        for h in &triangles[i] {
            let j = h.pair / 3;
            if cap[j] && !reached[j] {
                stack.push(j)
            }
        }
    }
    if reached != cap {
        return None;
    }
    let mut prev = BTreeMap::new();
    let mut next = BTreeMap::new();

    for (i, t) in triangles.iter().enumerate() {
        if !cap[i] {
            continue;
        }
        if n.dot(m.fns[i]) < 1. - 1e-7 {
            return None;
        }
        for h in t {
            if !cap[h.pair / 3]
                && (next.insert(h.tail, h.head).is_some() || prev.insert(h.head, h.tail).is_some())
            {
                return None;
            }
        }
    }
    if next.len() < 3 {
        return None;
    }
    let mut inner = m.ps.clone();
    if inset > 0. {
        for (&j, &k) in &next {
            let a = (m.ps[j] - m.ps[*prev.get(&j)?]).normalize();
            let b = (m.ps[k] - m.ps[j]).normalize();
            let denom = 1. + a.dot(b);
            if denom < 1e-8 {
                return None;
            }
            inner[j] += n.cross(a + b) * (inset / denom);
        }
    }
    let mut result = Vec::new();
    let shift = n * depth;
    for (&a, &b) in &next {
        if (inner[b] - inner[a]).dot(m.ps[b] - m.ps[a]) <= 0. {
            return None;
        }
        if inset > 0. {
            quad(&mut result, m.ps[a], m.ps[b], inner[b], inner[a]);
        }
        if depth > 0. {
            quad(
                &mut result,
                inner[a],
                inner[b],
                inner[b] + shift,
                inner[a] + shift,
            );
        }
    }
    let mut groups = vec![usize::MAX; result.len() / 3];
    for (i, t) in triangles.iter().enumerate() {
        if !cap[i] {
            groups.push(labels[m.original_idx[i]]);
            result.extend(t.iter().map(|h| m.ps[h.tail].to_array()));
        }
    }

    let mut caps = Vec::new();
    for (i, t) in triangles.iter().enumerate() {
        if !cap[i] {
            continue;
        }
        caps.push(labels[m.original_idx[i]]);
        let [a, b, c] = t.each_ref().map(|h| inner[h.tail] + shift);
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
    render_patches(result, labels, &[])
}

fn render_patches(result: &mut [V], labels: &[usize], caps: &[usize]) -> Option<Mesh> {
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
    render(rebuilt)
}

// A supporting plane clips only the selected convex crease. Refuse a cut
// if it would also remove an unrelated vertex elsewhere on the solid.
pub(super) fn chamfer(m: &Manifold, labels: &[usize], tool: &[V]) -> Option<Mesh> {
    let [a, b, [width, _, _]] = tool else {
        return None;
    };
    if !(0.001..=10000.).contains(width) {
        return None;
    }
    let (p, q) = (point(*a), point(*b));
    let i =
        m.hs.iter()
            .position(|h| m.ps[h.tail] == p && m.ps[h.head] == q)?;
    let edge = &m.hs[i];
    let (u, v) = (m.fns[i / 3], m.fns[edge.pair / 3]);
    if u.dot(v).abs() > 1. - 1e-8 {
        return None;
    }
    let normal = (u + v).normalize();
    let offset = width * normal.cross(u).length();
    let distances: Vec<_> = m.ps.iter().map(|x| (*x - p).dot(normal) + offset).collect();
    if distances
        .iter()
        .enumerate()
        .any(|(j, d)| j != edge.tail && j != edge.head && *d >= -1e-7)
    {
        return None;
    }
    let mut out = Vec::new();
    let mut cuts = Vec::new();
    let mut groups = Vec::new();
    for (j, t) in m.hs.as_chunks::<3>().0.iter().enumerate() {
        let mut poly = Vec::new();
        let mut exit = None;
        let mut enter = None;
        for h in t {
            let (x, y) = (h.tail, h.head);
            if distances[x] < 0. {
                poly.push(m.ps[x]);
            }
            if (distances[x] < 0.) != (distances[y] < 0.) {
                // Same interpolation order on both sides of a shared edge.
                let (l, r) = (x.min(y), x.max(y));
                let hit = m.ps[l].lerp(m.ps[r], distances[l] / (distances[l] - distances[r]));
                poly.push(hit);
                if distances[x] < 0. {
                    exit = Some(hit);
                } else {
                    enter = Some(hit);
                }
            }
        }
        if let (Some(x), Some(y)) = (exit, enter) {
            cuts.push((y, x));
        }
        for k in 2..poly.len() {
            groups.push(labels[m.original_idx[j]]);
            out.extend([poly[0], poly[k - 1], poly[k]].map(|p| p.to_array()));
        }
    }
    if cuts.len() < 3 {
        return None;
    }

    let center = cuts.iter().map(|c| c.0).sum::<Vec3>() / (cuts.len() as f64);
    for (x, y) in cuts {
        if (x - center).cross(y - center).dot(normal) <= 0. {
            return None;
        }
        out.extend([center, x, y].map(|p| p.to_array()));
    }
    render_groups(&mut out, &groups)
}
