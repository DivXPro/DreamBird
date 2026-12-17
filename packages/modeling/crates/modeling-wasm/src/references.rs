//! Construction paths travel with the frame. Track actual welded vertices,
//! never predict where another operator will put a corner.
mod patches;
use super::{Mesh, CUTS, INPUT};
use crate::mesh::Vec3;
use modeling_core::topology::MAX_TRIANGLES;
pub(crate) use patches::Patches;
use std::collections::{BTreeMap, BTreeSet};

type Key = [u32; 3];
type Point = [f64; 3];
fn key(p: [f32; 3]) -> Key {
    p.map(|x| (x + 0.).to_bits())
}
fn local(v: Vec3) -> Key {
    key([v.x as f32, v.z as f32, -v.y as f32])
}

#[derive(Clone, Default)]
pub(super) struct Origins(BTreeMap<Key, String>);

impl Origins {
    fn collect(entries: impl IntoIterator<Item = (Key, String)>, mesh: &Mesh) -> Self {
        let present: BTreeSet<_> = mesh.positions.iter().copied().map(key).collect();
        // Count before removing collisions. A second output of a path
        // remains ambiguous even when the first shares a welded point.
        let mut paths = BTreeMap::new();
        let mut counts = BTreeMap::new();
        for (p, mut name) in entries {
            if !present.contains(&p) {
                continue;
            }
            if name.len() > 1024 {
                name.clear();
            }
            *counts.entry(name.clone()).or_insert(0) += 1;
            paths.entry(p).and_modify(String::clear).or_insert(name);
        }
        paths.retain(|_, name| !name.is_empty() && counts[name] == 1);
        Self(paths)
    }

    pub fn base(
        mesh: &Mesh,
        ids: &[String],
        [w, h, d]: Point,
        profile: bool,
        bevel: bool,
    ) -> Option<Self> {
        if ids.iter().any(|id| {
            id.is_empty() || id.len() > 24 || !id.bytes().all(|b| b.is_ascii_alphanumeric())
        }) || ids.iter().collect::<BTreeSet<_>>().len() != ids.len()
        {
            return None;
        }
        if bevel {
            if profile {
                if INPUT.with_borrow(|points| points.len() != ids.len()) {
                    return None;
                }
            } else if ids.first()?.as_str() != "box"
                || CUTS.with_borrow(|cuts| ids.len() != cuts.len() + 1)
            {
                return None;
            }
            return Self::beveled_base(mesh, ids, profile);
        }
        let mut entries = Vec::new();
        let mut add = |id: &str, i: usize, p: Point| {
            entries.push((key(p.map(|x| x as f32)), format!("{id}:{i}")));
        };
        if profile {
            INPUT.with_borrow(|points| {
                if ids.len() != points.len() {
                    return None;
                }
                for (id, &[x, z]) in ids.iter().zip(points) {
                    add(id, 0, [x, 0., z]);
                    add(id, 1, [x, h, z]);
                }
                Some(())
            })?;
        } else {
            CUTS.with_borrow(|cuts| {
                if ids.first()?.as_str() != "box" || (ids.len() > 1 && ids.len() != cuts.len() + 1)
                {
                    return None;
                }
                let rects = std::iter::once([w, h, 0., 0.]).chain(cuts.iter().copied());
                for (id, [width, height, x, y]) in ids.iter().zip(rects) {
                    for i in 0..8 {
                        add(
                            id,
                            i,
                            [
                                x + if i & 1 == 0 { -width / 2. } else { width / 2. },
                                if i & 2 == 0 { y } else { y + height },
                                if i & 4 == 0 { -d / 2. } else { d / 2. },
                            ],
                        );
                    }
                }
                Some(())
            })?;
        }
        Some(Self::collect(entries, mesh))
    }

    // A corner of the outer bevel is the intersection of its authored
    // patches. Use stable opening/profile ids instead of ordinal face ids.
    fn beveled_base(mesh: &Mesh, ids: &[String], profile: bool) -> Option<Self> {
        use modeling_core::bevel::BEVEL;
        let mut patches = BTreeMap::<Key, BTreeSet<String>>::new();
        for (tri, &role) in mesh.indices.iter().zip(&mesh.faces) {
            let part = if profile && role >= BEVEL {
                format!("c{}", ids.get((role - BEVEL) as usize)?)
            } else if profile && role >= 512 {
                let i = (role - 512) as usize;
                format!("s{}-{}", ids.get(i)?, ids[(i + 1) % ids.len()])
            } else if !profile && (6..BEVEL).contains(&role) {
                format!(
                    "{}-{}",
                    ids.get(1 + ((role - 6) / 4) as usize)?,
                    (role - 6) % 4
                )
            } else {
                role.to_string()
            };
            for &i in tri {
                patches
                    .entry(key(mesh.positions[i as usize]))
                    .or_default()
                    .insert(part.clone());
            }
        }
        Some(Self::collect(
            patches.into_iter().filter_map(|(p, parts)| {
                // A triangulation split along a straight crease is not a corner.
                if parts.len() < 3 {
                    return None;
                }
                let name = parts.into_iter().collect::<Vec<_>>().join("+");
                Some((p, format!("{}:0:bevel:{name}", ids.first()?)))
            }),
            mesh,
        ))
    }

    pub fn cost(&self) -> usize {
        self.0.values().map(|s| 96 + s.capacity()).sum()
    }

    pub fn packet(&self, mesh: &Mesh) -> BTreeMap<usize, &str> {
        let mut result = BTreeMap::new();
        let mut used = BTreeSet::new();
        if !self.0.is_empty() {
            for (i, &p) in mesh.positions.iter().enumerate() {
                if let Some(name) = self.0.get(&key(p)) {
                    if used.insert(name) {
                        result.insert(i, name.as_str());
                    }
                }
            }
        }
        result
    }

    pub fn resolve(&self, names: &[String]) -> Result<Vec<Point>, usize> {
        let lookup: BTreeMap<_, _> = self.0.iter().map(|(k, v)| (v, k)).collect();
        names
            .iter()
            .enumerate()
            .map(|(i, name)| {
                Ok(lookup
                    .get(name)
                    .ok_or(i)?
                    .map(|x| f64::from(f32::from_bits(x))))
            })
            .collect()
    }

    // The kernel preserves vertex order within every rigid copy, even when it
    // reverses polygon winding. Transform uses the very same deformed source
    // as attribute transfer.
    pub fn duplicate(
        &self,
        before: &[Vec3],
        after: &[Vec3],
        added: &BTreeMap<usize, usize>,
        view: &Mesh,
        id: u32,
    ) -> Self {
        let original = self
            .0
            .iter()
            .map(|(&point, name)| (point, format!("{name}/op{id}:duplicate:0")));
        let copy = added.iter().filter_map(|(&src, &dst)| {
            let name = self.0.get(&local(before[src]))?;
            Some((local(after[dst]), format!("{name}/op{id}:duplicate:1")))
        });
        Self::collect(original.chain(copy), view)
    }

    pub fn copies(&self, before: &[Vec3], after: &[Vec3], view: &Mesh, id: u32, op: u32) -> Self {
        if self.0.is_empty() || before.is_empty() || !after.len().is_multiple_of(before.len()) {
            return Self::default();
        }
        let kind = match op {
            11 => "mirror",
            12 => "linearArray",
            13 => "radialArray",
            3 | 43 => "move",
            23 | 44 => "rotate",
            24 | 45 => "scale",
            40 => "vertexSlide",
            41 => "edgeSlide",
            _ => return Self::default(),
        };
        let mut entries = Vec::new();
        for (i, copy) in after.chunks_exact(before.len()).enumerate() {
            let branch = if op == 11 && after.len() == before.len() {
                1
            } else {
                i
            };
            let suffix = if (11..=13).contains(&op) {
                format!(":{branch}")
            } else {
                String::new()
            };
            for (&src, &dst) in before.iter().zip(copy) {
                if let Some(name) = self.0.get(&local(src)) {
                    entries.push((local(dst), format!("{name}/op{id}:{kind}{suffix}")));
                }
            }
        }
        Self::collect(entries, view)
    }

    // Retain unambiguous surviving vertices. Never infer a new construction
    // point from nearest coordinates after a topology change.
    pub fn retained(&self, after: &Mesh, id: u32, op: u32) -> Self {
        Self::collect(
            self.0
                .iter()
                .map(|(&p, name)| (p, format!("{name}/op{id}:mesh:{op}"))),
            after,
        )
    }

    pub fn split(&self, before: &Mesh, after: &Mesh, id: u32, tool: &[Point]) -> Self {
        let [a, b] = tool else { return Self::default() };
        let get = |p: &Point| self.0.get(&key(p.map(|x| x as f32)));
        let (Some(a), Some(b)) = (get(a), get(b)) else {
            return Self::default();
        };
        let old: BTreeSet<_> = before.positions.iter().copied().map(key).collect();
        let added: BTreeSet<_> = after
            .positions
            .iter()
            .copied()
            .map(key)
            .filter(|p| !old.contains(p))
            .collect();
        if added.len() != 1 {
            return Self::default();
        }
        let kept = self
            .0
            .iter()
            .map(|(&p, k)| (p, format!("{k}/op{id}:split")));
        Self::collect(
            kept.chain(
                added
                    .into_iter()
                    .map(|p| (p, format!("{}/op{id}:mid", a.min(b)))),
            ),
            after,
        )
    }
}

// A level carries its offset, scales and optionally an explicit XZ profile.
pub(super) fn sweep(
    input: &[Point],
    origins: &Origins,
    id: u32,
    op: u32,
) -> Option<(Mesh, Origins)> {
    let &[n, segments, _] = input.first()?;
    let spans = if op == 14 {
        input.len().checked_sub(1)?.checked_sub(n as usize)?
    } else {
        segments as usize
    };
    let mut entries = Vec::new();
    let mesh = modeling_core::topology::generate_with_rings(input, op, |step, j, p| {
        let base = key(input[1 + j].map(|x| x as f32));
        if let Some(name) = origins.0.get(&base) {
            entries.push((
                key(p.map(|x| x as f32)),
                format!("{name}/op{id}:sweep:{op}:{step}:{spans}"),
            ));
        }
    })?;
    let paths = Origins::collect(entries, &mesh);
    Some((mesh, paths))
}

// Materialize each ring once for both the geometry and its construction paths.
pub(super) fn loft(input: &[Point], origins: &Origins, id: u32) -> Option<(Mesh, Origins)> {
    let (&[n, levels, _], rest) = input.split_first()?;
    if n.fract() != 0.
        || !(3.0..=4096.).contains(&n)
        || levels.fract() != 0.
        || !(1.0..=64.).contains(&levels)
    {
        return None;
    }
    let (n, levels) = (n as usize, levels as usize);
    if 2 * n * (levels + 1) - 4 > MAX_TRIANGLES {
        return None;
    }
    let (base, mut data) = rest.split_at_checked(n)?;
    let mut stream = vec![[n as f64, 0., 0.]];
    stream.extend_from_slice(base);
    let mut custom = vec![false];
    for _ in 0..levels {
        let (&[[x, y, z], [sx, sz, explicit]], tail) = data.split_first_chunk::<2>()?;
        let points;
        (points, data) = match explicit {
            0. => (base, tail),
            1. => tail.split_at_checked(n)?,
            _ => return None,
        };
        custom.push(explicit == 1.);
        stream.extend(points.iter().map(|p| [x + p[0] * sx, y, z + p[2] * sz]));
    }
    if !data.is_empty() {
        return None;
    }
    let view = modeling_core::topology::modify(&mut [], &mut stream, 15)?;
    let mut entries = Vec::new();
    for (j, p) in base.iter().enumerate() {
        if let Some(name) = origins.0.get(&key(p.map(|x| x as f32))) {
            for (i, &explicit) in custom.iter().enumerate() {
                let suffix = if explicit {
                    format!(":{j}")
                } else {
                    String::new()
                };
                let pos = stream[1 + i * n + j];
                entries.push((
                    key(pos.map(|x| x as f32)),
                    format!("{name}/op{id}:loft:{i}:{levels}{suffix}"),
                ));
            }
        }
    }
    let refs = Origins::collect(entries, &view);
    Some((view, refs))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_unique_present_origins_bind_and_signed_zero_is_welded() {
        let view = Mesh {
            positions: vec![[0., 1., 2.], [-0., 1., 2.], [1., 0., 0.]],
            ..Mesh::default()
        };
        let origins = Origins::collect(
            [
                (key([-0., 1., 2.]), "p1:0".into()),
                (key([1., 0., 0.]), "p2:0".into()),
                (key([1., -0., 0.]), "p3:0".into()),
                (key([2., 0., 0.]), "p4:0".into()),
            ],
            &view,
        );
        assert_eq!(origins.packet(&view), BTreeMap::from([(0, "p1:0")]));
        assert_eq!(origins.resolve(&["p1:0".into()]), Ok(vec![[0., 1., 2.]]));
        for missing in ["p2:0", "p3:0", "p4:0"] {
            assert_eq!(origins.resolve(&["p1:0".into(), missing.into()]), Err(1));
        }
    }

    #[test]
    fn ambiguous_paths_do_not_pick_the_last_point() {
        let a = [1., 0., 0.];
        let b = [2., 0., 0.];
        let mesh = Mesh {
            positions: vec![a, b],
            ..Mesh::default()
        };
        let path = "box:0/op1:corner:6:e0-1,box%3A0,box%3A1".to_owned();
        let ambiguous = Origins::collect([(key(a), path.clone()), (key(b), path.clone())], &mesh);
        assert!(ambiguous.packet(&mesh).is_empty());
        assert_eq!(ambiguous.resolve(std::slice::from_ref(&path)), Err(0));
        let overlap = Origins::collect(
            [
                (key(a), path.clone()),
                (key(a), "p1:0".into()),
                (key(b), path),
            ],
            &mesh,
        );
        assert!(overlap.packet(&mesh).is_empty());
        let oversized = Origins::collect([(key(a), "x".repeat(1025))], &mesh);
        assert!(oversized.packet(&mesh).is_empty());
    }

    #[test]
    fn loft_requires_complete_bounded_sections() {
        let mut stream = vec![
            [4., 1., 0.],
            [-1., 0., -1.],
            [1., 0., -1.],
            [1., 0., 1.],
            [-1., 0., 1.],
            [0., 1., 0.],
            [1., 1., 0.],
        ];
        let origins = Origins::default();
        assert!(loft(&stream, &origins, 1).is_some());
        stream[6][2] = 1.;
        assert!(loft(&stream, &origins, 1).is_none());
        stream[6][2] = 0.;
        stream.push([0.; 3]);
        assert!(loft(&stream, &origins, 1).is_none());
        stream[0][1] = 65.;
        assert!(loft(&stream, &origins, 1).is_none());
    }
}
