//! Flat triangle streams for half-edge operations. Weld UV/normal seams before
//! building half-edges. All final checks run at render (f32) precision.
mod boundary;
mod edit;
mod features;
mod knife;
mod local;
pub use features::inset_region;
mod fillet;
mod regions;
mod revolve;
mod sections;
pub use sections::generate_with_rings;
mod shell;
use crate::solid::Mesh;
use golf_boolmesh::{prelude::*, Vec3};
#[cfg(test)]
use std::collections::BTreeSet;

pub const MAX_TRIANGLES: usize = 65_536;
pub const PATCH: u32 = 65536;
type V = [f64; 3];

/// Validate a re-tessellated editing surface at packet precision.
pub fn valid_surface(soup: &mut [V]) -> bool {
    boundary::Surface::new(soup).is_some()
}

fn point(v: V) -> Vec3 {
    Vec3::from_array(v)
}
fn normal(t: &[V]) -> Vec3 {
    (point(t[1]) - point(t[0])).cross(point(t[2]) - point(t[0]))
}

// The packet is the precision boundary. Both open edits and closed CSG
// consume the same welded radial graph. Only the latter needs a volume.
fn editing_surface(soup: &mut [V]) -> Option<crate::editable::EditableMesh> {
    if !(3..=3 * MAX_TRIANGLES).contains(&soup.len()) || !soup.len().is_multiple_of(3) {
        return None;
    }
    for x in soup.iter_mut().flatten() {
        if !(-100000.0..=100000.0).contains(x) {
            return None;
        }
        *x = (*x as f32) as f64 + 0.;
    }
    if soup
        .as_chunks::<3>()
        .0
        .iter()
        .any(|t| normal(t).length_squared() < 1e-24)
    {
        return None;
    }
    let mesh = crate::editable::EditableMesh::from_soup(soup).ok()?;
    let report = mesh.diagnostics();
    if !report.non_manifold_edges.is_empty()
        || !report.inconsistent_edges.is_empty()
        || !report.non_manifold_vertices.is_empty()
    {
        return None;
    }
    Some(mesh)
}

pub(crate) fn valid_solid(soup: &mut [V]) -> bool {
    manifold(soup).is_some()
}

fn manifold(soup: &mut [V]) -> Option<Manifold> {
    let mesh = editing_surface(soup)?;
    if mesh.edges().len() * 2 != soup.len() {
        return None;
    }
    closed_backend(soup)
}

// The boolean backend may merge near-coincident positions. Guard its
// resulting one-rings too, even though the exact input passed validation.
fn closed_backend(soup: &[V]) -> Option<Manifold> {
    if soup.len() < 12 {
        return None;
    }
    let origin = point(soup[0]);
    let volume: f64 = soup
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| (point(t[0]) - origin).dot(normal(t)))
        .sum();
    if volume <= 0. {
        return None;
    }
    let m = Manifold::new(soup.as_flattened(), &(0..soup.len()).collect::<Vec<_>>()).ok()?;
    // An isolated vertex shared by two shells has two disjoint one-rings.
    let mut visited = vec![false; m.hs.len()];
    let mut vertices = vec![false; m.ps.len()];
    for (i, h) in m.hs.iter().enumerate() {
        if visited[i] {
            continue;
        }
        if vertices[h.tail] {
            return None;
        }
        vertices[h.tail] = true;
        let mut k = i;
        while !visited[k] {
            visited[k] = true;
            let pair = m.hs[k].pair;
            k = pair / 3 * 3 + (pair + 1) % 3;
        }
        if k != i {
            return None;
        }
    }
    Some(m)
}

fn render(m: Manifold) -> Option<Mesh> {
    let mut out = Mesh::default();
    for (i, tri) in m.hs.as_chunks::<3>().0.iter().enumerate() {
        let n = m.fns[i];
        if !n.is_finite() {
            return None;
        }
        let u = n.any_orthonormal_vector();
        let v = n.cross(u);
        let base = (i * 3) as u32;
        for (j, h) in tri.iter().enumerate() {
            let p = m.ps[h.tail];
            out.positions.push(p.to_array().map(|x| x as f32));
            out.normals.push(n.to_array().map(|x| x as f32));
            out.uv.push([p.dot(u) as f32, p.dot(v) as f32]);
            if i < h.pair / 3 && m.coplanar[i] != m.coplanar[h.pair / 3] {
                out.edges
                    .push([base + j as u32, base + ((j + 1) % 3) as u32]);
            }
        }
        out.indices.push([base, base + 1, base + 2]);
        out.faces.push(PATCH + m.coplanar[i] as u32);
    }
    (!out.edges.is_empty()).then_some(out)
}

/// 3 = translate selected welded
/// vertices (last vector is the delta). 4 = bisect both halves of a crease.
/// 6 = bevel one edge. Each edit receives one face ID per input triangle.
/// 7 = bevel edges, 8 = loop cut, 9 = weld, 10 = bridge.
/// 14–20 generate from a footprint without a mesh:
/// polyline sweep, loft, cubic sweep, circular sweep, revolve, NURBS and composite sweep.
/// 21 hollows a solid through one face. 22 rounds selected edges.
/// 23 rotates, 24 scales around the mean or an explicit pivot, 25 cuts by local plane.
/// 30–34 delete and fill. 35–41 dissolve, merge, subdivide and slide.
/// 42 cuts a polyline. 43–45 transform with proportional falloff.
/// On a successful 3/23/24, 40/41 or 43–45 the input buffer retains transformed corners in
/// original order, before manifold reindexing, for exact attribute transfer.
pub fn modify(a: &mut [V], b: &mut [V], op: u32) -> Option<Mesh> {
    modify_with_sources(a, b, op, &mut |_, _| {})
}

/// The original polygon or an oriented profile sample producing a clipped patch.
pub enum BevelSource<'a> {
    Face(&'a [Vec3]),
    Cut([Vec3; 2], usize, usize),
}
type Trace<'a> = dyn FnMut(&[Vec3], BevelSource) + 'a;

pub fn modify_with_sources(a: &mut [V], b: &mut [V], op: u32, trace: &mut Trace) -> Option<Mesh> {
    if op == 18 && a.is_empty() {
        return revolve::generate(b);
    }
    if matches!(op, 14..=17 | 19 | 20) && a.is_empty() {
        return sections::generate(b, op);
    }
    let (labels, b) = b.split_at_mut_checked(a.len() / 3)?;
    let labels: Vec<_> = labels
        .iter()
        .map(|v| regions::id(v[0]))
        .collect::<Option<_>>()?;
    match op {
        // Existing split steps are a single subdivision, also on open rims.
        4 if b.len() == 2 => return local::modify(a, &labels, &[b[0], b[1], [1., 0., 0.]], 39),
        30..=34 => return boundary::modify(a, &labels, b, op),
        42 => return knife::modify(a, &labels, b, op),
        35..=41 => return local::modify(a, &labels, b, op),
        3 | 23 | 24 | 43..=45 => return edit::transform(a, &labels, b, op),
        _ => {}
    }
    let m = manifold(a)?;
    if a.len() != 3 * m.nf {
        return None;
    }
    match op {
        25 => edit::cut(a, &labels, b),
        21 => shell::shell(&m, &labels, b),
        22 => fillet::fillet(&m, &labels, b, trace),
        7..=10 => regions::modify(&m, &labels, b, op, trace),
        6 => regions::chamfer(&m, &labels, b, trace),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cube(x: f64) -> Vec<V> {
        let m = crate::extrude_rectangle(1., 1., 1.).unwrap();
        m.indices
            .into_iter()
            .flatten()
            .map(|i| {
                let mut p = m.positions[i as usize].map(f64::from);
                p[0] += x;
                p
            })
            .collect()
    }
    fn edit(tool: &[V], op: u32) -> Option<Mesh> {
        let mesh = crate::extrude_rectangle(1., 1., 1.).unwrap();
        let mut input: Vec<_> = mesh
            .triangle_to_face
            .iter()
            .map(|&r| [r as f64, 0., 0.])
            .collect();
        input.extend_from_slice(tool);
        modify(&mut cube(0.), &mut input, op)
    }

    #[test]
    fn regions_follow_real_edges() {
        let a = [-0.5, 0., 0.5];
        let b = [0.5, 0., 0.5];
        let c = [0.5, 1., 0.5];
        assert_eq!(edit(&[a, b, [0.25, 0., 0.]], 8).unwrap().edges.len(), 20);
        assert!(edit(&[a, b, [1., 0., 0.]], 8).is_none());
        assert_eq!(edit(&[a, b], 9).unwrap().indices.len(), 10);
        assert!(edit(&[a, c], 9).is_none());
        assert!(edit(&[a, b, b, c, [0.1, 0., 0.]], 7).is_some());
        assert!(edit(&[[0., 1., 0.]], 10).is_none());
    }

    #[test]
    fn welded_edits() {
        let anchors = [[-0.5, 0., 0.5], [0.5, 0., 0.5]];
        let r = edit(&anchors, 4).unwrap();
        assert_eq!(r.faces.len(), 14);
        assert_eq!(r.edges.len(), 13);
        assert!(edit(&[anchors[0], [0., 0.1, 0.]], 3).is_some());
        assert!(edit(&[anchors[0], [1., 0., 0.]], 3).is_none());
    }

    #[test]
    fn inset_and_chamfer() {
        let source = Mesh::from(crate::extrude_rectangle(1., 1., 1.).unwrap());
        let front = BTreeSet::from([0]);
        let (inset, caps) = inset_region(&source, &front, 0.1).unwrap();
        assert_eq!(inset.edges.len(), 16);
        assert_eq!(caps.len(), 1);
        assert_eq!(inset.faces.iter().collect::<BTreeSet<_>>().len(), 7);
        assert!(inset_region(&source, &front, 0.51).is_none());
        let mut edge = [[-0.5, 0., 0.5], [0.5, 0., 0.5], [0.1, 0., 0.]];
        let clipped = edit(&edge, 6).unwrap();
        assert!(clipped.positions.iter().all(|p| p[2] - p[1] <= 0.40001));
        edge[2][0] = 1.;
        assert!(edit(&edge, 6).is_none());
    }
}
