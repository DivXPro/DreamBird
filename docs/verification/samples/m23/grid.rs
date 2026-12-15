// SPDX-License-Identifier: Apache-2.0
use modeling_core::topology::{modify, valid_surface};
use std::time::Instant;

fn main() {
    let mut soup = Vec::new();
    for x in 0..100 {
        for y in 0..50 {
            let (x, y) = (f64::from(x), f64::from(y));
            let [a, b, c, d] = [
                [x, y, 0.],
                [x + 1., y, 0.],
                [x + 1., y + 1., 0.],
                [x, y + 1., 0.],
            ];
            soup.extend([a, b, c, a, c, d]);
        }
    }
    let mut labels: Vec<_> = vec![[0., 0., 0.]; 10000];
    labels.extend([[50., 25., 0.], [0., 0., 0.25]]);
    for name in ["valid_surface", "modify3"] {
        let mut samples = vec![];
        for i in 0..35 {
            let mut input = soup.clone();
            let start = Instant::now();
            if name == "valid_surface" {
                assert!(valid_surface(&mut input));
            } else {
                let output = modify(&mut input, &mut labels, 3).unwrap();
                assert_eq!(output.indices.len(), 10000);
                assert!(output.positions.contains(&[50., 25., 0.25]));
            }
            if i >= 5 {
                samples.push(start.elapsed().as_micros());
            }
        }
        samples.sort_unstable();
        println!("{name} p50={}us p95={}us", samples[14], samples[28]);
    }
}
