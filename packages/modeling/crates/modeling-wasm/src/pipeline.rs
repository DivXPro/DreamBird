//! One immutable solid per stack step. The indexed view is a projection used
//! by picking and the half-edge operators, never the source for a Pipe scene.
mod faces;
mod indexed;
use super::references::{self, Origins};
use super::{lineage, poly, recipe, Mesh, OUTPUT, STREAM};
use crate::mesh::{PolyMesh, Vec3};
use modeling_core::topology::{self, PATCH};
use std::{
    cell::RefCell,
    collections::{BTreeMap, BTreeSet},
    rc::Rc,
};

pub(super) struct Frame {
    pub model: PolyMesh,
    view: Mesh,
    origins: Origins,
    // map polygon indices to Studio picking IDs (multiple polygons can
    // belong to one wall region with a hole)
    roles: Vec<u32>,
    // Selection output belongs to this step, never to the persisted model.
    caps: Vec<u32>,
    remap: Vec<[u32; 2]>,
    colors: Vec<[f32; 3]>,
}
fn triangles(view: &Mesh) -> Vec<[f64; 3]> {
    view.indices
        .iter()
        .flatten()
        .map(|&i| view.positions[i as usize].map(f64::from))
        .collect()
}
impl Frame {
    fn apply_program(&self, asset: usize, format: usize) -> Result<Self, String> {
        let model = recipe::evaluate(&self.model, asset, format)?;
        // A surface-only program must not expose triangulation edges in
        // a wall opening or inset. Face IDs alone can be reused by imports.
        if asset == 0
            && model.verts == self.model.verts
            && model.faces.len() == self.roles.len()
            && model
                .faces
                .iter()
                .zip(&self.model.faces)
                .all(|(a, b)| a.verts == b.verts)
        {
            return self.reproject(model);
        }
        let roles = (0..model.faces.len()).map(|i| PATCH + i as u32).collect();
        Self::project(model, roles)
    }
    fn project(model: PolyMesh, roles: Vec<u32>) -> Result<Self, String> {
        Self::project_with_boundary(model, roles, false)
    }
    fn project_with_boundary(
        model: PolyMesh,
        roles: Vec<u32>,
        surface: bool,
    ) -> Result<Self, String> {
        let (view, colors) = if surface {
            poly::project_mesh(&model, &roles, true)?
        } else {
            poly::project(&model, &roles)?
        };
        Ok(Self {
            model,
            view,
            origins: Origins::default(),
            caps: Vec::new(),
            remap: Vec::new(),
            colors,
            roles,
        })
    }
    fn from_view(view: Mesh, source: Option<&PolyMesh>, shaded: bool) -> Result<Self, String> {
        let labels = view.faces.iter().map(|&r| r as usize).collect::<Vec<_>>();
        let (mut model, roles) = poly::indexed_input(&triangles(&view), &labels)?;
        if let Some(input) = source {
            lineage::inherit(input, &mut model);
            // The half-edge view carries only flat normals and planar UVs.
            // Reproject any authored shading after transferring its lineage.
            if shaded {
                return Self::project_with_boundary(model, roles, true);
            }
        }
        Ok(Self {
            model,
            view,
            origins: Origins::default(),
            caps: Vec::new(),
            remap: Vec::new(),
            roles,
            colors: Vec::new(),
        })
    }
    fn apply(
        &self,
        op: u32,
        tool: &[[f64; 3]],
        asset: usize,
        format: usize,
        id: u32,
    ) -> Result<Self, String> {
        match op {
            27 => self.apply_program(asset, format),
            26 => self.constrain(tool),
            15 => {
                let (view, origins) =
                    references::loft(tool, &self.origins, id).ok_or("Invalid loft")?;
                let mut next = Self::from_view(view, None, false)?;
                next.origins = origins;
                Ok(next)
            }
            14 | 16 | 17 | 19 | 20 => {
                let (view, origins) =
                    references::sweep(tool, &self.origins, id, op).ok_or("Invalid sweep")?;
                let mut next = Self::from_view(view, None, false)?;
                next.origins = origins;
                Ok(next)
            }
            18 => {
                let view = topology::modify(&mut [], &mut tool.to_vec(), op)
                    .ok_or("Invalid profile generator")?;
                Self::from_view(view, None, false)
            }
            0..=2 => {
                let mut patches = references::Patches::default();
                let (model, roles) = super::boolean::apply_with_sources(
                    &self.model,
                    tool,
                    op,
                    &self.origins,
                    &mut patches,
                )?;
                let mut next = Self::project(model, roles)?;
                next.origins = patches.finish(&self.origins, &next.view, id, op);
                Ok(next)
            }
            11..=13 => {
                let mut next = self.reproject(super::patterns::apply(&self.model, op, tool)?)?;
                next.origins =
                    self.origins
                        .copies(&self.model.verts, &next.model.verts, &next.view, id, op);
                Ok(next)
            }
            5 => self.detail(tool),
            28 => self.paint(tool),
            46 => self.duplicate(tool, id),
            3 | 4 | 6..=10 | 21..=25 | 30..=45 => {
                let mut input = triangles(&self.view);
                let mut args = Vec::with_capacity(self.view.faces.len() + tool.len());
                args.extend(self.view.faces.iter().map(|&id| [f64::from(id), 0., 0.]));
                match op {
                    32 | 37 => {
                        let (roles, _, _) =
                            self.selection(tool).ok_or("Missing or ambiguous face")?;
                        args.extend(roles.into_iter().map(|role| [f64::from(role), 0., 0.]));
                    }
                    10 | 21 => {
                        let (roles, a, _) =
                            self.selection(tool).ok_or("Missing or ambiguous face")?;
                        args.push(match (op, roles.as_slice()) {
                            (10, &[x, y]) => [f64::from(x), f64::from(y), 0.],
                            (21, &[x]) => [f64::from(x), a, 0.],
                            _ => return Err("Invalid face selection".into()),
                        });
                    }
                    _ => args.extend_from_slice(tool),
                }
                let mut patches = references::Patches::default();
                let view = topology::modify_with_sources(
                    &mut input,
                    &mut args,
                    op,
                    &mut |points, source| {
                        if id != 0 {
                            patches.bevel(&self.origins, points, source);
                        }
                    },
                )
                .ok_or("Invalid topology operation")?;
                if matches!(op, 3 | 23 | 24 | 40 | 41 | 43..=45) {
                    let transformed = self.deformed_source(&input);
                    let mut next =
                        Self::from_view(view, Some(&transformed), !self.colors.is_empty())?;
                    // The source triangle soup is deformed in place, before
                    // half-edge reindexing. Record one exact correspondence per
                    // moved welded vertex, including proportional/slide edits.
                    let key = |p: [f32; 3]| p.map(|v| (v + 0.).to_bits());
                    let targets: BTreeMap<_, _> = next
                        .view
                        .positions
                        .iter()
                        .enumerate()
                        .map(|(i, &p)| (key(p), i as u32))
                        .collect();
                    let mut seen = BTreeSet::new();
                    for (&v, p) in self.view.indices.iter().flatten().zip(input) {
                        let old = key(self.view.positions[v as usize]);
                        let new = key(p.map(|x| x as f32));
                        if old != new && seen.insert(old) {
                            if let Some(&to) = targets.get(&new) {
                                next.remap.push([v, to]);
                            }
                        }
                    }
                    if id != 0 {
                        next.origins = self.origins.copies(
                            &self.model.verts,
                            &transformed.verts,
                            &next.view,
                            id,
                            op,
                        );
                    }
                    Ok(next)
                } else {
                    let mut next =
                        Self::from_view(view, Some(&self.model), !self.colors.is_empty())?;
                    if id != 0 {
                        if op == 4 || (op == 39 && tool.len() == 3 && tool[2][0] == 1.) {
                            next.origins =
                                self.origins.split(&self.view, &next.view, id, &tool[..2]);
                        } else if matches!(op, 6 | 7 | 22) {
                            next.origins = patches.finish(&self.origins, &next.view, id, op);
                        } else if (30..=39).contains(&op) {
                            next.origins = self.origins.retained(&next.view, id, op);
                        }
                    }
                    Ok(next)
                }
            }
            _ => Err("Unknown geometry operation".into()),
        }
    }
    // Translate Studio's welded f32 positions back to the source polygon
    // corners. A moved corner invalidates that face's analytic surface.
    fn deformed_source(&self, positions: &[[f64; 3]]) -> PolyMesh {
        let mut model = self.model.clone();
        let key = |p: [f32; 3]| p.map(|x| (x + 0.).to_bits());
        let edits: BTreeMap<_, _> = self
            .view
            .indices
            .iter()
            .flatten()
            .zip(positions)
            .filter_map(|(&i, &p)| {
                let old = self.view.positions[i as usize];
                (old != p.map(|x| x as f32)).then(|| (key(old), Vec3::new(p[0], -p[2], p[1])))
            })
            .collect();
        let mut changed = BTreeSet::new();
        for (i, v) in model.verts.iter_mut().enumerate() {
            if let Some(&new) = edits.get(&key([v.x as f32, v.z as f32, -v.y as f32])) {
                *v = new;
                changed.insert(i);
            }
        }
        for f in &mut model.faces {
            if f.verts.iter().any(|i| changed.contains(i)) {
                f.surface = None;
            }
        }
        model
    }
    fn constrain(&self, tool: &[[f64; 3]]) -> Result<Self, String> {
        let &[[axis, mode, gap], min, max] = tool else {
            return Err("Invalid constraint".into());
        };
        if tool.iter().flatten().any(|x| !x.is_finite())
            || !(0.0..=2.).contains(&axis)
            || axis.fract() != 0.
            || mode.fract() != 0.
            || mode < 0.
        {
            return Err("Invalid constraint".into());
        }
        let axis = axis as usize;
        let (min_pt, max_pt) = self.model.bounds();
        let lo = [min_pt.x, min_pt.z, -max_pt.y][axis];
        let hi = [max_pt.x, max_pt.z, -min_pt.y][axis];
        let (a, b) = (min[axis], max[axis]);
        if a > b {
            return Err("Invalid bounds".into());
        }
        let offset = match mode as usize {
            0 => b - lo + gap,
            1 => a - hi - gap,
            2 => (a + b - lo - hi) * 0.5 + gap,
            3 => a - lo + gap,
            4 => b - hi + gap,
            _ => return Err("Unknown constraint".into()),
        };
        let mut model = self.model.clone();
        model.translate([Vec3::X, Vec3::Z, -Vec3::Y][axis] * offset);
        self.reproject(model)
    }
    fn reproject(&self, model: PolyMesh) -> Result<Self, String> {
        // Each rigid copy preserves the source polygon order, including
        // several polygons sharing the same Studio patch around a hole.
        let mut roles = Vec::with_capacity(model.faces.len());
        if self.roles.is_empty() || !model.faces.len().is_multiple_of(self.roles.len()) {
            return Err("Invalid pattern face count".into());
        }
        let mut next = PATCH;
        for _ in 0..model.faces.len() / self.roles.len() {
            let mut ids = BTreeMap::new();
            for id in &self.roles {
                roles.push(*ids.entry(*id).or_insert_with(|| {
                    let role = next;
                    next += 1;
                    role
                }));
            }
        }
        Self::project(model, roles)
    }
    fn cache_cost(&self) -> usize {
        // Skip potentially large opaque resources. Charge for both the
        // indexed view and the owned polygons, including spilled corner data.
        let m = &self.model;
        let view = &self.view;
        1024 + self.origins.cost()
            + self.caps.capacity() * 4
            + self.remap.capacity() * 8
            + m.verts.capacity() * 32
            + m.faces.capacity() * 256
            + m.materials
                .iter()
                .map(|x| 512 + x.name.capacity())
                .sum::<usize>()
            + m.surfaces.capacity() * 256
            + m.faces
                .iter()
                .map(|f| {
                    f.verts.capacity() * 8
                        + f.uvs.capacity() * 8
                        + f.colors.capacity() * 16
                        + f.tags.iter().map(|t| 32 + t.as_str().len()).sum::<usize>()
                })
                .sum::<usize>()
            + view.positions.capacity() * 40
            + view.indices.capacity() * 20
            + view.edges.capacity() * 8
            + self.colors.capacity() * 12
    }
}

#[derive(Default)]
struct Pipeline {
    current: Option<Rc<Frame>>,
    prefix: Vec<(u32, Rc<Frame>)>,
    serial: u32,
}
thread_local! {static STATE:RefCell<Pipeline>=RefCell::new(Pipeline::default());}
pub(super) fn clear() {
    STATE.with_borrow_mut(|p| {
        p.current = None;
    });
}
pub(super) fn current() -> Result<Rc<Frame>, String> {
    STATE.with_borrow(|p| {
        p.current
            .clone()
            .ok_or_else(|| "Missing upstream geometry".into())
    })
}
fn publish(frame: Result<Frame, String>) -> u32 {
    OUTPUT.with_borrow_mut(Vec::clear);
    match frame {
        Ok(f) => {
            STATE.with_borrow_mut(|p| p.current = Some(Rc::new(f)));
            1
        }
        Err(e) => {
            recipe::response(e.into_bytes());
            0
        }
    }
}
pub(super) fn begin(mesh: Option<Mesh>) -> u32 {
    clear();
    publish(
        mesh.ok_or_else(|| "Invalid base".to_owned())
            .and_then(|view| Frame::from_view(view, None, false)),
    )
}
#[no_mangle]
pub extern "C" fn base_origins(w: f64, h: f64, d: f64, profile: bool, bevel: bool) -> bool {
    STATE.with_borrow_mut(|state| {
        let Some(frame) = state.current.as_mut().and_then(Rc::get_mut) else {
            return false;
        };
        let Some(origins) = recipe::names()
            .and_then(|ids| Origins::base(&frame.view, &ids, [w, h, d], profile, bevel))
        else {
            return false;
        };
        frame.origins = origins;
        true
    })
}

#[no_mangle]
pub extern "C" fn modify(op: u32, asset: usize, format: usize, id: u32, bound: bool) -> u32 {
    publish(current().and_then(|f| {
        STREAM.with_borrow_mut(|tool| {
            if bound {
                let names = recipe::names().ok_or("Invalid references")?;
                let points = f
                    .origins
                    .resolve(&names)
                    .map_err(|i| format!("Missing or ambiguous reference at anchor {}. Reselect this modifier's input.", i+1))?;
                tool.get_mut(..points.len())
                    .ok_or("Invalid reference count")?
                    .copy_from_slice(&points);
            }
            let track = bound || matches!(op, 0..=2 | 6 | 7 | 11..=17 | 19 | 20 | 22 | 46);
            f.apply(op, tool, asset, format, if track { id } else { 0 })
        })
    }))
}

#[no_mangle]
pub extern "C" fn trim_prefix(n: usize) {
    STATE.with_borrow_mut(|p| p.prefix.truncate(n));
}
#[no_mangle]
pub extern "C" fn frame_cost() -> usize {
    STATE.with_borrow(|p| p.current.as_ref().map_or(usize::MAX, |f| f.cache_cost()))
}
#[no_mangle]
pub extern "C" fn checkpoint() -> u32 {
    STATE.with_borrow_mut(|p| {
        let Some(frame) = p.current.as_ref() else {
            return 0;
        };
        if p.prefix.len() >= 32 {
            return 0;
        }
        p.serial = p.serial.wrapping_add(1).max(1);
        p.prefix.push((p.serial, frame.clone()));
        p.serial
    })
}
#[no_mangle]
pub extern "C" fn restore(index: usize, token: u32) -> bool {
    STATE.with_borrow_mut(|p| {
        if let Some((id, frame)) = p.prefix.get(index) {
            if *id == token {
                p.current = Some(frame.clone());
                return true;
            }
        }
        false
    })
}

// Only picking operations and the final consumer need a JS packet.
#[no_mangle]
pub extern "C" fn frame_packet() -> *const u32 {
    let Ok(frame) = current() else {
        return std::ptr::null();
    };
    let mesh = &frame.view;
    let mut tags = BTreeMap::<u32, BTreeSet<&str>>::new();
    for (&id, face) in frame.roles.iter().zip(&frame.model.faces) {
        for tag in &face.tags {
            let key = tag.as_str();
            if key.len() <= 48 && !key.is_empty() {
                tags.entry(id).or_default().insert(key);
            }
        }
    }
    recipe::response(
        serde_json::to_vec(&(tags, frame.origins.packet(mesh), &frame.caps, &frame.remap))
            .unwrap_or_default(),
    );
    OUTPUT.with_borrow_mut(|out| {
        out.clear();
        out.extend([
            mesh.positions.len() as u32,
            mesh.faces.len() as u32,
            mesh.edges.len() as u32,
        ]);
        out.extend(
            mesh.positions
                .iter()
                .flatten()
                .chain(mesh.normals.iter().flatten())
                .chain(mesh.uv.iter().flatten())
                .map(|v| v.to_bits()),
        );
        out.extend(mesh.indices.iter().flatten());
        out.extend(&mesh.faces);
        out.extend(mesh.edges.iter().flatten());
        out.extend(frame.colors.iter().flatten().map(|v| v.to_bits()));
        out.as_ptr()
    })
}
