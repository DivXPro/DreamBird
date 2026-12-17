//! Studio and script booleans use the same CSG engine. Only the
//! cutter crosses the document boundary as a triangle snapshot.
use crate::{
    lineage,
    mesh::{Material, PolyMesh, Vec3},
    poly,
};
use golf_boolmesh::{
    prelude::{compute_boolean_with_sources, Manifold, OpType},
    Vec4,
};
use modeling_core::topology::MAX_TRIANGLES;

#[cfg(test)]
fn apply(base: &PolyMesh, tool: &[[f64; 3]], op: u32) -> Result<(PolyMesh, Vec<u32>), String> {
    apply_with_sources(base, tool, op, &Default::default(), &mut Default::default())
}

pub(super) fn apply_with_sources(
    base: &PolyMesh,
    tool: &[[f64; 3]],
    op: u32,
    origins: &crate::references::Origins,
    patches: &mut crate::references::Patches,
) -> Result<(PolyMesh, Vec<u32>), String> {
    let kind = match op {
        0 => OpType::Add,
        1 => OpType::Subtract,
        2 => OpType::Intersect,
        _ => return Err("Unknown boolean operation".into()),
    };
    if tool.len() > MAX_TRIANGLES * 3 || !tool.len().is_multiple_of(3) {
        return Err("Invalid boolean cutter".into());
    }
    let cutter = poly::input(tool, &vec![0; tool.len() / 3])?;
    let id = base
        .faces
        .iter()
        .map(|f| f.op_id)
        .max()
        .unwrap_or(0)
        .checked_add(1)
        .ok_or("Operation id overflow")?;
    let mut owners = Vec::new();
    let model = combine_with_sources(base, &cutter, kind, id, &mut owners)?;
    patches.boolean(origins, base, &cutter, &model, &owners);
    let roles = poly::patches(&model, |_| 0, 1e-10);
    Ok((model, roles))
}

// Keep the polygon owning each triangle in constructor order. The solver's
// sources refer to this order even after internal sorting and simplification.
fn operand(
    mesh: &PolyMesh,
    frame: Option<&CutterFrame>,
) -> Result<(Manifold<Vec4>, Vec<usize>), String> {
    crate::ops::triangle_count(mesh)?;
    poly::validate_closed(mesh)?;
    let positions: Vec<_> = mesh
        .verts
        .iter()
        .flat_map(|&p| frame.map_or(p, |f| f.local(p)).to_array())
        .collect();
    let mut indices = Vec::new();
    let mut owners = Vec::new();
    let mut colors = Vec::new();
    let painted = mesh.faces.iter().any(|f| !f.colors.is_empty());
    for (fi, face) in mesh.faces.iter().enumerate() {
        let triangles = mesh.triangulate_face_corners(fi);
        if triangles.len() != face.verts.len() - 2 {
            return Err("Incomplete boolean operand".into());
        }
        for triangle in triangles {
            owners.push(fi);
            for corner in triangle {
                indices.push(face.verts[corner]);
                if painted {
                    colors.push(Vec4::from_array(
                        face.colors
                            .get(corner)
                            .copied()
                            .unwrap_or([1.; 4])
                            .map(f64::from),
                    ));
                }
            }
        }
    }
    // Avoid passing known crossing shells to the boolean solver.
    let triangles = indices
        .as_chunks::<3>()
        .0
        .iter()
        .zip(&owners)
        .map(|(&ids, face)| {
            crate::intersections::Triangle::new(
                *face as u64,
                ids.map(|v| v as u64),
                ids.map(|i| mesh.verts[i]),
            )
        })
        .collect();
    if !crate::intersections::scan(triangles, true).0.is_empty() {
        return Err("Self-intersecting boolean operand".into());
    }
    let solid = Manifold::new_with_values(&positions, &indices, &colors)?;
    if solid.nf != owners.len() {
        return Err("Collapsed boolean operand".into());
    }
    Ok((solid, owners))
}

// Rounding a rotated tool to packet coordinates can leave its opposite
// faces a few ulps out of parallel. In a cutter-local orthonormal frame,
// points on the same supporting plane can share an exact coordinate.
struct CutterFrame {
    basis: glam::DMat3,
    origin: Vec3,
    min: Vec3,
    max: Vec3,
}
impl CutterFrame {
    fn new(m: &PolyMesh) -> Self {
        let f = &m.faces[0].verts;
        let origin = m.verts[f[0]];
        let normal = m.face_normal(0);
        let tangent = normal.cross(m.verts[f[1]] - origin).normalize();
        let basis = glam::DMat3::from_cols(tangent.cross(normal), tangent, normal);
        let mut min = Vec3::ZERO;
        let mut max = Vec3::ZERO;
        for &p in &m.verts {
            let q = basis.transpose() * (p - origin);
            min = min.min(q);
            max = max.max(q);
        }
        Self {
            basis,
            origin,
            min,
            max,
        }
    }
    fn local(&self, p: Vec3) -> Vec3 {
        let mut q = self.basis.transpose() * (p - self.origin);
        for i in 0..3 {
            let tol = f32::EPSILON as f64 * (self.max[i] - self.min[i]);
            for limit in [self.min[i], self.max[i]] {
                if (q[i] - limit).abs() <= tol {
                    q[i] = limit;
                }
            }
        }
        q
    }
}

// Test the actual packet coordinates: an opposite coplanar pair shares
// an edge with both triangles covering the same side of it.
fn folded(solid: &Manifold<Vec4>) -> bool {
    let normals: Vec<_> = solid
        .hs
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| {
            let [a, b, c] = t.each_ref().map(|h| solid.ps[h.tail].as_vec3().as_dvec3());
            (b - a).cross(c - a)
        })
        .collect();
    solid.hs.iter().enumerate().any(|(i, h)| {
        let (a, b) = (normals[i / 3], normals[h.pair / 3]);
        i < h.pair && a.dot(b) < 0. && a.cross(b) == Vec3::ZERO
    })
}

pub(super) fn combine(
    base: &PolyMesh,
    cutter: &PolyMesh,
    kind: OpType,
    id: u32,
) -> Result<PolyMesh, String> {
    combine_with_sources(base, cutter, kind, id, &mut Vec::new())
}

fn combine_with_sources(
    base: &PolyMesh,
    cutter: &PolyMesh,
    kind: OpType,
    id: u32,
    owners: &mut Vec<Option<(bool, usize)>>,
) -> Result<PolyMesh, String> {
    let subtract = kind == OpType::Subtract;
    // Retry only a folded result in the tool frame, once.
    let mut frame: Option<CutterFrame> = None;
    let (solid, sources, left_faces, right_faces) = loop {
        let (left, left_faces) = operand(base, frame.as_ref())?;
        let (right, right_faces) = operand(cutter, frame.as_ref())?;
        let op = if subtract {
            OpType::Subtract
        } else if kind == OpType::Add {
            OpType::Add
        } else {
            OpType::Intersect
        };
        let (mut solid, sources) = compute_boolean_with_sources(&left, &right, op)
            .map_err(|e| format!("Boolean failed: {e}"))?;
        if !(4..=MAX_TRIANGLES).contains(&solid.nf) || solid.nv > 3 * MAX_TRIANGLES {
            return Err("Empty or oversized boolean result".into());
        }
        if let Some(frame) = &frame {
            for p in &mut solid.ps {
                *p = frame.basis * *p + frame.origin;
            }
        }
        if !folded(&solid) {
            break (solid, sources, left_faces, right_faces);
        }
        if frame.is_some() {
            return Err("Folded boolean surface".into());
        }
        frame = Some(CutterFrame::new(cutter));
    };
    // Cloned tables keep base surface/material references and lineage IDs valid.
    let mut model = base.clone();
    model.faces.clear();
    model.verts = solid.ps;
    let mut tool_materials = std::collections::BTreeMap::new();
    for (i, tri) in solid.hs.as_chunks::<3>().0.iter().enumerate() {
        let fi = model.add_face(tri.iter().map(|h| h.tail).collect(), id, None);
        let Some(source) = sources[i] else {
            owners.push(None);
            continue;
        };
        let tool = source.operand == 1;
        let owner = if tool {
            right_faces[source.triangle]
        } else {
            left_faces[source.triangle]
        };
        owners.push(Some((tool, owner)));
        let original = if tool {
            &cutter.faces[owner]
        } else {
            &base.faces[owner]
        };
        let mat = if tool && (!base.materials.is_empty() || !cutter.materials.is_empty()) {
            if model.materials.is_empty() {
                model.add_material(Material::default());
            }
            *tool_materials.entry(original.mat_id).or_insert_with(|| {
                model.add_material(
                    cutter
                        .materials
                        .get(original.mat_id as usize)
                        .cloned()
                        .unwrap_or_default(),
                )
            })
        } else {
            original.mat_id
        };
        let face = &mut model.faces[fi];
        face.mat_id = mat;
        face.tags = original.tags.clone();
        if !tool {
            face.op_id = original.op_id;
            face.lineage = original.lineage;
            face.surface = original.surface;
        } else if subtract {
            face.add_tag("cut");
            if face.has_tag("cylinder") {
                face.add_tag("bore");
            }
        }
        if original.colors.len() == original.verts.len() {
            face.colors = solid.vals[i * 3..i * 3 + 3]
                .iter()
                .map(|c| c.to_array().map(|v| v.clamp(0., 1.) as f32))
                .collect();
        }
    }
    lineage::restore_uvs(base, &mut model);
    if !subtract {
        lineage::restore_uvs(cutter, &mut model);
    }
    poly::validate_closed(&model)?;
    Ok(model)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::{make_box, MeshInvariants};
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
    fn rotated_cutter_can_fill_its_own_hole_without_folded_walls() {
        let profile = modeling_core::solid::extrude_profile(
            &[[0., 0.], [2., 0.], [2., 1.], [1., 1.], [1., 2.], [0., 2.]],
            1.,
        )
        .unwrap();
        let stream: Vec<_> = profile
            .indices
            .iter()
            .flatten()
            .map(|&i| profile.positions[i as usize].map(f64::from))
            .collect();
        let roles: Vec<_> = profile.faces.iter().map(|&i| i as usize).collect();
        let source = poly::input(&stream, &roles).unwrap();
        let unit = modeling_core::extrude_rectangle(1., 1., 1.).unwrap();
        let (s, c) = 0.3f64.sin_cos();
        let tool: Vec<_> = unit
            .indices
            .iter()
            .flatten()
            .map(|&i| {
                let [x, y, z] = unit.positions[i as usize].map(f64::from);
                [
                    0.5 + 0.5 * (c * x + s * z),
                    2. * y - 0.5,
                    0.5 + 0.5 * (c * z - s * x),
                ]
                .map(|x| x as f32 as f64)
            })
            .collect();
        let (cut, _) = apply(&source, &tool, 1).unwrap();
        assert!((cut.signed_volume() - 2.75).abs() < 1e-6);
        let (joined, _) = apply(&cut, &tool, 0).unwrap();
        assert!((joined.signed_volume() - 3.25).abs() < 1e-6);
        for pair in joined.build_adjacency().edge_faces.values() {
            let &[i, j] = pair.as_slice() else {
                panic!("open edge")
            };
            assert!(joined.face_normal(i).dot(joined.face_normal(j)) > -1. + 1e-12);
        }
        poly::output(&joined).unwrap();
        let (first, _) = apply(&source, &tool, 0).unwrap();
        let (last, _) = apply(&first, &tool, 1).unwrap();
        assert!((last.signed_volume() - 2.75).abs() < 1e-6);
        poly::output(&last).unwrap();
    }

    #[test]
    fn thin_repeated_cut_preserves_volume_and_rejects_crossing_shells() {
        let base = make_box(2., 2., 2., 0);
        let mut cutter = make_box(0.01, 3., 3., 1);
        let once = combine(&base, &cutter, OpType::Subtract, 2).unwrap();
        let twice = combine(&once, &cutter, OpType::Subtract, 3).unwrap();
        for result in [&once, &twice] {
            assert!((MeshInvariants::compute(result).signed_volume - 7.96).abs() < 1e-6);
        }
        cutter.translate(Vec3::new(0.2, 0.1, 0.1));
        let mut broken = base.clone();
        let offset = broken.verts.len();
        broken.verts.extend(cutter.verts);
        for f in cutter.faces {
            broken.add_face(f.verts.iter().map(|i| i + offset).collect(), 1, None);
        }
        assert!(matches!(operand(&broken,None),Err(e) if e.contains("Self-intersecting")));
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
                    (a - b).length()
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
