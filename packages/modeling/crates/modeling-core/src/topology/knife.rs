//! A polyline on the surface, in local coordinates. The viewport inserts a
//! waypoint at each fold. Walk each straight span through the triangulation,
//! splitting both incident triangles at crossings (including earlier cuts).
use super::{boundary::Surface, point, Mesh, Vec3, MAX_TRIANGLES, V};
use std::collections::{BTreeMap, BTreeSet};

type Edge = (usize, usize);
type Triangle = [usize; 3];

fn edge(a: usize, b: usize) -> Edge {
    (a.min(b), a.max(b))
}

struct Knife {
    points: Vec<Vec3>,
    triangles: Vec<Triangle>,
    labels: Vec<usize>,
    // Directed edge -> triangle. The range starting at a vertex is its fan.
    fan: BTreeMap<Edge, usize>,
    cuts: BTreeSet<Edge>,
}

const EPS: f64 = 1e-8;

impl Knife {
    fn replace(&mut self, i: usize, tri: Triangle) {
        if i == self.triangles.len() {
            self.triangles.push(tri);
        } else {
            self.triangles[i] = tri;
        }
        for j in 0..3 {
            self.fan.insert((tri[j], tri[(j + 1) % 3]), i);
        }
    }

    // Barycentric coordinates, also valid for targets beyond the far edge.
    fn weights(&self, tri: Triangle, p: Vec3) -> Option<V> {
        let [a, b, c] = tri.map(|v| self.points[v]);
        let (u, v, d) = (b - a, c - a, p - a);
        let n = u.cross(v);
        let nn = n.length_squared();
        if nn == 0. || d.dot(n).abs() > EPS * n.length() * u.length().max(v.length()) {
            return None;
        }
        let y = d.cross(v).dot(n) / nn;
        let z = u.cross(d).dot(n) / nn;
        Some([1. - y - z, y, z])
    }

    // Snap to corners and edges before adding an interior fan. New vertices
    // stay in f64 until the final welded, render-precision validation.
    fn insert(&mut self, i: usize, w: V) -> Option<usize> {
        let tri = self.triangles[i];
        if let Some(k) = w.iter().position(|&t| t >= 1. - EPS) {
            return Some(tri[k]);
        }
        let m = self.points.len();
        if let Some(j) = w.iter().position(|&t| t <= EPS) {
            let (k, l) = ((j + 1) % 3, (j + 2) % 3);
            let (a, b) = (tri[k], tri[l]);
            self.points
                .push(self.points[a].lerp(self.points[b], w[l] / (w[k] + w[l])));
            if self.cuts.remove(&edge(a, b)) {
                self.cuts.extend([edge(a, m), edge(b, m)]);
            }
            for (x, y) in [(a, b), (b, a)] {
                if let Some(t) = self.fan.remove(&(x, y)) {
                    let z = *self.triangles[t].iter().find(|&&v| v != x && v != y)?;
                    self.replace(t, [x, m, z]);
                    self.replace(self.triangles.len(), [m, y, z]);
                    self.labels.push(self.labels[t]);
                }
            }
        } else {
            let [a, b, c] = tri;
            self.points
                .push(self.points[a] * w[0] + self.points[b] * w[1] + self.points[c] * w[2]);
            self.replace(i, [a, b, m]);
            self.replace(self.triangles.len(), [b, c, m]);
            self.replace(self.triangles.len(), [c, a, m]);
            self.labels.extend([self.labels[i]; 2]);
        }
        (self.triangles.len() <= MAX_TRIANGLES).then_some(m)
    }

    fn trace(&mut self, mut start: usize, end: Vec3) -> Option<usize> {
        // A straight segment can cross each current triangle at most once.
        for _ in 0..self.triangles.len() {
            let (t, w, done) =
                self.fan
                    .range((start, 0)..=(start, usize::MAX))
                    .find_map(|(_, &i)| {
                        let tri = self.triangles[i];
                        let k = tri.iter().position(|&v| v == start)?;
                        let mut w = self.weights(tri, end)?;
                        if w[(k + 1) % 3] < -EPS || w[(k + 2) % 3] < -EPS {
                            return None;
                        }
                        let done = w[k] >= -EPS;
                        if !done {
                            // Intersect the ray from the current vertex with its
                            // opposite edge, preserving the other two weights' ratio.
                            let scale = 1. - w[k];
                            w[k] = 0.;
                            w = w.map(|x| x / scale);
                        }
                        Some((i, w, done))
                    })?;
            let next = self.insert(t, w)?;
            if next == start {
                return None;
            }
            self.cuts.insert(edge(start, next));
            if done {
                return Some(next);
            }
            start = next;
        }
        None
    }

    fn finish(self) -> Option<Mesh> {
        // Traversing only existing authored edges is not a cut.
        if !self.cuts.iter().any(|&(a, b)| {
            matches!((self.fan.get(&(a,b)), self.fan.get(&(b,a))),
                (Some(&i), Some(&j)) if self.labels[i] == self.labels[j])
        }) {
            return None;
        }
        let mut soup: Vec<_> = self
            .triangles
            .iter()
            .flatten()
            .map(|&v| self.points[v].to_array())
            .collect();
        let surface = Surface::new(&mut soup)?;
        if surface.points.len() != self.points.len() {
            return None;
        }
        // Welding assigns indices in corner order, not insertion order.
        let mut remap = vec![0; self.points.len()];
        for (&a, &b) in self.triangles.iter().flatten().zip(&surface.corners) {
            remap[a] = b;
        }
        let cuts = self
            .cuts
            .iter()
            .map(|&(a, b)| edge(remap[a], remap[b]))
            .collect();
        let mesh = surface.render_with_cuts(&self.labels, &cuts)?;
        // An open stroke ending inside a face may leave both sides connected.
        // Isolate a support triangle for each such edge, so its two incident
        // face IDs remain distinct when later edits rebuild the mesh.
        let mut patches: Vec<_> = mesh.faces.iter().map(|&f| f as usize).collect();
        let mut supported = false;
        for &(a, b) in &self.cuts {
            if let (Some(&i), Some(&j)) = (self.fan.get(&(a, b)), self.fan.get(&(b, a))) {
                if patches[i] == patches[j] {
                    patches[i] = i; // Surface patch IDs start above MAX_TRIANGLES.
                    supported = true;
                }
            }
        }
        if supported {
            surface.render(&patches)
        } else {
            Some(mesh)
        }
    }
}

pub(super) fn modify(a: &mut [V], labels: &[usize], tool: &[V], op: u32) -> Option<Mesh> {
    if op != 42
        || !(2..=512).contains(&tool.len())
        || labels.len() != a.len() / 3
        || tool
            .iter()
            .flatten()
            .any(|x| !(-100000.0..=100000.0).contains(x))
    {
        return None;
    }
    let surface = Surface::new(a)?;
    let mut knife = Knife {
        points: surface.points.into_iter().map(point).collect(),
        triangles: surface.corners.as_chunks::<3>().0.to_vec(),
        labels: labels.to_vec(),
        fan: surface.edges.into_iter().map(|(e, i)| (e, i / 3)).collect(),
        cuts: BTreeSet::new(),
    };
    let (t, w) = knife.triangles.iter().enumerate().find_map(|(i, &tri)| {
        let w = knife.weights(tri, point(tool[0]))?;
        w.iter().all(|&v| v >= -EPS).then_some((i, w))
    })?;
    let mut vertex = knife.insert(t, w)?;
    for &target in &tool[1..] {
        vertex = knife.trace(vertex, point(target))?;
    }
    knife.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn xy(x: f64, y: f64) -> V {
        [x, y, 0.]
    }

    fn square(path: &[V]) -> Option<Mesh> {
        let [a, b, c, d] = [xy(0., 0.), xy(1., 0.), xy(1., 1.), xy(0., 1.)];
        modify(&mut [a, b, c, a, c, d], &[7, 7], path, 42)
    }

    fn faces(mesh: &Mesh) -> usize {
        mesh.faces.iter().collect::<BTreeSet<_>>().len()
    }

    #[test]
    fn bent_cut_across_hidden_diagonal_preserves_area_and_splits_faces() {
        let mesh = square(&[xy(0., 0.5), xy(0.25, 0.75), xy(1., 0.5)]).unwrap();
        assert_eq!(faces(&mesh), 2);
        let area: f64 = mesh
            .positions
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| {
                let [a, b, c] = t.map(|v| point(v.map(f64::from)));
                (b - a).cross(c - a).z * 0.5
            })
            .sum();
        assert!((area - 1.).abs() < EPS);
        // Hidden diagonals and any support triangles must stay unpickable.
        let length: f64 = mesh
            .edges
            .iter()
            .map(|e| {
                let [a, b] = e.map(|v| point(mesh.positions[v as usize].map(f64::from)));
                a.distance(b)
            })
            .sum();
        let expected = 4. + 0.25 * (2_f64.sqrt() + 10_f64.sqrt());
        assert!((length - expected).abs() < 1e-6);
    }

    #[test]
    fn in_face_cut_and_closed_path() {
        let line = square(&[xy(0.5, 0.25), xy(0.75, 0.25)]).unwrap();
        assert_eq!(faces(&line), 2);
        let seam = [[0.5, 0.25, 0.], [0.75, 0.25, 0.]];
        assert!(line.edges.iter().any(|e| {
            let pair = e.map(|v| line.positions[v as usize]);
            pair == seam || pair == [seam[1], seam[0]]
        }));
        let ring = square(&[
            xy(0.25, 0.25),
            xy(0.75, 0.25),
            xy(0.75, 0.75),
            xy(0.25, 0.75),
            xy(0.25, 0.25),
        ])
        .unwrap();
        assert_eq!(faces(&ring), 2);
    }

    #[test]
    fn folded_surface_requires_waypoint_and_welds_both_sides() {
        let [a, b, c, d] = [xy(0., 0.), xy(1., 0.), xy(0., 1.), [0., 0., 1.]];
        let mut soup = [a, b, c, b, a, d];
        assert!(modify(&mut soup, &[0, 1], &[c, d], 42).is_none());
        let mesh = modify(&mut soup, &[0, 1], &[c, xy(0.5, 0.), d], 42).unwrap();
        assert_eq!(faces(&mesh), 4);
        assert_eq!(mesh.edges.len(), 8);
    }

    #[test]
    fn closed_box_stays_welded_and_only_front_is_cut() {
        let cube = crate::extrude_rectangle(1., 1., 1.).unwrap();
        let mut soup: Vec<_> = cube
            .indices
            .into_iter()
            .flatten()
            .map(|i| cube.positions[i as usize].map(f64::from))
            .collect();
        let mut data: Vec<_> = cube
            .triangle_to_face
            .into_iter()
            .map(|f| [f as f64, 0., 0.])
            .collect();
        data.extend([[-0.5, 0.3, 0.5], [-0.1, 0.8, 0.5], [0.5, 0.4, 0.5]]);
        let mesh = super::super::modify(&mut soup, &mut data, 42).unwrap();
        assert_eq!(faces(&mesh), 7);
        let mut soup: Vec<_> = mesh.positions.iter().map(|v| v.map(f64::from)).collect();
        let surface = Surface::new(&mut soup).unwrap();
        assert!(surface.is_closed());
        assert_eq!(surface.points.iter().filter(|p| p[2] == -0.5).count(), 4);
        let volume: f64 = soup
            .as_chunks::<3>()
            .0
            .iter()
            .map(|tri| {
                let [a, b, c] = tri.map(point);
                a.dot(b.cross(c)) / 6.
            })
            .sum();
        assert!((volume - 1.).abs() < 1e-6);
    }

    #[test]
    fn crossing_an_earlier_segment_splits_the_existing_seam() {
        let mesh = square(&[xy(0., 0.25), xy(1., 0.75), xy(1., 0.25), xy(0., 0.75)]).unwrap();
        assert_eq!(faces(&mesh), 4);
        assert_eq!(
            mesh.edges
                .iter()
                .filter(|e| e
                    .iter()
                    .any(|&v| mesh.positions[v as usize] == [0.5, 0.5, 0.]))
                .count(),
            4
        );
    }

    #[test]
    fn rejects_invalid_or_stale_paths() {
        let a = xy(0., 0.);
        assert!(square(&[a]).is_none());
        assert!(square(&[a, a]).is_none());
        assert!(square(&[a, xy(1., 0.)]).is_none());
        assert!(square(&[a, xy(0.25, 1.1)]).is_none());
        assert!(square(&[a, [1., 0., f64::NAN]]).is_none());
        assert!(square(&[a, xy(0.5, 0.5), xy(1., 1.)]).is_some());
    }
}
