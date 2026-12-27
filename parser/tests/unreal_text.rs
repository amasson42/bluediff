//! Compares nodes and pins with the text that Unreal itself writes when you copy them with Ctrl+C.
//! Every `assets/<Blueprint>.txt` or `assets/<Blueprint>.<any name>.txt` that holds such a text is checked.

use std::collections::HashMap;
use std::path::Path;

use bluediff_parser::model::{Model, Node, Pin};

/// What both sides know about a node, written the same way so that differences are easy to read.
#[derive(Debug, Default, PartialEq)]
struct Copied {
    id: String,
    name: String,
    x: i64,
    y: i64,
    comment: String,
    pins: Vec<String>,
}

/// Notepad and other editors save in several encodings.
fn decode(data: &[u8]) -> String {
    match data {
        [0xFF, 0xFE, rest @ ..] => String::from_utf16(&rest.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()).unwrap(),
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8(rest.to_vec()).unwrap(),
        _ => String::from_utf8(data.to_vec()).unwrap(),
    }
}

/// Splits `A=1,B="x, y",C=(1,2)` at the commas that are not inside quotes or parentheses.
fn fields(text: &str) -> HashMap<&str, &str> {
    let (mut depth, mut quoted, mut escaped, mut start) = (0, false, false, 0);
    let mut parts = vec![];
    for (i, c) in text.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\\' if quoted => escaped = true,
            '"' => quoted = !quoted,
            '(' if !quoted => depth += 1,
            ')' if !quoted => depth -= 1,
            ',' if !quoted && depth == 0 => {
                parts.push(&text[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    parts.push(&text[start..]);
    parts.iter().filter_map(|p| p.split_once('=')).collect()
}

/// The content of a quoted text, or the text itself.
fn unquote(text: &str) -> String {
    let Some(inner) = text.strip_prefix('"').and_then(|t| t.strip_suffix('"')) else { return text.to_string() };
    let mut out = String::new();
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        out.push(match c {
            '\\' => match chars.next() {
                Some('n') => '\n',
                Some('r') => '\r',
                Some('t') => '\t',
                Some(other) => other,
                None => '\\',
            },
            c => c,
        });
    }
    out
}

/// `NSLOCTEXT("K2Node", "Target", "Target")` and `INVTEXT("Target")`: the last text is the one people see.
fn localized(text: &str) -> String {
    let Some((_, arguments)) = text.strip_suffix(')').and_then(|t| t.split_once('(')) else { return unquote(text) };
    let marked = arguments.replace("\", \"", "\"\u{0}\"");
    unquote(marked.rsplit('\u{0}').next().unwrap())
}

/// `/Script/CoreUObject.Class'/Script/Engine.Actor'` and `/Script/Engine.Actor` are both `Actor`.
fn object(path: &str) -> String {
    let path = path.trim_end_matches('\'');
    if path == "None" { String::new() } else { path.rsplit(['.', ':', '\'', '/']).next().unwrap().to_string() }
}

#[allow(clippy::too_many_arguments)]
fn describe(id: &str, name: &str, output: bool, category: &str, sub: &str, class: &str, container: &str, default: &str, flags: [bool; 3], mut links: Vec<String>) -> String {
    links.sort();
    let side = if output { "output" } else { "input" };
    let [hidden, advanced, orphaned] = flags;
    format!("{id} {name:?} {side}, type {category}/{sub}/{class}/{container}, default {default:?}, hidden {hidden}, advanced {advanced}, orphaned {orphaned}, links {links:?}")
}

fn pin_from_text(text: &str) -> String {
    let f = fields(text);
    let get = |key: &str| f.get(key).copied().map(unquote).unwrap_or_default();
    let is = |key: &str| get(key) == "True";
    let default = match (f.get("DefaultObject"), f.get("DefaultTextValue")) {
        (Some(o), _) if *o != "None" => object(&unquote(o)),
        (_, Some(t)) => localized(t),
        _ => get("DefaultValue"),
    };
    let links = get("LinkedTo").trim_matches(['(', ')']).split(',').filter(|l| !l.is_empty()).map(str::to_string).collect();
    let container = get("PinType.ContainerType").to_lowercase().replace("none", "");
    let flags = [is("bHidden"), is("bAdvancedView"), is("bOrphanedPin")];
    let (category, sub, class) = (get("PinType.PinCategory"), get("PinType.PinSubCategory"), object(&get("PinType.PinSubCategoryObject")));
    describe(&get("PinId"), &get("PinName"), get("Direction") == "EGPD_Output", &category, &sub, &class, &container, &default, flags, links)
}

fn pin_from_file(p: &Pin) -> String {
    // A default that is an object is written with its path.
    let is_path = p.default.starts_with('/') && ["object", "class", "interface"].contains(&p.r#type.category.as_str());
    let default = if is_path { object(&p.default) } else { p.default.clone() };
    let links = p.links.iter().map(|l| format!("{} {}", l.node, l.pin)).collect();
    let t = &p.r#type;
    describe(&p.id, &p.name, p.output, &t.category, &t.sub_category, &object(&t.object), t.container, &default, [p.hidden, p.advanced, p.orphaned], links)
}

fn node_from_file(n: &Node) -> Copied {
    Copied { id: n.id.clone(), name: n.name.clone(), x: n.x, y: n.y, comment: n.comment.clone(), pins: n.pins.iter().map(pin_from_file).collect() }
}

/// Every object with a node ID. Collapsed nodes hold a graph, with other nodes inside.
fn nodes_from_text(text: &str) -> Vec<Copied> {
    let mut open: Vec<Copied> = vec![];
    let mut out = vec![];
    for line in text.lines().map(str::trim) {
        if line.starts_with("Begin Object") {
            let name = line.split(" Name=").nth(1).map(|n| n.split('"').nth(1).unwrap_or_default()).unwrap_or_default();
            open.push(Copied { name: name.to_string(), ..Default::default() });
        } else if line == "End Object" {
            out.extend(open.pop().filter(|n| !n.id.is_empty()));
        } else if let Some(n) = open.last_mut() {
            if let Some(pin) = line.strip_prefix("CustomProperties Pin (").and_then(|p| p.strip_suffix(')')) {
                n.pins.push(pin_from_text(pin));
            } else if let Some((key, value)) = line.split_once('=') {
                match key {
                    "NodeGuid" => n.id = value.to_string(),
                    "NodePosX" => n.x = value.parse().unwrap(),
                    "NodePosY" => n.y = value.parse().unwrap(),
                    "NodeComment" => n.comment = unquote(value),
                    _ => {}
                }
            }
        }
    }
    out
}

fn differences(model: &Model, text: &[Copied]) -> Vec<String> {
    let known: HashMap<&str, &Node> = model.graphs.iter().flat_map(|g| &g.nodes).map(|n| (n.id.as_str(), n)).collect();
    let mut out = vec![];
    for expected in text {
        let Some(found) = known.get(expected.id.as_str()).map(|n| node_from_file(n)) else {
            out.push(format!("{} is missing", expected.name));
            continue;
        };
        if (&found.name, found.x, found.y, &found.comment) != (&expected.name, expected.x, expected.y, &expected.comment) {
            out.push(format!("{}\n  Unreal {:?}\n  read   {:?}", expected.name, (&expected.name, expected.x, expected.y, &expected.comment), (&found.name, found.x, found.y, &found.comment)));
        }
        for i in 0..expected.pins.len().max(found.pins.len()) {
            let (a, b) = (expected.pins.get(i), found.pins.get(i));
            if a != b {
                out.push(format!("{}, pin {i}\n  Unreal {a:?}\n  read   {b:?}", expected.name));
            }
        }
    }
    out
}

#[test]
fn nodes_and_pins_match_what_unreal_copies() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/assets");
    let mut problems = vec![];
    for file in std::fs::read_dir(&folder).unwrap().map(|f| f.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "txt")) {
        let text = decode(&std::fs::read(&file).unwrap());
        if !text.trim_start().starts_with("Begin Object") {
            continue;
        }
        let stem = file.file_stem().unwrap().to_str().unwrap();
        let asset = [Some(stem), stem.rsplit_once('.').map(|(name, _)| name)].into_iter().flatten().map(|n| folder.join(format!("{n}.uasset"))).find(|p| p.exists());
        let asset = asset.unwrap_or_else(|| panic!("{stem}.txt: there is no Blueprint with this name"));
        let nodes = nodes_from_text(&text);
        let pins: usize = nodes.iter().map(|n| n.pins.len()).sum();
        assert!(pins > 0, "{stem}.txt holds no pin");
        let model = bluediff_parser::read(std::fs::read(asset).unwrap()).unwrap();
        println!("{stem}: {} nodes and {pins} pins compared", nodes.len());
        problems.extend(differences(&model, &nodes).into_iter().map(|d| format!("{stem}: {d}")));
    }
    assert!(problems.is_empty(), "{} differences\n{}", problems.len(), problems.join("\n"));
}

/// A node as Unreal wrote it, from https://github.com/P1ayer-1/Llama-UE5-Demo (MIT, Copyright (c) 2024 Noah Persaud).
/// Settings that are not compared were taken out of the pins. The comment and the default text were added.
#[test]
fn reads_the_text_of_unreal() {
    let nodes = nodes_from_text(
        r#"
Begin Object Class=/Script/BlueprintGraph.K2Node_VariableGet Name="K2Node_VariableGet_0" ExportPath="/Script/BlueprintGraph.K2Node_VariableGet'/Game/Testing/BP_TestModel.BP_TestModel:EventGraph.K2Node_VariableGet_0'"
   VariableReference=(MemberName="Model",MemberGuid=DC533E984B38F3FBF742849134D2558D,bSelfContext=True)
   NodePosX=80
   NodePosY=-80
   NodeComment="One, \"two\"\nthree"
   NodeGuid=037B536E4406BB97B25B2CA77700258B
   CustomProperties Pin (PinId=512F8DDD40C26323CE4BA8890F9BCE1D,PinName="Model",Direction="EGPD_Output",PinType.PinCategory="object",PinType.PinSubCategory="",PinType.PinSubCategoryObject="/Script/CoreUObject.Class'/Script/Atum.AtumNeuralNetwork'",PinType.ContainerType=None,LinkedTo=(K2Node_CallFunction_0 1F8F7CDA42D83AAD659CD7A16B81160C,),bHidden=False,bAdvancedView=False,bOrphanedPin=False,)
   CustomProperties Pin (PinId=E7BDBC5F4F41193DCC3619A61C8587E7,PinName="self",PinFriendlyName=NSLOCTEXT("K2Node", "Target", "Target"),PinType.PinCategory="text",PinType.PinSubCategory="",PinType.PinSubCategoryObject=None,PinType.ContainerType=Array,DefaultTextValue=NSLOCTEXT("", "A1", "Hello, (you)"),bHidden=True,bAdvancedView=False,bOrphanedPin=False,)
End Object
"#,
    );
    let pins = vec![
        "512F8DDD40C26323CE4BA8890F9BCE1D \"Model\" output, type object//AtumNeuralNetwork/, default \"\", hidden false, advanced false, orphaned false, links [\"K2Node_CallFunction_0 1F8F7CDA42D83AAD659CD7A16B81160C\"]".to_string(),
        "E7BDBC5F4F41193DCC3619A61C8587E7 \"self\" input, type text///array, default \"Hello, (you)\", hidden true, advanced false, orphaned false, links []".to_string(),
    ];
    assert_eq!(nodes, [Copied { id: "037B536E4406BB97B25B2CA77700258B".into(), name: "K2Node_VariableGet_0".into(), x: 80, y: -80, comment: "One, \"two\"\nthree".into(), pins }]);
}
