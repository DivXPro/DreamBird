use super::{crc32, PolyMesh, Vec3};
fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend((data.len() as u32).to_be_bytes());
    out.extend(kind);
    out.extend(data);
    let start = out.len() - data.len() - 4;
    let crc = crc32(&out[start..]);
    out.extend(crc.to_be_bytes());
}
pub(super) fn encode(m: &PolyMesh, tris: &[[usize; 3]]) -> Result<Vec<u8>, String> {
    const W: usize = 1024;
    let mut pixels = vec![250u8; W * W * 3];
    let (min, max) = m.bounds();
    let center = (min + max) * 0.5;
    let size = (max - min).length().max(1e-9);
    let project = |p: Vec3, view: usize| -> (i32, i32) {
        let p = p - center;
        let (x, y) = match view {
            0 => (p.x, p.z),
            1 => (p.y, p.z),
            2 => (p.x, p.y),
            _ => (0.707 * (p.x - p.y), 0.408 * (p.x + p.y) - 0.816 * p.z),
        };
        let ox = (view % 2) * 512 + 256;
        let oy = (view / 2) * 512 + 256;
        (
            (ox as f64 + x * 420. / size) as i32,
            (oy as f64 - y * 420. / size) as i32,
        )
    };
    for view in 0..4 {
        for t in tris {
            for edge in 0..3 {
                let (mut x, mut y) = project(m.verts[t[edge]], view);
                let (x1, y1) = project(m.verts[t[(edge + 1) % 3]], view);
                let dx = (x1 - x).abs();
                let sx = if x < x1 { 1 } else { -1 };
                let dy = -(y1 - y).abs();
                let sy = if y < y1 { 1 } else { -1 };
                let mut err = dx + dy;
                loop {
                    if x >= 0 && x < W as i32 && y >= 0 && y < W as i32 {
                        let i = (y as usize * W + x as usize) * 3;
                        pixels[i..i + 3].copy_from_slice(&[27, 72, 108]);
                    }
                    if x == x1 && y == y1 {
                        break;
                    }
                    let e = 2 * err;
                    if e >= dy {
                        err += dy;
                        x += sx
                    }
                    if e <= dx {
                        err += dx;
                        y += sy
                    }
                }
            }
        }
    }
    let mut raw = Vec::with_capacity(W * (W * 3 + 1));
    for row in pixels.as_chunks::<{ W * 3 }>().0 {
        raw.push(0);
        raw.extend(row);
    }
    let mut z = vec![0x78, 0x01];
    let n = raw.chunks(65535).len();
    for (i, block) in raw.chunks(65535).enumerate() {
        z.push(if i + 1 == n { 1 } else { 0 });
        let len = block.len() as u16;
        z.extend(len.to_le_bytes());
        z.extend((!len).to_le_bytes());
        z.extend(block);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for x in raw {
        a = (a + x as u32) % 65521;
        b = (b + a) % 65521;
    }
    z.extend(((b << 16) | a).to_be_bytes());
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut ihdr = Vec::new();
    ihdr.extend((W as u32).to_be_bytes());
    ihdr.extend((W as u32).to_be_bytes());
    ihdr.extend([8, 2, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &ihdr);
    chunk(&mut out, b"IDAT", &z);
    chunk(&mut out, b"IEND", &[]);
    Ok(out)
}
