//! Reads files and prints one line each, the whole model with --json, or what the file holds before
//! Bluediff works on it with --raw. For development.

fn main() {
    let mut json = false;
    let mut raw = false;
    let mut failed = false;
    for arg in std::env::args().skip(1) {
        if arg == "--json" {
            json = true;
            continue;
        }
        if arg == "--raw" {
            raw = true;
            continue;
        }
        let name = arg.rsplit('/').next().unwrap_or(&arg).to_string();
        let data = match std::fs::read(&arg) {
            Ok(d) => d,
            Err(e) => {
                eprintln!("{arg}: {e}");
                failed = true;
                continue;
            }
        };
        if raw {
            match rust_uasset::Asset::from_bytes(data) {
                Ok(a) => println!("{}", a.to_json(&name)),
                Err(e) => println!("{name}: {e}"),
            }
            continue;
        }
        if json {
            println!("{}", bluediff_parser::read_json(data));
            continue;
        }
        let start = std::time::Instant::now();
        match bluediff_parser::read(data) {
            Ok(m) => {
                let nodes: Vec<_> = m.graphs.iter().flat_map(|g| &g.nodes).collect();
                let pins: usize = nodes.iter().map(|n| n.pins.len()).sum();
                let links: usize = nodes.iter().flat_map(|n| &n.pins).map(|p| p.links.len()).sum();
                println!(
                    "{name:<62} {:<26} {:<8}{} graphs {:<4} nodes {:<5} pins {:<6} link ends {:<6} vars {:<4} comps {:<3} widgets {:<4} rows {:<5} {:>4} ms  warnings {}",
                    m.class, m.engine, if m.newer_than_supported { "!" } else { " " }, m.graphs.len(), nodes.len(), pins, links,
                    m.blueprint.as_ref().map_or(0, |b| b.variables.len()), m.blueprint.as_ref().map_or(0, |b| b.components.len()),
                    m.widgets.len(), m.tables.iter().map(|t| t.rows.len()).sum::<usize>(), start.elapsed().as_millis(), m.warnings.len()
                );
                for w in m.warnings.iter().take(4) {
                    println!("    {w}");
                }
            }
            Err(e) => {
                println!("{name:<62} {}: {}", e.code, e.message);
                failed = true;
            }
        }
    }
    std::process::exit(failed as i32);
}
