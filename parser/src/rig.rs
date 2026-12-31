//! Control rigs, and the other assets of RigVM. The graph that people see is also saved in a second form, which the
//! engine runs, and only that one is always complete.

use std::collections::{HashMap, HashSet};

use rust_uasset::object::Object;
use rust_uasset::property::Value;

use crate::convert::{Source, objects};
use crate::model::{Entry, Graph, GraphKind, Link, Node, Pin, PinType};
use crate::names;

const NODE_NOISE: &[&str] = &[
    "Pins", "OrphanedPins", "Position", "Size", "NodeColor", "NodeTitle", "CommentText", "TemplateNotation", "ResolvedFunctionName", "ScriptStruct", "MethodName", "ReferencedFunctionHeader", "ReferencedNodePtr",
    "VariableGuid", "PinNameToGuid", "ContainedGraph", "PreviousName", "PreferredPermutationPairs", "PreferredPermutationTypes", "FilteredPermutations", "PreferredPermutationTypes_DEPRECATED", "ResolvedPermutation",
];
/// Structures that are shown as one value. The others have a row for each part.
const WHOLE: &[&str] = &["FTransform", "FEulerTransform", "FVector", "FVector2D", "FVector4", "FQuat", "FRotator", "FLinearColor", "FColor", "FRigElementKey", "FMatrix"];
const MOST_PINS: usize = 200;

/// Blueprints of RigVM have these. In the others, the graphs are where they always are.
pub fn is_rig(src: &Source) -> bool {
    src.asset.objects.iter().any(|o| o.class == "RigVMGraph")
}

/// The bones and controls are in a format of their own, that changes with each engine.
pub fn note(src: &Source) -> Option<String> {
    let has = src.asset.objects.iter().any(|o| o.class == "RigHierarchy" && o.undecoded > 0);
    has.then(|| "The hierarchy of the rig is not compared: its bones, controls and nulls.".into())
}

pub fn graphs(src: &Source) -> Vec<Graph> {
    let mut found: Vec<&Object> = src.asset.objects.iter().filter(|o| o.class == "RigVMGraph").collect();
    let client = |o: &Object| -> Vec<i32> { objects(o.prop("RigVMClient").and_then(|c| c.as_struct()).and_then(|c| c.get("Models"))) };
    let order: Vec<i32> = src.asset.objects.iter().flat_map(client).collect();
    // The order of the editor, then the functions and what is inside other nodes.
    found.sort_by_key(|g| order.iter().position(|i| *i == g.index).unwrap_or(usize::MAX));
    found.into_iter().map(|g| graph(src, g)).collect()
}

/// The place of an object in the file. Names are unique next to each other, and stay the same.
fn id(src: &Source, index: i32) -> String {
    let path = src.asset.package.obj_path(index);
    path.split_once(':').map_or(path.clone(), |(_, inside)| inside.to_string())
}

fn graph(src: &Source, g: &Object) -> Graph {
    let outer = src.object(src.asset.package.outer_of(g.index)).filter(|o| o.class.starts_with("RigVM"));
    let in_library = outer.and_then(|n| src.object(src.asset.package.outer_of(n.index))).is_some_and(|l| l.class == "RigVMFunctionLibrary");
    let name = match outer {
        Some(node) => src.name(node.index),
        None => match src.name(g.index).as_str() {
            "RigVMModel" => "Rig Graph".into(),
            name => name.trim_start_matches("RigVMModel ").to_string(),
        },
    };
    // Extra nodes that show a pin while the rig runs are part of that pin.
    let injected = |n: &Object| src.object(src.asset.package.outer_of(n.index)).is_some_and(|o| o.class == "RigVMInjectionInfo");
    let nodes: Vec<&Object> = objects(g.prop("Nodes")).into_iter().filter_map(|i| src.object(i)).filter(|n| !injected(n)).collect();
    let ids: HashMap<String, String> = nodes.iter().map(|n| (src.name(n.index), id(src, n.index))).collect();

    // "Node.Pin.Part" on both ends.
    let end = |path: String| path.split_once('.').map(|(n, p)| (n.to_string(), p.to_string())).filter(|(n, _)| ids.contains_key(n));
    let links: Vec<_> = objects(g.prop("Links")).into_iter().filter_map(|i| src.object(i)).filter_map(|l| Some((end(src.text(l.prop("SourcePinPath")))?, end(src.text(l.prop("TargetPinPath")))?))).collect();

    Graph {
        id: id(src, g.index),
        name,
        kind: match outer {
            None => GraphKind::Event,
            Some(_) if in_library => GraphKind::Function,
            Some(_) => GraphKind::Collapsed,
        },
        owner: outer.filter(|_| !in_library).map(|n| id(src, n.index)),
        nodes: nodes
            .iter()
            .map(|n| {
                let name = src.name(n.index);
                let mut pins = Pins { src, out: vec![], links: HashMap::new() };
                for (from, to) in &links {
                    for (own, other, output) in [(from, to, true), (to, from, false)] {
                        if own.0 == name {
                            let link = Link { node: other.0.clone(), pin: pin_id(&other.1, !output) };
                            pins.links.entry((own.1.clone(), output)).or_default().push(link);
                        }
                    }
                }
                for p in objects(n.prop("Pins")).into_iter().filter_map(|i| src.object(i)) {
                    for output in sides(&src.text(p.prop("Direction"))) {
                        pins.add(p, &src.name(p.index), *output, None);
                    }
                }
                node(src, n, pins.out)
            })
            .collect(),
    }
}

/// The same pin can be on both sides of a node.
fn pin_id(path: &str, output: bool) -> String {
    format!("{path} {}", if output { "out" } else { "in" })
}

fn sides(direction: &str) -> &'static [bool] {
    match direction.rsplit("::").next().unwrap_or_default() {
        "Output" => &[true],
        "IO" => &[false, true],
        "Input" | "Visible" => &[false],
        _ => &[],
    }
}

struct Pins<'s, 'a> {
    src: &'s Source<'a>,
    out: Vec<Pin>,
    links: HashMap<(String, bool), Vec<Link>>,
}

impl Pins<'_, '_> {
    fn add(&mut self, p: &Object, path: &str, output: bool, parent: Option<String>) {
        let src = self.src;
        let cpp = src.text(p.prop("CPPType"));
        let parts: Vec<&Object> = objects(p.prop("SubPins")).into_iter().filter_map(|i| src.object(i)).collect();
        let open = !output && !parts.is_empty() && !WHOLE.contains(&cpp.as_str()) && self.out.len() < MOST_PINS;
        let label = match &parent {
            // What is before is in the name of the pin that contains it.
            Some(_) => path.split('.').skip(1).map(names::readable).collect::<Vec<_>>().join(" "),
            None => Some(src.text(p.prop("DisplayName"))).filter(|n| !n.is_empty()).unwrap_or_else(|| names::readable(path)),
        };
        let own = pin_id(path, output);
        self.out.push(Pin {
            id: own.clone(),
            name: path.into(),
            label,
            output,
            r#type: type_of(src, p, &cpp),
            default: if open || output || cpp.ends_with("ExecuteContext") { String::new() } else { value(src, p, 0) },
            hidden: false,
            advanced: false,
            orphaned: false,
            parent,
            links: self.links.remove(&(path.to_string(), output)).unwrap_or_default(),
        });
        for part in parts {
            let inside = format!("{path}.{}", src.name(part.index));
            let start = format!("{inside}.");
            if open || self.links.keys().any(|(l, o)| *o == output && (*l == inside || l.starts_with(&start))) {
                self.add(part, &inside, output, Some(own.clone()));
            }
        }
    }
}

/// The value of a pin. Its parts can have the values instead.
fn value(src: &Source, p: &Object, depth: usize) -> String {
    let parts: Vec<&Object> = objects(p.prop("SubPins")).into_iter().filter_map(|i| src.object(i)).collect();
    if parts.is_empty() || depth > 16 {
        return src.text(p.prop("DefaultValue"));
    }
    let values: Vec<(String, String)> = parts.iter().map(|x| (src.name(x.index), value(src, x, depth + 1))).collect();
    // "Bone Foot_L" is how people read it.
    if src.text(p.prop("CPPType")) == "FRigElementKey" {
        let part = |name: &str| values.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str()).unwrap_or_default();
        return format!("{} {}", part("Type"), part("Name")).trim().to_string();
    }
    if values.iter().all(|(_, v)| v.is_empty()) {
        return src.text(p.prop("DefaultValue"));
    }
    format!("({})", values.iter().map(|(n, v)| if n.bytes().all(|b| b.is_ascii_digit()) { v.clone() } else { format!("{n}={v}") }).collect::<Vec<_>>().join(","))
}

fn type_of(src: &Source, p: &Object, cpp: &str) -> PinType {
    let (container, inner) = match cpp.strip_prefix("TArray<").and_then(|t| t.strip_suffix('>')) {
        Some(inner) => ("array", inner),
        None => ("", cpp),
    };
    let object = src.text(p.prop("CPPTypeObject"));
    let category = match inner {
        _ if inner.ends_with("ExecuteContext") => "exec",
        "bool" => "bool",
        "float" | "double" => "real",
        "int32" | "int64" => "int",
        "uint8" => "byte",
        "FString" => "string",
        "FName" | "FRigElementKey" => "name",
        "FText" => "text",
        _ if inner.starts_with('F') => "struct",
        _ if inner.starts_with('E') => "byte",
        _ if inner.starts_with("TObjectPtr") || inner.starts_with(['U', 'A']) => "object",
        _ => "wildcard",
    };
    let plain = if inner.starts_with(['F', 'E', 'U', 'A']) && inner.chars().nth(1).is_some_and(|c| c.is_uppercase()) { &inner[1..] } else { inner };
    let display = names::readable(plain);
    PinType { category: category.into(), sub_category: String::new(), object, container, display: if container.is_empty() { display } else { format!("Array of {display}") } }
}

fn node(src: &Source, n: &Object, pins: Vec<Pin>) -> Node {
    let place = |name: &str, axis: &str| n.prop(name).and_then(|v| v.as_struct()).and_then(|s| s.get(axis)).and_then(|v| match v {
        Value::Float(f) => Some(*f as i64),
        Value::Double(f) => Some(*f as i64),
        v => v.as_i64(),
    });
    let comment = n.class == "RigVMCommentNode";
    let (title, subtitle) = title(src, n, &pins);
    let name = src.name(n.index);
    let mut properties: Vec<Entry> = src.flat(&n.properties, |p| NODE_NOISE.contains(&p));
    let header = n.prop("ReferencedFunctionHeader").and_then(|h| h.as_struct()).and_then(|h| h.get("LibraryPointer")).and_then(|p| p.as_struct());
    if let Some(function) = header.and_then(|h| h.get("LibraryNodePath").or(h.get("LibraryNode"))) {
        properties.push(Entry { name: "Function".into(), value: src.text(Some(function)) });
    }
    let start = format!("{}.", id(src, n.index));
    let mut seen = HashSet::new();
    for o in src.asset.objects.iter().filter(|o| o.class == "RigVMInjectionInfo") {
        let place = id(src, o.index);
        let (Some(extra), Some(pin)) = (src.target_of(o, "Node"), place.strip_prefix(&start).and_then(|p| p.rsplit_once('.')).map(|(p, _)| p.to_string())) else { continue };
        if seen.insert(place.clone()) {
            properties.push(Entry { name: format!("Injected.{pin}"), value: self::title(src, extra, &[]).0 });
        }
    }
    Node {
        id: id(src, n.index),
        // The viewer draws comments and reroute points by their class.
        class: match n.class.as_str() {
            "RigVMCommentNode" => "EdGraphNode_Comment".into(),
            "RigVMRerouteNode" => "K2Node_Knot".into(),
            class => class.into(),
        },
        class_path: src.asset.package.ref_string(src.asset.package.exports[n.index as usize - 1].class_index),
        x: place("Position", "X").unwrap_or(0),
        y: place("Position", "Y").unwrap_or(0),
        width: place("Size", "X").filter(|_| comment),
        height: place("Size", "Y").filter(|_| comment),
        comment: if comment { src.text(n.prop("CommentText")) } else { String::new() },
        enabled_state: String::new(),
        name,
        title,
        subtitle,
        pins,
        properties,
    }
}

fn title(src: &Source, n: &Object, pins: &[Pin]) -> (String, String) {
    let given = src.text(n.prop("NodeTitle"));
    // "FRigUnit_GetTransform::Execute", or "DISPATCH_RigVMDispatch_If::…".
    let function = src.text(n.prop("ResolvedFunctionName"));
    let function = function.split("::").next().unwrap_or_default().trim_start_matches("DISPATCH_");
    let unit = ["FRigUnit_", "FRigVMFunction_", "RigVMDispatch_", "RigDispatch_", "FRigVMDispatch_"].iter().find_map(|p| function.strip_prefix(p)).unwrap_or(function);
    let what = match n.class.as_str() {
        "RigVMCommentNode" => return (src.text(n.prop("CommentText")), String::new()),
        "RigVMFunctionEntryNode" => "Entry".into(),
        "RigVMFunctionReturnNode" => "Return".into(),
        "RigVMVariableNode" => {
            let set = pins.iter().any(|p| p.r#type.category == "exec");
            let variable = objects(n.prop("Pins")).into_iter().filter_map(|i| src.object(i)).find(|p| src.name(p.index) == "Variable").map(|p| src.text(p.prop("DefaultValue"))).unwrap_or_default();
            return (format!("{} {variable}", if set { "Set" } else { "Get" }), String::new());
        }
        "RigVMFunctionReferenceNode" => {
            let header = n.prop("ReferencedFunctionHeader").and_then(|h| h.as_struct()).and_then(|h| h.get("Name"));
            Some(src.text(header)).filter(|n| !n.is_empty()).unwrap_or_else(|| src.name(n.index))
        }
        _ if !unit.is_empty() => names::readable(unit),
        _ => names::readable(&src.name(n.index)),
    };
    if given.is_empty() || given == what { (what, String::new()) } else { (given, what) }
}
