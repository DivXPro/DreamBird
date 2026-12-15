// SPDX-License-Identifier: Apache-2.0
//! Typed runtime handles use a 20-bit slot and the remaining bits for the
//! generation. Never wrap: retire an exhausted slot even on wasm32. Each
//! domain also has a separate persistent counter, independent of slot order.
use super::{EdgeId, FaceId, LoopId, MeshError, VertexId};
use std::ops::Index;

const SLOT_BITS: usize = 20;
const SLOT_COUNT: usize = 1 << SLOT_BITS;
const MAX_GENERATION: usize = usize::MAX >> SLOT_BITS;

pub trait Handle: Copy + Eq + Ord {
    fn slot(self) -> usize;
    fn generation(self) -> usize;
    fn from_raw(raw: usize) -> Self;
}

macro_rules! handle {
    ($type:ident) => {
        impl Handle for $type {
            fn slot(self) -> usize {
                self.0 & (SLOT_COUNT - 1)
            }
            fn generation(self) -> usize {
                self.0 >> SLOT_BITS
            }
            fn from_raw(raw: usize) -> Self {
                Self(raw)
            }
        }
    };
}
handle!(VertexId);
handle!(EdgeId);
handle!(FaceId);
handle!(LoopId);

#[derive(Clone, Debug, PartialEq)]
struct Slot<K, V> {
    key: K,
    persistent: u64,
    value: Option<V>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Arena<K, V> {
    slots: Vec<Slot<K, V>>,
    free: Vec<usize>,
    len: usize,
    generation: usize,
    pub(super) next_id: u64,
}

impl<K, V> Default for Arena<K, V> {
    fn default() -> Self {
        Self {
            slots: Vec::new(),
            free: Vec::new(),
            len: 0,
            generation: 0,
            next_id: 0,
        }
    }
}

impl<K: Handle, V> Arena<K, V> {
    pub fn len(&self) -> usize {
        self.len
    }
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }
    pub fn slot_count(&self) -> usize {
        self.slots.len()
    }
    pub fn get(&self, key: &K) -> Option<&V> {
        self.slots
            .get(key.slot())
            .filter(|slot| slot.key == *key)?
            .value
            .as_ref()
    }
    pub fn contains_key(&self, key: &K) -> bool {
        self.get(key).is_some()
    }
    pub fn persistent_id(&self, key: K) -> Option<u64> {
        self.get(&key).map(|_| self.slots[key.slot()].persistent)
    }
    pub fn resolve(&self, persistent: u64) -> Option<K> {
        self.slots
            .iter()
            .find(|s| s.persistent == persistent && s.value.is_some())
            .map(|s| s.key)
    }
    pub fn iter(&self) -> impl DoubleEndedIterator<Item = (&K, &V)> {
        self.slots
            .iter()
            .filter_map(|s| Some((&s.key, s.value.as_ref()?)))
    }
    pub fn keys(&self) -> impl DoubleEndedIterator<Item = &K> {
        self.iter().map(|(k, _)| k)
    }
    pub fn values(&self) -> impl DoubleEndedIterator<Item = &V> {
        self.iter().map(|(_, v)| v)
    }
    pub(super) fn get_mut(&mut self, key: &K) -> Option<&mut V> {
        self.slots
            .get_mut(key.slot())
            .filter(|slot| slot.key == *key)?
            .value
            .as_mut()
    }
    pub(super) fn check_capacity(&self, n: usize) -> Result<(), MeshError> {
        if n > self.free.len() + SLOT_COUNT - self.slots.len()
            || self.next_id.checked_add(n as u64).is_none()
        {
            return Err(MeshError::Capacity);
        }
        Ok(())
    }

    /// Reserve IDs after checking capacity, before filling mutually linked records.
    pub(super) fn allocate(&mut self) -> K {
        let i = self.free.pop().unwrap_or(self.slots.len());
        let persistent = self.next_id;
        self.next_id += 1;
        if i == self.slots.len() {
            let key = K::from_raw((self.generation << SLOT_BITS) | i);
            self.slots.push(Slot {
                key,
                persistent,
                value: None,
            });
        } else {
            let s = &mut self.slots[i];
            s.key = K::from_raw(((s.key.generation() + 1) << SLOT_BITS) | i);
            s.persistent = persistent;
        }
        self.slots[i].key
    }
    pub(super) fn insert(&mut self, key: K, value: V) {
        let slot = &mut self.slots[key.slot()];
        debug_assert!(slot.key == key);
        if slot.value.is_none() {
            self.len += 1;
        }
        slot.value = Some(value);
    }
    pub(super) fn remove(&mut self, key: &K) -> Option<V> {
        let s = self.slots.get_mut(key.slot()).filter(|s| s.key == *key)?;
        let value = s.value.take()?;
        self.len -= 1;
        if key.generation() < MAX_GENERATION {
            self.free.push(key.slot());
        }
        Some(value)
    }
    pub(super) fn set_persistent(&mut self, key: K, id: u64) {
        self.slots[key.slot()].persistent = id;
    }

    /// Advance past all generations, including deleted slots, before packing.
    pub(super) fn packed(
        &self,
        remap: &mut std::collections::BTreeMap<K, Vec<K>>,
    ) -> Result<Self, MeshError>
    where
        V: Copy,
    {
        let high = self
            .slots
            .iter()
            .map(|s| s.key.generation())
            .max()
            .unwrap_or(self.generation);
        if high == MAX_GENERATION {
            return Err(MeshError::Capacity);
        }
        let mut packed = Self {
            generation: high + 1,
            ..Self::default()
        };
        for (&old, &value) in self {
            let new = packed.allocate();
            packed.insert(new, value);
            packed.set_persistent(new, self.slots[old.slot()].persistent);
            remap.insert(old, vec![new]);
        }
        packed.next_id = self.next_id;
        Ok(packed)
    }
}

impl<K: Handle, V> Index<&K> for Arena<K, V> {
    type Output = V;
    fn index(&self, key: &K) -> &V {
        self.get(key).expect("live editable handle")
    }
}

pub struct Iter<'a, K, V>(std::slice::Iter<'a, Slot<K, V>>);
impl<'a, K, V> Iterator for Iter<'a, K, V> {
    type Item = (&'a K, &'a V);
    fn next(&mut self) -> Option<Self::Item> {
        self.0.find_map(|s| Some((&s.key, s.value.as_ref()?)))
    }
}
impl<'a, K, V> IntoIterator for &'a Arena<K, V> {
    type IntoIter = Iter<'a, K, V>;
    type Item = (&'a K, &'a V);
    fn into_iter(self) -> Self::IntoIter {
        Iter(self.slots.iter())
    }
}

use super::{pair, EditRemap, EditableMesh};
impl EditableMesh {
    /// Pack all four domains, preserving persistent IDs and disk/radial order.
    /// Apply the returned map to runtime selections and attribute tables.
    pub fn compact(&mut self) -> Result<EditRemap, MeshError> {
        self.validate()?;
        let mut map = EditRemap::default();
        let mut packed = Self {
            vertices: self.vertices.packed(&mut map.vertices)?,
            edges: self.edges.packed(&mut map.edges)?,
            faces: self.faces.packed(&mut map.faces)?,
            loops: self.loops.packed(&mut map.loops)?,
            ..Self::default()
        };
        let vertex = |i| map.vertices[&i][0];
        let edge = |i| map.edges[&i][0];
        let face = |i| map.faces[&i][0];
        let corner = |i| map.loops[&i][0];
        for s in &mut packed.vertices.slots {
            let v = s.value.as_mut().unwrap();
            v.first_edge = v.first_edge.map(edge);
        }
        for s in &mut packed.edges.slots {
            let e = s.value.as_mut().unwrap();
            e.vertices = e.vertices.map(vertex);
            e.first_loop = e.first_loop.map(corner);
            for d in &mut e.disk {
                d.next = edge(d.next);
                d.prev = edge(d.prev);
            }
            let [a, b] = e.vertices;
            packed.by_pair.insert(pair(a, b), s.key);
        }
        for s in &mut packed.faces.slots {
            let f = s.value.as_mut().unwrap();
            f.first_loop = corner(f.first_loop);
        }
        for s in &mut packed.loops.slots {
            let l = s.value.as_mut().unwrap();
            l.vertex = vertex(l.vertex);
            l.edge = edge(l.edge);
            l.face = face(l.face);
            l.next = corner(l.next);
            l.prev = corner(l.prev);
            l.radial.next = corner(l.radial.next);
            l.radial.prev = corner(l.radial.prev);
        }
        packed.validate()?;
        *self = packed;
        Ok(map)
    }
}
