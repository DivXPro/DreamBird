//! Scan-convert the surface into a grid of occupied cells, then construct
//! the oriented boundary of their union. Grid vertices are shared by index.
use super::{PolyMesh, Vec3, LIMIT_ERROR, MAX_TRIANGLES};
use std::collections::BTreeMap;

const MAX_CELLS: usize = 1 << 20;
const MAX_SAMPLES: usize = 1 << 22;

pub(super) fn remesh(m: &PolyMesh, step: f64) -> Result<PolyMesh, String> {
    if !step.is_finite() || step <= 0. {
        return Err("Expected positive voxel size".into());
    }
    let (min, max) = m.bounds();
    let extent = (max - min) / step;
    if !extent.is_finite() || extent.max_element() > 512. {
        return Err(LIMIT_ERROR.into());
    }
    let dims = extent.to_array().map(|s| (s.round() as usize).max(1));
    let [nx, ny, nz] = dims;
    let cells = nx * ny * nz;
    if cells > MAX_CELLS {
        return Err(LIMIT_ERROR.into());
    }
    let origin = (min + max - Vec3::from_array(dims.map(|s| s as f64)) * step) * 0.5;
    let mut occupied = vec![false; cells];
    let index = |[x, y, z]: [usize; 3]| x + nx * (y + ny * z);
    let mut budget = MAX_SAMPLES;
    for (i, f) in m.faces.iter().enumerate() {
        let triangles = m.triangulate_face(i);
        if triangles.len() != f.verts.len() - 2 {
            return Err("Invalid voxel input".into());
        }
        for tri in triangles {
            let [a, mut b, mut c] = tri.map(|j| (m.verts[j] - origin) / step);
            let mut area = (b - a).cross(c - a).z;
            if area.abs() <= 1e-14 {
                continue;
            }
            if area < 0. {
                std::mem::swap(&mut b, &mut c);
                area = -area;
            }
            let lo = a.min(b).min(c).floor();
            let hi = a.max(b).max(c).ceil();
            let xs = lo.x as usize..(hi.x as usize).min(nx);
            let ys = lo.y as usize..(hi.y as usize).min(ny);
            budget = budget.checked_sub(xs.len() * ys.len()).ok_or(LIMIT_ERROR)?;
            for y in ys {
                for x in xs.clone() {
                    let p = Vec3::new(x as f64 + 0.5, y as f64 + 0.5, 0.);
                    // Canonical edge order makes adjacent triangles agree
                    // exactly on whether the ray falls on their shared edge.
                    let edge = |u: Vec3, v: Vec3| {
                        let forward = u.y < v.y || (u.y == v.y && u.x < v.x);
                        let d = if forward {
                            (v - u).cross(p - u).z
                        } else {
                            -(u - v).cross(p - v).z
                        };
                        (d, d > 0. || (d == 0. && forward))
                    };
                    let (wa, ia) = edge(b, c);
                    let (wb, ib) = edge(c, a);
                    let (wc, ic) = edge(a, b);
                    if ia && ib && ic {
                        let height = (wa * a.z + wb * b.z + wc * c.z) / area;
                        let z = (height - 0.5).ceil() as usize;
                        if z < nz {
                            occupied[index([x, y, z])] ^= true;
                        }
                    }
                }
            }
        }
    }
    // Prefix XOR along Z turns ray crossings into inside/outside parity.
    for i in nx * ny..cells {
        occupied[i] ^= occupied[i - nx * ny];
    }
    let mut mesh = PolyMesh::new();
    let mut ids = BTreeMap::new();
    for (i, &inside) in occupied.iter().enumerate() {
        if !inside {
            continue;
        }
        let p = [i % nx, (i / nx) % ny, i / (nx * ny)];
        for axis in 0..3 {
            for positive in [false, true] {
                let mut neighbor = p;
                neighbor[axis] = if positive {
                    p[axis] + 1
                } else {
                    p[axis].wrapping_sub(1)
                };
                if neighbor[axis] < dims[axis] && occupied[index(neighbor)] {
                    continue;
                }
                if mesh.faces.len() >= MAX_TRIANGLES / 2 {
                    return Err(LIMIT_ERROR.into());
                }
                let mut corners = Vec::with_capacity(4);
                for (u, v) in [(0, 0), (1, 0), (1, 1), (0, 1)] {
                    let mut q = p;
                    q[axis] += usize::from(positive);
                    q[(axis + 1) % 3] += u;
                    q[(axis + 2) % 3] += v;
                    corners.push(*ids.entry(q).or_insert_with(|| {
                        mesh.add_vert(origin + Vec3::from_array(q.map(|j| j as f64)) * step)
                    }));
                }
                if !positive {
                    corners.reverse();
                }
                mesh.add_face(corners, 0, None);
            }
        }
    }
    if mesh.faces.is_empty() {
        return Err("Voxel size too large for this mesh".into());
    }
    mesh.tag_directions();
    Ok(mesh)
}
