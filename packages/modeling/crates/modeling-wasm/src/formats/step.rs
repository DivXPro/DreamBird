use super::{HashMap, PolyMesh, Vec3, Write, LIMIT};
// A STEP closed shell is a single edge-connected boundary. Match each
// oriented edge to exactly one reverse, including triangulation diagonals.
fn step_shells(tris: &[[usize; 3]]) -> Result<Vec<Vec<usize>>, String> {
    let edges = |[a, b, c]: [usize; 3]| [(a, b), (b, c), (c, a)];
    let mut owners = HashMap::with_capacity(tris.len() * 3);
    for (i, &t) in tris.iter().enumerate() {
        for edge in edges(t) {
            if owners.insert(edge, i).is_some() {
                return Err("Non-manifold STEP edge".into());
            }
        }
    }
    let mut shells = Vec::new();
    let mut seen = vec![false; tris.len()];
    for start in 0..tris.len() {
        if seen[start] {
            continue;
        }
        let mut shell = vec![start];
        seen[start] = true;
        let mut cursor = 0;
        while cursor < shell.len() {
            for (a, b) in edges(tris[shell[cursor]]) {
                let &next = owners.get(&(b, a)).ok_or("Open STEP shell")?;
                if !seen[next] {
                    seen[next] = true;
                    shell.push(next);
                }
            }
            cursor += 1;
        }
        shells.push(shell);
    }
    Ok(shells)
}

struct StepShell {
    faces: Vec<usize>,
    volume: f64,
    min: Vec3,
    max: Vec3,
    voids: Vec<usize>,
}

// The mesh winds its cavity surfaces inward. STEP references an outward
// CLOSED_SHELL through an ORIENTED_CLOSED_SHELL with reversed orientation.
fn step_boundaries(m: &PolyMesh, tris: &mut [[usize; 3]]) -> Result<Vec<StepShell>, String> {
    let mut shells = Vec::new();
    for faces in step_shells(tris)? {
        let origin = m.verts[tris[faces[0]][0]];
        let (mut min, mut max) = (origin, origin);
        let mut volume = 0.;
        for &i in &faces {
            let [a, b, c] = tris[i].map(|v| {
                min = min.min(m.verts[v]);
                max = max.max(m.verts[v]);
                m.verts[v] - origin
            });
            volume += a.dot(b.cross(c)) / 6.;
        }
        if !volume.is_finite() || volume == 0. {
            return Err("Invalid STEP shell volume".into());
        }
        if volume < 0. {
            for &i in &faces {
                tris[i].swap(1, 2);
            }
        }
        shells.push(StepShell {
            faces,
            volume,
            min,
            max,
            voids: Vec::new(),
        });
    }
    // A cavity belongs to the smallest enclosing positive shell. Bounds
    // reject disjoint copies cheaply, even when many parts are patterned.
    shells.sort_by(|a, b| a.volume.total_cmp(&b.volume));
    let count = shells.partition_point(|s| s.volume < 0.);
    if count == 0 {
        return Ok(shells);
    }
    let (holes, bodies) = shells.split_at_mut(count);
    let mut work = 128 * LIMIT;
    for (index, hole) in holes.iter().enumerate() {
        let sample = m.verts[tris[hole.faces[0]][0]];
        let mut found = false;
        for body in bodies.iter_mut() {
            work = work
                .checked_sub(1)
                .ok_or("STEP containment limit exceeded")?;
            if !body.min.cmplt(hole.min).all() || !body.max.cmpgt(hole.max).all() {
                continue;
            }
            work = work
                .checked_sub(body.faces.len())
                .ok_or("STEP containment limit exceeded")?;
            let boundary: Vec<_> = body
                .faces
                .iter()
                .map(|&i| tris[i].map(|v| m.verts[v]))
                .collect();
            if crate::reports::inside(sample, &boundary) {
                body.voids.push(index);
                found = true;
                break;
            }
        }
        if !found {
            return Err("Uncontained STEP void".into());
        }
    }
    Ok(shells)
}

pub(super) fn encode(m: &PolyMesh, tris: &[[usize; 3]]) -> Result<Vec<u8>, String> {
    let mut tris = tris.to_vec();
    let shells = step_boundaries(m, &mut tris)?;
    let mut s=String::from("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('DreamBird faceted mesh'),'2;1');\nFILE_NAME('model.step','',(''),(''),'DreamBird','DreamBird','');\nFILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));\nENDSEC;\nDATA;\n");
    let mut id = 1usize;
    let mut points = Vec::new();
    for p in &m.verts {
        writeln!(
            s,
            "#{id}=CARTESIAN_POINT('',({:.12E},{:.12E},{:.12E}));",
            p.x * 1000.,
            p.y * 1000.,
            p.z * 1000.
        )
        .unwrap();
        points.push(id);
        id += 1;
    }
    let mut faces = Vec::with_capacity(tris.len());
    for t in tris {
        // A polygon loop defines only the trim. Give each facet an explicit
        // supporting plane with its positive normal following the winding.
        let [a, b, c] = t.map(|i| m.verts[i]);
        let normal = (b - a)
            .cross(c - a)
            .try_normalize()
            .ok_or("Degenerate STEP face")?;
        let tangent = (b - a).normalize();
        let axis = id;
        for d in [normal, tangent] {
            writeln!(
                s,
                "#{id}=DIRECTION('',({:.15E},{:.15E},{:.15E}));",
                d.x, d.y, d.z
            )
            .unwrap();
            id += 1;
        }
        let placement = id;
        writeln!(
            s,
            "#{id}=AXIS2_PLACEMENT_3D('',#{},#{axis},#{});",
            points[t[0]],
            axis + 1
        )
        .unwrap();
        id += 1;
        let plane = id;
        writeln!(s, "#{id}=PLANE('',#{placement});").unwrap();
        id += 1;
        let poly = id;
        writeln!(
            s,
            "#{id}=POLY_LOOP('',(#{},#{},#{}));",
            points[t[0]], points[t[1]], points[t[2]]
        )
        .unwrap();
        id += 1;
        let bound = id;
        writeln!(s, "#{id}=FACE_OUTER_BOUND('',#{poly},.T.);").unwrap();
        id += 1;
        faces.push(id);
        writeln!(s, "#{id}=FACE_SURFACE('',(#{bound}),#{plane},.T.);").unwrap();
        id += 1;
    }
    let mut void_ids = Vec::new();
    let mut breps = String::new();
    for component in shells {
        let shell = id;
        write!(s, "#{id}=CLOSED_SHELL('',(").unwrap();
        for (i, index) in component.faces.into_iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            write!(s, "#{}", faces[index]).unwrap();
        }
        s.push_str("));\n");
        id += 1;
        if component.volume < 0. {
            void_ids.push(id);
            writeln!(s, "#{id}=ORIENTED_CLOSED_SHELL('',*,#{shell},.F.);").unwrap();
        } else {
            if !breps.is_empty() {
                breps.push(',');
            }
            write!(breps, "#{id}").unwrap();
            if component.voids.is_empty() {
                writeln!(s, "#{id}=FACETED_BREP('',#{shell});").unwrap();
            } else {
                write!(s, "#{id}=BREP_WITH_VOIDS('',#{shell},(").unwrap();
                for (i, hole) in component.voids.iter().enumerate() {
                    if i > 0 {
                        s.push(',');
                    }
                    write!(s, "#{}", void_ids[*hole]).unwrap();
                }
                s.push_str("));\n");
            }
        }
        id += 1;
    }
    let length = id;
    writeln!(
        s,
        "#{id}=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));"
    )
    .unwrap();
    id += 1;
    let angle = id;
    writeln!(
        s,
        "#{id}=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));"
    )
    .unwrap();
    id += 1;
    let solid = id;
    writeln!(
        s,
        "#{id}=(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT());"
    )
    .unwrap();
    id += 1;
    let uncertainty = id;
    writeln!(s,"#{id}=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-6),#{length},'distance_accuracy_value','');").unwrap();
    id += 1;
    let context = id;
    writeln!(s,"#{id}=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#{uncertainty})) GLOBAL_UNIT_ASSIGNED_CONTEXT((#{length},#{angle},#{solid})) REPRESENTATION_CONTEXT('','3D')); ").unwrap();
    id += 1;
    let rep = id;
    // A mixed representation may contain both faceted and void-bearing solids.
    let kind = if void_ids.is_empty() {
        "FACETED_BREP_SHAPE_REPRESENTATION"
    } else {
        "SHAPE_REPRESENTATION"
    };
    writeln!(s, "#{id}={kind}('',({breps}),#{context});").unwrap();
    id += 1;
    let app = id;
    writeln!(s,"#{id}=APPLICATION_CONTEXT('configuration controlled 3d designs of mechanical parts and assemblies');").unwrap();
    id += 1;
    let pc = id;
    writeln!(s, "#{id}=PRODUCT_CONTEXT('',#{app},'mechanical');").unwrap();
    id += 1;
    let product = id;
    writeln!(s, "#{id}=PRODUCT('DreamBird','DreamBird','',(#{pc}));").unwrap();
    id += 1;
    let formation = id;
    writeln!(
        s,
        "#{id}=PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',#{product},.NOT_KNOWN.);"
    )
    .unwrap();
    id += 1;
    let dc = id;
    writeln!(
        s,
        "#{id}=PRODUCT_DEFINITION_CONTEXT('part definition',#{app},'design');"
    )
    .unwrap();
    id += 1;
    let definition = id;
    writeln!(
        s,
        "#{id}=PRODUCT_DEFINITION('design','',#{formation},#{dc});"
    )
    .unwrap();
    id += 1;
    let shape = id;
    writeln!(s, "#{id}=PRODUCT_DEFINITION_SHAPE('','',#{definition});").unwrap();
    id += 1;
    writeln!(
        s,
        "#{id}=SHAPE_DEFINITION_REPRESENTATION(#{shape},#{rep});\nENDSEC;\nEND-ISO-10303-21;"
    )
    .unwrap();
    Ok(s.into_bytes())
}
#[cfg(test)]
mod tests {
    use super::super::output;
    use super::*;
    #[test]
    fn step_exports_planar_facets_and_separate_solids() {
        let mut pair = crate::mesh::make_box(1., 1., 1., 0);
        let mut second = pair.clone();
        second.translate(3. * Vec3::X);
        pair.append_mesh(&second);
        let data = String::from_utf8(output(&pair, 6).unwrap()).unwrap();
        assert_eq!(data.matches("=FACE_SURFACE(").count(), 24);
        assert_eq!(data.matches("=PLANE(").count(), 24);
        assert_eq!(data.matches("=CLOSED_SHELL(").count(), 2);
        assert_eq!(data.matches("=FACETED_BREP(").count(), 2);
        pair.faces.pop();
        assert!(output(&pair, 6).is_err());
    }
    #[test]
    fn step_groups_cavities_with_their_own_solids() {
        let mut cavity = crate::mesh::make_box(0.5, 0.5, 0.5, 0);
        for f in &mut cavity.faces {
            f.reverse();
        }
        assert!(output(&cavity, 6).is_err());
        let mut solid = crate::mesh::make_box(1., 1., 1., 0);
        solid.append_mesh(&cavity);
        let mut second = solid.clone();
        second.translate(3. * Vec3::X);
        solid.append_mesh(&second);
        let data = String::from_utf8(output(&solid, 6).unwrap()).unwrap();
        assert_eq!(data.matches("=ORIENTED_CLOSED_SHELL(").count(), 2);
        assert_eq!(data.matches("=BREP_WITH_VOIDS(").count(), 2);
        assert!(!data.contains("=FACETED_BREP("));
    }
}
