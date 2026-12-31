//! MetaSounds. The whole graph is in one structure of the asset, the "document", with the places of the nodes. The
//! graph that the editor draws is made from it.

use std::collections::{HashMap, HashSet};

use rust_uasset::object::Object;
use rust_uasset::property::{StructValue, Value};

use crate::convert::Source;
use crate::model::{Entry, Graph, GraphKind, Link, Node, Pin, PinType, Table};
use crate::{names, table};

const NOISE: &[&str] = &["RootMetasoundDocument", "RootMetaSoundDocument", "AssetClassID", "AssetImportData", "Graph", "EditorGraph", "RegistryInputTypes", "RegistryOutputTypes", "RegistryVersionMajor", "RegistryVersionMinor", "ReferencedAssetClassKeys", "ThumbnailInfo", "Duration", "bIsPreset"];

pub fn is_metasound(o: &Object) -> bool {
    matches!(o.class.as_str(), "MetaSoundSource" | "MetaSoundPatch" | "MetaSound") && document(o).is_some()
}

fn document(o: &Object) -> Option<&StructValue> {
    o.prop("RootMetasoundDocument").or(o.prop("RootMetaSoundDocument"))?.as_struct()
}

fn field<'v>(s: &'v StructValue, name: &str) -> Option<&'v StructValue> {
    s.get(name)?.as_struct()
}

fn list<'v>(s: &'v StructValue, name: &str) -> Vec<&'v StructValue> {
    s.get(name).and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|v| v.as_struct()).collect()
}

fn map<'v>(s: Option<&'v StructValue>, name: &str) -> &'v [(Value, Value)] {
    match s.and_then(|s| s.get(name)) {
        Some(Value::Map(m)) => m,
        _ => &[],
    }
}

fn place(s: &StructValue) -> (i64, i64) {
    let axis = |n: &str| s.get(n).and_then(|v| v.as_f64()).unwrap_or(0.0) as i64;
    (axis("X"), axis("Y"))
}

/// A value has a list for each type that it can be, and says which one counts.
fn literal(src: &Source, v: Option<&StructValue>) -> String {
    let Some(v) = v else { return String::new() };
    let kind = src.text(v.get("Type"));
    let kind = kind.rsplit("::").next().unwrap_or_default();
    let name = match kind.trim_end_matches("Array") {
        "Boolean" => "AsBoolean",
        "Integer" => "AsInteger",
        "Float" => "AsFloat",
        "String" => "AsString",
        "UObject" => "AsUObject",
        _ => return String::new(),
    };
    let values: Vec<String> = v.get(name).and_then(|v| v.as_array()).unwrap_or(&[]).iter().map(|v| src.value(v)).collect();
    if kind.ends_with("Array") { values.join("\n") } else { values.join(", ") }
}

/// Since 5.5 an input has a value for each platform. The first is for all the others.
fn default(src: &Source, input: &StructValue) -> String {
    let pages = list(input, "Defaults");
    literal(src, pages.first().and_then(|p| field(p, "Literal")).or(field(input, "DefaultLiteral")))
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let Some(doc) = document(o) else { return vec![] };
    let root = field(doc, "RootGraph");
    let preset = root.and_then(|r| field(r, "PresetOptions"));
    let mut settings = src.flat_with_inner(o, |n| NOISE.contains(&n));
    let mut interfaces: Vec<String> = list(doc, "Interfaces").iter().map(|i| src.text(i.get("Name"))).collect();
    interfaces.sort();
    if !interfaces.is_empty() {
        settings.push(Entry { name: "Interfaces".into(), value: interfaces.join("\n") });
    }
    if let Some(preset) = preset.and_then(|p| p.get("bIsPreset")) {
        settings.push(Entry { name: "Preset".into(), value: src.value(preset) });
    }
    let inherited: Vec<String> = match preset.and_then(|p| p.get("InputsInheritingDefault")) {
        Some(Value::Set(a) | Value::Array(a)) => a.iter().map(|v| src.value(v)).collect(),
        _ => vec![],
    };
    let typed = |title: &str, rows: Vec<[String; 3]>| Table {
        title: title.into(),
        columns: ["Name", "Type", "Value"].map(String::from).into(),
        rows: table::unique(rows.into_iter().map(|r| (r[0].clone(), r.to_vec()))),
    };
    let inputs = root.and_then(|r| field(r, "Interface")).map(|i| list(i, "Inputs")).unwrap_or_default();
    let inputs = inputs.iter().map(|i| {
        let name = src.text(i.get("Name"));
        let value = if inherited.contains(&name) { "Inherited".into() } else { default(src, i) };
        let ty = src.text(i.get("TypeName"));
        // A trigger has no value, but some engines save one.
        let value = if ty == "Trigger" && value == "false" { String::new() } else { value };
        [name, ty, value]
    });
    let variables = pages(doc).into_iter().flat_map(|g| list(g, "Variables")).map(|v| [src.text(v.get("Name")), src.text(v.get("TypeName")), literal(src, field(v, "Literal"))]);
    let mut all = vec![table::settings(settings), typed("Inputs", inputs.collect()), typed("Variables", variables.collect())];
    all.retain(|t| !t.rows.is_empty());
    all
}

/// Since 5.5 there can be a graph for each platform.
fn pages(doc: &StructValue) -> Vec<&StructValue> {
    let Some(root) = field(doc, "RootGraph") else { return vec![] };
    let pages = list(root, "PagedGraphs");
    if pages.is_empty() { field(root, "Graph").into_iter().collect() } else { pages }
}

pub fn graphs(src: &Source, o: &Object) -> Vec<Graph> {
    let Some(doc) = document(o) else { return vec![] };
    let classes: HashMap<String, &StructValue> = list(doc, "Dependencies").into_iter().map(|c| (src.text(c.get("ID")), c)).collect();
    let name = src.name(o.index);
    pages(doc)
        .into_iter()
        .enumerate()
        .map(|(i, g)| {
            let (id, name) = if i == 0 { (name.clone(), name.clone()) } else { (src.text(g.get("PageID")), format!("{name} (page {})", i + 1)) };
            Graph { id, name, kind: GraphKind::Event, owner: None, nodes: nodes(src, g, &classes) }
        })
        .collect()
}

struct Found<'v> {
    id: String,
    node: &'v StructValue,
    class: Option<&'v StructValue>,
    kind: String,
    place: Option<(i64, i64)>,
}

fn nodes(src: &Source, g: &StructValue, classes: &HashMap<String, &StructValue>) -> Vec<Node> {
    let mut found: Vec<Found> = list(g, "Nodes")
        .into_iter()
        .map(|node| {
            let class = classes.get(&src.text(node.get("ClassID"))).copied();
            let kind = src.text(class.and_then(|c| field(c, "Metadata")).and_then(|m| m.get("Type"))).rsplit("::").next().unwrap_or_default().to_string();
            let display = field(node, "Style").and_then(|s| field(s, "Display"));
            let place = map(display, "Locations").first().and_then(|(_, v)| v.as_struct()).map(place);
            Found { id: src.text(node.get("ID")), node, class, kind, place }
        })
        .collect();

    let mut edges: Vec<[String; 4]> = list(g, "Edges").into_iter().map(|e| ["FromNodeID", "FromVertexID", "ToNodeID", "ToVertexID"].map(|n| src.text(e.get(n)))).collect();
    let mut titles: HashMap<String, String> = HashMap::new();
    for v in list(g, "Variables") {
        let name = src.text(v.get("Name"));
        titles.insert(src.text(v.get("MutatorNodeID")), format!("Set {name}"));
        for list in ["AccessorNodeIDs", "DeferredAccessorNodeIDs"] {
            for id in v.get(list).and_then(|v| v.as_array()).unwrap_or(&[]) {
                titles.insert(src.text(Some(id)), format!("Get {name}"));
            }
        }
    }
    // Since 5.5 the editor does not draw an input, but a node for each place where it is used. The first one has the ID
    // of the input here, as in the versions before.
    let kinds: HashMap<String, String> = found.iter().map(|n| (n.id.clone(), n.kind.clone())).collect();
    let is = |id: &String, kind: &str| kinds.get(id).is_some_and(|k| k == kind);
    let stands: Vec<(String, String)> = edges.iter().filter(|e| is(&e[0], "Input") && is(&e[2], "Template")).map(|e| (e[0].clone(), e[2].clone())).collect();
    let placed = found.iter().any(|n| n.place.is_some());
    let mut hidden: HashSet<String> = found.iter().filter(|n| placed && n.place.is_none() && (n.kind == "Input" || n.kind == "Variable")).map(|n| n.id.clone()).collect();
    hidden.extend(stands.iter().map(|(input, _)| input.clone()).filter(|i| !edges.iter().any(|e| e[0] == *i && !is(&e[2], "Template"))));
    let mut new_ids: HashMap<String, String> = HashMap::new();
    for (input, stand) in stands {
        let name = found.iter().find(|n| n.id == input).map(|n| src.text(n.node.get("Name"))).unwrap_or_default();
        if hidden.contains(&input) && !new_ids.values().any(|i| *i == input) {
            new_ids.insert(stand.clone(), input.clone());
            titles.insert(input, name);
        } else {
            titles.insert(stand, name);
        }
    }
    found.retain(|n| !hidden.contains(&n.id));
    edges.retain(|e| !hidden.contains(&e[0]) && !hidden.contains(&e[2]));
    for n in &mut found {
        if let Some(id) = new_ids.get(&n.id) {
            n.id = id.clone();
        }
        if n.kind == "Template" && titles.contains_key(&n.id) {
            n.kind = "Input".into();
        }
    }
    let inputs: HashSet<&String> = found.iter().filter(|n| n.kind == "Input").map(|n| &n.id).collect();
    for e in &mut edges {
        for i in [0, 2] {
            if let Some(id) = new_ids.get(&e[i]) {
                e[i] = id.clone();
            }
        }
        if inputs.contains(&e[0]) {
            e[1] = "Value".into();
        }
    }
    arrange(&mut found, &edges);

    let mut links: HashMap<(String, String, bool), Vec<Link>> = HashMap::new();
    for [from, out, to, into] in edges {
        links.entry((from.clone(), out.clone(), true)).or_default().push(Link { node: to.clone(), pin: format!("{into} in") });
        links.entry((to, into, false)).or_default().push(Link { node: from, pin: format!("{out} out") });
    }
    let mut all: Vec<Node> = found.into_iter().map(|n| node(src, n, &titles, &mut links)).collect();
    all.extend(map(field(g, "Style"), "Comments").iter().filter_map(|(id, c)| Some(comment(src, src.value(id), c.as_struct()?))));
    all
}

/// Nodes that have no place, because code made them: in columns, each one after what it needs.
fn arrange(found: &mut [Found], edges: &[[String; 4]]) {
    if found.iter().any(|n| n.place.is_some()) {
        let bottom = found.iter().filter_map(|n| n.place).map(|p| p.1).max().unwrap_or(0);
        for (i, n) in found.iter_mut().filter(|n| n.place.is_none()).enumerate() {
            n.place = Some((i as i64 * 300, bottom + 400));
        }
        return;
    }
    let mut depth: HashMap<String, i64> = found.iter().map(|n| (n.id.clone(), 0)).collect();
    for _ in 0..found.len().min(100) {
        let mut moved = false;
        for e in edges {
            let least = depth.get(&e[0]).map_or(0, |d| d + 1);
            if let Some(d) = depth.get_mut(&e[2]).filter(|d| **d < least && least < 100) {
                (*d, moved) = (least, true);
            }
        }
        if !moved {
            break;
        }
    }
    let mut rows: HashMap<i64, i64> = HashMap::new();
    for n in found {
        let column = depth[&n.id];
        let row = rows.entry(column).or_default();
        n.place = Some((column * 350, *row * 250));
        *row += 1;
    }
}

fn node(src: &Source, n: Found, titles: &HashMap<String, String>, links: &mut HashMap<(String, String, bool), Vec<Link>>) -> Node {
    let meta = n.class.and_then(|c| field(c, "Metadata"));
    let class_name = meta.and_then(|m| field(m, "ClassName"));
    let part = |name: &str| src.text(class_name.and_then(|c| c.get(name)));
    let own = src.text(n.node.get("Name"));
    let external = n.kind == "External";
    let title = titles.get(&n.id).cloned().unwrap_or_else(|| if external { names::readable(&own) } else { own.clone() });
    let subtitle = match n.kind.as_str() {
        "External" => part("Variant"),

        "Input" | "Output" => n.kind.clone(),
        _ => String::new(),
    };
    let mut properties = vec![];
    if external {
        let version = meta.and_then(|m| field(m, "Version"));
        let number = |name: &str| version.and_then(|v| v.get(name)).and_then(|v| v.as_i64()).unwrap_or(0);
        let class = ["Namespace", "Name", "Variant"].map(part).into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(".");
        properties.push(Entry { name: "Class".into(), value: class });
        properties.push(Entry { name: "Version".into(), value: format!("{}.{}", number("Major"), number("Minor")) });
    }
    if let Some(c) = n.node.get("Configuration").filter(|c| c.as_struct().is_some_and(|c| c.get("Value").is_some_and(|v| v.as_struct().is_some()))) {
        src.flatten("Configuration".into(), c, &mut properties);
    }

    let set: HashMap<String, String> = list(n.node, "InputLiterals").into_iter().map(|l| (src.text(l.get("VertexID")), literal(src, field(l, "Value")))).collect();
    // What the class has for the inputs that nobody changed.
    let class_inputs = n.class.and_then(|c| field(c, "Interface")).map(|i| list(i, "Inputs")).unwrap_or_default();
    let mut pins = vec![];
    for (side, output) in [("Inputs", false), ("Outputs", true)] {
        for v in field(n.node, "Interface").map(|i| list(i, side)).unwrap_or_default() {
            let (mut id, mut name, ty) = (src.text(v.get("VertexID")), src.text(v.get("Name")), src.text(v.get("TypeName")));
            if n.kind == "Input" {
                (id, name) = ("Value".into(), "Value".into());
            }
            let links = links.remove(&(n.id.clone(), id.clone(), output)).unwrap_or_default();
            let class_input = class_inputs.iter().find(|i| src.text(i.get("Name")) == name);
            let value = if output || !external { String::new() } else { set.get(&id).cloned().or_else(|| class_input.map(|i| default(src, i))).unwrap_or_default() };
            let advanced = class_input.and_then(|i| field(i, "Metadata")).and_then(|m| m.get("bIsAdvancedDisplay")).and_then(|v| v.as_bool()).unwrap_or(false);
            pins.push(Pin {
                id: format!("{id} {}", if output { "out" } else { "in" }),
                label: if external { names::readable(&name) } else { names::readable(name.rsplit('.').next().unwrap_or_default()) },
                name,
                output,
                default: if ty == "Trigger" { String::new() } else { value },
                r#type: type_of(&ty),
                hidden: false,
                advanced,
                orphaned: false,
                parent: None,
                links,
            });
        }
    }
    // An input only gives its value, and an output only takes it.
    match subtitle.as_str() {
        "Input" => pins.retain(|p| p.output),
        "Output" => pins.retain(|p| !p.output),
        _ => {}
    }
    let (x, y) = n.place.unwrap_or_default();
    Node {
        name: n.id.clone(),
        id: n.id,
        class: format!("Metasound{}Node", if n.kind.is_empty() { "Unknown" } else { &n.kind }),
        class_path: String::new(),
        title,
        subtitle,
        x,
        y,
        width: None,
        height: None,
        comment: src.text(field(n.node, "Style").and_then(|s| field(s, "Display")).and_then(|d| d.get("Comment"))),
        enabled_state: String::new(),
        pins,
        properties,
    }
}

fn type_of(ty: &str) -> PinType {
    let (inner, container) = ty.strip_suffix(":Array").map_or((ty, ""), |t| (t, "array"));
    let category = match inner {
        "Trigger" => "exec",
        "Audio" => "struct",
        "Bool" => "bool",
        "Float" => "real",
        "Int32" => "int",
        "String" => "string",
        "Time" => "name",
        "WaveAsset" => "object",
        _ if inner.starts_with("Enum:") => "byte",
        _ => "wildcard",
    };
    let display = names::readable(inner.trim_start_matches("Enum:"));
    PinType { category: category.into(), sub_category: String::new(), object: String::new(), container, display: if container.is_empty() { display } else { format!("Array of {display}") } }
}

fn comment(src: &Source, id: String, c: &StructValue) -> Node {
    let text = src.text(c.get("Comment"));
    let (x, y) = field(c, "Position").map(place).unwrap_or_default();
    let size = field(c, "Size").map(place);
    Node {
        name: format!("Comment {id}"),
        id,
        class: "EdGraphNode_Comment".into(),
        class_path: String::new(),
        title: text.clone(),
        subtitle: String::new(),
        x,
        y,
        width: size.map(|s| s.0),
        height: size.map(|s| s.1),
        comment: text,
        enabled_state: String::new(),
        pins: vec![],
        properties: vec![],
    }
}
