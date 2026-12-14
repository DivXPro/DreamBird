//! Hollow a convex body through one complete planar face. Keep the source
//! triangulation on both skins, rejecting offsets that change its topology.
use super::{features, point, regions, Manifold, Mesh, Vec3, MAX_TRIANGLES, V};

pub(super) fn shell(m: &Manifold, labels: &[usize], tool: &[V]) -> Option<Mesh> {
    let &[[face, thickness, 0.]] = tool else {
        return None;
    };
    let face = regions::id(face)?;
    if !(0.001..=10000.).contains(&thickness) || labels.len() != m.nf {
        return None;
    }
    let roles: Vec<_> = m.original_idx.iter().map(|&i| labels[i]).collect();
    let opening = roles.iter().position(|&role| role == face)?;
    let up = m.fns[opening];
    let origin = m.ps[m.hs[opening * 3].tail];
    let scale =
        m.ps.iter()
            .map(|v| v.abs().max_element())
            .fold(1., f64::max);
    let eps = (2. * f32::EPSILON as f64 * scale).min(thickness * 0.01);
    let triangles = m.hs.as_chunks::<3>().0;
    let mut incident = vec![Vec::new(); m.ps.len()];
    let mut count = 0;
    for (i, tri) in triangles.iter().enumerate() {
        let open = roles[i] == face;
        let on_plane = up.dot(m.fns[i]) > 1. - 1e-7
            && tri
                .iter()
                .all(|h| up.dot(m.ps[h.tail] - origin).abs() <= eps);
        if open != on_plane {
            return None;
        }
        for h in tri {
            incident[h.tail].push(i);
            if open && roles[h.pair / 3] != face {
                count += 2;
            }
        }
        if !open {
            count += 2;
        }
    }
    if count > MAX_TRIANGLES {
        return None;
    }

    let offset = |i: usize| if roles[i] == face { 0. } else { thickness };
    let mut inner = Vec::with_capacity(m.ps.len());
    for (&position, faces) in m.ps.iter().zip(incident) {
        // Incrementally intersect the incident shifted planes. Project out
        // previously constrained directions so solving one plane preserves
        // the others. Edge midpoints and interior vertices need fewer axes.
        let mut axes = [Vec3::ZERO; 3];
        let mut rank = 0;
        let mut delta = Vec3::ZERO;
        for &i in &faces {
            let normal = m.fns[i];
            let mut free = normal;
            for &axis in &axes[..rank] {
                free -= axis * axis.dot(free);
            }
            if free.length_squared() > 1e-10 {
                let axis = free.normalize();
                delta -= axis * ((offset(i) + normal.dot(delta)) / normal.dot(axis));
                axes[rank] = axis;
                rank += 1;
                if rank == 3 {
                    break;
                }
            }
        }
        let p = point((position + delta).to_array().map(|x| x as f32 as f64));
        if !p.is_finite()
            || faces
                .iter()
                .any(|&i| (m.fns[i].dot(p - position) + offset(i)).abs() > eps)
        {
            return None;
        }
        inner.push(p);
    }

    let mut soup = Vec::with_capacity(count * 3);
    let mut groups = Vec::with_capacity(count);
    for (i, tri) in triangles.iter().enumerate() {
        let normal = m.fns[i];
        let [a, b, c] = tri.each_ref().map(|h| h.tail);
        // A supporting plane must bound the entire body. Check the inset
        // against all shifted planes as well, including the stationary lip.
        if m.ps.iter().zip(&inner).any(|(&p, &q)| {
            normal.dot(p - m.ps[a]) > eps || normal.dot(q - m.ps[a]) + offset(i) > eps
        }) || (inner[b] - inner[a]).cross(inner[c] - inner[a]).dot(normal) <= 0.
        {
            return None;
        }
        if roles[i] != face {
            soup.extend([a, b, c].map(|j| m.ps[j].to_array()));
            soup.extend([a, c, b].map(|j| inner[j].to_array()));
            groups.extend([roles[i]; 2]);
        } else {
            for h in tri {
                if roles[h.pair / 3] == face {
                    continue;
                }
                let (a, b) = (m.ps[h.tail], m.ps[h.head]);
                let (c, d) = (inner[h.head], inner[h.tail]);
                if (b - a).cross(c - a).dot(up) <= 0. || (c - a).cross(d - a).dot(up) <= 0. {
                    return None;
                }
                soup.extend([a, b, c, a, c, d].map(|p| p.to_array()));
                groups.extend([face; 2]);
            }
        }
    }
    features::render_groups(&mut soup, &groups)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solid::extrude_profile;
    use crate::topology::{manifold, modify, normal};
    use std::collections::BTreeSet;

    fn soup(mesh: &Mesh) -> Vec<V> {
        mesh.indices
            .iter()
            .flatten()
            .map(|&i| mesh.positions[i as usize].map(f64::from))
            .collect()
    }

    fn hollow(mesh: &Mesh, face: f64, thickness: f64) -> Option<Mesh> {
        let mut tool: Vec<_> = mesh.faces.iter().map(|&id| [id as f64, 0., 0.]).collect();
        tool.push([face, thickness, 0.]);
        modify(&mut soup(mesh), &mut tool, 21)
    }

    fn volume(mesh: &Mesh) -> f64 {
        let mut points = soup(mesh);
        assert!(manifold(&mut points).is_some());
        points
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| point(t[0]).dot(normal(t)) / 6.)
            .sum()
    }

    #[test]
    fn box_keeps_outer_corners_and_one_open_rim() {
        let source: Mesh = crate::extrude_rectangle(4., 3., 2.).unwrap().into();
        for thickness in [0.125, 0.25] {
            let (x, y, z) = (
                4. - 2. * thickness,
                3. - 2. * thickness,
                2. - 2. * thickness,
            );
            for (face, void) in [
                (0., x * y * (2. - thickness)),
                (4., x * z * (3. - thickness)),
            ] {
                let mesh = hollow(&source, face, thickness).unwrap();
                assert!((volume(&mesh) - (24. - void)).abs() < 1e-6);
                assert!(source.positions.iter().all(|p| mesh.positions.contains(p)));
                assert_eq!(mesh.faces.iter().collect::<BTreeSet<_>>().len(), 11);
                assert_eq!(mesh.edges.len(), 24);
            }
        }
    }

    #[test]
    fn transformed_box_preserves_volume_at_render_precision() {
        let mut source: Mesh = crate::extrude_rectangle(4., 3., 2.).unwrap().into();
        let (sin, cos) = 0.7_f32.sin_cos();
        for [x, y, z] in &mut source.positions {
            (*x, *y) = (*x * cos - *y * sin + 9., *x * sin + *y * cos - 5.);
            (*x, *z) = (*x * cos - *z * sin, *x * sin + *z * cos);
        }
        let mesh = hollow(&source, 4., 0.2).unwrap();
        assert!((volume(&mesh) - (24. - 3.6 * 1.6 * 2.8)).abs() < 1e-4);
    }

    #[test]
    fn triangular_prism_offsets_slanted_wall_perpendicularly() {
        let prism = extrude_profile(&[[0., 0.], [3., 0.], [0., 4.]], 2.).unwrap();
        let mesh = hollow(&prism, 4., 0.25).unwrap();
        // The 3-4-5 triangle has inradius 1, so the inset scales its area by 0.75².
        assert!((volume(&mesh) - (12. - 6. * 0.75 * 0.75 * 1.75)).abs() < 1e-6);
    }

    #[test]
    fn rejects_invalid_openings_collapsed_offsets_and_concavity() {
        let mut source: Mesh = crate::extrude_rectangle(4., 3., 2.).unwrap().into();
        for t in [0., -0.1, 1., 2.5, f64::NAN] {
            assert!(hollow(&source, 4., t).is_none());
        }
        assert!(hollow(&source, 99., 0.1).is_none());
        source.faces[0] = 8;
        assert!(hollow(&source, 0., 0.1).is_none());
        source.faces[0] = 4;
        assert!(hollow(&source, 4., 0.1).is_none());
        let concave =
            extrude_profile(&[[0., 0.], [3., 0.], [3., 3.], [1., 1.], [0., 3.]], 2.).unwrap();
        assert!(hollow(&concave, 4., 0.1).is_none());
    }
}
