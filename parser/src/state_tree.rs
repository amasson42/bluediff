//! State trees: the states with, inside each one, its tasks, conditions and transitions.

use std::collections::{HashMap, HashSet};

use rust_uasset::object::Object;
use rust_uasset::property::{StructValue, Value};

use crate::convert::{Source, objects};
use crate::model::{Entry, Table, Widget};
use crate::{names, table};

/// Lists of nodes in a state, and what one of them is.
const LISTS: &[(&str, &str)] =
    &[("EnterConditions", "Enter condition"), ("Considerations", "Consideration"), ("Tasks", "Task"), ("SingleTask", "Task"), ("Transitions", "Transition")];
const STATE_NOISE: &[&str] = &["Name", "Type", "ID", "Children", "Parent", "bExpanded", "ColorRef"];
/// What the engine computes when it compiles the tree.
const NODE_NOISE: &[&str] = &["Name", "Operand", "DeltaIndent", "TaskFlags", "bCanEditConsideredForCompletion", "TaskClass", "EvaluatorClass", "ConditionClass", "ConsiderationClass", "PropertyFunctionClass"];
const HANDLES: &[&str] = &["StateTreeIndex16", "StateTreeIndex8", "StateTreeDataHandle", "StateTreeStateHandle", "StateTreeExternalDataHandle", "StateTreeTransitionDelegateListener", "StateTreeDelegateListener", "StateTreeDelegateDispatcher"];
const TREE_NOISE: &[&str] = &["Schema", "EditorSchema", "RootParametersGuid", "Evaluators", "GlobalTasks", "EditorBindings", "SubTrees", "Colors"];

pub fn is_state_tree(o: &Object) -> bool {
    o.class == "StateTree"
}

fn editor<'a>(src: &Source<'a>, o: &Object) -> Option<&'a Object> {
    src.target_of(o, "EditorData")
}

fn structs(v: Option<&Value>) -> Vec<&StructValue> {
    match v {
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_struct()).collect(),
        Some(Value::Struct(s)) => vec![s],
        _ => vec![],
    }
}

/// What an instanced struct holds.
fn held(v: Option<&Value>) -> Option<&StructValue> {
    v?.as_struct()?.get("Value")?.as_struct()
}

/// "EStateTreeTransitionTrigger::OnEvent" → "On Event".
fn word(src: &Source, v: Option<&Value>) -> String {
    names::readable(src.text(v).rsplit("::").next().unwrap_or_default())
}

fn node_name(src: &Source, node: &StructValue) -> String {
    let Some(inner) = held(node.get("Node")) else { return "None".into() };
    let given = src.text(inner.get("Name"));
    if !given.is_empty() {
        return given;
    }
    let class = NODE_NOISE.iter().filter(|n| n.ends_with("Class")).find_map(|n| inner.get(n)).map(|v| src.text(Some(v)));
    let class = match class.filter(|c| !c.is_empty()) {
        // The path of a Blueprint class.
        Some(path) => names::class(path.rsplit(['.', '/']).next().unwrap_or_default()).to_string(),
        None => inner.type_name.clone(),
    };
    let short = ["STT_", "STE_", "STC_", "StateTree"].iter().find_map(|p| class.strip_prefix(p)).filter(|s| !s.is_empty()).unwrap_or(&class);
    names::readable(short)
}

/// The gameplay tag of the event that a transition waits for.
fn event_of(src: &Source, t: &StructValue) -> String {
    let tag = t.get("RequiredEvent").and_then(|e| e.as_struct()).and_then(|e| e.get("Tag")).or(t.get("EventTag"));
    src.text(tag.and_then(|t| t.as_struct()).and_then(|t| t.get("TagName")))
}

fn transition_name(src: &Source, t: &StructValue) -> String {
    let event = event_of(src, t);
    let link = t.get("State").and_then(|s| s.as_struct());
    let to = match link {
        Some(l) => {
            let kind = src.text(l.get("LinkType").or(l.get("Type")));
            if kind.is_empty() || kind.ends_with("GotoState") { src.text(l.get("Name")) } else { word(src, l.get("LinkType").or(l.get("Type"))) }
        }
        None => String::new(),
    };
    let trigger = Some(word(src, t.get("Trigger"))).filter(|s| !s.is_empty()).unwrap_or_else(|| "On State Completed".into());
    format!("{trigger}{}{event} → {}", if event.is_empty() { "" } else { " " }, if to.is_empty() { "nothing" } else { &to })
}

fn flat_struct(src: &Source, s: &StructValue, skip: &dyn Fn(&str) -> bool, out: &mut Vec<Entry>) {
    for f in s.fields.iter().filter(|f| !skip(&f.name)) {
        if f.value.as_struct().is_some_and(|s| HANDLES.contains(&s.type_name.as_str())) {
            continue;
        }
        src.flatten(f.display_name(), &f.value, out);
    }
}

fn node_settings(src: &Source, node: &StructValue, condition: bool, first: bool) -> Vec<Entry> {
    let mut out = vec![];
    if condition && !first {
        out.push(Entry { name: "Operand".into(), value: word(src, node.get("ExpressionOperand")) });
        out.push(Entry { name: "Indent".into(), value: src.text(node.get("ExpressionIndent")) });
    }
    for part in ["Node", "Instance", "ExecutionRuntimeData"] {
        if let Some(s) = held(node.get(part)) {
            flat_struct(src, s, &|n| NODE_NOISE.contains(&n), &mut out);
        }
    }
    // How the engine stores a query of tags. Its text is there too.
    out.retain(|e| ![".TokenStreamVersion", ".QueryTokenStream"].iter().any(|n| e.name.ends_with(n)) && !e.name.contains(".TagDictionary["));
    for object in objects(node.get("InstanceObject")).into_iter().filter_map(|i| src.object(i)) {
        out.extend(src.flat_with_inner(object, |_| false));
    }
    out
}

struct Tree<'s, 'a> {
    src: &'s Source<'a>,
    items: Vec<Widget>,
    ids: HashSet<String>,
}

impl Tree<'_, '_> {
    fn add(&mut self, id: String, fallback: String, name: String, class: String, parent: &str, properties: Vec<Entry>) -> String {
        let mut id = if id.is_empty() || id.bytes().all(|b| b == b'0') { fallback } else { id };
        // A copy can keep the ID.
        while !self.ids.insert(id.clone()) {
            id.push('+');
        }
        self.items.push(Widget { id: id.clone(), name, class, parent: parent.into(), place: String::new(), slot: vec![], properties });
        id
    }

    fn node(&mut self, node: &StructValue, what: &str, parent: &str, place: usize) {
        let src = self.src;
        let id = src.text(node.get("ID"));
        let fallback = format!("{parent} {what} {place}");
        if what == "Transition" {
            let mut settings = vec![];
            flat_struct(src, node, &|n| matches!(n, "ID" | "Trigger" | "State" | "Conditions" | "EventTag" | "bConsumeEventOnSelect"), &mut settings);
            // The name has the tag already.
            let no_event = event_of(src, node).is_empty();
            settings.retain(|e| !e.name.starts_with("RequiredEvent.Tag") && !(no_event && e.name.starts_with("RequiredEvent.")));
            let id = self.add(id, fallback, transition_name(src, node), what.into(), parent, settings);
            for (i, c) in structs(node.get("Conditions")).into_iter().enumerate() {
                self.node(c, "Condition", &id, i);
            }
            return;
        }
        // An empty place for a task.
        if held(node.get("Node")).is_none() {
            return;
        }
        let settings = node_settings(src, node, what.to_lowercase().ends_with("condition") || what == "Consideration", place == 0);
        self.add(id, fallback, node_name(src, node), what.into(), parent, settings);
    }

    fn state(&mut self, index: i32, parent: &str, seen: &mut HashSet<i32>) {
        let src = self.src;
        let Some(state) = src.object(index).filter(|_| seen.insert(index) && seen.len() < 100_000) else { return };
        let name = Some(src.text(state.prop("Name"))).filter(|n| !n.is_empty()).unwrap_or_else(|| "State".into());
        let class = Some(word(src, state.prop("Type"))).filter(|n| !n.is_empty()).unwrap_or_else(|| "State".into());
        let settings = src.flat(&state.properties, |n| STATE_NOISE.contains(&n) || LISTS.iter().any(|(l, _)| *l == n));
        let settings = settings.into_iter().filter(|e| e.name != "Parameters.ID").collect();
        let id = self.add(src.text(state.prop("ID")), src.name(index), name, class, parent, settings);
        for (list, what) in LISTS {
            for (i, node) in structs(state.prop(list)).into_iter().enumerate() {
                self.node(node, what, &id, i);
            }
        }
        for child in objects(state.prop("Children")) {
            self.state(child, &id, seen);
        }
    }
}

pub fn tree(src: &Source, o: &Object) -> Vec<Widget> {
    let Some(data) = editor(src, o) else { return vec![] };
    let mut tree = Tree { src, items: vec![], ids: HashSet::new() };
    for (list, what) in [("Evaluators", "Evaluator"), ("GlobalTasks", "Global task")] {
        for (i, node) in structs(data.prop(list)).into_iter().enumerate() {
            tree.node(node, what, "", i);
        }
    }
    let mut seen = HashSet::new();
    for state in objects(data.prop("SubTrees")) {
        tree.state(state, "", &mut seen);
    }
    bind(src, data, &mut tree.items);
    tree.items
}

/// The place that a binding starts from or goes to: ID of the node, and the path inside it.
fn path(src: &Source, v: Option<&Value>) -> (String, String) {
    let Some(s) = v.and_then(|v| v.as_struct()) else { return Default::default() };
    let segments: Vec<String> = match s.get("Segments").or(s.get("Path")) {
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x.as_struct() {
                Some(s) => {
                    let index = src.text(s.get("ArrayIndex"));
                    let index = if index.is_empty() || index == "-1" { String::new() } else { format!("[{index}]") };
                    src.text(s.get("Name")) + &index
                }
                None => src.value(x),
            })
            .collect(),
        _ => vec![],
    };
    (src.text(s.get("StructID")), segments.join("."))
}

/// A setting that takes its value from another node, from a parameter or from the context shows where from, like in the editor.
fn bind(src: &Source, data: &Object, items: &mut [Widget]) {
    let mut from: HashMap<String, String> = items.iter().map(|i| (i.id.clone(), i.name.clone())).collect();
    from.insert(src.text(data.prop("RootParametersGuid")), "Parameters".into());
    if let Some(p) = data.prop("RootParameters").and_then(|p| p.as_struct()) {
        from.insert(src.text(p.get("ID")), "Parameters".into());
    }
    if let Some(schema) = src.target_of(data, "Schema") {
        from.extend(structs(schema.prop("ContextDataDescs")).into_iter().map(|d| (src.text(d.get("ID")), src.text(d.get("Name")))));
    }
    let of_states: Vec<(String, String)> = src
        .asset
        .objects
        .iter()
        .filter(|o| o.class == "StateTreeState")
        .filter_map(|o| Some((src.text(o.prop("Parameters")?.as_struct()?.get("ID")), format!("Parameters of {}", src.text(o.prop("Name"))))))
        .collect();
    from.extend(of_states);

    let bindings = data.prop("EditorBindings").and_then(|b| b.as_struct()).and_then(|b| b.get("PropertyBindings"));
    let (mut links, mut functions) = (vec![], HashMap::new());
    for b in structs(bindings) {
        let source = path(src, b.get("SourcePropertyPath").or(b.get("SourcePath")));
        let target = path(src, b.get("TargetPropertyPath").or(b.get("TargetPath")));
        // A function between the two is a node of its own, with inputs that can also be bound.
        if let Some(f) = held(b.get("PropertyFunctionNode")) {
            let id = src.text(f.get("ID"));
            from.insert(id.clone(), node_name(src, f));
            functions.insert(id, target.clone());
        }
        links.push((source, target));
    }
    for ((source, source_path), (mut target, mut target_path)) in links {
        for _ in 0..8 {
            let Some((next, start)) = functions.get(&target) else { break };
            target_path = format!("{start}.{target_path}");
            target = next.clone();
        }
        let source = from.get(&source).cloned().unwrap_or(source);
        let value = format!("← {source}{}{source_path}", if source_path.is_empty() { "" } else { "." });
        let Some(item) = items.iter_mut().find(|i| i.id == target) else { continue };
        item.properties.retain(|e| e.name != target_path && !e.name.starts_with(&format!("{target_path}.")));
        item.properties.push(Entry { name: target_path, value });
    }
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let Some(data) = editor(src, o) else { return vec![] };
    let mut settings = src.target_of(data, "Schema").map(|s| src.flat(&s.properties, |n| n == "ContextDataDescs")).unwrap_or_default();
    settings.extend(src.flat(&data.properties, |n| TREE_NOISE.contains(&n)));
    for e in &mut settings {
        e.name = e.name.replace("RootParameterPropertyBag.", "Parameters.").replace("RootParameters.Parameters.", "Parameters.");
    }
    settings.retain(|e| e.name != "RootParameters.ID" && !(e.name.starts_with("RootParameter") && e.value == "{}"));
    let mut all = vec![table::settings(settings)];
    all.retain(|t| !t.rows.is_empty());
    all
}
