//! Tokenize a single recipe. No token represents a path or an external resource.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Token<'s> {
    Name(&'s str),
    Number(f64),
    Text(String),
    Symbol(u8),
    End,
}

pub(super) fn tokenize(code: &str) -> Result<Vec<Token<'_>>, String> {
    use Token::*;

    if code.is_empty()
        || code.len() > 32768
        || code.encode_utf16().count() > 8192
        || code.contains('\0')
    {
        return Err("Invalid recipe length or content".into());
    }

    let bytes = code.as_bytes();
    let mut out = Vec::new();
    let mut depth = 0usize;
    let mut i = 0;
    while i < bytes.len() {
        let start = i;
        let c = bytes[i];
        i += 1;
        out.push(match c {
            b' ' | b'\t' => continue,
            b'#' => {
                while i < bytes.len() && !matches!(bytes[i], b'\n' | b'\r') {
                    i += 1;
                }
                continue;
            }
            b'\n' | b'\r' => {
                if depth > 0
                    || matches!(out.last(), None | Some(Symbol(b';' | b'|')))
                    || code[i..].trim_start().starts_with('|')
                {
                    continue;
                }
                Symbol(b';')
            }
            b'(' | b'[' => {
                depth += 1;
                Symbol(c)
            }
            b')' | b']' => {
                depth = depth.checked_sub(1).ok_or("Unexpected closing delimiter")?;
                Symbol(c)
            }
            b'|' | b'=' | b',' | b';' | b'+' | b'-' | b'*' | b'/' | b'%' | b'^' => Symbol(c),
            b'0'..=b'9' | b'.' => {
                while i < bytes.len() && matches!(bytes[i], b'0'..=b'9' | b'.') {
                    i += 1;
                }
                if matches!(bytes.get(i), Some(b'E' | b'e')) {
                    i += 1;
                    if matches!(bytes.get(i), Some(b'+' | b'-')) {
                        i += 1;
                    }
                    while i < bytes.len() && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                }
                let n = code[start..i]
                    .parse::<f64>()
                    .map_err(|_| "Invalid number")?;
                if !n.is_finite() {
                    return Err("Non-finite recipe number".into());
                }
                Number(n)
            }
            b'a'..=b'z' | b'A'..=b'Z' | b'_' => {
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                    i += 1;
                }
                if i - start > 128 {
                    return Err("Identifier too long".into());
                }
                Name(&code[start..i])
            }
            b'"' | b'\'' => {
                while i < bytes.len() && bytes[i] != c {
                    if bytes[i] == b'\\' {
                        i += 1;
                    }
                    i += 1;
                }
                if i >= bytes.len() {
                    return Err("Unterminated string".into());
                }
                let value = if c == b'"' {
                    // Typed Workbench parameters are serialized as JSON strings.
                    serde_json::from_str::<String>(&code[start..=i])
                        .map_err(|_| "Invalid string")?
                } else {
                    code[start + 1..i].replace("\\'", "'").replace("\\\\", "\\")
                };
                i += 1;
                if value.chars().any(char::is_control) {
                    return Err("Control character in recipe string".into());
                }
                Text(value)
            }
            _ => return Err(format!("Unexpected recipe character at byte {start}")),
        });
    }
    out.push(End);
    Ok(out)
}
