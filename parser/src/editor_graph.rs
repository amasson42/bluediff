//! Assets that have a graph made with the same nodes and pins as Blueprints, where each node stands for an object of
//! the asset: behavior trees and environment queries.

use std::collections::HashSet;

use rust_uasset::object::Object;

use crate::convert::Source;
use crate::model::{Entry, GraphKind, Pin, PinType, Table};
use crate::{names, table};

/// Class of the asset, the setting that holds its graph, and what kind of graph it is.
const ASSETS: &[(&str, &str, GraphKind)] = &[("BehaviorTree", "BTGraph", GraphKind::BehaviorTree), ("EnvQuery", "EdGraph", GraphKind::BehaviorTree)];

/// Links to other parts of the asset that the graph already shows, and what the editor computes.
const NOISE: &[&str] = &[
    "TreeAsset", "ParentNode", "Children", "Services", "Decorators", "RootNode", "RootDecorators", "RootDecoratorOps", "NodeName", "CachedDescription", "bShowPropertyDetails",
    "Options", "Tests", "Generator", "LastEditedDocuments", "BTGraph", "EdGraph", "VerNum", "OptionName",
];

pub fn find(src: &Source, o: &Object) -> Option<(i32, GraphKind)> {
    let (_, property, kind) = ASSETS.iter().find(|(class, ..)| *class == o.class)?;
    Some((src.target_of(o, property)?.index, *kind))
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let mut all = vec![table::settings(src.flat(&o.properties, |n| NOISE.contains(&n)))];
    all.retain(|t| !t.rows.is_empty());
    all
}

/// The object that a node of the graph stands for.
fn instance<'a>(src: &Source<'a>, n: &Object) -> Option<&'a Object> {
    let object = src.target_of(n, "NodeInstance")?;
    // An option of a query is only the way to its generator.
    src.target_of(object, "Generator").or(Some(object))
}

fn is_tree_node(n: &Object) -> bool {
    n.class.starts_with("BehaviorTreeGraphNode") || n.class.starts_with("BehaviorTreeDecoratorGraphNode") || n.class.starts_with("EnvironmentQueryGraphNode")
}

/// The name that somebody gave it, or its class: "BTTask_MoveTo" → "Move to". The second line says what it is.
pub fn title(src: &Source, n: &Object) -> Option<(String, String)> {
    if !is_tree_node(n) {
        return None;
    }
    let what = n.class.rsplit("GraphNode").next().unwrap_or_default().trim_start_matches('_');
    if what == "Root" {
        return Some(("Root".into(), String::new()));
    }
    let object = instance(src, n);
    let class = match object {
        Some(o) => o.class.clone(),
        // The class was deleted from the project.
        None => src.text(n.prop("ClassData").and_then(|v| v.as_struct()).and_then(|s| s.get("ClassName"))),
    };
    let class = names::class(&class);
    let short = ["BTTask_", "BTComposite_", "BTDecorator_", "BTService_", "EnvQueryGenerator_", "EnvQueryTest_"].iter().find_map(|p| class.strip_prefix(p)).unwrap_or(class);
    let short = if short.is_empty() { names::readable(what) } else { names::readable(short) };
    let given = object.map(|o| src.text(o.prop("NodeName").or(o.prop("OptionName")))).unwrap_or_default();
    Some(if given.is_empty() || given == short { (short, names::readable(what)) } else { (given, short) })
}

/// The settings of the object. A node without one has only its own.
pub fn settings(src: &Source, n: &Object) -> Option<Vec<Entry>> {
    if !is_tree_node(n) {
        return None;
    }
    let skip = |name: &str| NOISE.contains(&name);
    Some(match instance(src, n) {
        Some(o) => src.flat_with_own(o, &HashSet::from([o.index]), skip),
        None => src.text(n.prop("BlackboardAsset")).split_terminator('\n').map(|v| Entry { name: "BlackboardAsset".into(), value: v.into() }).collect(),
    })
}

/// Decorators, services and tests are nodes inside a node, each with its settings. They are shown as rows of the node.
pub fn pins(src: &Source, n: &Object, mut all: Vec<Pin>) -> Vec<Pin> {
    if !is_tree_node(n) {
        return all;
    }
    for pin in &mut all {
        // Above and below the node.
        pin.r#type.category = "tree".into();
    }
    // Behavior trees list them a second time in "SubNodes".
    let lists: &[&str] = if n.class.starts_with("EnvironmentQuery") { &["SubNodes"] } else { &["Decorators", "Services"] };
    for &list in lists {
        for part in crate::convert::objects(n.prop(list)).into_iter().filter_map(|i| src.object(i)) {
            let Some((title, kind)) = title(src, part) else { continue };
            let word = if list == "SubNodes" { "Test" } else { list.trim_end_matches('s') };
            let lines: Vec<String> = settings(src, part).unwrap_or_default().into_iter().map(|e| format!("{}: {}", e.name, e.value)).collect();
            all.push(Pin {
                id: src.text(part.prop("NodeGuid")),
                name: format!("{word}: {title}"),
                label: if kind == word || kind.is_empty() { format!("{word}: {title}") } else { format!("{word}: {title} ({kind})") },
                output: false,
                r#type: PinType { category: "part".into(), sub_category: word.to_lowercase(), object: String::new(), container: "", display: word.to_lowercase() },
                default: lines.join("\n"),
                hidden: false,
                advanced: false,
                orphaned: false,
                parent: None,
                links: vec![],
            });
        }
    }
    all
}
