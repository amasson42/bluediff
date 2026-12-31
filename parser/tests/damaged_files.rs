//! Damaged files must give an answer quickly: a model or an error, never a crash.
//! `BLUEDIFF_FUZZ_SECONDS=600 cargo test --release` searches for longer.

use std::panic::catch_unwind;
use std::time::{Duration, Instant};

struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

fn damage(data: &mut Vec<u8>, r: &mut Random) {
    for _ in 0..=r.below(6) {
        let at = r.below(data.len());
        match r.below(5) {
            0 => data[at] = r.next() as u8,
            1 => data[at] ^= 1 << r.below(8),
            // Counts, sizes and offsets are 32-bit: extreme values are the interesting ones.
            2 | 3 => {
                let v = [-1, i32::MIN, i32::MAX, 0, 1, 0x00FF_FFFF, 65_536, -(at as i32)][r.below(8)].to_le_bytes();
                for (i, b) in v.iter().enumerate() {
                    if let Some(x) = data.get_mut(at + i) {
                        *x = *b;
                    }
                }
            }
            _ => data.truncate(at.max(8)),
        }
    }
}

#[test]
fn damaged_files_never_crash() {
    let seconds = std::env::var("BLUEDIFF_FUZZ_SECONDS").ok().and_then(|s| s.parse().ok()).unwrap_or(5);
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/assets");
    let mut originals: Vec<(String, Vec<u8>)> = std::fs::read_dir(folder)
        .unwrap()
        .map(|f| f.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "uasset" || e == "umap"))
        .map(|p| (p.file_name().unwrap().to_string_lossy().to_string(), std::fs::read(&p).unwrap()))
        .collect();
    originals.sort();

    std::panic::set_hook(Box::new(|_| {}));
    let end = Instant::now() + Duration::from_secs(seconds);
    let mut problems: Vec<String> = vec![];
    let mut slowest = Duration::ZERO;
    let mut count = 0u64;
    while Instant::now() < end && problems.len() < 20 {
        count += 1;
        let seed = count.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut r = Random(seed);
        let (name, original) = &originals[r.below(originals.len())];
        let mut data = original.clone();
        damage(&mut data, &mut r);
        let start = Instant::now();
        let result = catch_unwind(move || bluediff_parser::read_json(data).len());
        let took = start.elapsed();
        slowest = slowest.max(took);
        if let Err(e) = result {
            let message = e.downcast_ref::<String>().cloned().or(e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
            problems.push(format!("{name}, seed {seed}: {message}"));
        } else if took > Duration::from_secs(2) {
            problems.push(format!("{name}, seed {seed}: took {took:?}"));
        }
    }
    let _ = std::panic::take_hook();
    println!("{count} damaged files, slowest {slowest:?}");
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}
