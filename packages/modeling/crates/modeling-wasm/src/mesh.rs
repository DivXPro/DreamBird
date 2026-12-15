//! Welded Z-up control cage. Indices identify geometry, while shading and
//! texture channels live on corners so a seam never disconnects the solid.
pub use glam::DVec3 as Vec3;
use glam::{DMat3, DQuat};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq)]
pub struct Material {
    pub name: String,
    pub color: [f32; 4],
}
impl Default for Material {
    fn default() -> Self {
        Self {
            name: String::new(),
            color: [1.; 4],
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Plane {
    point: Vec3,
    normal: Vec3,
}
impl Plane {
    pub fn signed_distance(&self, p: Vec3) -> f64 {
        self.normal.dot(p - self.point)
    }
}
#[derive(Debug, Clone, Copy)]
pub struct SurfaceRef {
    pub id: u32,
    pub same_sense: bool,
}
impl SurfaceRef {
    pub fn new(id: u32, same_sense: bool) -> Self {
        Self { id, same_sense }
    }
}

#[derive(Default, Clone, Debug)]
pub struct Face {
    pub verts: Vec<usize>,
    pub tags: Vec<String>,
    pub op_id: u32,
    pub lineage: u64,
    pub mat_id: u32,
    pub surface: Option<SurfaceRef>,
    pub uvs: Vec<[f32; 2]>,
    pub colors: Vec<[f32; 4]>,
}
impl Face {
    pub fn add_tag(&mut self, tag: impl Into<String>) {
        let t = tag.into();
        if !self.has_tag(&t) {
            self.tags.push(t)
        }
    }
    pub fn has_tag(&self, name: &str) -> bool {
        self.tags.iter().any(|s| s == name)
    }
    pub fn reverse(&mut self) {
        self.verts.reverse();
        self.uvs.reverse();
        self.colors.reverse();
    }
    fn edges(&self) -> impl Iterator<Item = (usize, usize)> + '_ {
        self.verts
            .iter()
            .copied()
            .zip(self.verts.iter().copied().cycle().skip(1))
    }
}
#[derive(Debug, Clone, Default)]
pub struct PolyMesh {
    pub verts: Vec<Vec3>,
    pub faces: Vec<Face>,
    pub materials: Vec<Material>,
    pub surfaces: Vec<Plane>,
    pub smooth_angle_deg: Option<f64>,
    pub weighted_normals: bool,
    pub placement_count: usize,
    last_lineage: u64,
}
pub struct Adjacency {
    pub edge_faces: BTreeMap<(usize, usize), Vec<usize>>,
}
pub fn edge_key(a: usize, b: usize) -> (usize, usize) {
    (a.min(b), a.max(b))
}
pub fn rotation(deg: Vec3) -> DQuat {
    DQuat::from_rotation_z(deg.z.to_radians())
        * DQuat::from_rotation_y(deg.y.to_radians())
        * DQuat::from_rotation_x(deg.x.to_radians())
}

impl PolyMesh {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn alloc_lineage(&mut self) -> u64 {
        self.last_lineage += 1;
        self.last_lineage
    }
    pub fn add_vert(&mut self, v: Vec3) -> usize {
        self.verts.push(v);
        self.verts.len() - 1
    }
    pub fn add_face(
        &mut self,
        verts: Vec<usize>,
        op_id: u32,
        surface: Option<SurfaceRef>,
    ) -> usize {
        let lineage = self.alloc_lineage();
        self.faces.push(Face {
            verts,
            op_id,
            lineage,
            surface,
            ..Face::default()
        });
        self.faces.len() - 1
    }
    pub fn add_material(&mut self, m: Material) -> u32 {
        self.materials.push(m);
        (self.materials.len() - 1) as u32
    }
    pub fn add_surface(&mut self, s: Plane) -> u32 {
        self.surfaces.push(s);
        (self.surfaces.len() - 1) as u32
    }
    pub fn compact_unused_verts(&mut self) {
        let mut ids = vec![usize::MAX; self.verts.len()];
        for f in &self.faces {
            for &i in &f.verts {
                ids[i] = 0;
            }
        }
        let mut n = 0;
        for (i, id) in ids.iter_mut().enumerate() {
            if *id != usize::MAX {
                self.verts[n] = self.verts[i];
                *id = n;
                n += 1;
            }
        }
        self.verts.truncate(n);
        for f in &mut self.faces {
            for i in &mut f.verts {
                *i = ids[*i];
            }
        }
    }
    pub fn append_mesh(&mut self, other: &Self) {
        let offset = self.verts.len();
        let planes = self.surfaces.len() as u32;
        self.verts.extend_from_slice(&other.verts);
        self.surfaces.extend_from_slice(&other.surfaces);
        let same = self.materials == other.materials;
        if !same && self.materials.is_empty() {
            self.add_material(Material::default());
        }
        let base = self.materials.len() as u32;
        if !same {
            if other.materials.is_empty() {
                self.add_material(Material::default());
            } else {
                self.materials.extend_from_slice(&other.materials);
            }
        }
        for f in &other.faces {
            let mut copy = f.clone();
            copy.lineage = self.alloc_lineage();
            for id in &mut copy.verts {
                *id += offset;
            }
            if let Some(s) = &mut copy.surface {
                s.id += planes;
            }
            if !same {
                copy.mat_id += base;
            }
            self.faces.push(copy);
        }
    }
    pub fn translate(&mut self, v: Vec3) {
        for p in &mut self.verts {
            *p += v
        }
        for s in &mut self.surfaces {
            s.point += v
        }
    }
    fn transform(&mut self, m: DMat3) {
        let flip = m.determinant() < 0.;
        let normals = m.inverse().transpose();
        for p in &mut self.verts {
            *p = m * *p;
        }
        for s in &mut self.surfaces {
            s.point = m * s.point;
            s.normal = (normals * s.normal).normalize_or_zero();
        }
        if flip {
            for f in &mut self.faces {
                f.reverse();
            }
        }
    }
    pub fn rotate_deg(&mut self, x: f64, y: f64, z: f64) {
        self.transform(DMat3::from_quat(rotation(Vec3::new(x, y, z))))
    }
    pub fn scale(&mut self, s: Vec3) {
        self.transform(DMat3::from_diagonal(s))
    }
    pub fn bounds(&self) -> (Vec3, Vec3) {
        self.verts
            .iter()
            .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(lo, hi), &v| {
                (lo.min(v), hi.max(v))
            })
    }
    pub fn build_adjacency(&self) -> Adjacency {
        let mut edge_faces = BTreeMap::<_, Vec<_>>::new();
        for (i, face) in self.faces.iter().enumerate() {
            for (a, b) in face.edges() {
                edge_faces.entry(edge_key(a, b)).or_default().push(i)
            }
        }
        Adjacency { edge_faces }
    }
    pub fn face_centroid(&self, fi: usize) -> Vec3 {
        let f = &self.faces[fi];
        f.verts.iter().map(|&i| self.verts[i]).sum::<Vec3>() / f.verts.len() as f64
    }
    fn area_vector(&self, fi: usize) -> Vec3 {
        let f = &self.faces[fi];
        let origin = self.verts[f.verts[0]];
        f.verts[1..]
            .windows(2)
            .map(|ab| (self.verts[ab[0]] - origin).cross(self.verts[ab[1]] - origin))
            .sum()
    }
    pub fn face_normal(&self, fi: usize) -> Vec3 {
        self.area_vector(fi).normalize_or_zero()
    }
    pub fn compute_corner_normals_flat(&self) -> (Vec<Vec3>, Vec<usize>) {
        let areas: Vec<_> = (0..self.faces.len()).map(|i| self.area_vector(i)).collect();
        let normals: Vec<_> = areas.iter().map(|n| n.normalize_or_zero()).collect();
        let mut incident = vec![Vec::new(); self.verts.len()];
        let mut offsets = Vec::with_capacity(self.faces.len());
        let mut total = 0;
        for (i, f) in self.faces.iter().enumerate() {
            offsets.push(total);
            total += f.verts.len();
            for &v in &f.verts {
                incident[v].push(i);
            }
        }
        let mut output = Vec::with_capacity(total);
        let limit = self.smooth_angle_deg.map(|a| a.to_radians().cos() - 1e-12);
        for (i, f) in self.faces.iter().enumerate() {
            let n = normals[i];
            for &v in &f.verts {
                let smooth = limit.and_then(|min_dot| {
                    incident[v]
                        .iter()
                        .copied()
                        .filter(|&j| n.dot(normals[j]) >= min_dot)
                        .map(|j| {
                            if self.weighted_normals {
                                areas[j]
                            } else {
                                normals[j]
                            }
                        })
                        .sum::<Vec3>()
                        .try_normalize()
                });
                output.push(smooth.unwrap_or(n));
            }
        }
        (output, offsets)
    }
    pub fn triangulate_face(&self, fi: usize) -> Vec<[usize; 3]> {
        self.triangulate_face_corners(fi)
            .into_iter()
            .map(|t| t.map(|i| self.faces[fi].verts[i]))
            .collect()
    }
    pub fn triangulate_face_corners(&self, fi: usize) -> Vec<[usize; 3]> {
        let ids = &self.faces[fi].verts;
        let n = ids.len();
        if !(3..=modeling_core::solid::LIMIT).contains(&n) {
            return vec![];
        }
        if n == 3 {
            return vec![[0, 1, 2]];
        }
        let normal = self.face_normal(fi);
        let p = |k: usize| self.verts[ids[k]];
        let side = |a, b, c| (p(b) - p(a)).cross(p(c) - p(a)).dot(normal);
        // Convex profiles dominate the render path. Keep a stable diagonal
        // so editing the same profile produces repeatable triangle IDs.
        if (0..n).all(|i| side(i, (i + 1) % n, (i + 2) % n) > 0.)
            && (1..n - 1).all(|i| side(0, i, i + 1) > 0.)
        {
            return (1..n - 1).map(|i| [0, i, i + 1]).collect();
        }
        let mut ring: Vec<_> = (0..n).collect();
        let mut result = Vec::with_capacity(n - 2);
        let mut budget = n * n * 4;
        while ring.len() > 3 {
            let len = ring.len();
            let mut clipped = false;
            for i in 0..len {
                let [a, b, c] = [(i + len - 1) % len, i, (i + 1) % len].map(|k| ring[k]);
                if side(a, b, c) <= 0. {
                    continue;
                }
                if budget < len {
                    return vec![];
                }
                budget -= len;
                if ring.iter().any(|&q| {
                    ![ids[a], ids[b], ids[c]].contains(&ids[q])
                        && side(a, b, q) >= 0.
                        && side(b, c, q) >= 0.
                        && side(c, a, q) >= 0.
                }) {
                    continue;
                }
                result.push([a, b, c]);
                ring.remove(i);
                clipped = true;
                break;
            }
            if !clipped {
                return vec![];
            }
        }
        if side(ring[0], ring[1], ring[2]) <= 0. {
            return vec![];
        }
        result.push([ring[0], ring[1], ring[2]]);
        result
    }
    pub fn tag_directions(&mut self) {
        for i in 0..self.faces.len() {
            let n = self.face_normal(i);
            let face = &mut self.faces[i];
            for (axis, label) in DIRECTIONS {
                if n.dot(axis) > 1. - 1e-8 {
                    face.add_tag(label)
                }
            }
            if n.z.abs() < 1e-8 {
                face.add_tag("side")
            }
        }
    }
    pub fn select(&self, name: &str) -> Vec<usize> {
        let (min, max) = self.bounds();
        let axis = match name {
            "max_z" => Some((2, max.z)),
            "min_z" => Some((2, min.z)),
            "max_x" => Some((0, max.x)),
            "min_x" => Some((0, min.x)),
            "max_y" => Some((1, max.y)),
            "min_y" => Some((1, min.y)),
            _ => None,
        };
        self.faces
            .iter()
            .enumerate()
            .filter_map(|(i, f)| {
                let hit = if let Some(tag) = name.strip_prefix("tag:") {
                    f.has_tag(tag)
                } else if let Some((index, value)) = axis {
                    f.verts
                        .iter()
                        .all(|&v| (self.verts[v][index] - value).abs() < 1e-8)
                } else if name == "all" {
                    true
                } else if matches!(name, "side" | "sides") {
                    self.face_normal(i).z.abs() < 1e-8
                } else if let Some((axis, _)) = DIRECTIONS.iter().find(|(_, label)| *label == name)
                {
                    self.face_normal(i).dot(*axis) > 1. - 1e-8
                } else {
                    f.has_tag(name)
                };
                hit.then_some(i)
            })
            .collect()
    }
    #[cfg(test)]
    pub fn signed_volume(&self) -> f64 {
        MeshInvariants::compute(self).signed_volume
    }
}
const DIRECTIONS: [(Vec3, &str); 6] = [
    (Vec3::Z, "top"),
    (Vec3::NEG_Z, "bottom"),
    (Vec3::NEG_Y, "front"),
    (Vec3::Y, "back"),
    (Vec3::NEG_X, "left"),
    (Vec3::X, "right"),
];

pub enum FaceSelector {
    Op(u32),
    Indices(Vec<usize>),
}
impl FaceSelector {
    pub fn select(&self, m: &PolyMesh) -> Vec<usize> {
        match self {
            Self::Op(op) => m
                .faces
                .iter()
                .enumerate()
                .filter_map(|(i, f)| (f.op_id == *op).then_some(i))
                .collect(),
            Self::Indices(ids) => ids.clone(),
        }
    }
}

pub fn make_box(x: f64, y: f64, z: f64, op: u32) -> PolyMesh {
    let mut m = PolyMesh::new();
    for height in [-z, z] {
        for (u, v) in [(-x, -y), (x, -y), (x, y), (-x, y)] {
            m.add_vert(Vec3::new(u, v, height) * 0.5);
        }
    }
    for verts in [
        [0, 3, 2, 1],
        [4, 5, 6, 7],
        [0, 1, 5, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 0, 4, 7],
    ] {
        let i = m.add_face(verts.to_vec(), op, None);
        let id = m.add_surface(Plane {
            point: m.face_centroid(i),
            normal: m.face_normal(i),
        });
        m.faces[i].surface = Some(SurfaceRef::new(id, true));
    }
    m.tag_directions();
    m
}

#[derive(Default, Debug)]
pub struct MeshInvariants {
    pub watertight: bool,
    pub consistent_winding: bool,
    pub degenerate_faces: usize,
    pub signed_volume: f64,
    pub volume: f64,
    pub surface_area: f64,
    pub genus: i64,
    pub size: [f64; 3],
}
impl MeshInvariants {
    pub fn compute(m: &PolyMesh) -> Self {
        let mut result = Self::default();
        let (lo, hi) = m.bounds();
        if m.faces.is_empty() || !lo.is_finite() || !hi.is_finite() {
            return result;
        }
        result.size = (hi - lo).to_array();
        // Count edge incidence separately from orientation. Only opposite
        // traversals of a two-sided edge cancel in a closed component.
        let mut edges = BTreeMap::<_, (usize, isize)>::new();
        let mut parents: Vec<_> = (0..m.verts.len()).collect();
        let mut used = vec![false; parents.len()];
        fn root(p: &mut [usize], mut i: usize) -> usize {
            while p[i] != i {
                p[i] = p[p[i]];
                i = p[i];
            }
            i
        }
        let mut volume6 = 0.;
        for (fi, f) in m.faces.iter().enumerate() {
            if f.verts.len() < 3
                || f.verts
                    .iter()
                    .any(|&i| i >= m.verts.len() || !m.verts[i].is_finite())
            {
                result.degenerate_faces += 1;
                continue;
            }
            let tris = m.triangulate_face(fi);
            if tris.len() != f.verts.len() - 2 {
                result.degenerate_faces += 1;
                continue;
            }
            for tri in tris {
                let [a, b, c] = tri.map(|i| m.verts[i] - lo);
                let cross = (b - a).cross(c - a);
                let area2 = cross.length();
                if area2 <= 0. || !area2.is_finite() {
                    result.degenerate_faces += 1;
                    break;
                }
                result.surface_area += area2 * 0.5;
                volume6 += a.dot(cross);
            }
            for (a, b) in f.edges() {
                let pair = edges.entry(edge_key(a, b)).or_default();
                pair.0 += 1;
                pair.1 += if a < b { 1 } else { -1 };
                used[a] = true;
                let ra = root(&mut parents, a);
                let rb = root(&mut parents, b);
                parents[ra] = rb;
            }
        }
        let vertices = used.iter().filter(|&&v| v).count() as i64;
        let shells = parents
            .iter()
            .enumerate()
            .filter(|&(i, &j)| used[i] && i == j)
            .count() as i64;
        let chi = vertices - edges.len() as i64 + m.faces.len() as i64;
        result.genus = shells - chi / 2;
        result.watertight = !edges.is_empty() && edges.values().all(|&(count, _)| count == 2);
        result.consistent_winding = edges.values().all(|&(n, sum)| n == 1 || sum == 0);
        result.signed_volume = volume6 / 6.;
        result.volume = result.signed_volume.abs();
        result
    }
}
