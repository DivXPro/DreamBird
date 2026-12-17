//! Circular edge profiles on straight convex edges.
use super::{
    regions::{id, Plane, Surface},
    Manifold, Mesh, PATCH, V,
};
use std::collections::BTreeMap;

pub(super) fn fillet(
    m: &Manifold,
    labels: &[usize],
    tool: &[V],
    trace: &mut super::Trace,
) -> Option<Mesh> {
    let (&[radius, count, 0.], anchors) = tool.split_last()? else {
        return None;
    };
    let segments = id(count)?;
    if !(0.001..=10000.).contains(&radius)
        || !(1..=16).contains(&segments)
        || !(2..=128).contains(&anchors.len())
        || !anchors.len().is_multiple_of(2)
    {
        return None;
    }
    let surface = Surface::new(m, labels);
    let mut mesh = if segments == 1 {
        // Flat bevels measure the setback along each face.
        surface.chamfer(anchors, radius, trace)?
    } else {
        surface.clip_edges(anchors, trace, |p, u, v| {
            let bisector = (u + v).normalize();
            // The circle center lies one radius inside both supporting planes.
            // A chord through two equally spaced samples is normal to the
            // midpoint radius and has apothem R cos(step / 2).
            let center = p - bisector * (radius / bisector.dot(u));
            let step = u.dot(v).acos() / count;
            let tangent = u.cross(v).cross(u).normalize();
            let apothem = radius * (0.5 * step).cos();
            (0..segments)
                .map(|i| {
                    let (s, c) = (step * (i as f64 + 0.5)).sin_cos();
                    let normal = u * c + tangent * s;
                    Plane::new(center + normal * apothem, normal)
                })
                .collect()
        })?
    };
    // Region groups use the first triangle index. Pack them into consecutive
    // patch IDs without changing IDs produced by older bevel operations.
    let mut ids = BTreeMap::new();
    for face in &mut mesh.faces {
        let next = PATCH + ids.len() as u32;
        *face = *ids.entry(*face).or_insert(next);
    }
    Some(mesh)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::topology::{modify, point};
    use std::collections::BTreeSet;

    const A: V = [-0.5, 0., 0.5];
    const B: V = [0.5, 0., 0.5];
    const C: V = [0.5, 1., 0.5];

    fn cube() -> Mesh {
        crate::extrude_rectangle(1., 1., 1.).unwrap().into()
    }

    fn edit(mesh: &Mesh, tool: &[V]) -> Option<Mesh> {
        apply(mesh, tool, 22)
    }

    fn apply(mesh: &Mesh, tool: &[V], op: u32) -> Option<Mesh> {
        let mut soup: Vec<_> = mesh
            .indices
            .iter()
            .flatten()
            .map(|&i| mesh.positions[i as usize].map(f64::from))
            .collect();
        let mut input: Vec<_> = mesh.faces.iter().map(|&f| [f as f64, 0., 0.]).collect();
        input.extend_from_slice(tool);
        modify(&mut soup, &mut input, op)
    }

    #[test]
    fn flat_profiles_share_the_cut_and_preserve_each_tools_patches() {
        let source = cube();
        let tool = [A, B, [0.125, 1., 0.]];
        let single = apply(&source, &tool, 6).unwrap();
        let flat = edit(&source, &tool).unwrap();
        for mesh in [&single, &flat] {
            let mut cap = BTreeSet::new();
            for (tri, &face) in mesh.indices.iter().zip(&mesh.faces) {
                let d = tri.map(|i| {
                    let [_, y, z] = mesh.positions[i as usize];
                    z - y - 0.375
                });
                assert!(d.iter().all(|&x| x <= 0.));
                if d == [0.; 3] {
                    cap.insert(face);
                }
            }
            assert_eq!(cap.len(), 1);
            assert_eq!(mesh.faces.iter().collect::<BTreeSet<_>>().len(), 7);
        }
        // A single edge keeps the original triangle splits. A region
        // re-triangulates the clipped polygons, including the new cap.
        assert_eq!((single.indices.len(), single.edges.len()), (24, 18));
        assert_eq!((flat.indices.len(), flat.edges.len()), (16, 15));
        let adjacent = [A, B, B, C, [0.125, 1., 0.]];
        let bevel = apply(&source, &adjacent, 7).unwrap();
        let fillet = edit(&source, &adjacent).unwrap();
        assert_eq!(bevel.positions, fillet.positions);
        assert_eq!(bevel.indices, fillet.indices);
        assert_eq!(bevel.edges, fillet.edges);
        // Fillets renumber patches densely but preserve the exact partition.
        for (i, &id) in bevel.faces.iter().enumerate() {
            for (j, &other) in bevel.faces.iter().enumerate() {
                assert_eq!(id == other, fillet.faces[i] == fillet.faces[j]);
            }
        }
    }

    #[test]
    fn box_edge_has_inscribed_circular_profile() {
        for n in [1., 2., 4., 16.] {
            let result = edit(&cube(), &[A, B, [0.1, n, 0.]]).unwrap();
            let volume: f64 = result
                .indices
                .iter()
                .map(|tri| {
                    let [a, b, c] = tri.map(|i| point(result.positions[i as usize].map(f64::from)));
                    a.dot(b.cross(c)) / 6.
                })
                .sum();
            let sector = 0.5 * n * (std::f64::consts::FRAC_PI_2 / n).sin();
            assert!((volume - (1. - 0.01 * (1. - sector))).abs() < 1e-7);
            assert_eq!(
                result.faces.iter().copied().collect::<BTreeSet<_>>(),
                (PATCH..PATCH + 6 + n as u32).collect(),
            );
            for [_, y, z] in result.positions {
                if y < 0.2 && z > 0.3 {
                    assert!(((y - 0.1).hypot(z - 0.4) - 0.1).abs() < 1e-6);
                }
            }
        }
    }

    #[test]
    fn acute_corner_uses_radius_instead_of_face_setback() {
        // At a 45° corner the tangent points are R * (1 + sqrt(2)) from the edge.
        let wedge = crate::solid::extrude_profile(&[[0., 0.], [1., 0.], [1., 1.]], 1.).unwrap();
        let edge = [[0., 0., 0.], [0., 1., 0.]];
        let result = edit(&wedge, &[edge[0], edge[1], [0.1, 4., 0.]]).unwrap();
        let x0 = 0.1 * (1. + std::f32::consts::SQRT_2);
        assert!(result
            .positions
            .iter()
            .any(|&[x, _, z]| (x - x0).abs() < 1e-6 && z == 0.));
        for [x, _, z] in result.positions {
            if x < 0.5 {
                assert!(((x - x0).hypot(z - 0.1) - 0.1).abs() < 1e-6);
            }
        }
        let flat = edit(&wedge, &[edge[0], edge[1], [0.1, 1., 0.]]).unwrap();
        assert!(flat
            .positions
            .iter()
            .any(|&[x, _, z]| (x - 0.1).abs() < 1e-6 && z == 0.));
    }

    #[test]
    fn adjacent_edges_meet_independently_of_pick_order_and_allow_more_edits() {
        let params = [0.1, 4., 0.];
        let first = edit(&cube(), &[A, B, B, C, params]).unwrap();
        let reversed = edit(&cube(), &[C, B, B, A, params]).unwrap();
        assert_eq!(first.positions, reversed.positions);
        assert_eq!(first.faces, reversed.faces);
        assert!(edit(&first, &[[-0.5, 1., -0.5], [0.5, 1., -0.5], params]).is_some());
        let mesh = cube();
        let mut all: Vec<_> = mesh
            .edges
            .iter()
            .flatten()
            .map(|&i| mesh.positions[i as usize].map(f64::from))
            .collect();
        all.push([0.1, 16., 0.]);
        assert!(edit(&mesh, &all).is_some());
    }

    #[test]
    fn rejects_reflex_edges_invalid_selections_and_excessive_parameters() {
        let params = [0.1, 4., 0.];
        let concave = crate::solid::extrude_profile(
            &[[0., 0.], [2., 0.], [2., 1.], [1., 1.], [1., 2.], [0., 2.]],
            1.,
        )
        .unwrap();
        assert!(edit(&concave, &[[1., 0., 1.], [1., 1., 1.], params]).is_none());
        let mesh = cube();
        assert!(edit(&mesh, &[A, B, C, [-0.5, 1., 0.5], [0.6, 4., 0.]]).is_none());
        for selection in [
            vec![],
            vec![A],
            vec![A, A],
            vec![A, C],
            vec![A, B, B, A],
            [A, B].repeat(65),
        ] {
            let mut tool = selection;
            tool.push(params);
            assert!(edit(&mesh, &tool).is_none());
        }
        for bad in [
            [0., 2., 0.],
            [1., 2., 0.],
            [f64::NAN, 4., 0.],
            [0.1, 0., 0.],
            [0.1, 1.5, 0.],
            [0.1, 17., 0.],
            [0.1, 4., 1.],
        ] {
            assert!(edit(&mesh, &[A, B, bad]).is_none());
        }
    }
}
