//! PCG graphs. They have nodes, pins and edges of their own, and the settings of a node are another object.

use std::collections::HashMap;

use rust_uasset::object::Object;
use rust_uasset::property::{StructValue, Value, find};

use crate::convert::{Source, objects};
use crate::model::{Entry, Graph, GraphKind, Link, Node, Pin, PinType, Table};
use crate::{names, table};

const NOISE: &[&str] = &["Nodes", "ExtraEditorNodes", "CommentNodes", "InputNode", "OutputNode", "UserParameters", "UserParameterHierarchyRoot", "CachedPins", "GraphCustomization", "PCGEditorGraph", "ThumbnailInfo", "ToolData", "ParametersOverrides"];
const NODE_NOISE: &[&str] = &["CachedOverridableParams", "CachedPins", "PropertyGuid", "bEnabled", "OriginalSettings", "bIsInspecting"];

pub fn is_pcg(o: &Object) -> bool {
    matches!(o.class.as_str(), "PCGGraph" | "PCGGraphInstance")
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let settings = src.flat(&o.properties, |n| NOISE.contains(&n));
    let mut bag = vec![];
    // An instance only has the values that are not the ones of its graph.
    let overrides = o.prop("ParametersOverrides").and_then(|v| v.as_struct());
    for v in [o.prop("UserParameters"), overrides.and_then(|s| s.get("Parameters"))].into_iter().flatten().filter_map(|v| v.as_struct()) {
        bag.extend(src.flat(&v.fields, |_| false));
    }
    let parameters = Table { title: "Parameters".into(), ..table::settings(bag) };
    let mut all = vec![table::settings(settings), parameters];
    all.retain(|t| !t.rows.is_empty());
    all
}

pub fn graphs(src: &Source) -> Vec<Graph> {
    src.asset.objects.iter().filter(|o| o.class == "PCGGraph").map(|g| graph(src, g)).collect()
}

fn graph(src: &Source, g: &Object) -> Graph {
    let list = |name: &str| objects(g.prop(name)).into_iter().filter_map(|i| src.object(i)).collect::<Vec<_>>();
    let (input, output) = (list("InputNode"), list("OutputNode"));
    let mut found = [input.clone(), list("Nodes"), output.clone()].concat();
    let mut seen = vec![];
    found.retain(|n| !seen.contains(&n.index) && { seen.push(n.index); true });

    // An edge goes from the output of a node, that it calls its input, to the input of the next one.
    let ends: Vec<(i32, i32)> = src.asset.objects.iter().filter(|e| e.class == "PCGEdge").filter_map(|e| Some((src.target_of(e, "InputPin")?.index, src.target_of(e, "OutputPin")?.index))).collect();
    let mut places: HashMap<i32, Link> = HashMap::new();
    for n in &found {
        for (p, output, id) in pins_of(src, n) {
            places.insert(p.index, Link { node: src.name(n.index), pin: if output { format!("{id} out") } else { format!("{id} in") } });
        }
    }
    let links = |pin: i32| -> Vec<Link> {
        let others = ends.iter().filter_map(|(a, b)| if *a == pin { Some(b) } else if *b == pin { Some(a) } else { None });
        others.filter_map(|o| places.get(o)).map(|l| Link { node: l.node.clone(), pin: l.pin.clone() }).collect()
    };

    let mut nodes: Vec<Node> = found
        .iter()
        .map(|n| {
            let end = if input.iter().any(|i| i.index == n.index) { Some("Input") } else if output.iter().any(|i| i.index == n.index) { Some("Output") } else { None };
            node(src, n, end, &links)
        })
        .collect();
    nodes.extend(comments(src, g));
    Graph { id: src.name(g.index), name: src.name(g.index), kind: GraphKind::Event, owner: None, nodes }
}

/// The pins of a node, with an ID that says what they are: the numbers of the engine change with the list.
fn pins_of<'a>(src: &Source<'a>, n: &Object) -> Vec<(&'a Object, bool, String)> {
    let mut all: Vec<(&Object, bool, String)> = vec![];
    for (list, output) in [("InputPins", false), ("OutputPins", true)] {
        for p in objects(n.prop(list)).into_iter().filter_map(|i| src.object(i)) {
            let mut id = src.text(info(p).and_then(|i| i.get("Label")));
            while all.iter().any(|(_, o, other)| *o == output && *other == id) {
                id.push('+');
            }
            all.push((p, output, id));
        }
    }
    all
}

fn info(p: &Object) -> Option<&StructValue> {
    p.prop("Properties").and_then(|v| v.as_struct())
}

fn last(text: String) -> String {
    text.rsplit("::").next().unwrap_or_default().into()
}

fn node(src: &Source, n: &Object, end: Option<&str>, links: &dyn Fn(i32) -> Vec<Link>) -> Node {
    // Settings can be shared: then there is an object between the two.
    let given = src.target_of(n, "SettingsInterface").or(src.target_of(n, "DefaultSettings"));
    let settings = given.and_then(|s| src.target_of(s, "Settings")).or(given);
    let class = settings.map_or("PCGNode", |s| s.class.as_str());
    let (what, detail) = match (end, settings) {
        (Some(end), _) => (end.to_string(), String::new()),
        (_, Some(s)) => title(src, s),
        _ => (names::readable(&src.name(n.index)), String::new()),
    };
    let own = src.text(n.prop("NodeTitle"));
    let (title, subtitle) = if own.is_empty() || own == what || what.strip_prefix("Get ") == Some(own.as_str()) { (what, detail) } else { (own, if detail.is_empty() { what } else { format!("{what}: {detail}") }) };
    let number = |name: &str| n.prop(name).and_then(|v| v.as_i64()).unwrap_or(0);
    let off = [given, settings].into_iter().flatten().any(|s| matches!(s.prop("bEnabled"), Some(Value::Bool(false))));
    let mut properties = settings.map(|s| src.flat_with_inner(s, |p| NODE_NOISE.contains(&p))).unwrap_or_default();
    // The settings of a node that are in an asset of their own.
    if let Some(shared) = given.and_then(|s| s.prop("Settings")).filter(|v| v.as_object().is_some_and(|i| i < 0)) {
        properties.push(Entry { name: "Settings".into(), value: src.value(shared) });
    }
    Node {
        id: src.name(n.index),
        class: if class == "PCGRerouteSettings" { "K2Node_Knot".into() } else { class.into() },
        class_path: settings.map(|s| src.asset.package.ref_string(src.asset.package.exports[s.index as usize - 1].class_index)).unwrap_or_default(),
        name: src.name(n.index),
        title,
        subtitle,
        x: number("PositionX"),
        y: number("PositionY"),
        width: None,
        height: None,
        comment: String::new(),
        enabled_state: if off { "Disabled".into() } else { String::new() },
        pins: pins_of(src, n).into_iter().map(|(p, output, id)| pin(src, p, output, id, links(p.index))).collect(),
        properties,
    }
}

fn title(src: &Source, s: &Object) -> (String, String) {
    let what = names::readable(s.class.trim_start_matches("PCG").trim_end_matches("Settings"));
    let text = |name: &str| src.text(s.prop(name));
    match s.class.as_str() {
        "PCGUserParameterGetSettings" => (format!("Get {}", text("PropertyName")), String::new()),
        "PCGGenericUserParameterGetSettings" if !text("PropertyPath").is_empty() => (format!("Get {}", text("PropertyPath")), String::new()),
        "PCGSubgraphSettings" | "PCGLoopSettings" => {
            let instance = src.target_of(s, "SubgraphInstance").and_then(|i| i.prop("Graph"));
            let graph = src.text(instance.or(s.prop("SubgraphOverride")));
            (graph.rsplit(['.', '/', ':']).next().filter(|g| !g.is_empty()).map_or(what.clone(), names::readable), what)
        }
        _ => (what, names::readable(&last(text("Operation")))),
    }
}

fn pin(src: &Source, p: &Object, output: bool, label: String, links: Vec<Link>) -> Pin {
    let text = |name: &str| src.text(info(p).and_then(|i| i.get(name)));
    let allowed = info(p).and_then(|i| i.get("AllowedTypes"));
    // One word before 5.7, then a list.
    let types: Vec<String> = match allowed.and_then(|v| v.as_struct()) {
        Some(s) => s.get("Ids").and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|v| v.as_struct()).map(|t| src.text(t.get("Struct")).rsplit('.').next().unwrap_or_default().trim_start_matches("PCGDataTypeInfo").to_string()).collect(),
        None => vec![last(src.text(allowed))],
    };
    let shown: Vec<String> = types.iter().map(|t| match t.as_str() { "" | "Any" => "Any".into(), "Param" => "Attribute Set".into(), "PolyLine" => "Spline".into(), t => names::readable(t) }).collect();
    let category = match types.first().map(String::as_str).unwrap_or_default() {
        "Param" => "name",
        "Point" | "PointOrParam" => "struct",
        "Spatial" | "Concrete" | "Volume" | "Primitive" => "object",
        "PolyLine" | "Spline" => "real",
        "Surface" | "Landscape" | "Texture" | "BaseTexture" | "RenderTarget" => "int",
        _ => "wildcard",
    };
    let status = last(text("PinStatus"));
    Pin {
        id: format!("{label} {}", if output { "out" } else { "in" }),
        name: label.clone(),
        label: names::readable(&label),
        output,
        r#type: PinType { category: category.into(), sub_category: String::new(), object: String::new(), container: "", display: if shown.is_empty() { "Any".into() } else { shown.join(" or ") } },
        default: String::new(),
        hidden: links.is_empty() && text("bInvisiblePin") == "true",
        advanced: matches!(status.as_str(), "Advanced" | "OverrideOrUserParam") || text("bAdvancedPin") == "true",
        orphaned: false,
        parent: None,
        links,
    }
}

/// They are a list of the graph, and were objects before 5.4.
fn comments(src: &Source, g: &Object) -> Vec<Node> {
    let listed = g.prop("CommentNodes").and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|v| v.as_struct()).map(|s| (String::new(), &s.fields));
    let old = objects(g.prop("ExtraEditorNodes")).into_iter().filter_map(|i| src.object(i)).filter(|o| o.class == "EdGraphNode_Comment").map(|o| (src.name(o.index), &o.properties));
    listed
        .chain(old)
        .enumerate()
        .map(|(i, (id, fields))| {
            let get = |n: &str| find(fields, n);
            let id = if id.is_empty() { src.text(get("GUID")) } else { id };
            let number = |name: &str| get(name).and_then(|v| v.as_i64());
            let text = src.text(get("NodeComment"));
            Node {
                id: if id.is_empty() { format!("Comment {i}") } else { id },
                class: "EdGraphNode_Comment".into(),
                class_path: "/Script/UnrealEd.EdGraphNode_Comment".into(),
                name: format!("Comment {i}"),
                title: text.clone(),
                subtitle: String::new(),
                x: number("NodePosX").unwrap_or(0),
                y: number("NodePosY").unwrap_or(0),
                width: number("NodeWidth"),
                height: number("NodeHeight"),
                comment: text,
                enabled_state: String::new(),
                pins: vec![],
                properties: vec![],
            }
        })
        .collect()
}
