//! Every public test Blueprint must be read completely. More files can be checked with
//! `BLUEDIFF_ASSETS=<folder> cargo test`, without adding them to the repository.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use bluediff_parser::model::{GraphKind, Model, Node};
use bluediff_parser::read;
use rust_uasset::Asset;

fn assets() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/assets")
}

fn load(name: &str) -> Model {
    read(std::fs::read(assets().join(name)).unwrap()).unwrap_or_else(|e| panic!("{name}: {e:?}"))
}

fn files() -> Vec<PathBuf> {
    let extra = std::env::var("BLUEDIFF_ASSETS").ok().map(PathBuf::from);
    let mut out: Vec<PathBuf> = std::iter::once(assets())
        .chain(extra)
        .flat_map(|d| std::fs::read_dir(d).unwrap())
        .map(|f| f.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "uasset"))
        .collect();
    out.sort();
    out
}

fn blueprints() -> Vec<(String, Vec<u8>, Model)> {
    files()
        .into_iter()
        .filter_map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().to_string();
            let data = std::fs::read(&p).unwrap();
            match read(data.clone()) {
                Ok(m) => Some((name, data, m)),
                Err(e) if e.code == "not_a_blueprint" => None,
                Err(e) => panic!("{name}: {e:?}"),
            }
        })
        .collect()
}

fn nodes(m: &Model) -> impl Iterator<Item = &Node> {
    m.graphs.iter().flat_map(|g| &g.nodes)
}

fn node<'a>(m: &'a Model, title: &str) -> &'a Node {
    nodes(m).find(|n| n.title == title).unwrap_or_else(|| panic!("no node \"{title}\" in {:?}", nodes(m).map(|n| &n.title).collect::<Vec<_>>()))
}

#[test]
fn covers_every_ue5_version() {
    let versions: HashSet<String> = blueprints().iter().map(|(_, _, m)| m.engine.splitn(3, '.').take(2).collect::<Vec<_>>().join(".")).collect();
    for minor in 0..=9 {
        assert!(versions.contains(&format!("5.{minor}")), "no Blueprint saved by 5.{minor}");
    }
}

/// Some engines built from source leave the version out of the file, so this goes by the names of the files.
#[test]
fn every_ue5_version_has_a_real_graph() {
    for minor in 0..=9 {
        let prefix = format!("5.{minor}_");
        let largest = blueprints().iter().filter(|(name, ..)| name.starts_with(&prefix)).map(|(_, _, m)| nodes(m).count()).max();
        assert!(largest >= Some(10), "the largest Blueprint saved by 5.{minor} has {largest:?} nodes");
    }
}

#[test]
fn nothing_is_missing_or_half_read() {
    for (name, data, m) in blueprints() {
        assert_eq!(m.warnings, Vec::<String>::new(), "{name}");
        assert!(!m.newer_than_supported, "{name}");
        let asset = Asset::from_bytes(data).unwrap();
        let shown: HashSet<&str> = nodes(&m).map(|n| n.name.as_str()).collect();
        for o in &asset.objects {
            let e = &asset.package.exports[o.index as usize - 1];
            if !(o.class.starts_with("K2Node_") || o.class.starts_with("EdGraphNode_") || o.class.starts_with("AnimGraphNode_")) {
                continue;
            }
            // Graph nodes live in a graph. The compiled class also holds AnimGraphNode structures, but not as exports.
            assert!(shown.contains(e.object_name.as_str()), "{name}: {} is in no graph", e.object_name);
            assert_eq!(o.errors, Vec::<String>::new(), "{name}: {}", e.object_name);
            assert_eq!(o.undecoded, 0, "{name}: {} ({}) has unread bytes {}", e.object_name, o.class, o.undecoded_preview);
        }
    }
}

#[test]
fn links_are_found_on_both_ends() {
    for (name, _, m) in blueprints() {
        for g in &m.graphs {
            let mut links = HashSet::new();
            for n in &g.nodes {
                for p in &n.pins {
                    links.extend(p.links.iter().map(|l| ((n.name.clone(), p.id.clone()), (l.node.clone(), l.pin.clone()))));
                }
            }
            for (a, b) in &links {
                assert!(links.contains(&(b.clone(), a.clone())), "{name}, {}: {a:?} to {b:?} has no way back", g.name);
            }
            let outputs: HashMap<&str, bool> = g.nodes.iter().flat_map(|n| &n.pins).map(|p| (p.id.as_str(), p.output)).collect();
            for (a, b) in &links {
                assert_ne!(outputs[a.1.as_str()], outputs[b.1.as_str()], "{name}, {}: a link joins two pins of the same side", g.name);
            }
        }
    }
}

#[test]
fn ids_are_unique() {
    for (name, _, m) in blueprints() {
        let mut seen = HashSet::new();
        for n in nodes(&m) {
            assert!(seen.insert(&n.id), "{name}: {} shares its ID", n.name);
            let mut pins = HashSet::new();
            assert!(n.pins.iter().all(|p| pins.insert(&p.id)), "{name}: {} has two pins with one ID", n.name);
        }
    }
}

/// The text file is what Unreal itself wrote to the clipboard for the same variables.
#[test]
fn variables_match_what_unreal_copies() {
    let m = load("5.9_BP_Actor_Default_Variables.uasset");
    let text = std::fs::read_to_string(assets().join("5.9_BP_Actor_Default_Variables.txt")).unwrap();
    let field = |s: &str, key: &str| {
        let rest = &s[s.find(key).unwrap() + key.len()..];
        rest.trim_start_matches('"').split(['"', ',', ')']).next().unwrap().to_string()
    };
    let read: HashMap<&str, _> = m.blueprint.variables.iter().map(|v| (v.name.as_str(), v)).collect();
    let mut count = 0;
    for var in text.split("BPVar(").skip(1) {
        count += 1;
        let name = field(var, "VarName=");
        let v = read.get(name.as_str()).unwrap_or_else(|| panic!("{name} is missing"));
        assert_eq!(v.id, field(var, "VarGuid="), "{name}");

        // "/Script/CoreUObject.ScriptStruct'/Script/CoreUObject.Vector'" is Vector.
        let object = field(var, "PinSubCategoryObject=");
        let object = object.trim_end_matches('\'').rsplit('.').next().unwrap();
        let inner = match field(var, "PinCategory=").as_str() {
            "real" => field(var, "PinSubCategory="),
            "struct" | "object" => object.to_string(),
            "byte" if object != "None" => object.to_string(),
            "softobject" => format!("soft:{object}"),
            category @ ("interface" | "class" | "softclass") => format!("{category}:{object}"),
            category => category.to_string(),
        };
        let expected = match field(var, "ContainerType=").as_str() {
            "None" => inner,
            // Every map in this file has Boolean values.
            "Map" => format!("Map<{inner}, bool>"),
            container => format!("{container}<{inner}>"),
        };
        assert_eq!(v.r#type, expected, "{name}");
    }
    assert_eq!((count, m.blueprint.variables.len()), (66, 66));
}

#[test]
fn default_events() {
    let m = load("5.0_BP_Actor_Simple.uasset");
    assert_eq!((m.engine.as_str(), m.blueprint.name.as_str(), m.blueprint.parent.as_str()), ("5.0.3", "BP_Actor_Simple", "/Script/Engine.Actor"));
    assert_eq!(m.graphs[0].kind, GraphKind::Event);
    let begin = node(&m, "Event BeginPlay");
    assert_eq!(begin.enabled_state, "Disabled");
    assert!(begin.pins.iter().any(|p| p.name == "then" && p.output && p.r#type.category == "exec"));
    let tick = node(&m, "Event Tick");
    assert!(tick.y > begin.y);
    assert!(tick.pins.iter().any(|p| p.name == "DeltaSeconds" && p.r#type.category == "real"));
}

#[test]
fn says_why_a_file_has_no_graph() {
    let code = |d: &[u8]| read(d.to_vec()).unwrap_err().code;
    assert_eq!(code(b""), "not_an_asset");
    assert_eq!(code(b"hello, I am a text file"), "not_an_asset");
    assert_eq!(code(b"version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 5\n"), "lfs_pointer");
    let mesh = read(std::fs::read(assets().join("5.7_Actor.uasset")).unwrap()).unwrap_err();
    assert_eq!((mesh.code, mesh.message.as_str()), ("not_a_blueprint", "This asset is a Static Mesh Actor, not a Blueprint."));
    let whole = std::fs::read(assets().join("5.2_BP_Enemy.uasset")).unwrap();
    assert_eq!(code(&whole[..2000]), "damaged");
    // Packaged files have zeros in place of the versions.
    let mut packaged = whole;
    packaged[8..24].fill(0);
    assert_eq!(code(&packaged), "cooked");
}

#[test]
fn versions_newer_than_supported() {
    let newer = |name: &str| {
        let mut data = std::fs::read(assets().join(name)).unwrap();
        data[16..20].copy_from_slice(&9999i32.to_le_bytes());
        read(data)
    };
    // The same layout as today still reads, with a flag for the page to show.
    assert!(newer("5.9_WBP_SettingEntry_Slider.uasset").unwrap().newer_than_supported);
    assert_eq!(newer("5.2_BP_Enemy.uasset").unwrap_err().code, "unsupported_version");
}

#[test]
fn collapsed_graphs_know_their_node() {
    let m = load("5.6_BP_VRPawn.uasset");
    let collapsed: Vec<_> = m.graphs.iter().filter(|g| g.kind == GraphKind::Collapsed).collect();
    assert_eq!(collapsed.len(), 2);
    for g in collapsed {
        let owner = g.owner.as_ref().unwrap();
        assert_eq!(nodes(&m).find(|n| &n.id == owner).unwrap().class, "K2Node_Composite");
        assert_eq!(g.nodes.iter().filter(|n| n.class == "K2Node_Tunnel").count(), 2, "{}: entry and exit", g.name);
    }
}

#[test]
fn comments_and_reroutes() {
    let m = load("5.2_BP_Enemy.uasset");
    let comment = node(&m, "Direção do movemento atual");
    assert_eq!((comment.class.as_str(), comment.x, comment.y, comment.width, comment.height), ("EdGraphNode_Comment", 3024, 336, Some(736), Some(352)));
    let knot = load("5.3_Helm_BP.uasset");
    let knot = nodes(&knot).find(|n| n.class == "K2Node_Knot").unwrap();
    assert_eq!(knot.pins.len(), 2);
}

/// What the Unreal editor shows for this Blueprint, in the picture that its project publishes:
/// https://github.com/videofeedback/Unreal_Engine_SerialCOM_Plugin/blob/main/images/serialcom_blueprint_example_01.png
#[test]
fn titles_match_the_editor() {
    let m = load("5.1_BP_SerialCom.uasset");
    for (title, subtitle) in [
        ("Event BeginPlay", ""),
        ("Event End Play", ""),
        ("Enable Input", "Target is Actor"),
        ("Get Player Controller", ""),
        ("Print String", ""),
        ("Flush", "Target is Serial Com"),
        ("Branch", ""),
        ("Space Bar", ""),
    ] {
        assert_eq!(node(&m, title).subtitle, subtitle, "{title}");
    }
}
