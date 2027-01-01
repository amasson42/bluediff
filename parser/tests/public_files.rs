//! Every public test file must be read completely. More files can be checked with
//! `BLUEDIFF_ASSETS=<folder> cargo test`, without adding them to the repository.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use bluediff_parser::model::{GraphKind, Model, Node, Shape};
use bluediff_parser::read;
use rust_uasset::Asset;
use rust_uasset::property::Value;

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
        .filter(|p| p.extension().is_some_and(|e| e == "uasset" || e == "umap"))
        .collect();
    out.sort();
    out
}

fn supported() -> Vec<(String, Vec<u8>, Model)> {
    files()
        .into_iter()
        .filter_map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().to_string();
            let data = std::fs::read(&p).unwrap();
            match read(data.clone()) {
                Ok(m) => Some((name, data, m)),
                Err(e) if e.code == "not_supported" => None,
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
    let versions: HashSet<String> = supported().iter().map(|(_, _, m)| m.engine.splitn(3, '.').take(2).collect::<Vec<_>>().join(".")).collect();
    for minor in 0..=9 {
        assert!(versions.contains(&format!("5.{minor}")), "no Blueprint saved by 5.{minor}");
    }
}

/// Some engines built from source leave the version out of the file, so this goes by the names of the files.
#[test]
fn every_ue5_version_has_a_real_graph() {
    for minor in 0..=9 {
        let prefix = format!("5.{minor}_");
        let largest = supported().iter().filter(|(name, ..)| name.starts_with(&prefix)).map(|(_, _, m)| nodes(m).count()).max();
        assert!(largest >= Some(10), "the largest Blueprint saved by 5.{minor} has {largest:?} nodes");
    }
}

#[test]
fn nothing_is_missing_or_half_read() {
    for (name, data, m) in supported() {
        assert_eq!(m.warnings, Vec::<String>::new(), "{name}");
        assert!(!m.newer_than_supported, "{name}");
        let asset = Asset::from_bytes(data).unwrap();
        let shown: HashSet<&str> = nodes(&m).map(|n| n.name.as_str()).collect();
        for o in &asset.objects {
            let e = &asset.package.exports[o.index as usize - 1];
            let kinds = ["K2Node_", "EdGraphNode_", "AnimGraphNode_", "AnimState", "MaterialExpression"];
            if !kinds.iter().any(|k| o.class.starts_with(k)) || o.class == "AnimStateMachineTypes" {
                continue;
            }
            // Graph nodes live in a graph. The compiled class also holds AnimGraphNode structures, but not as exports.
            // Materials can keep expressions that nothing uses.
            let unused = o.class.starts_with("MaterialExpression") && !in_use(&asset, o.index, &shown);
            assert!(unused || shown.contains(e.object_name.as_str()), "{name}: {} is in no graph", e.object_name);
            assert_eq!(o.errors, Vec::<String>::new(), "{name}: {}", e.object_name);
            assert_eq!(o.undecoded, 0, "{name}: {} ({}) has unread bytes {}", e.object_name, o.class, o.undecoded_preview);
        }
    }
}

/// Whether an expression that is shown gets a value from this one.
fn in_use(asset: &Asset, index: i32, shown: &HashSet<&str>) -> bool {
    let from = |v: &Value| v.as_struct().and_then(|s| s.get("Expression")).and_then(|e| e.as_object()) == Some(index);
    asset.objects.iter().filter(|o| shown.contains(asset.package.exports[o.index as usize - 1].object_name.as_str())).any(|o| o.properties.iter().any(|p| from(&p.value)))
}

#[test]
fn links_are_found_on_both_ends() {
    for (name, _, m) in supported() {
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
    for (name, _, m) in supported() {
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
    let read: HashMap<&str, _> = m.blueprint.as_ref().unwrap().variables.iter().map(|v| (v.name.as_str(), v)).collect();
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
    assert_eq!((count, m.blueprint.as_ref().unwrap().variables.len()), (66, 66));
}

#[test]
fn default_events() {
    let m = load("5.0_BP_Actor_Simple.uasset");
    assert_eq!((m.engine.as_str(), m.name.as_str(), m.blueprint.as_ref().unwrap().parent.as_str()), ("5.0.3", "BP_Actor_Simple", "/Script/Engine.Actor"));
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
    let moved = read(std::fs::read(assets().join("4.27_Redirector.uasset")).unwrap()).unwrap_err();
    assert_eq!((moved.code, moved.message.as_str()), ("not_supported", "There is no asset here any more, only a link to its new place: /Game/DialogueSystem/Blueprints/Dialogues/DialogueGraphs/BT_Dialogue_01.BT_Dialogue_01."));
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

fn table<'a>(m: &'a Model, title: &str) -> Vec<Vec<&'a str>> {
    let table = m.tables.iter().find(|t| t.title == title).unwrap_or_else(|| panic!("no table \"{title}\""));
    assert!(table.rows.iter().all(|r| r.cells.len() == table.columns.len()));
    table.rows.iter().map(|r| r.cells.iter().map(|c| c.as_str()).collect()).collect()
}

fn titles<'a>(m: &'a Model, kind: GraphKind) -> Vec<Vec<&'a str>> {
    m.graphs.iter().filter(|g| g.kind == kind).map(|g| g.nodes.iter().map(|n| n.title.as_str()).collect()).collect()
}

/// What a pin of this node gets its value from: the titles of the other nodes.
fn sources<'a>(m: &'a Model, of: &Node, pin: &str) -> Vec<&'a str> {
    let pin = of.pins.iter().find(|p| !p.output && (p.name == pin || p.label == pin)).unwrap_or_else(|| panic!("no input {pin}"));
    pin.links.iter().map(|l| nodes(m).find(|n| n.name == l.node).unwrap().title.as_str()).collect()
}

#[test]
fn state_machines() {
    let m = load("5.3_ABP_Boss.uasset");
    assert_eq!(
        titles(&m, GraphKind::StateMachine),
        [[
            "Entry", "BS_BossMovement", "Ultimate_Roar", "TravelMode_Start", "TravelMode_Fwd", "DoublePain",
            "BS_BossMovement to Ultimate_Roar", "Ultimate_Roar to TravelMode_Start", "TravelMode_Start to TravelMode_Fwd", "TravelMode_Fwd to DoublePain", "DoublePain to BS_BossMovement",
        ]]
    );
    // Each state and each rule is in the node that shows it.
    let title_of = |id: &str| nodes(&m).find(|n| n.id == id).unwrap().title.as_str();
    for g in m.graphs.iter().filter(|g| g.kind == GraphKind::State) {
        assert_eq!(title_of(g.owner.as_ref().unwrap()), g.name);
    }
    let rules: Vec<_> = m.graphs.iter().filter(|g| g.kind == GraphKind::Transition).map(|g| (title_of(g.owner.as_ref().unwrap()), g.nodes[1].title.as_str())).collect();
    assert_eq!(rules[0], ("BS_BossMovement to Ultimate_Roar", "Get Is Charging"));
    assert_eq!(rules.len(), 5);
    assert_eq!(titles(&m, GraphKind::State)[1], ["Output Animation Pose", "Play Ultimate_Roar"]);
}

#[test]
fn materials_and_their_functions() {
    let m = load("5.2_M_Background.uasset");
    assert_eq!((m.class.as_str(), m.name.as_str(), m.blueprint.is_none()), ("Material", "M_Background", true));
    let result = nodes(&m).find(|n| n.id == "material").unwrap();
    assert_eq!(sources(&m, result, "EmissiveColor"), ["Sprite Texture Sampler"]);
    assert_eq!(sources(&m, node(&m, "Append Vector"), "A"), ["Speed_X"]);
    assert_eq!(sources(&m, node(&m, "Append Vector"), "B"), ["Speed_Y"]);

    let f = load("5.4_MF_Weather.uasset");
    assert_eq!(f.class, "MaterialFunction");
    assert_eq!(f.graphs.len(), 1);
    assert!(node(&f, "Input Base Color").pins.iter().any(|p| p.output && !p.links.is_empty()));
    // This file leaves a reroute out of its own list, but uses it.
    assert!(nodes(&f).any(|n| n.name == "MaterialExpressionReroute_2"));
    assert!(node(&f, "Output Opacity").pins.iter().any(|p| !p.output && !p.links.is_empty()));
}

#[test]
fn material_instances() {
    let m = load("5.2_MI_Background.uasset");
    assert_eq!(table(&m, "Parameters"), [["Speed_X", "Scalar", "0.0"], ["Speed_Y", "Scalar", "0.09"], ["RefractionDepthBias", "Scalar", "0.0"]]);
    assert_eq!(table(&m, "Settings"), [["Parent", "/Game/PixelAdventure/Assets/Materials/M_Background.M_Background"]]);
}

#[test]
fn data_tables() {
    // The structure of the rows is in C++.
    let m = load("5.7_DT_GameDifficulty.uasset");
    assert_eq!(m.tables[0].columns, ["Row", "DifficultyTag", "DifficultyLevel", "DisplayName"]);
    assert_eq!(table(&m, "Rows")[1], ["Normal", "Difficulty.Normal", "1", "Normal Difficulty"]);
    // The structure of the rows is a Blueprint structure, whose fields have an ID in their name.
    let m = load("5.4_DT_Weather.uasset");
    assert_eq!(m.tables[0].columns[..3], ["Row", "WeatherMaterialAlpha", "WeatherMaterialSpecular"]);
    let row = &table(&m, "Rows")[1];
    assert_eq!(row[4..], ["FogPriority: 20", "LightPriority: 20", "MieScatteringScale: 1.0\nAtmospherePriority: 20"]);
}

#[test]
fn widgets_with_their_bindings_and_animations() {
    let m = load("5.3_W_MainHud.uasset");
    let name_of = |id: &str| m.widgets.iter().find(|w| w.id == id).map(|w| w.name.as_str()).unwrap_or_default();
    let tree: Vec<_> = m.widgets.iter().map(|w| (w.name.as_str(), w.class.as_str(), name_of(&w.parent))).collect();
    assert_eq!(tree[0], ("CanvasPanel_40", "CanvasPanel", ""));
    assert_eq!(tree[4], ("CoinImage", "Image", "CoinHorizontalBox"));
    assert_eq!((tree.len(), m.widgets[4].place.as_str()), (8, "HorizontalBoxSlot"));
    assert_eq!(table(&m, "Bindings")[0], ["DistanceText", "Text", "GetText"]);
    let animations = table(&m, "Animations");
    assert_eq!(animations[0], ["BeatHighScore", "", "Length", "0.95 s"]);
    assert_eq!(animations[1], ["BeatHighScore", "HighScoreText", "Render Transform, Translation.X", "0 s: 0, cubic"]);

    let m = load("5.5_WBP_HUD.uasset");
    assert_eq!(table(&m, "View models")[0], ["MVVM_MyGameViewModel", "MVVM_MyGameViewModel", "Resolver"]);
    assert!(table(&m, "View bindings").contains(&vec!["InGameTimer.Text", "MVVM_MyGameViewModel.InGameTimerSecRemain [OneWayToDestination]"]));
}

#[test]
fn structures() {
    let m = load("5.4_S_InventoryItem.uasset");
    assert_eq!((m.class.as_str(), m.tables[0].columns.join(" ").as_str()), ("UserDefinedStruct", "Name Type Default Settings"));
    let fields = table(&m, "Fields");
    assert_eq!(fields[1], ["Inventory Item Quantity", "int", "1", ""]);
    assert_eq!(fields[2], ["Inventory Item Type", "E_InventoryItemType", "E_InventoryItemType::NewEnumerator0", ""]);
    // The ID stays the same when a field gets another name.
    assert!(m.tables[0].rows.iter().all(|r| r.id.len() == 32));
}

#[test]
fn enumerations() {
    let m = load("5.4_E_DamageType.uasset");
    assert_eq!(m.tables[0].columns, ["Name", "Number", "Internal name", "Tooltip"]);
    assert_eq!(table(&m, "Values"), [["Physical", "0", "NewEnumerator0", ""], ["Elemental", "1", "NewEnumerator1", ""]]);
}

#[test]
fn curves() {
    // The last key has the value 0, which looked like the start of a list of properties.
    let m = load("5.3_Sedan_TorqueCurve.uasset");
    let keys = table(&m, "Keys");
    assert_eq!((keys.len(), &keys[0][..3], &keys[4][..3]), (5, &["1000.0", "0.5", "Linear"][..], &["7000.0", "0.0", "Linear"][..]));

    let m = load("5.0_JapaneseMapleLeafCurveBase.uasset");
    let keys = table(&m, "Keys");
    let count = |curve: &str| keys.iter().filter(|k| k[0] == curve).count();
    assert_eq!([count("Red"), count("Green"), count("Blue"), count("Alpha")], [9, 25, 1, 0]);
    // Tangents are only there when somebody set them.
    assert_eq!(keys[0], ["Red", "0.0", "0.0", "Linear", "", ""]);
    assert_eq!(keys[10], ["Green", "0.11", "0.12", "Cubic (user)", "0.0", "0.0"]);

    let m = load("5.4_CT_Damage.uasset");
    assert_eq!(m.tables[0].columns, ["Row", "Interpolation", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    assert_eq!(table(&m, "Rows")[0][..4], ["Curve", "Linear", "100.0", "200.0"]);
}

#[test]
fn enumerations_that_a_file_uses() {
    let used = |name: &str| load(name).enums;
    assert_eq!(used("5.4_DA_Sword.uasset"), ["/Game/Blueprint/Inventory/DataType/E_InventoryItemType"]);
    assert_eq!(used("5.6_DT_Maps.uasset"), ["/Deep_Learning_and_Reinforcement_Learning/Demo_Plugin/Enum/E_RLActionSpace"]);
    assert!(used("5.4_AC_Combat.uasset").contains(&"/Game/Blueprint/Property/Attack/E_AttackType".into()));
    assert!(used("5.4_E_DamageType.uasset").is_empty() && used("5.2_BP_Enemy.uasset").is_empty());
    assert!(table(&load("5.4_S_InventoryItem.uasset"), "Fields").iter().any(|r| r[2] == "E_InventoryItemType::NewEnumerator0"));
}

#[test]
fn curves_to_draw() {
    let shapes = |name: &str| {
        let m = load(name);
        // Each one is drawn above a table that is there.
        assert!(m.curves.iter().all(|c| m.tables.iter().any(|t| t.title == c.table)), "{name}");
        m.curves.into_iter().map(|c| (c.name, c.keys)).collect::<Vec<_>>()
    };
    let torque = shapes("5.3_Sedan_TorqueCurve.uasset");
    assert_eq!((torque[0].0.as_str(), torque[0].1.len(), torque[0].1[0].shape), ("", 5, Shape::Linear));
    let leaf = shapes("5.0_JapaneseMapleLeafCurveBase.uasset");
    assert_eq!(leaf.iter().map(|(name, keys)| (name.as_str(), keys.len())).collect::<Vec<_>>(), [("Red", 9), ("Green", 25), ("Blue", 1)]);
    assert_eq!(shapes("5.4_CT_Damage.uasset")[0].1.len(), 10);

    // Flat at both ends, and bent in between.
    let enemy = shapes("5.2_BP_Enemy.uasset");
    let (name, keys) = &enemy[0];
    assert_eq!((name.as_str(), keys[0].shape, keys[0].bend, keys[1].bend), ("Timeline · NewTrack_0", Shape::Cubic, Some([1.0, 0.0, 2.0, -90.0]), None));
}

#[test]
fn data_assets() {
    // The class is a Blueprint, with maps, and an object of its own.
    let m = load("5.4_DA_Sword.uasset");
    let settings = table(&m, "Settings");
    let value = |name: &str| settings.iter().find(|r| r[0] == name).unwrap_or_else(|| panic!("no {name}"))[1];
    assert_eq!(value("Class"), "PDA_Weapon");
    assert_eq!(value("DT[0]"), "DataDrivenInputAction");
    assert_eq!(value("DT[0].InputTriggerEvent"), "ETriggerEvent::Triggered");
    assert_eq!(value("Equipment Ability Input[0].AbilityTags").lines().count(), 4);
    // The key of a map is not the place in a list.
    assert_eq!(value("Enhance Rank[key 1].EnhanceableRankAsset").lines().count(), 2);

    // The class is in C++, and its objects have objects.
    let m = load("5.9_DA_Settings_Audio.uasset");
    assert!(table(&m, "Settings").iter().any(|r| r[..] == ["Sections[0].Settings[0].Fragments[0]", "BPF_SettingDescription"]));
    let m = load("5.8_IMC_Default.uasset");
    assert!(table(&m, "Settings").iter().any(|r| r[..] == ["DefaultKeyMappings.Mappings[12].Modifiers[0]", "InputModifierNegate"]));
    let m = load("5.6_MPC_Grass.uasset");
    assert!(table(&m, "Settings").iter().all(|r| !r[0].ends_with("Id")));
}

#[test]
fn string_tables() {
    let m = load("5.5_ST_GDM_Japanese.uasset");
    assert_eq!(m.class, "StringTable");
    let texts = table(&m, "Texts");
    assert_eq!(texts.len(), 37);
    assert!(texts.contains(&vec!["GDM_StringKey00037", "お気に入り", ""]));
    assert_eq!(table(&m, "Settings"), [["Namespace", "ST_GDM_Japanese"]]);
    // Newer engines keep a note next to each text, so the file is not written the same way.
    let texts = load("5.9_ST_GameSettingQuality.uasset");
    assert_eq!(table(&texts, "Texts").iter().map(|r| r[1]).collect::<Vec<_>>(), ["Low", "Medium", "Far", "High", "Epic", "Custom"]);
}

/// Levels can save each actor in a file of its own.
#[test]
fn level_actors() {
    let m = load("5.7_Actor.uasset");
    assert_eq!((m.name.as_str(), m.class.as_str()), ("SM_Cube8", "StaticMeshActor"));
    let settings = table(&m, "Settings");
    assert!(settings.contains(&vec!["Level", "/Game/ThirdPerson/Lvl_ThirdPerson"]));
    assert!(settings.contains(&vec!["Components", "StaticMeshComponent0 (StaticMeshComponent)"]));
    assert!(table(&m, "StaticMeshComponent0").contains(&vec!["RelativeScale3D", "(X=6.0, Y=3.0, Z=2.0)"]));
    // What the engine computes from the mesh is not a change that somebody made.
    assert!(!table(&m, "StaticMeshComponent0").iter().any(|r| r[0].contains("DerivedData")));
}

#[test]
fn textures() {
    // The picture itself is in the file.
    let data = std::fs::read(assets().join("5.4_T_Skill.uasset")).unwrap();
    let m = read(data.clone()).unwrap();
    let image = m.image.as_ref().unwrap();
    assert_eq!((image.title.as_str(), image.kind.as_str(), image.width, image.height), ("Image", "image/jpeg", 512, 512));
    assert_eq!(data[image.offset..image.offset + image.size][..3], [0xFF, 0xD8, 0xFF]);
    assert_eq!(data[image.offset + image.size - 2..image.offset + image.size], [0xFF, 0xD9]);
    assert!(m.notes.is_empty());

    // Only the preview can be read.
    let (old, new) = (load("5.4_T_UVChecker_v1.uasset"), load("5.4_T_UVChecker.uasset"));
    let image = new.image.as_ref().unwrap();
    assert_eq!((image.title.as_str(), image.width, image.height), ("Preview", 256, 256));
    assert_ne!(old.image.as_ref().unwrap().id, image.id);
    assert!(new.notes[0].contains("small preview"));
    assert!(table(&new, "Settings").contains(&vec!["Source.SizeX", "1024"]));
}

#[test]
fn behavior_trees() {
    let m = load("5.2_BT_Enemy.uasset");
    let graph = &m.graphs[0];
    assert_eq!((m.class.as_str(), graph.name.as_str(), graph.nodes.len()), ("BehaviorTree", "Behavior Tree", 10));
    // The name that somebody gave to the task, then what it is.
    let node = |title: &str| graph.nodes.iter().find(|n| n.title == title).unwrap();
    assert_eq!(node("Rotate to Player").subtitle, "Rotate to Face BB Entry");
    // Decorators and services are inside a node, with their settings.
    let chase = node("Chase Player");
    let parts: Vec<_> = chase.pins.iter().filter(|p| p.r#type.category == "part").map(|p| (p.name.as_str(), p.default.as_str())).collect();
    assert_eq!(parts[0], ("Decorator: Has Line of Sight?", "BlackboardKey.SelectedKeyName: HasLineOfSight\nFlowAbortMode: EBTFlowAbortMode::Both"));
    assert_eq!(parts[1].0, "Service: BTS Update Chasing");
    // One link up, two down.
    assert_eq!(chase.pins.iter().filter(|p| p.r#type.category == "tree").map(|p| p.links.len()).sum::<usize>(), 3);

    let m = load("5.3_EQ_FindFleeLocation.uasset");
    let donut = m.graphs[0].nodes.iter().find(|n| n.title == "Donut").unwrap();
    assert!(donut.properties.iter().any(|p| p.name == "OuterRadius.DefaultValue" && p.value == "2500.0"));
    assert_eq!(donut.pins.iter().filter(|p| p.name.starts_with("Test: ")).count(), 3);
}

#[test]
fn state_trees() {
    let m = load("5.7_ST_GameState.uasset");
    assert_eq!((m.class.as_str(), m.tree_title), ("StateTree", "States"));
    let item = |class: &str, name: &str| m.widgets.iter().find(|w| w.class == class && w.name == name).unwrap_or_else(|| panic!("{class} {name}"));
    let starting = item("State", "GameStarting");
    assert_eq!(starting.parent, item("State", "State").id);
    // This one starts when the state is over. The other one waits for an event.
    assert_eq!(item("Transition", "On State Completed → InGame").parent, starting.id);
    item("Transition", "On Event Event.NewMainMenu.MenuReady → Menu");
    // Its value comes from another task.
    let delay = m.widgets.iter().find(|w| w.name == "Delay Task" && w.parent == starting.id).unwrap();
    assert!(delay.properties.iter().any(|p| p.name == "Duration" && p.value == "← Game State Get Data Asset Info.StartingCountdown"));
    assert_eq!(table(&m, "Settings"), [["ContextActorClass", "/Script/Bomber.BmrGameState"]]);
}

#[test]
fn montages_and_blend_spaces() {
    let (old, new) = (load("5.4_AM_BasicAttackB_v1.uasset"), load("5.4_AM_BasicAttackB.uasset"));
    assert_eq!(new.class, "AnimMontage");
    let notifies = |m: &Model| table(m, "Notifies").iter().map(|r| r[0].to_string()).collect::<Vec<_>>();
    assert_eq!(notifies(&old), ["CombatStart", "CombatAttackTrace", "CombatReady", "CombatEnd"]);
    // When it starts, how long it is, the track, and its own settings.
    assert!(table(&new, "Notifies").contains(&vec!["SendEvent", "Send Event", "0.318", "0", "1", "Event Tag.TagName: Ability.Attack02.End"]));
    assert_eq!(table(&new, "Sections"), [["DefaultSlot", "0", ""]]);
    assert_eq!(table(&new, "Segments")[0][2..], ["0", "0", "0.9333", "1", "1"]);

    let m = load("5.7_BS_Move.uasset");
    assert_eq!(table(&m, "Axes"), [["X", "Speed", "0.0", "800.0", "4", "false", "false"]]);
    assert_eq!(table(&m, "Samples").iter().map(|r| r[1]).collect::<Vec<_>>(), ["0", "200", "533", "800"]);
}

#[test]
fn control_rigs() {
    let m = load("5.8_CR_Humanoid_CtrlIK.uasset");
    assert_eq!(m.graphs.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["Rig Forwards Solve", "Rig"]);
    let solve = &m.graphs[0];
    let start = solve.nodes.iter().find(|n| n.title == "Forwards Solve").unwrap();
    let out = start.pins.iter().find(|p| p.output && p.r#type.category == "exec").unwrap();
    // A link has the name of a node and the ID of a pin.
    let next = solve.nodes.iter().find(|n| n.name == out.links[0].node).unwrap();
    assert!(next.pins.iter().any(|p| p.id == out.links[0].pin && p.links[0].node == start.name));
    assert!(m.notes.iter().any(|n| n.contains("hierarchy")));
}

#[test]
fn niagara() {
    let m = load("5.2_NS_BreakBlock.uasset");
    assert_eq!((m.class.as_str(), m.tree_title), ("NiagaraSystem", "Modules"));
    let item = |class: &str, name: &str| m.widgets.iter().find(|w| w.class == class && w.name == name).unwrap_or_else(|| panic!("{class} {name}"));
    let gravity = item("Module", "Gravity Force");
    assert_eq!((gravity.parent.as_str(), item("Stage", "Particle Update").parent.as_str()), (item("Stage", "Particle Update").id.as_str(), item("Emitter", "Empty").id.as_str()));
    // The number of an input is saved as bytes, in the script and not in the graph.
    assert!(gravity.properties.iter().any(|p| p.name == "Gravity" && p.value == "(X=0.0, Y=0.0, Z=-2050.0)"));
    assert!(item("Renderer", "Sprite Renderer").properties.iter().any(|p| p.name == "Material"));
    assert_eq!((m.graphs.len(), m.graphs[0].name.as_str()), (1, "ScratchDynamicInput"));
    assert!(m.graphs[0].nodes.iter().any(|n| n.title == "Map Get"));

    // An emitter without graphs: it has a list of modules.
    let m = load("5.6_NS_Damage.uasset");
    let velocity = m.widgets.iter().find(|w| w.name == "Add Velocity").unwrap();
    assert!(velocity.properties.iter().any(|p| p.name == "ConeVelocityDistribution.Min" && p.value == "100.0"));
}

#[test]
fn pcg_graphs() {
    let m = load("5.6_PCG_Grass_GPU.uasset");
    let g = &m.graphs[0];
    assert_eq!((m.class.as_str(), m.graphs.len(), g.nodes.len()), ("PCGGraph", 1, 45));
    assert!(table(&m, "Parameters").contains(&vec!["NearDensity", "16.0"]));
    assert!(g.nodes.iter().any(|n| n.title == "Get GrassExclusionTexture"));
    // Each edge is on both of its pins.
    let ends: Vec<(&str, &str, bool, &Vec<_>)> = g.nodes.iter().flat_map(|n| n.pins.iter().map(|p| (n.id.as_str(), p.id.as_str(), p.output, &p.links))).collect();
    assert_eq!(ends.iter().filter(|e| e.2).map(|e| e.3.len()).sum::<usize>(), 48);
    for (node, pin, output, links) in &ends {
        for l in links.iter() {
            let other = ends.iter().find(|e| e.0 == l.node && e.1 == l.pin).unwrap();
            assert!(other.2 != *output && other.3.iter().any(|b| b.node == *node && b.pin == *pin));
        }
    }
    // Pins that only replace a setting are not in the way.
    let spawner = g.nodes.iter().find(|n| n.title == "Static Mesh Spawner").unwrap();
    assert!(spawner.pins.iter().filter(|p| p.links.is_empty() && !p.output && p.name != "In").all(|p| p.advanced));
}

#[test]
fn metasounds() {
    // Since 5.5 the graph has a node for each place where an input is used. The input is the same one.
    let (old, new) = (load("5.0_MS_Explosion.uasset"), load("5.7_MS_Explosion.uasset"));
    let nodes = |m: &Model| m.graphs[0].nodes.iter().map(|n| (n.id.clone(), n.title.clone(), n.subtitle.clone())).collect::<std::collections::BTreeSet<_>>();
    assert_eq!((nodes(&old).len(), nodes(&old)), (5, nodes(&new)));
    for m in [&old, &new] {
        let player = m.graphs[0].nodes.iter().find(|n| n.title == "Wave Player").unwrap();
        let play = player.pins.iter().find(|p| p.name == "Play").unwrap();
        let from = m.graphs[0].nodes.iter().find(|n| n.name == play.links[0].node).unwrap();
        assert_eq!((from.title.as_str(), from.pins[0].id.as_str()), ("UE.Source.OnPlay", play.links[0].pin.as_str()));
        assert_eq!(player.pins.iter().find(|p| p.name == "Wave Asset").unwrap().default, "/Game/Bomber/Sounds/SFX/SW_Explosion.SW_Explosion");
    }
    let m = load("5.5_MS_WindLeavesSwirl.uasset");
    assert!(table(&m, "Inputs").contains(&vec!["WindDrive", "Float", "0.3"]));
}

#[test]
fn level_sequences() {
    let m = load("5.3_CityLevelSequence.uasset");
    assert_eq!((m.class.as_str(), m.tree_title), ("LevelSequence", "Tracks"));
    let item = |class: &str, name: &str| m.widgets.iter().find(|w| w.class == class && w.name == name).unwrap_or_else(|| panic!("{class} {name}"));
    let camera = item("Cine Camera Actor", "CineCameraActor3");
    assert_eq!(item("Cine Camera Component", "CameraComponent").parent, camera.id);
    let moves = item("3D Transform track", "3D Transform");
    assert_eq!(moves.parent, camera.id);
    let section = m.widgets.iter().find(|w| w.parent == moves.id).unwrap();
    assert!(section.properties.iter().any(|p| p.name == "Location X" && p.value.starts_with("0 s: -10000, cubic\n10 s: 2500, cubic\n")));
    // A camera cut says which camera, and not its ID.
    assert_eq!(item("Section", "CineCameraActor3").parent, item("Camera Cut track", "Camera Cut").id);
    assert!(table(&m, "Settings").contains(&vec!["End", "70.4833 s"]));

    // The events of a sequence are graphs.
    let m = load("5.2_LS_DemoWarmUp.uasset");
    assert!(m.graphs.iter().any(|g| g.name == "Sequencer Events" && g.nodes.len() == 6));
    // The animation is next to the curve of its weight.
    let m = load("5.3_LS_SequencerSample.uasset");
    let play = m.widgets.iter().find(|w| w.properties.iter().any(|p| p.name == "Params.Animation")).unwrap();
    assert!(play.properties.iter().any(|p| p.name == "Params.Weight" && p.value == "always 1"));
}

#[test]
fn every_other_kind() {
    // A mesh: what it looks like, its settings, and how large it is.
    let m = load("5.7_SM_PlayerArrowStart.uasset");
    assert_eq!((m.class.as_str(), m.image.as_ref().unwrap().title.as_str()), ("StaticMesh", "Preview"));
    assert!(table(&m, "Details").contains(&vec!["Triangles", "38"]));
    assert!(table(&m, "Settings").contains(&vec!["StaticMaterials[0].MaterialInterface", "/Game/Bomber/Materials/MI_PlayerArrowStart.MI_PlayerArrowStart"]));
    assert!(m.notes.iter().any(|n| n.contains("shape")));

    // The bones are the same in all versions of the engine, and before the settings of the skeleton.
    for (name, count) in [("5.3_SK_Skirt.uasset", 28), ("5.8_SK_Skirt.uasset", 91)] {
        let m = load(name);
        assert_eq!((m.class.as_str(), m.tree_title, m.widgets.len()), ("Skeleton", "Bones", count));
        assert!(m.widgets.iter().filter(|w| w.parent.is_empty()).count() == 1);
        assert_eq!(m.widgets.iter().find(|w| w.name == "skirt_01_02_l").unwrap().parent, "skirt_01_01_l");
        assert!(m.notes.is_empty());
    }

    let m = load("5.3_A_Spider_LegLrg_Cue.uasset");
    let g = &m.graphs[0];
    assert_eq!((g.name.as_str(), g.nodes.len()), ("Sound Cue", 7));
    let player = g.nodes.iter().find(|n| n.subtitle == "A_Spider_LegLrg01").unwrap();
    assert_eq!((player.title.as_str(), player.pins[0].links.len()), ("Wave Player", 1));
}

#[test]
fn physics_assets_and_ik() {
    let find = |m: &Model, id: &str| {
        let w = m.widgets.iter().find(|w| w.id == id).unwrap_or_else(|| panic!("{id}"));
        (w.class.clone(), w.parent.clone(), w.properties.iter().map(|p| format!("{} = {}", p.name, p.value)).collect::<Vec<_>>())
    };
    // The author took the clavicles out, and added the upper arms.
    let (old, new) = (load("5.2_PA_GC_SourceType_v1.uasset"), load("5.2_PA_GC_SourceType.uasset"));
    assert_eq!((new.class.as_str(), new.tree_title), ("PhysicsAsset", "Bodies"));
    let bodies = |m: &Model| m.widgets.iter().filter(|w| w.class == "Body").count();
    assert_eq!((bodies(&old), bodies(&new)), (8, 8));
    assert_eq!(find(&old, "LowerArm_L").1, "Clavicle_L");
    let (_, parent, settings) = find(&new, "LowerArm_L");
    assert_eq!(parent, "UpperArm_L");
    assert!(settings.contains(&"Capsule 1.Radius = 4.886904".into()));
    assert!(settings.contains(&"Does not collide with = Hand_L\nHand_R\nHead\nLowerArm_R\nUpperArm_L\nUpperArm_R".into()));
    let (class, parent, settings) = find(&new, "LowerArm_L to UpperArm_L");
    assert_eq!((class.as_str(), parent.as_str()), ("Constraint", "LowerArm_L"));
    assert!(settings.contains(&"ProfileInstance.TwistLimit.TwistMotion = ACM_Limited".into()));

    let m = load("5.8_IK_Humanoid.uasset");
    assert_eq!(find(&m, "Chain LeftLeg").2, ["StartBone = leftUpperLeg", "EndBone = leftFoot", "IKGoalName = LeftFootIK"]);
    assert_eq!(find(&m, "Goal LeftFootIK").2[0], "BoneName = leftFoot");
    let solver = m.widgets.iter().find(|w| w.id == "solver 1").unwrap();
    assert_eq!((solver.name.as_str(), solver.properties[0].value.as_str()), ("Full Body IK Solver", "hips"));
    assert_eq!(m.widgets.iter().filter(|w| w.parent == "solver 1" && w.class == "FBIK Goal").count(), 4);
    assert!(table(&m, "Settings").iter().all(|r| !r[0].starts_with("Skeleton")));

    // The steps are structures since 5.6. Before, each chain was an object.
    let m = load("5.7_RTG_Mixamo.uasset");
    let (_, parent, _) = find(&m, "step Retarget IK Goals");
    assert_eq!(parent, "step Run IK Rig");
    assert!(find(&m, "step FK Chains").2.contains(&"ChainMapping.ChainMap.Spine = Spine".into()));
    let m = load("5.4_RTG_Mannequin.uasset");
    assert_eq!(find(&m, "Chain RightArm").2[..2], ["SourceChain = RightArm", "FK.PoleVectorMatching = 1.0"]);
    assert_eq!(table(&m, "Poses")[0][..3], ["T Pose", "Source", "Root offset"]);
}

#[test]
fn inherited_components_and_timelines() {
    let component = |m: &Model, name: &str| {
        let c = m.blueprint.as_ref().unwrap().components.iter().find(|c| c.name == name).unwrap_or_else(|| panic!("{name}"));
        (c.parent.clone(), c.properties.iter().map(|p| format!("{} = {}", p.name, p.value)).collect::<Vec<_>>())
    };
    let m = load("5.2_BP_Enemy.uasset");
    assert_eq!(component(&m, "CharacterMovement (inherited)").1, ["MaxStepHeight = 0.0", "MaxWalkSpeed = 55.0", "MaxWalkSpeedCrouched = 0.0", "MaxFlySpeed = 50.0"]);
    // A component of the Blueprint names its parent as the list does.
    let (parent, settings) = component(&m, "collisionApplyDamage");
    assert_eq!(parent, "Sprite");
    assert!(settings.contains(&"BodyInstance.CollisionResponses.Pawn = Overlap".into()));
    // They are not also in the class defaults, as links that say nothing.
    assert!(m.blueprint.as_ref().unwrap().defaults.is_empty());
    let keys = "0.0: 0.0, Cubic (automatic)\n3.0: -90.0, Cubic (automatic)";
    assert_eq!(table(&m, "Timelines"), [["Timeline", "", "Settings", "TimelineLength: 3.0"], ["Timeline", "NewTrack_0", "Float", keys]]);

    let (old, new) = (load("5.7_BP_BmrPawn_v1.uasset"), load("5.7_BP_BmrPawn.uasset"));
    let hidden = "bVisible = false".to_string();
    let arrow = "PlayerArrowStartComponent (inherited)";
    assert!(component(&old, arrow).1.contains(&hidden) && !component(&new, arrow).1.contains(&hidden));
}

#[test]
fn maps() {
    let names = |m: &Model| m.widgets.iter().map(|w| w.name.clone()).collect::<Vec<_>>();
    let (old, new) = (load("5.8_L_KPS_Stage_v1.umap"), load("5.8_L_KPS_Stage.umap"));
    assert_eq!((new.class.as_str(), new.tree_title), ("World", "Actors"));
    assert_eq!(names(&old), ["Floor", "PlayerStart"]);
    assert_eq!(names(&new), ["Floor", "Floor_1", "PlayerStart"]);
    let floor = new.widgets.iter().find(|w| w.name == "Floor_1").unwrap();
    assert_eq!(floor.class, "Static Mesh Actor");
    assert!(floor.properties.iter().any(|p| p.name == "StaticMeshComponent0.RelativeLocation" && p.value == "(X=0.0, Y=11600.0, Z=-0.5)"));

    // The brush of the editor is not an actor of the level.
    let m = load("5.2_RoomStart.umap");
    assert_eq!(names(&m), ["BspMesh", "NavMeshBoundsVolume", "PlayerStart", "RecastNavMesh-Default"]);
    assert_eq!((m.graphs[0].name.as_str(), m.graphs[0].nodes.len()), ("EventGraph", 2));
    assert!(m.tables.iter().any(|t| t.title == "World settings"));

    // Since 5.0, a level can save each actor in its own file.
    let m = load("5.7_Lvl_Spin.umap");
    assert!(m.widgets.is_empty());
    assert!(m.notes[0].contains("__ExternalActors__"));
}

/// Settings that the parser could not read would show as "<undecoded …>".
#[test]
fn every_value_is_read() {
    for (name, _, m) in supported() {
        for t in &m.tables {
            for r in &t.rows {
                assert!(!r.cells.iter().any(|c| c.contains("<undecoded")), "{name}, {}: {:?}", t.title, r.cells);
            }
        }
    }
}
