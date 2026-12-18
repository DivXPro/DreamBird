// SPDX-License-Identifier: Apache-2.0
use super::{vector, State, R};
use crate::mesh::rotation;
use glam::DVec3;
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub(super) fn apply(state: &State, c: &Value, op: &str) -> R<State> {
    let axis = match c["axis"].as_str() {
        Some("X") => 0,
        Some("Y") => 1,
        Some("Z") => 2,
        _ => return Err("invalid pattern axis".into()),
    };
    let axes = [DVec3::X, DVec3::Z, DVec3::NEG_Y];
    let tilt = if c.get("tilt").is_some() {
        vector::<2>(&c["tilt"])?
    } else {
        [0., 0.]
    };
    if tilt.iter().any(|x| x.abs() > 360.) {
        return Err("invalid pattern tilt".into());
    }
    let frame = rotation(axes[(axis + 2) % 3] * tilt[1]) * rotation(axes[(axis + 1) % 3] * tilt[0]);
    let value = match op {
        "mirror" => c["offset"].as_f64(),
        "linearArray" => c["spacing"].as_f64(),
        _ => c["radius"].as_f64(),
    }
    .filter(|x| x.is_finite() && x.abs() <= 10000.)
    .ok_or("invalid pattern value")?;
    let count = if op == "mirror" {
        if c["keep"].as_bool().ok_or("invalid mirror keep")? {
            2
        } else {
            1
        }
    } else {
        c["count"]
            .as_u64()
            .filter(|x| (2..=128).contains(x))
            .ok_or("invalid pattern count")? as usize
    };
    let step = if op == "radialArray" {
        c["step"]
            .as_f64()
            .filter(|x| {
                x.is_finite()
                    && (0.001..=360.).contains(&x.abs())
                    && x.abs() * ((count - 1) as f64) < 360.
            })
            .ok_or("invalid radial step")?
    } else {
        0.
    };
    if op == "linearArray" && value.abs() < 0.001 || op == "radialArray" && value < 0.001 {
        return Err("invalid pattern spacing".into());
    }
    let mut record = state.record(0)?;
    if serde_json::to_vec(&record)
        .map_err(|e| e.to_string())?
        .len()
        .saturating_mul(count)
        > crate::recipe::MAX_REQUEST_BYTES
    {
        return Err("pattern result too large".into());
    }
    let base = record.clone();
    let mut next = state.next;
    let start = if op == "mirror" && count == 1 { 0 } else { 1 };
    for i in start..count {
        let copy_id = |n: u64, ids: &mut BTreeMap<u64, u64>, next: &mut u64| -> R<u64> {
            if start == 0 {
                return Ok(n);
            }
            if *next >= u32::MAX as u64 {
                return Err("ID budget exceeded".into());
            }
            let result = *next;
            *next += 1;
            ids.insert(n, result);
            Ok(result)
        };
        let mut ids = BTreeMap::new();
        let mut verts = base["vertices"].as_array().unwrap().clone();
        let mut edges = base["edges"].as_array().unwrap().clone();
        let mut faces = base["faces"].as_array().unwrap().clone();
        let angle = rotation(axes[axis] * (step * i as f64));
        let pivot = if axis == 0 { axes[2] } else { axes[0] } * value;
        let transform = |p: DVec3, normal: bool| -> DVec3 {
            let local = frame.inverse() * p;
            let result = match op {
                "mirror" => {
                    local - axes[axis] * (2. * local.dot(axes[axis]))
                        + if normal {
                            DVec3::ZERO
                        } else {
                            axes[axis] * (2. * value)
                        }
                }
                "linearArray" => {
                    local
                        + if normal {
                            DVec3::ZERO
                        } else {
                            axes[axis] * (value * i as f64)
                        }
                }
                _ => {
                    if normal {
                        angle * local
                    } else {
                        angle * (local - pivot) + pivot
                    }
                }
            };
            frame * result
        };
        for v in &mut verts {
            let n = v["id"].as_u64().unwrap();
            v["id"] = json!(copy_id(n, &mut ids, &mut next)?);
            let p = DVec3::from_array(vector(&v["position"])?);
            let p = transform(p, false);
            if !p.is_finite() || p.abs().max_element() > 1e5 {
                return Err("pattern position out of range".into());
            }
            v["position"] = json!(p.to_array());
        }
        for e in &mut edges {
            let n = e["id"].as_u64().unwrap();
            e["id"] = json!(copy_id(n, &mut ids, &mut next)?);
            if start != 0 {
                for v in e["vertices"].as_array_mut().unwrap() {
                    *v = json!(ids[&v.as_u64().unwrap()]);
                }
            }
        }
        for f in &mut faces {
            let n = f["id"].as_u64().unwrap();
            f["id"] = json!(copy_id(n, &mut ids, &mut next)?);
            if start != 0 {
                for v in f["vertices"].as_array_mut().unwrap() {
                    *v = json!(ids[&v.as_u64().unwrap()]);
                }
            }
            if let Some(normals) = f.get_mut("normals").and_then(Value::as_array_mut) {
                for n in normals {
                    let p = DVec3::from_array(vector(n)?);
                    *n = json!(transform(p, true).to_array());
                }
            }
            if op == "mirror" {
                for key in ["vertices", "uv", "normals", "colors"] {
                    if let Some(a) = f.get_mut(key).and_then(Value::as_array_mut) {
                        a.reverse();
                    }
                }
            }
        }
        for (key, items) in [("vertices", verts), ("edges", edges), ("faces", faces)] {
            if start == 0 {
                record[key] = json!(items)
            } else {
                record[key].as_array_mut().unwrap().extend(items);
            }
        }
    }
    record["nextId"] = json!(next);
    State::load(&record)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn copies_loose_geometry_and_reverses_mirror_winding() {
        let record = json!({"version":1,"generation":0,"nextId":8,"vertices":[{"id":1,"position":[0,0,0]},{"id":2,"position":[1,0,0]},{"id":3,"position":[0,1,0]}],"edges":[{"id":4,"vertices":[1,2]},{"id":5,"vertices":[2,3]},{"id":6,"vertices":[3,1]}],"faces":[{"id":7,"vertices":[1,2,3],"uv":[[0,0],[1,0],[0,1]],"normals":[[0,0,1],[0,0,1],[0,0,1]]}]});
        let base = State::load(&record).unwrap();
        let mirror = apply(&base, &json!({"axis":"X","offset":2,"keep":true}), "mirror")
            .unwrap()
            .record(0)
            .unwrap();
        assert_eq!(mirror["faces"][1]["vertices"], json!([10, 9, 8]));
        assert_eq!(
            mirror["faces"][1]["uv"],
            json!([[0., 1.], [1., 0.], [0., 0.]])
        );
        let array = apply(
            &base,
            &json!({"axis":"Y","spacing":2,"count":2}),
            "linearArray",
        )
        .unwrap()
        .record(0)
        .unwrap();
        assert_eq!(array["vertices"][3]["position"], json!([0., 0., 2.]));
    }
}
