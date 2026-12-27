//! From the raw Unreal objects to the model.

use std::collections::{HashMap, HashSet};

use rust_uasset::Asset;
use rust_uasset::graph;
use rust_uasset::object::Object;
use rust_uasset::property::{Property, StructValue, Value, clean_field_name};
use rust_uasset::reader::Guid;
use rust_uasset::render::{Ctx, Options, blueprint::pin_type_value, property_flags};
use rust_uasset::versions::ue5;

use crate::ReadError;
use crate::model::*;
use crate::names;

/// Node settings that have their own field in the model, or that only describe the editor window.
const NODE_NOISE: &[&str] = &[
    "NodePosX", "NodePosY", "NodeWidth", "NodeHeight", "NodeGuid", "NodeComment", "EnabledState",
    "bUserSetEnabledState", "bCommentBubbleVisible", "bCommentBubblePinned", "bCommentBubbleVisible_InDetailsPanel",
    "AdvancedPinDisplay", "ErrorType", "ErrorMsg", "bHasCompilerMessage", "NodeUpgradeMessage",
];
const ENGINE_EVENTS: &[&str] = &["BeginPlay", "ActorBeginOverlap", "ActorEndOverlap", "AnyDamage", "PointDamage", "RadialDamage"];
const COMPONENT_NOISE: &[&str] = &["CreationMethod", "UCSSerializationIndex", "bNetAddressable"];

struct Source<'a> {
    asset: &'a Asset,
    ctx: Ctx<'a>,
}

pub(crate) const COOKED: &str = "This is a packaged file, which no longer contains its graphs.";

pub fn model(asset: &Asset) -> Result<Model, ReadError> {
    let pkg = &asset.package;
    let options = Options::default();
    let src = Source { asset, ctx: Ctx { pkg, objs: &asset.objects, opts: &options, covered: HashSet::new() } };

    let Some(bp) = asset.objects.iter().find(|o| is_blueprint_class(&o.class) && pkg.outer_of(o.index) == 0) else {
        let main = asset.objects.iter().find(|o| pkg.exports[o.index as usize - 1].is_asset);
        return Err(match main {
            Some(o) => ReadError::new("not_a_blueprint", format!("This asset is a {}, not a Blueprint.", names::readable(&o.class))),
            None => ReadError::new("not_a_blueprint", "This asset does not contain a Blueprint."),
        });
    };
    if pkg.uses_unversioned_properties() || pkg.is_filter_editor_only() {
        return Err(ReadError::new("cooked", COOKED));
    }

    let mut warnings = vec![];
    let graphs = src.graphs(bp, &mut warnings);
    let v = &pkg.summary.saved_by;
    // Engines built from source can leave the version empty.
    let engine = if v.major == 0 { String::new() } else { format!("{}.{}.{}", v.major, v.minor, v.patch) };
    Ok(Model {
        version: MODEL_VERSION,
        engine,
        newer_than_supported: pkg.ue5() > ue5::LATEST,
        package: pkg.package_path(),
        blueprint: src.blueprint(bp),
        graphs,
        warnings,
    })
}

fn is_blueprint_class(class: &str) -> bool {
    class.ends_with("Blueprint")
}

fn objects(v: Option<&Value>) -> Vec<i32> {
    match v {
        Some(Value::Array(a) | Value::Set(a)) => a.iter().filter_map(|x| x.as_object()).filter(|i| *i > 0).collect(),
        Some(Value::Object(i)) if *i > 0 => vec![*i],
        _ => vec![],
    }
}

impl<'a> Source<'a> {
    fn object(&self, index: i32) -> Option<&'a Object> {
        self.ctx.obj(index)
    }

    fn name(&self, index: i32) -> String {
        self.ctx.name(index)
    }

    fn value(&self, v: &Value) -> String {
        match v {
            // Plain text as it is: quotes would only add noise to a table.
            Value::Str(s) | Value::Name(s) => s.clone(),
            Value::Text(t) => t.display(),
            _ => self.ctx.inline(v, usize::MAX / 4).unwrap_or_default(),
        }
    }

    fn entries(&self, properties: &[Property], skip: impl Fn(&str) -> bool) -> Vec<Entry> {
        properties
            .iter()
            .filter(|p| !skip(&p.name))
            .map(|p| Entry { name: p.display_name(), value: self.value(&p.value) })
            .collect()
    }

    fn text(&self, v: Option<&Value>) -> String {
        v.map(|v| self.value(v)).filter(|s| s != "None").unwrap_or_default()
    }

    // --- Blueprint ---------------------------------------------------------------------------------------------

    fn blueprint(&self, bp: &Object) -> Blueprint {
        let generated = bp.prop("GeneratedClass").and_then(|v| v.as_object()).and_then(|i| self.object(i));
        let name = self.name(bp.index);
        let default_object = generated
            .and_then(|g| g.struct_info())
            .and_then(|s| s.class.as_ref())
            .and_then(|c| self.object(c.cdo))
            .or_else(|| {
                let default_name = format!("Default__{name}_C");
                self.asset.objects.iter().find(|o| self.name(o.index) == default_name)
            });
        let variables: Vec<&StructValue> =
            bp.prop("NewVariables").and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|v| v.as_struct()).collect();
        let variable_names: HashSet<&str> = variables.iter().filter_map(|v| v.get("VarName")?.as_str()).collect();

        Blueprint {
            class: bp.class.clone(),
            parent: self.text(bp.prop("ParentClass")),
            interfaces: bp
                .prop("ImplementedInterfaces")
                .and_then(|v| v.as_array())
                .unwrap_or(&[])
                .iter()
                .map(|i| self.text(i.as_struct().and_then(|s| s.get("Interface"))))
                .filter(|s| !s.is_empty())
                .collect(),
            variables: variables.iter().map(|v| self.variable(v, default_object)).collect(),
            components: self.components(bp, generated),
            defaults: default_object
                .map(|d| self.entries(&d.properties, |n| variable_names.contains(n) || n == "UberGraphFrame"))
                .unwrap_or_default(),
            name,
        }
    }

    fn variable(&self, v: &StructValue, default_object: Option<&Object>) -> Variable {
        let name = self.text(v.get("VarName"));
        let stored = default_object.and_then(|o| o.properties.iter().find(|p| p.name == clean_field_name(&name)));
        let mut settings = vec![];
        for (label, field) in [("Category", "Category"), ("On change, call", "RepNotifyFunc"), ("Replication", "ReplicationCondition")] {
            let value = self.text(v.get(field));
            if !value.is_empty() && value != "Default" && !value.ends_with("COND_None") {
                settings.push(Entry { name: label.into(), value });
            }
        }
        let flags = v.get("PropertyFlags").and_then(|x| x.as_i64()).unwrap_or(0) as u64;
        let mut flag_names = property_flags(flags);
        if flags & 0x1 != 0 && flags & 0x10000 == 0 {
            flag_names.push("InstanceEditable");
        }
        if !flag_names.is_empty() {
            settings.push(Entry { name: "Flags".into(), value: flag_names.join(", ") });
        }
        for m in v.get("MetaDataArray").and_then(|x| x.as_array()).unwrap_or(&[]) {
            if let Some(m) = m.as_struct() {
                settings.push(Entry { name: self.text(m.get("DataKey")), value: self.text(m.get("DataValue")) });
            }
        }
        Variable {
            id: self.text(v.get("VarGuid")),
            r#type: v.get("VarType").map(|t| pin_type_value(&self.ctx, t)).unwrap_or_default(),
            default: stored.map(|p| self.value(&p.value)).unwrap_or_else(|| self.text(v.get("DefaultValue"))),
            settings,
            name,
        }
    }

    fn components(&self, bp: &Object, generated: Option<&Object>) -> Vec<Component> {
        let script = bp
            .prop("SimpleConstructionScript")
            .or_else(|| generated.and_then(|g| g.prop("SimpleConstructionScript")))
            .and_then(|v| v.as_object())
            .and_then(|i| self.object(i));
        let Some(script) = script else { return vec![] };
        let mut out = vec![];
        let mut seen = HashSet::new();
        // Order: each root followed by what is attached to it, then nodes that no root reaches.
        let mut todo: Vec<(i32, String)> = objects(script.prop("RootNodes"))
            .into_iter()
            .chain(objects(script.prop("DefaultSceneRootNode")))
            .chain(objects(script.prop("AllNodes")))
            .map(|i| (i, String::new()))
            .rev()
            .collect();
        while let Some((index, parent)) = todo.pop() {
            let Some(node) = self.object(index) else { continue };
            if !seen.insert(index) {
                continue;
            }
            let name = self.text(node.prop("InternalVariableName"));
            let template = node.prop("ComponentTemplate").and_then(|v| v.as_object()).and_then(|i| self.object(i));
            for child in objects(node.prop("ChildNodes")).into_iter().rev() {
                todo.push((child, name.clone()));
            }
            out.push(Component {
                id: self.text(node.prop("VariableGuid")),
                class: names::class(&node.prop("ComponentClass").and_then(|v| v.as_object()).map(|i| self.name(i)).unwrap_or_default()).into(),
                parent: if parent.is_empty() { self.text(node.prop("ParentComponentOrVariableName")) } else { parent },
                properties: template.map(|t| self.entries(&t.properties, |n| COMPONENT_NOISE.contains(&n))).unwrap_or_default(),
                name,
            });
        }
        out
    }

    // --- Graphs ------------------------------------------------------------------------------------------------

    fn graphs(&self, bp: &Object, warnings: &mut Vec<String>) -> Vec<Graph> {
        let mut found: Vec<(i32, GraphKind)> = vec![];
        for (list, kind) in [
            ("UbergraphPages", GraphKind::Event),
            ("FunctionGraphs", GraphKind::Function),
            ("MacroGraphs", GraphKind::Macro),
            ("DelegateSignatureGraphs", GraphKind::Delegate),
        ] {
            found.extend(objects(bp.prop(list)).into_iter().map(|i| (i, kind)));
        }
        for i in bp.prop("ImplementedInterfaces").and_then(|v| v.as_array()).unwrap_or(&[]) {
            let list = objects(i.as_struct().and_then(|s| s.get("Graphs")));
            found.extend(list.into_iter().map(|i| (i, GraphKind::Interface)));
        }
        // Nested graphs are not in these lists: they belong to a node.
        let mut known: HashSet<i32> = found.iter().map(|(i, _)| *i).collect();
        for o in &self.asset.objects {
            let is_graph = o.class.ends_with("Graph") && (o.prop("Nodes").is_some() || o.prop("Schema").is_some());
            if is_graph && known.insert(o.index) {
                let owner = self.object(self.asset.package.outer_of(o.index));
                let collapsed = owner.is_some_and(|n| n.class == "K2Node_Composite");
                found.push((o.index, if collapsed { GraphKind::Collapsed } else { GraphKind::Other }));
            }
        }

        // Every node gets an ID before any link is written.
        let mut ids: HashMap<i32, String> = HashMap::new();
        let mut used: HashMap<String, usize> = HashMap::new();
        let mut content: Vec<(i32, GraphKind, Vec<&Object>)> = vec![];
        for (index, kind) in found {
            let Some(graph) = self.object(index) else { continue };
            let nodes: Vec<&Object> = objects(graph.prop("Nodes")).into_iter().filter_map(|i| self.object(i)).collect();
            for n in &nodes {
                let guid = match n.prop("NodeGuid") {
                    Some(Value::Guid(g)) if !g.is_zero() => g.to_string(),
                    _ => format!("name:{}", self.name(n.index)),
                };
                // Copied nodes can share a GUID. Number them, in file order.
                let count = used.entry(guid.clone()).or_insert(0);
                *count += 1;
                ids.insert(n.index, if *count == 1 { guid } else { format!("{guid}#{count}") });
            }
            content.push((index, kind, nodes));
        }

        let one_sided = self.one_sided_links(&content);
        if one_sided > 0 {
            warnings.push(format!("{one_sided} links are stored on one end only."));
        }
        content
            .into_iter()
            .map(|(index, kind, nodes)| {
                for n in &nodes {
                    warnings.extend(n.errors.iter().map(|e| format!("{}: {e}", self.name(n.index))));
                }
                Graph {
                    id: match self.object(index).and_then(|g| g.prop("GraphGuid")) {
                        Some(Value::Guid(g)) => g.to_string(),
                        _ => String::new(),
                    },
                    name: self.name(index),
                    kind,
                    owner: ids.get(&self.asset.package.outer_of(index)).cloned(),
                    nodes: nodes.iter().map(|n| self.node(n, ids[&n.index].clone())).collect(),
                }
            })
            .collect()
    }

    fn one_sided_links(&self, content: &[(i32, GraphKind, Vec<&Object>)]) -> usize {
        let mut links: HashSet<((i32, Guid), (i32, Guid))> = HashSet::new();
        for n in content.iter().flat_map(|(_, _, nodes)| nodes) {
            for p in n.pins() {
                links.extend(p.linked_to.iter().map(|l| ((n.index, p.id), (l.node, l.pin))));
            }
        }
        links.iter().filter(|(a, b)| !links.contains(&(*b, *a))).count()
    }

    fn node(&self, n: &Object, id: String) -> Node {
        let int = |name: &str| n.prop(name).and_then(|v| v.as_i64());
        let resizable = n.class == "EdGraphNode_Comment" || int("NodeWidth").unwrap_or(0) > 0;
        let (title, subtitle) = self.title(n);
        let export = &self.asset.package.exports[n.index as usize - 1];
        Node {
            id,
            name: self.name(n.index),
            class: n.class.clone(),
            class_path: self.asset.package.ref_string(export.class_index),
            title,
            subtitle,
            x: int("NodePosX").unwrap_or(0),
            y: int("NodePosY").unwrap_or(0),
            width: int("NodeWidth").filter(|_| resizable),
            height: int("NodeHeight").filter(|_| resizable),
            comment: self.text(n.prop("NodeComment")),
            enabled_state: match n.prop("EnabledState").and_then(|v| v.as_str()) {
                Some(s) if !s.ends_with("Enabled") => s.rsplit("::").next().unwrap_or(s).to_string(),
                _ => String::new(),
            },
            pins: n.pins().iter().map(|p| self.pin(p)).collect(),
            properties: self.entries(&n.properties, |name| NODE_NOISE.contains(&name)),
        }
    }

    fn pin(&self, p: &graph::Pin) -> Pin {
        let t = &p.pin_type;
        let known = |s: &str| if s == "None" { String::new() } else { s.to_string() };
        Pin {
            id: p.id.to_string(),
            name: p.name.clone(),
            label: p.friendly_name.as_ref().map(|t| t.display()).unwrap_or_default(),
            output: p.is_output(),
            r#type: PinType {
                category: t.category.clone(),
                sub_category: known(&t.sub_category),
                object: if t.sub_category_object == 0 { String::new() } else { self.asset.package.ref_string(t.sub_category_object) },
                container: ["", "array", "set", "map"][t.container.min(3) as usize],
                display: t.display(&self.asset.package),
            },
            default: if p.default_object != 0 {
                self.asset.package.ref_string(p.default_object)
            } else if let Some(text) = &p.default_text {
                text.display()
            } else {
                p.default_value.clone()
            },
            hidden: p.hidden,
            advanced: p.advanced,
            orphaned: p.orphaned,
            parent: p.parent_pin.map(|l| l.pin.to_string()),
            links: p.linked_to.iter().map(|l| Link { node: self.name(l.node), pin: l.pin.to_string() }).collect(),
        }
    }

    /// The class that a call works on, for nodes that show their target like the editor does.
    fn target(&self, n: &Object, parent: &str) -> Option<String> {
        let pin = n.pins().iter().find(|p| p.name == "self" && !p.is_output() && !p.hidden)?;
        Some(match pin.pin_type.sub_category_object {
            0 if parent.is_empty() => self.asset.package.package_path().rsplit('/').next()?.to_string(),
            0 => parent.to_string(),
            class => names::class(&self.name(class)).to_string(),
        })
    }

    /// Whether an event comes from an interface of this Blueprint, and not from its parent class.
    fn is_interface(&self, event: &Object) -> bool {
        let parent = event.prop("EventReference").and_then(|v| v.as_struct()).and_then(|s| s.get("MemberParent")).and_then(|v| v.as_object());
        let list = self.asset.objects.iter().filter_map(|o| o.prop("ImplementedInterfaces"));
        parent.is_some() && list.flat_map(|v| v.as_array().unwrap_or(&[])).filter_map(|v| v.as_struct()).any(|s| s.get("Interface").and_then(|v| v.as_object()) == parent)
    }

    /// Title, and the second line that says what the node works on.
    fn title(&self, n: &Object) -> (String, String) {
        let text = |name: &str| self.text(n.prop(name));
        let object = |name: &str| names::class(&n.prop(name).and_then(|v| v.as_object()).map(|i| self.name(i)).unwrap_or_default()).to_string();
        let member = |name: &str| -> (String, String) {
            let Some(s) = n.prop(name).and_then(|v| v.as_struct()) else { return Default::default() };
            let parent = s.get("MemberParent").and_then(|v| v.as_object()).filter(|i| *i != 0).map(|i| self.name(i)).unwrap_or_default();
            (self.text(s.get("MemberName")), names::class(&parent).to_string())
        };
        let on = |parent: &str| if parent.is_empty() { String::new() } else { format!("Target is {}", names::readable(parent)) };
        let plain = |title: String| (title, String::new());
        let short = n.class.strip_prefix("K2Node_").or(n.class.strip_prefix("AnimGraphNode_")).unwrap_or(&n.class);

        match n.class.as_str() {
            "K2Node_Event" => {
                let custom = text("CustomFunctionName");
                let (name, parent) = member("EventReference");
                let name = if custom.is_empty() { name } else { custom };
                let name = name.strip_prefix("Receive").unwrap_or(&name);
                // The engine gives these a name without spaces.
                let name = if ENGINE_EVENTS.contains(&name) { name.to_string() } else { names::readable(name) };
                let from = if self.is_interface(n) { format!("From {}", names::readable(&parent)) } else { String::new() };
                (format!("Event {name}"), from)
            }
            "K2Node_CustomEvent" => (text("CustomFunctionName"), "Custom Event".into()),
            "K2Node_ComponentBoundEvent" => plain(format!("{} ({})", names::readable(&text("DelegatePropertyName")), text("ComponentPropertyName"))),
            "K2Node_ActorBoundEvent" => plain(format!("{} ({})", names::readable(&text("DelegatePropertyName")), object("EventOwner"))),
            "K2Node_InputAction" => plain(format!("InputAction {}", text("InputActionName"))),
            "K2Node_InputAxisEvent" => plain(format!("InputAxis {}", text("InputAxisName"))),
            "K2Node_EnhancedInputAction" => plain(format!("EnhancedInputAction {}", object("InputAction"))),
            "K2Node_InputKey" => {
                let key = n.prop("InputKey").and_then(|v| v.as_struct()).and_then(|s| s.get("KeyName"));
                plain(names::readable(&self.text(key)))
            }
            "K2Node_FunctionEntry" => plain(names::readable(&member("FunctionReference").0)),
            "K2Node_FunctionResult" => plain("Return Node".into()),
            "K2Node_CallParentFunction" => plain(format!("Parent: {}", names::readable(&member("FunctionReference").0))),
            "K2Node_VariableGet" => {
                let (name, parent) = member("VariableReference");
                (format!("Get {}", names::readable(&name)), on(&parent))
            }
            "K2Node_VariableSet" => {
                let (name, parent) = member("VariableReference");
                (format!("Set {}", names::readable(&name)), on(&parent))
            }
            "K2Node_DynamicCast" | "K2Node_ClassDynamicCast" => plain(format!("Cast To {}", object("TargetType"))),
            "K2Node_IfThenElse" => plain("Branch".into()),
            "K2Node_ExecutionSequence" => plain("Sequence".into()),
            "K2Node_Knot" => plain("Reroute".into()),
            "K2Node_MacroInstance" => {
                let graph = n.prop("MacroGraphReference").and_then(|v| v.as_struct()).and_then(|s| s.get("MacroGraph")).and_then(|v| v.as_object());
                plain(names::readable(&graph.map(|i| self.name(i)).unwrap_or_else(|| "Macro".into())))
            }
            "K2Node_MakeStruct" => plain(format!("Make {}", names::readable(&object("StructType")))),
            "K2Node_BreakStruct" => plain(format!("Break {}", names::readable(&object("StructType")))),
            "K2Node_SetFieldsInStruct" => plain(format!("Set members in {}", names::readable(&object("StructType")))),
            "K2Node_SwitchEnum" => plain(format!("Switch on {}", object("Enum"))),
            "K2Node_Timeline" => plain(text("TimelineName")),
            "K2Node_AddDelegate" => plain(format!("Bind Event to {}", names::readable(&member("DelegateReference").0))),
            "K2Node_RemoveDelegate" => plain(format!("Unbind Event from {}", names::readable(&member("DelegateReference").0))),
            "K2Node_ClearDelegate" => plain(format!("Unbind all Events from {}", names::readable(&member("DelegateReference").0))),
            "K2Node_CallDelegate" => plain(format!("Call {}", names::readable(&member("DelegateReference").0))),
            "K2Node_AssignDelegate" => plain(format!("Assign {}", names::readable(&member("DelegateReference").0))),
            "K2Node_CreateDelegate" => (format!("Create Event {}", text("SelectedFunctionName")).trim_end().into(), String::new()),
            "K2Node_Composite" => (object("BoundGraph"), "Collapsed Graph".into()),
            "K2Node_Tunnel" => plain(if text("bCanHaveOutputs") == "true" { "Inputs" } else { "Outputs" }.into()),
            "EdGraphNode_Comment" => plain(text("NodeComment")),
            "AnimGraphNode_StateMachine" => (object("EditorStateMachineGraph"), "State Machine".into()),
            "AnimStateNode" | "AnimStateConduitNode" => (object("BoundGraph"), "State".into()),
            _ if n.prop("FunctionReference").is_some() => {
                let (name, parent) = member("FunctionReference");
                (names::readable(&name), self.target(n, &parent).map(|t| on(&t)).unwrap_or_default())
            }
            _ => plain(names::readable(short)),
        }
    }
}
