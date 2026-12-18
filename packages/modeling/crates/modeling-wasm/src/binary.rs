//! ABI 25. Bounded little-endian topology frames. The Value tree is shared
//! with legacy validation, but no text numbers or JSON parser are involved.
use crate::recipe::{MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES};
use serde_json::{Map, Value};

const MAGIC: &[u8] = b"DBT1";
type Result<T> = std::result::Result<T, String>;
const INVALID: &str = "invalid binary topology frame";

// Only the root mesh field may be reused. DBT1 values are self-delimiting,
// so an exact byte match includes every attribute and generation.
#[derive(Clone, Copy)]
pub(super) struct MeshFrame<'a> {
    pub bytes: &'a [u8],
    pub cost: usize,
    pub reused: bool,
}

struct Reader<'a> {
    previous: Option<(&'a [u8], usize)>,
    mesh: Option<MeshFrame<'a>>,
    input: &'a [u8],
    // Bound allocation even when a tiny payload claims millions of empty maps.
    remaining: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let (head, tail) = self.input.split_at_checked(n).ok_or(INVALID)?;
        self.input = tail;
        Ok(head)
    }
    fn word(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn string(&mut self) -> Result<String> {
        let n = self.word()? as usize;
        Ok(std::str::from_utf8(self.take(n)?)
            .map_err(|_| INVALID)?
            .to_owned())
    }
    fn read_mesh(&mut self) -> Result<Value> {
        let start = self.input;
        let budget = self.remaining;
        let (value, reused) = match self.previous {
            Some((bytes, cost)) if start.starts_with(bytes) => {
                self.take(bytes.len())?;
                self.remaining = budget.checked_sub(cost).ok_or(INVALID)?;
                (Value::Null, true)
            }
            _ => (self.read(1)?, false),
        };
        self.mesh = Some(MeshFrame {
            bytes: &start[..start.len() - self.input.len()],
            cost: budget - self.remaining,
            reused,
        });
        Ok(value)
    }
    fn read(&mut self, depth: usize) -> Result<Value> {
        if depth > 32 {
            return Err(INVALID.into());
        }
        let tag = self.take(1)?[0];
        Ok(match tag {
            0 => Value::Null,
            1 | 2 => Value::Bool(tag == 2),
            3 => Value::from(self.word()?),
            4 => {
                let n = f64::from_le_bytes(self.take(8)?.try_into().unwrap());
                if !n.is_finite() {
                    return Err(INVALID.into());
                }
                if n.fract() == 0. && n.abs() <= 9_007_199_254_740_991. {
                    Value::from(n as i64)
                } else {
                    Value::from(n)
                }
            }
            5 => Value::String(self.string()?),
            6 | 7 => {
                let n = self.word()? as usize;
                if n > self.input.len() || n > self.remaining {
                    return Err(INVALID.into());
                }
                self.remaining -= n;
                if tag == 6 {
                    let mut values = Vec::with_capacity(n);
                    for _ in 0..n {
                        values.push(self.read(depth + 1)?);
                    }
                    Value::Array(values)
                } else {
                    let mut fields = Map::new();
                    // Include room for B-tree nodes and key allocations.
                    self.remaining = self.remaining.checked_sub(n * 2).ok_or(INVALID)?;
                    for _ in 0..n {
                        let key = self.string()?;
                        let value = if depth == 0 && key == "mesh" {
                            self.read_mesh()?
                        } else {
                            self.read(depth + 1)?
                        };
                        if fields.insert(key, value).is_some() {
                            return Err(INVALID.into());
                        }
                    }
                    Value::Object(fields)
                }
            }
            _ => return Err(INVALID.into()),
        })
    }
}

pub(super) fn decode(bytes: &[u8]) -> Result<Value> {
    Ok(decode_edit(bytes, None)?.0)
}

pub(super) fn decode_edit<'a>(
    bytes: &'a [u8],
    previous: Option<(&'a [u8], usize)>,
) -> Result<(Value, Option<MeshFrame<'a>>)> {
    if bytes.len() > MAX_REQUEST_BYTES {
        return Err(INVALID.into());
    }
    let mut r = Reader {
        previous,
        mesh: None,
        input: bytes.strip_prefix(MAGIC).ok_or(INVALID)?,
        remaining: 4 * 1024 * 1024,
    };
    let value = r.read(0)?;
    if !r.input.is_empty() {
        return Err(INVALID.into());
    }
    Ok((value, r.mesh))
}

fn string(out: &mut Vec<u8>, s: &str) -> Result<()> {
    if s.len() + 4 + out.len() > MAX_RESPONSE_BYTES {
        return Err(INVALID.into());
    }
    out.extend_from_slice(&(s.len() as u32).to_le_bytes());
    out.extend_from_slice(s.as_bytes());
    Ok(())
}
fn write(out: &mut Vec<u8>, v: &Value) -> Result<()> {
    match v {
        Value::Null => out.push(0),
        Value::Bool(b) => out.push(if *b { 2 } else { 1 }),
        Value::Number(n) => {
            if let Some(word) = n.as_u64().and_then(|i| u32::try_from(i).ok()) {
                out.push(3);
                out.extend_from_slice(&word.to_le_bytes());
            } else {
                out.push(4);
                out.extend_from_slice(&n.as_f64().ok_or(INVALID)?.to_le_bytes());
            }
        }
        Value::String(s) => {
            out.push(5);
            string(out, s)?;
        }
        Value::Array(items) => {
            out.push(6);
            out.extend_from_slice(&(items.len() as u32).to_le_bytes());
            for item in items {
                write(out, item)?;
            }
        }
        Value::Object(fields) => {
            out.push(7);
            out.extend_from_slice(&(fields.len() as u32).to_le_bytes());
            for (k, item) in fields {
                string(out, k)?;
                write(out, item)?;
            }
        }
    }
    if out.len() > MAX_RESPONSE_BYTES {
        return Err("editable result too large".into());
    }
    Ok(())
}
#[cfg(test)]
pub(super) fn encode(v: &Value) -> Result<Vec<u8>> {
    let mut out = MAGIC.to_vec();
    write(&mut out, v)?;
    Ok(out)
}

// Bounded DBT1 sink for typed, already validated topology output.
pub(super) struct Writer(Vec<u8>);

impl Writer {
    pub fn new() -> Self {
        Self(MAGIC.to_vec())
    }
    pub fn object(&mut self, count: usize) {
        self.0.push(7);
        self.0.extend_from_slice(&(count as u32).to_le_bytes());
    }
    pub fn array(&mut self, count: usize) {
        self.0.push(6);
        self.0.extend_from_slice(&(count as u32).to_le_bytes());
    }
    pub fn key(&mut self, key: &str) -> Result<()> {
        string(&mut self.0, key)
    }
    pub fn value(&mut self, value: &Value) -> Result<()> {
        write(&mut self.0, value)
    }
    pub fn uint(&mut self, value: u64) {
        if let Ok(word) = u32::try_from(value) {
            self.0.push(3);
            self.0.extend_from_slice(&word.to_le_bytes());
        } else {
            self.0.push(4);
            self.0.extend_from_slice(&(value as f64).to_le_bytes());
        }
    }
    pub fn element(&mut self, id: u64, key: &str, n: usize) -> Result<()> {
        self.object(2);
        self.key("id")?;
        self.uint(id);
        self.key(key)?;
        self.array(n);
        Ok(())
    }
    pub fn triangle(&mut self, ids: [u64; 4]) -> Result<()> {
        self.array(4);
        for id in ids {
            self.uint(id);
        }
        self.check_limit()
    }
    fn check_limit(&self) -> Result<()> {
        if self.0.len() > MAX_RESPONSE_BYTES {
            return Err("editable result too large".into());
        }
        Ok(())
    }
    pub fn finish(self) -> Result<Vec<u8>> {
        self.check_limit()?;
        Ok(self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_bad_lengths_tags_duplicates_trailing_data_and_truncation() {
        let value =
            serde_json::json!({"点":[true,false,null,4294967295u32,9007199254740990u64,0.125,-1]});
        let mut bytes = encode(&value).unwrap();
        assert_eq!(decode(&bytes).unwrap(), value);
        for i in 0..bytes.len() {
            assert!(decode(&bytes[..i]).is_err());
        }
        bytes.push(0);
        assert!(decode(&bytes).is_err());
        assert!(decode(b"DBT1\x06\xff\xff\xff\xff").is_err());
        assert!(decode(b"DBT1\x07\x02\0\0\0\0\0\0\0\0\0\0\0\0\0").is_err());
        assert!(decode(b"DBT1\xff").is_err());
        assert!(decode(b"DBT2\0").is_err());
    }
}
