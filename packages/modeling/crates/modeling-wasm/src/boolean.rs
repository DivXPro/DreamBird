//! Studio boolean operands use the same Sculta CSG engine as Pipe. Only the
//! cutter crosses the document boundary as a triangle snapshot.
use crate::{lineage, poly};
use modeling_core::topology::MAX_TRIANGLES;
use sculta_core::{
    boolean::{boolean_op, BoolOp},
    PolyMesh,
};

pub(super) fn apply(
    base: &PolyMesh,
    tool: &[[f64; 3]],
    op: u32,
) -> Result<(PolyMesh, Vec<u32>), String> {
    let kind = match op {
        0 => BoolOp::Union,
        1 => BoolOp::Difference,
        2 => BoolOp::Intersect,
        _ => return Err("Unknown boolean operation".into()),
    };
    if tool.len() > MAX_TRIANGLES * 3 || !tool.len().is_multiple_of(3) {
        return Err("Invalid boolean cutter".into());
    }
    let cutter = poly::input(tool, &vec![0; tool.len() / 3])?;
    // Open meshes are legal for import and repair, never for a CSG operand.
    poly::validate_closed(base)?;
    poly::validate_closed(&cutter)?;
    let id = base
        .faces
        .iter()
        .map(|f| f.op_id)
        .max()
        .unwrap_or(0)
        .saturating_add(1);
    let mut model = boolean_op(base, &cutter, kind, None, id)?;
    if !(4..=MAX_TRIANGLES).contains(&model.faces.len()) {
        return Err("Empty or oversized boolean result".into());
    }
    lineage::restore_uvs(base, &mut model);
    let roles = poly::patches(&model, |_| 0, 1e-10);
    Ok((model, roles))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sculta_core::{math::Vec3, primitives::make_box, MeshInvariants};
    fn cube(x: f64) -> Vec<[f64; 3]> {
        let mut m = make_box(1., 1., 1., 0);
        m.translate(Vec3::X * x);
        let (view, _) = poly::output(&m).unwrap();
        view.indices
            .iter()
            .flatten()
            .map(|&i| view.positions[i as usize].map(f64::from))
            .collect()
    }

    #[test]
    fn cut_preserves_authored_uvs_and_does_not_paint_new_walls() {
        let mut base = make_box(2., 2., 2., 1);
        for f in &mut base.faces {
            for &i in &f.verts {
                let p = base.verts[i];
                f.uvs.push([(p.x + 1.) as f32 / 2., (p.y + 1.) as f32 / 2.]);
            }
        }
        let mut cutter = cube(0.);
        for p in &mut cutter {
            p[1] *= 4.;
        }
        let (result, roles) = apply(&base, &cutter, 1).unwrap();
        assert_eq!(
            roles
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len(),
            10
        );
        let mut retained = 0;
        let mut walls = 0;
        for face in &result.faces {
            let inside = face.verts.iter().all(|&i| {
                let p = result.verts[i];
                p.x.abs() <= 0.5 && p.y.abs() <= 0.5
            });
            if inside {
                walls += 1;
                assert!(face.uvs.is_empty());
            } else {
                retained += 1;
                assert_eq!(face.uvs.len(), face.verts.len());
                for (j, &i) in face.verts.iter().enumerate() {
                    let p = result.verts[i];
                    assert_eq!(
                        face.uvs[j],
                        [(p.x + 1.) as f32 / 2., (p.y + 1.) as f32 / 2.]
                    );
                }
            }
        }
        assert!(retained >= 6 && walls >= 4);
    }

    #[test]
    fn csg_and_degenerate_operands() {
        let model = make_box(1., 1., 1., 0);
        for (op, want) in [(0, 1.5), (1, 0.5), (2, 0.5)] {
            let (result, roles) = apply(&model, &cube(0.5), op).unwrap();
            let inv = MeshInvariants::compute(&result);
            assert!((inv.signed_volume - want).abs() < 1e-6);
            let (view, _) = poly::project(&result, &roles).unwrap();
            let perimeter: f64 = view
                .edges
                .iter()
                .map(|e| {
                    let [a, b] =
                        e.map(|i| Vec3::from_array(view.positions[i as usize].map(f64::from)));
                    (a - b).len()
                })
                .sum();
            assert!((perimeter - 4. * (want + 2.)).abs() < 1e-6);
        }
        assert!(apply(&model, &cube(0.), 1).is_err());
        assert!(apply(&model, &cube(2.), 2).is_err());
        assert!(apply(&model, &cube(1.), 0).is_ok());
        assert!(apply(&model, &cube(2.)[..33], 0).is_err());
    }
}
