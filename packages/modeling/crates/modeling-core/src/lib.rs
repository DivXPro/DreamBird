//! Local metres, right-handed Y-up, front +Z. Quad order is part of solid-v1.
//! Split corners at hard edges only when producing the render packet.
pub mod bevel;
pub mod editable;
pub mod solid;
pub mod topology;
#[repr(C)]
#[derive(Debug, PartialEq)]
pub struct BoxMesh {
    pub positions: [[f32; 3]; 24],
    pub normals: [[f32; 3]; 24],
    pub uv: [[f32; 2]; 24],
    pub indices: [[u32; 3]; 12],
    pub triangle_to_face: [u32; 12],
    pub edges: [[u32; 2]; 12],
}

// front, back, right, left, top, bottom. CCW from outside.
const FACES: [([usize; 4], [f32; 3]); 6] = [
    ([0, 1, 2, 3], [0., 0., 1.]),
    ([5, 4, 7, 6], [0., 0., -1.]),
    ([1, 5, 6, 2], [1., 0., 0.]),
    ([4, 0, 3, 7], [-1., 0., 0.]),
    ([3, 2, 6, 7], [0., 1., 0.]),
    ([4, 5, 1, 0], [0., -1., 0.]),
];

/// Extrude a bottom-centred rectangle along Z. Bounds keep the thinnest
/// allowed edge above the relative tolerance at maximum extent.
pub fn extrude_rectangle(width: f64, height: f64, depth: f64) -> Option<BoxMesh> {
    if ![width, height, depth]
        .iter()
        .all(|n| (0.001..=10_000.).contains(n))
    {
        return None;
    }
    let (x, y, z) = (width / 2., height, depth / 2.);
    let corners = [
        [-x, 0., z],
        [x, 0., z],
        [x, y, z],
        [-x, y, z],
        [-x, 0., -z],
        [x, 0., -z],
        [x, y, -z],
        [-x, y, -z],
    ];
    Some(BoxMesh {
        positions: std::array::from_fn(|i| corners[FACES[i / 4].0[i % 4]].map(|v| v as f32)),
        normals: std::array::from_fn(|i| FACES[i / 4].1),
        uv: std::array::from_fn(|i| [[0., 0.], [1., 0.], [1., 1.], [0., 1.]][i % 4]),
        indices: std::array::from_fn(|i| {
            let a = (i / 2 * 4) as u32;
            if i % 2 == 0 {
                [a, a + 1, a + 2]
            } else {
                [a, a + 2, a + 3]
            }
        }),
        triangle_to_face: std::array::from_fn(|i| (i / 2) as u32),
        // First two quads cover all eight corners. Never expose cap diagonals.
        edges: [
            [0, 1],
            [1, 2],
            [2, 3],
            [3, 0],
            [4, 5],
            [5, 6],
            [6, 7],
            [7, 4],
            [0, 5],
            [1, 4],
            [2, 7],
            [3, 6],
        ],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn closed_oriented_shell() {
        let mesh = extrude_rectangle(4., 3., 0.25).unwrap();
        let mut directed = std::collections::BTreeSet::new();
        for (face, (ring, _)) in FACES.iter().enumerate() {
            for i in 0..4 {
                assert!(directed.insert((ring[i], ring[(i + 1) % 4])));
                assert_eq!(mesh.triangle_to_face[face * 2 + i / 2], face as u32);
            }
        }
        assert!(directed.iter().all(|&(a, b)| directed.contains(&(b, a))));
        assert_eq!(mesh.positions[0], [-2., 0., 0.125]);
        assert_eq!(mesh.positions[6], [-2., 3., -0.125]);
        assert_eq!(mesh, extrude_rectangle(4., 3., 0.25).unwrap());
    }
    #[test]
    fn dimensions() {
        for v in [f64::NAN, f64::INFINITY, -1., 0., 0.00099, 10000.01] {
            assert!(extrude_rectangle(v, 1., 1.).is_none());
            assert!(extrude_rectangle(1., v, 1.).is_none());
            assert!(extrude_rectangle(1., 1., v).is_none());
        }
        assert!(extrude_rectangle(0.001, 10000., 0.001).is_some());
    }
}
