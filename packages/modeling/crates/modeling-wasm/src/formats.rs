mod glb;
mod png;
mod step;
mod three_mf;
use crate::mesh::{PolyMesh, Vec3};
use std::collections::HashMap;
use std::fmt::Write;
const MAX_IMPORT_BYTES: usize = 4 * 1024 * 1024;
const LIMIT: usize = modeling_core::topology::MAX_TRIANGLES;

pub fn import(bytes: &[u8], format: &str) -> Result<PolyMesh, String> {
    if bytes.len() > MAX_IMPORT_BYTES {
        return Err("Import too large".into());
    }
    let mut mesh = match format {
        "obj" => import_obj(bytes),
        "stl" => import_stl(bytes),
        "glb" => glb::import_glb(bytes),
        _ => Err("Unsupported import format".into()),
    }?;
    mesh.compact_unused_verts();
    mesh.tag_directions();
    Ok(mesh)
}

fn obj_index(s: &str, len: usize) -> Result<usize, String> {
    let n = s.parse::<i64>().map_err(|_| "Invalid OBJ index")?;
    let slot = if n > 0 { n - 1 } else { len as i64 + n };
    if !(0..len as i64).contains(&slot) {
        return Err("Invalid OBJ index".into());
    }
    Ok(slot as usize)
}
fn import_obj(bytes: &[u8]) -> Result<PolyMesh, String> {
    let s = std::str::from_utf8(bytes).map_err(|_| "Invalid OBJ text")?;
    let mut m = PolyMesh::new();
    let mut triangles = 0usize;
    let mut coords = Vec::new();
    let mut vertices = Vec::new();
    let mut welded = HashMap::new();
    for line in s.lines() {
        let mut w = line.split_whitespace();
        match w.next() {
            Some("v") => {
                if vertices.len() >= LIMIT * 3 {
                    return Err("Too many vertices".into());
                }
                let p: Vec<f64> = w.take(3).map(|v| v.parse().unwrap_or(f64::NAN)).collect();
                if p.len() != 3 || p.iter().any(|v| !v.is_finite()) {
                    return Err("Invalid vertex".into());
                }
                let v = Vec3::new(p[0], p[1], p[2]);
                let key = v.to_array().map(|c| (c + 0.).to_bits());
                vertices.push(*welded.entry(key).or_insert_with(|| m.add_vert(v)));
            }
            Some("vt") => {
                if coords.len() >= LIMIT * 3 {
                    return Err("Too many UVs".into());
                }
                let uv: [f32; 2] =
                    std::array::from_fn(|_| w.next().unwrap_or("0").parse().unwrap_or(f32::NAN));
                if !uv.iter().all(|x| x.is_finite()) {
                    return Err("Invalid OBJ UV".into());
                }
                coords.push(uv);
            }
            Some("f") => {
                let mut face = Vec::new();
                let mut uvs = Vec::new();
                for token in w.take_while(|t| !t.starts_with('#')) {
                    if face.len() >= modeling_core::solid::LIMIT {
                        return Err("Face too large".into());
                    }
                    let mut fields = token.split('/');
                    face.push(vertices[obj_index(fields.next().unwrap_or(""), vertices.len())?]);
                    if let Some(tex) = fields.next().filter(|v| !v.is_empty()) {
                        uvs.push(coords[obj_index(tex, coords.len())?]);
                    }
                }
                if face.len() < 3 || (!uvs.is_empty() && uvs.len() != face.len()) {
                    return Err("Invalid face or incomplete UVs".into());
                }
                triangles += face.len() - 2;
                if triangles > LIMIT {
                    return Err("Too many triangles".into());
                }
                let fi = m.add_face(face, 0, None);
                m.faces[fi].uvs = uvs;
            }
            _ => {}
        }
    }
    if m.faces.is_empty() {
        return Err("Empty mesh".into());
    }
    Ok(m)
}
fn import_stl(bytes: &[u8]) -> Result<PolyMesh, String> {
    let mut m = PolyMesh::new();
    let mut vertices: HashMap<[u64; 3], usize> = HashMap::new();
    let mut add = |p: [f64; 3], m: &mut PolyMesh| -> Result<usize, String> {
        if p.iter().any(|x| !x.is_finite()) {
            return Err("Invalid vertex".into());
        }
        let key = p.map(|x| if x == 0.0 { 0 } else { x.to_bits() });
        Ok(*vertices
            .entry(key)
            .or_insert_with(|| m.add_vert(Vec3::new(p[0], p[1], p[2]))))
    };
    if bytes.len() >= 84 {
        let count = u32::from_le_bytes(bytes[80..84].try_into().unwrap()) as usize;
        if count.checked_mul(50).and_then(|n| n.checked_add(84)) == Some(bytes.len()) {
            if count > LIMIT {
                return Err("Too many triangles".into());
            }
            for tri in bytes[84..].as_chunks::<50>().0 {
                let mut face = Vec::new();
                for v in tri[12..48].as_chunks::<12>().0 {
                    let p = std::array::from_fn(|i| {
                        f32::from_le_bytes(v[i * 4..i * 4 + 4].try_into().unwrap()) as f64
                    });
                    face.push(add(p, &mut m)?);
                }
                m.add_face(face, 0, None);
            }
            if m.faces.is_empty() {
                return Err("Empty mesh".into());
            }
            return Ok(m);
        }
    }
    let s = std::str::from_utf8(bytes).map_err(|_| "Invalid STL")?;
    let mut face = Vec::new();
    for line in s.lines() {
        let mut w = line.split_whitespace();
        if w.next() == Some("vertex") {
            let p: Vec<f64> = w.map(|x| x.parse().unwrap_or(f64::NAN)).collect();
            if p.len() != 3 {
                return Err("Invalid STL vertex".into());
            }
            face.push(add([p[0], p[1], p[2]], &mut m)?);
            if face.len() == 3 {
                if m.faces.len() >= LIMIT {
                    return Err("Too many triangles".into());
                }
                m.add_face(std::mem::take(&mut face), 0, None);
            }
        }
    }
    if !face.is_empty() || m.faces.is_empty() {
        return Err("Invalid STL".into());
    }
    Ok(m)
}
fn triangles(m: &PolyMesh) -> Result<Vec<[usize; 3]>, String> {
    let mut out = Vec::new();
    for i in 0..m.faces.len() {
        let t = m.triangulate_face(i);
        if t.len() + 2 != m.faces[i].verts.len() {
            return Err("Invalid polygon".into());
        }
        if out.len() + t.len() > LIMIT {
            return Err("Too many triangles".into());
        }
        for tri in t {
            if tri.iter().any(|&v| v >= m.verts.len()) {
                return Err("Invalid mesh index".into());
            }
            out.push(tri)
        }
    }
    if out.is_empty() {
        return Err("Empty mesh".into());
    }
    Ok(out)
}
fn crc32(b: &[u8]) -> u32 {
    let mut c = !0u32;
    for &v in b {
        c ^= v as u32;
        for _ in 0..8 {
            c = (c >> 1) ^ (0xedb88320u32 & (0u32.wrapping_sub(c & 1)));
        }
    }
    !c
}
pub fn output(m: &PolyMesh, kind: usize) -> Result<Vec<u8>, String> {
    if m.verts.len() > LIMIT * 3 || m.verts.iter().any(|p| !p.is_finite()) {
        return Err("Invalid vertices".into());
    }
    match kind {
        2 => return png::encode(m, &triangles(m)?),
        5 => return three_mf::encode(m, &triangles(m)?),
        6 => return step::encode(m, &triangles(m)?),
        7 => return glb::encode(m),
        _ => {}
    }
    let mut s = String::new();
    match kind {
        3 => {
            s.push_str("# DreamBird OBJ\n");
            for p in &m.verts {
                writeln!(s, "v {} {} {}", p.x, p.y, p.z).unwrap();
            }
            let mut tex = 1;
            for f in &m.faces {
                let has_uv = f.uvs.len() == f.verts.len();
                if has_uv {
                    for [u, v] in &f.uvs {
                        writeln!(s, "vt {u} {v}").unwrap();
                    }
                }
                s.push('f');
                for i in &f.verts {
                    write!(s, " {}", i + 1).unwrap();
                    if has_uv {
                        write!(s, "/{tex}").unwrap();
                        tex += 1;
                    }
                }
                s.push('\n');
            }
        }
        4 => {
            let mut tris = Vec::new();
            for i in 0..m.faces.len() {
                for t in m.triangulate_face(i) {
                    if tris.len() >= LIMIT {
                        return Err("Too many triangles".into());
                    }
                    tris.push((i, t));
                }
            }
            let mut out = vec![0u8; 80];
            out[..9].copy_from_slice(b"DreamBird");
            out.extend((tris.len() as u32).to_le_bytes());
            for (i, tri) in tris {
                let n = m.face_normal(i);
                for p in std::iter::once(n).chain(tri.into_iter().map(|v| m.verts[v])) {
                    for v in [p.x, p.y, p.z] {
                        let f = v as f32;
                        if !f.is_finite() {
                            return Err("Invalid vertex".into());
                        }
                        out.extend(f.to_le_bytes());
                    }
                }
                out.extend(0u16.to_le_bytes());
            }
            return Ok(out);
        }
        1 => {
            // Front, plan and right elevation share the same physical scale.
            let (min, max) = m.bounds();
            let d = max - min;
            let scale = 470. / d.max_element().max(1e-9);
            s.push_str(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 1120"><title>DreamBird Workbench</title><rect width="1120" height="1120" fill="white"/>"##);
            let edges = m.build_adjacency();
            let normals: Vec<_> = (0..m.faces.len()).map(|i| m.face_normal(i)).collect();
            for (x, y, cx, cy) in [(0, 1, 280., 265.), (0, 2, 280., 815.), (1, 2, 840., 815.)] {
                let project = |v: usize| {
                    let p = (m.verts[v] - (min + max) * 0.5) * scale;
                    (cx + p[x], cy - p[y])
                };
                s.push_str(r##"<path stroke="#164c7e" stroke-width="1.6" fill="none" d=""##);
                for (&(a, b), adj) in &edges.edge_faces {
                    if matches!(adj.as_slice(),[i,j] if normals[*i].dot(normals[*j])>1.-1e-10) {
                        continue;
                    }
                    let (u, v) = project(a);
                    let (r, t) = project(b);
                    if (u - r).abs() + (v - t).abs() > 1e-6 {
                        write!(s, "M{u:.3} {v:.3}L{r:.3} {t:.3}").unwrap();
                    }
                }
                write!(s,r##""/><text x="{cx}" y="{}" text-anchor="middle" font-size="18" fill="#164c7e">{:.3} m × {:.3} m</text>"##,cy+264.,d[x],d[y]).unwrap();
            }
            s.push_str("</svg>");
        }
        _ => return Err("Unsupported output format".into()),
    }
    Ok(s.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn outputs_have_signatures() {
        let m = crate::mesh::make_box(1., 2., 3., 0);
        assert!(output(&m, 2).unwrap().starts_with(b"\x89PNG"));
        assert!(output(&m, 5).unwrap().starts_with(b"PK\x03\x04"));
        assert!(output(&m, 6).unwrap().starts_with(b"ISO-10303-21"));
    }

    #[test]
    fn import_checks_file_size_and_triangle_count_independently() {
        let obj = b"v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n#";
        let mut bytes = obj.to_vec();
        bytes.resize(MAX_IMPORT_BYTES, b'x');
        assert_eq!(import(&bytes, "obj").unwrap().faces.len(), 1);
        bytes.push(b'x');
        assert_eq!(
            import(&bytes, "obj").err().as_deref(),
            Some("Import too large")
        );

        for count in [LIMIT, LIMIT + 1] {
            let mut bytes = vec![0; 84 + count * 50];
            bytes[80..84].copy_from_slice(&(count as u32).to_le_bytes());
            for triangle in bytes[84..].as_chunks_mut::<50>().0 {
                triangle[24..28].copy_from_slice(&1f32.to_le_bytes());
                triangle[40..44].copy_from_slice(&1f32.to_le_bytes());
            }
            let result = import(&bytes, "stl");
            if count == LIMIT {
                assert_eq!(result.unwrap().faces.len(), LIMIT);
            } else {
                assert_eq!(result.err().as_deref(), Some("Too many triangles"));
            }
        }
    }

    #[test]
    fn obj_corner_coordinates_have_independent_indices() {
        let mut m = crate::mesh::make_box(1., 2., 3., 1);
        crate::modifiers::unwrap(&mut m, 45., 0.01).unwrap();
        let next = import(&output(&m, 3).unwrap(), "obj").unwrap();
        for (a, b) in m.faces.iter().zip(next.faces.iter()) {
            assert_eq!(a.uvs, b.uvs);
            assert_eq!(a.verts, b.verts);
        }
        let relative = "v 0 0 0\nv 1 0 0\nv 1 1 0\nvt 1 0\nf -3/-1 -2/-1 -1/-1";
        let m = import(relative.as_bytes(), "obj").unwrap();
        assert_eq!(m.faces[0].uvs, vec![[1., 0.]; 3]);
        assert!(import(relative.replace("-3/-1", "-3/-2").as_bytes(), "obj").is_err());
    }
}
