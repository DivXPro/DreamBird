//! Typed argument checks shared by the recipe operators.
use crate::mesh::{PolyMesh, Vec3};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default)]
pub struct Args {
    pub pos: Vec<Value>,
    pub named: BTreeMap<String, Value>,
    pub tool: Option<PolyMesh>,
}
impl Args {
    pub fn get(&self, i: usize, key: &str) -> Option<&Value> {
        self.named.get(key).or_else(|| self.pos.get(i))
    }
    pub fn num(&self, i: usize, key: &str, default: f64) -> Result<f64, String> {
        self.get(i, key)
            .map_or(Some(default), Value::as_f64)
            .filter(|x| x.is_finite())
            .ok_or_else(|| format!("Expected a finite number for {key}"))
    }
    pub fn count(&self, i: usize, key: &str, default: usize, max: usize) -> Result<usize, String> {
        let v = self.num(i, key, default as f64)?;
        if v.fract() != 0. || v < 0. || v > max as f64 {
            return Err(format!("{key} must be an integer in 0..={max}"));
        }
        Ok(v as usize)
    }
    pub fn flag(&self, i: usize, key: &str, default: bool) -> Result<bool, String> {
        self.get(i, key)
            .map_or(Some(default), Value::as_bool)
            .ok_or_else(|| format!("Expected a boolean for {key}"))
    }
    pub fn string(&self, i: usize, key: &str, default: &str) -> Result<String, String> {
        self.get(i, key)
            .map_or(Some(default), Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| format!("Expected text for {key}"))
    }
    pub fn vec3(&self, i: usize, key: &str, default: Vec3) -> Result<Vec3, String> {
        let v = match self.get(i, key) {
            None => default,
            Some(Value::Array(arr)) if arr.len() == 3 => {
                Vec3::from_array(std::array::from_fn(|i| arr[i].as_f64().unwrap_or(f64::NAN)))
            }
            _ => Vec3::NAN,
        };
        v.is_finite()
            .then_some(v)
            .ok_or_else(|| format!("Expected three finite coordinates for {key}"))
    }
}
