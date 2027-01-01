//! From the raw Unreal objects to the model.

use std::collections::{HashMap, HashSet};

use rust_uasset::Asset;
use rust_uasset::graph;
use rust_uasset::object::{Extra, Object};
use rust_uasset::property::{Property, StructValue, Value, clean_field_name};
use rust_uasset::reader::Guid;
use rust_uasset::render::{Ctx, Options, blueprint::pin_type_value, property_flags};
use rust_uasset::versions::ue5;

use crate::ReadError;
use crate::model::*;
use crate::{actor, anim, blueprint, data, editor_graph, ik, image, material, metasound, names, niagara, other, pcg, physics, rig, sequence, state_tree, table, widget, world};

/// Node settings that have their own field in the model, or that only describe the editor window.
const NODE_NOISE: &[&str] = &[
    "NodePosX", "NodePosY", "NodeWidth", "NodeHeight", "NodeGuid", "NodeComment", "EnabledState",
    "bUserSetEnabledState", "bCommentBubbleVisible", "bCommentBubblePinned", "bCommentBubbleVisible_InDetailsPanel",
    "AdvancedPinDisplay", "ErrorType", "ErrorMsg", "bHasCompilerMessage", "NodeUpgradeMessage",
    // The pins that are shown are in the list of pins.
    "ShowPinForProperties",
    // Graphs inside a node. They know their owner.
    "BoundGraph", "EditorStateMachineGraph",
];
const ENGINE_EVENTS: &[&str] = &["BeginPlay", "ActorBeginOverlap", "ActorEndOverlap", "AnyDamage", "PointDamage", "RadialDamage"];
/// What the compiler makes from the animation graphs, and keeps with the class defaults.
const COMPILED: &[&str] = &["AnimGraphNode_", "AnimBlueprintExtension_", "__"];


pub(crate) struct Source<'a> {
    pub asset: &'a Asset,
    pub ctx: Ctx<'a>,
}

pub(crate) const COOKED: &str = "This is a packaged file, which no longer contains its graphs.";

pub fn model(asset: &Asset) -> Result<Model, ReadError> {
    let pkg = &asset.package;
    let options = Options::default();
    let src = Source { asset, ctx: Ctx { pkg, objs: &asset.objects, opts: &options, covered: HashSet::new() } };

    let top = |o: &&Object| pkg.outer_of(o.index) == 0;
    let find = |is: &dyn Fn(&Object) -> bool| asset.objects.iter().filter(top).find(|o| is(o));
    let actor = actor::find(&src);
    // The file of an actor can also hold the meshes and materials that were made for it.
    let main = actor
        .or_else(|| find(&|o| is_blueprint_class(&o.class)))
        .or_else(|| find(&|o| o.class == "World"))
        .or_else(|| find(&|o| material::is_material(&o.class) || table::rows(o).is_some()))
        .or_else(|| find(&image::is_texture))
        .or_else(|| find(&|o| editor_graph::find(&src, o).is_some()))
        .or_else(|| find(&|o| state_tree::is_state_tree(o) || anim::is_anim(o) || niagara::is_niagara(o) || pcg::is_pcg(o) || metasound::is_metasound(o) || sequence::is_sequence(&src, o) || physics::is_physics(o) || ik::is_ik(o)))
        .or_else(|| find(&|o| data::is_data(&src, o)))
        .or_else(|| find(&|o| other::is_other(&src, o)))
        .ok_or_else(|| ReadError::new("not_supported", unsupported(&src)))?;
    if pkg.uses_unversioned_properties() || pkg.is_filter_editor_only() {
        return Err(ReadError::new("cooked", COOKED));
    }

    let (mut warnings, mut notes) = (vec![], vec![]);
    let mut name = src.name(main.index);
    if !is_blueprint_class(&main.class) && actor.is_none() {
        // These files hold little else, so everything counts.
        for o in &asset.objects {
            warnings.extend(o.errors.iter().map(|e| format!("{}: {e}", src.name(o.index))));
        }
    }
    let content = if actor.is_some() {
        name = actor::label(&src, main);
        notes.extend(src.unread());
        Content { tables: actor::tables(&src, main), ..Default::default() }
    } else if is_blueprint_class(&main.class) {
        let tables = widget::tables(&src, main).into_iter().chain(blueprint::timelines(&src, main)).collect();
        let curves = blueprint::timeline_curves(&src, main);
        let graphs = if rig::is_rig(&src) { rig::graphs(&src) } else { src.graphs(main, &mut warnings) };
        notes.extend(rig::note(&src));
        Content { graphs, blueprint: Some(src.blueprint(main)), widgets: widget::tree(&src, main, &mut warnings), tables, curves, ..Default::default() }
    } else if main.class == "World" {
        notes.extend(world::notes(&src, main));
        let bp = world::blueprint(&src, main);
        let graphs = bp.map(|bp| src.graphs(bp, &mut warnings)).unwrap_or_default();
        Content { graphs, blueprint: bp.map(|bp| src.blueprint(bp)), widgets: world::tree(&src, main), tree_title: "Actors", tables: world::tables(&src, main), ..Default::default() }
    } else if table::rows(main).is_some() {
        Content { tables: table::tables(&src, main), ..Default::default() }
    } else if material::is_material(&main.class) {
        Content { graphs: material::graphs(&src, main), tables: material::tables(&src, main), ..Default::default() }
    } else if let Some(graph) = editor_graph::find(&src, main) {
        Content { graphs: src.graphs_of(vec![graph], &mut warnings), tables: editor_graph::tables(&src, main), ..Default::default() }
    } else if state_tree::is_state_tree(main) {
        Content { widgets: state_tree::tree(&src, main), tree_title: "States", tables: state_tree::tables(&src, main), ..Default::default() }
    } else if niagara::is_niagara(main) {
        let graphs = src.only_graphs(niagara::graphs(&src, main), &mut warnings);
        Content { graphs, widgets: niagara::tree(&src, main), tree_title: "Modules", tables: niagara::tables(&src, main), ..Default::default() }
    } else if metasound::is_metasound(main) {
        Content { graphs: metasound::graphs(&src, main), tables: metasound::tables(&src, main), ..Default::default() }
    } else if sequence::is_sequence(&src, main) {
        let graphs = sequence::director(&src, main).map(|bp| src.graphs(bp, &mut warnings)).unwrap_or_default();
        Content { graphs, widgets: sequence::tree(&src, main), tree_title: "Tracks", tables: sequence::tables(&src, main), ..Default::default() }
    } else if pcg::is_pcg(main) {
        Content { graphs: pcg::graphs(&src), tables: pcg::tables(&src, main), ..Default::default() }
    } else if physics::is_physics(main) {
        notes.extend(physics::note(&src, main));
        Content { widgets: physics::tree(&src, main), tree_title: "Bodies", tables: physics::tables(&src, main), ..Default::default() }
    } else if ik::is_ik(main) {
        Content { widgets: ik::tree(&src, main), tree_title: ik::title(main), tables: ik::tables(&src, main), ..Default::default() }
    } else if anim::is_anim(main) {
        Content { tables: anim::tables(&src, main), ..Default::default() }
    } else if image::is_texture(main) {
        let picture = image::of(&src, main);
        notes.extend(image::note(picture.as_ref()));
        Content { tables: image::tables(&src, main, picture.as_ref()), image: picture, ..Default::default() }
    } else if data::is_data(&src, main) {
        Content { tables: data::tables(&src, main), curves: data::curves(&src, main), ..Default::default() }
    } else {
        notes.extend(other::note(&src, main));
        let graphs = src.graphs_of(vec![], &mut warnings);
        Content { graphs, widgets: other::bones(&src, main), tree_title: "Bones", tables: other::tables(&src, main), image: image::preview(&src, &src.name(main.index)), ..Default::default() }
    };
    let v = &pkg.summary.saved_by;
    // Engines built from source can leave the version empty.
    let engine = if v.major == 0 { String::new() } else { format!("{}.{}.{}", v.major, v.minor, v.patch) };
    Ok(Model {
        version: MODEL_VERSION,
        engine,
        newer_than_supported: pkg.ue5() > ue5::LATEST,
        package: pkg.package_path(),
        name,
        class: main.class.clone(),
        blueprint: content.blueprint,
        graphs: content.graphs,
        widgets: content.widgets,
        tree_title: content.tree_title,
        tables: content.tables,
        curves: content.curves,
        enums: data::used_enums(&asset.package),
        image: content.image,
        notes,
        warnings,
    })
}

/// What a kind of asset fills in.
#[derive(Default)]
pub(crate) struct Content {
    pub blueprint: Option<Blueprint>,
    pub graphs: Vec<Graph>,
    pub widgets: Vec<Widget>,
    pub tree_title: &'static str,
    pub tables: Vec<Table>,
    pub curves: Vec<Curve>,
    pub image: Option<Image>,
}

fn unsupported(src: &Source) -> String {
    let main = src.asset.objects.iter().find(|o| src.asset.package.exports[o.index as usize - 1].is_asset);
    match main {
        Some(o) if o.class == "ObjectRedirector" => {
            let target = o.extras.iter().find_map(|e| if let Extra::Redirector(i) = e { Some(src.asset.package.obj_path(*i)) } else { None }).unwrap_or_default();
            format!("There is no asset here any more, only a link to its new place: {target}.")
        }
        Some(o) => {
            let kind = names::readable(&o.class);
            let an = if kind.starts_with(['A', 'E', 'I', 'O']) { "an" } else { "a" };
            format!("This asset is {an} {kind}, a kind that Bluediff does not show yet.")
        }
        None => "This file holds no asset.".into(),
    }
}

fn is_blueprint_class(class: &str) -> bool {
    class.ends_with("Blueprint")
}

pub(crate) fn objects(v: Option<&Value>) -> Vec<i32> {
    match v {
        Some(Value::Array(a) | Value::Set(a)) => a.iter().filter_map(|x| x.as_object()).filter(|i| *i > 0).collect(),
        Some(Value::Object(i)) if *i > 0 => vec![*i],
        _ => vec![],
    }
}

impl<'a> Source<'a> {
    pub fn object(&self, index: i32) -> Option<&'a Object> {
        self.ctx.obj(index)
    }

    pub fn name(&self, index: i32) -> String {
        self.ctx.name(index)
    }

    /// The object that a setting refers to, when it is in this file.
    pub fn target_of(&self, o: &Object, property: &str) -> Option<&'a Object> {
        self.object(o.prop(property)?.as_object()?)
    }

    pub fn value(&self, v: &Value) -> String {
        match v {
            // Plain text as it is: quotes would only add noise to a table.
            Value::Str(s) | Value::Name(s) => s.clone(),
            Value::Text(t) => t.display(),
            _ => self.ctx.inline(v, usize::MAX / 4).unwrap_or_default(),
        }
    }

    /// Says which objects have more than settings, such as the points of a mesh: that part is not compared.
    /// Most components end with a few bytes that the engine computes, so only long ones count.
    pub fn unread(&self) -> Option<String> {
        let mut classes: Vec<String> = self.asset.objects.iter().filter(|o| o.undecoded > if o.class.ends_with("Component") { 256 } else { 0 }).map(|o| names::readable(names::class(&o.class))).collect();
        classes.sort();
        classes.dedup();
        if classes.is_empty() { None } else { Some(format!("Only the settings are shown for: {}. The rest of their content is not compared.", classes.join(", "))) }
    }

    /// One entry for each value inside a structure: when one thing changes in a brush, "Brush.TintColor" says what.
    pub fn flat(&self, properties: &[Property], skip: impl Fn(&str) -> bool) -> Vec<Entry> {
        let mut out = vec![];
        for p in properties.iter().filter(|p| !skip(&p.name)) {
            self.flatten(clean_field_name(&p.display_name()), &p.value, &mut out);
        }
        out
    }

    /// The same for an object, with the settings of the objects that it made for itself.
    pub fn flat_with_inner(&self, o: &Object, skip: impl Fn(&str) -> bool) -> Vec<Entry> {
        self.flat_with_own(o, &HashSet::from([o.index]), skip)
    }

    /// The same, except for the objects that are shown somewhere else: only their name is there.
    pub fn flat_with_own(&self, o: &Object, elsewhere: &HashSet<i32>, skip: impl Fn(&str) -> bool) -> Vec<Entry> {
        let mut out = vec![];
        let mut seen = elsewhere.clone();
        for p in o.properties.iter().filter(|p| !skip(&p.name)) {
            self.flatten_into(clean_field_name(&p.display_name()), &p.value, &mut out, &mut Some(&mut seen));
        }
        out
    }

    pub fn flatten(&self, name: String, v: &Value, out: &mut Vec<Entry>) {
        self.flatten_into(name, v, out, &mut None);
    }

    /// `seen` is there when objects of this file are read too. Each one is read once: they can refer to each other.
    fn flatten_into(&self, name: String, v: &Value, out: &mut Vec<Entry>, seen: &mut Option<&mut HashSet<i32>>) {
        let inner = seen.is_some();
        let has_fields = |v: &Value| v.as_struct().is_some_and(|s| s.type_name == "InstancedStruct" || (!s.native && !s.fields.is_empty())) || (inner && v.as_object().is_some_and(|i| i > 0));
        match v {
            // A list of channels, each with its answer: "Pawn = Overlap" says it.
            Value::Struct(s) if s.type_name == "CollisionResponse" => {
                for r in s.get("ResponseArray").and_then(|a| a.as_array()).unwrap_or(&[]).iter().filter_map(|r| r.as_struct()) {
                    let response = self.text(r.get("Response"));
                    out.push(Entry { name: format!("{name}.{}", self.text(r.get("Channel"))), value: response.trim_start_matches("ECR_").into() });
                }
            }
            Value::Struct(s) if !s.native && !s.fields.is_empty() => {
                for f in &s.fields {
                    self.flatten_into(format!("{name}.{}", clean_field_name(&f.display_name())), &f.value, out, seen);
                }
            }
            // A structure of any type: its type, then what is in it.
            Value::Struct(s) if s.type_name == "InstancedStruct" => match s.get("Value").and_then(|v| v.as_struct()) {
                Some(value) => {
                    out.push(Entry { name: name.clone(), value: value.type_name.clone() });
                    for f in &value.fields {
                        self.flatten_into(format!("{name}.{}", clean_field_name(&f.display_name())), &f.value, out, seen);
                    }
                }
                None => out.push(Entry { name, value: self.value(v) }),
            },
            Value::Object(i) if *i > 0 && seen.as_mut().is_some_and(|s| s.insert(*i)) => {
                let Some(o) = self.object(*i) else { return };
                out.push(Entry { name: name.clone(), value: names::class(&o.class).into() });
                for p in &o.properties {
                    self.flatten_into(format!("{name}.{}", clean_field_name(&p.display_name())), &p.value, out, seen);
                }
            }
            Value::Object(i) if *i > 0 && inner => out.push(Entry { name, value: self.name(*i) }),
            Value::Array(a) | Value::Set(a) if a.iter().any(has_fields) => {
                for (i, x) in a.iter().enumerate() {
                    self.flatten_into(format!("{name}[{i}]"), x, out, seen);
                }
            }
            Value::Map(m) if m.iter().any(|(_, x)| has_fields(x)) => {
                for (k, x) in m {
                    let key = self.value(k);
                    // A number alone is the place in a list.
                    let word = if key.bytes().all(|b| b.is_ascii_digit()) { "key " } else { "" };
                    self.flatten_into(format!("{name}[{word}{key}]"), x, out, seen);
                }
            }
            Value::Array(a) if data::key_lines(self, a).is_some() => out.push(Entry { name, value: data::key_lines(self, a).unwrap_or_default() }),
            // One line each: a new one is then the only line that is different.
            Value::Array(a) | Value::Set(a) if inner && !a.is_empty() => {
                out.push(Entry { name, value: a.iter().map(|x| self.value(x)).collect::<Vec<_>>().join("\n") });
            }
            Value::Map(m) if inner && !m.is_empty() => {
                out.push(Entry { name, value: m.iter().map(|(k, x)| format!("{}: {}", self.value(k), self.value(x))).collect::<Vec<_>>().join("\n") });
            }
            _ => out.push(Entry { name, value: self.value(v) }),
        }
    }

    fn entries(&self, properties: &[Property], skip: impl Fn(&str) -> bool) -> Vec<Entry> {
        properties
            .iter()
            .filter(|p| !skip(&p.name))
            .map(|p| Entry { name: p.display_name(), value: self.value(&p.value) })
            .collect()
    }

    /// The value of a variable, with one line for each value inside a structure or a list.
    fn lines(&self, v: &Value, own: &HashSet<i32>) -> String {
        let mut entries = vec![];
        self.flatten_into(String::new(), v, &mut entries, &mut Some(&mut own.clone()));
        match entries.as_slice() {
            [one] if one.name.is_empty() => one.value.clone(),
            _ => entries.iter().map(|e| format!("{}: {}", e.name.trim_start_matches('.'), e.value)).collect::<Vec<_>>().join("\n"),
        }
    }

    pub fn text(&self, v: Option<&Value>) -> String {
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
        // The inherited components are in the list of components.
        let own: HashSet<i32> = blueprint::native(self, default_object).iter().chain(&default_object).map(|o| o.index).collect();
        let is_own = |name: &str| default_object.and_then(|d| d.prop(name)).and_then(|v| v.as_object()).is_some_and(|i| own.contains(&i));
        let mut components = self.components(bp, generated);
        let inherited = blueprint::inherited(self, default_object, generated);
        for c in &mut components {
            // The file has the internal name of the parent, such as "CharacterMesh0" for "Mesh".
            if let Some(parent) = inherited.iter().find(|i| i.id == c.parent) {
                c.parent = parent.name.trim_end_matches(" (inherited)").into();
            }
        }
        components.extend(inherited);

        Blueprint {
            parent: self.text(bp.prop("ParentClass")),
            interfaces: bp
                .prop("ImplementedInterfaces")
                .and_then(|v| v.as_array())
                .unwrap_or(&[])
                .iter()
                .map(|i| self.text(i.as_struct().and_then(|s| s.get("Interface"))))
                .filter(|s| !s.is_empty())
                .collect(),
            variables: variables.iter().map(|v| self.variable(v, default_object, &own)).collect(),
            components,
            defaults: default_object
                .map(|d| self.flat_with_own(d, &own, |n| variable_names.contains(n) || n == "UberGraphFrame" || is_own(n) || COMPILED.iter().any(|c| n.starts_with(c))))
                .unwrap_or_default(),
        }
    }

    fn variable(&self, v: &StructValue, default_object: Option<&Object>, own: &HashSet<i32>) -> Variable {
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
            default: stored.map(|p| self.lines(&p.value, own)).unwrap_or_else(|| self.text(v.get("DefaultValue"))),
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
                properties: template.map(|t| blueprint::settings(self, t, &HashSet::from([t.index]))).unwrap_or_default(),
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
        self.graphs_of(found, warnings)
    }

    /// These graphs, and all that are inside them.
    fn graphs_of(&self, mut found: Vec<(i32, GraphKind)>, warnings: &mut Vec<String>) -> Vec<Graph> {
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
        self.only_graphs(found, warnings)
    }

    /// These graphs and nothing else.
    fn only_graphs(&self, mut found: Vec<(i32, GraphKind)>, warnings: &mut Vec<String>) -> Vec<Graph> {
        for (index, kind) in &mut found {
            *kind = match self.object(*index).map_or("", |g| g.class.as_str()) {
                "AnimationGraph" => GraphKind::Animation,
                "AnimationStateMachineGraph" => GraphKind::StateMachine,
                "AnimationStateGraph" => GraphKind::State,
                "AnimationTransitionGraph" | "AnimationCustomTransitionGraph" | "AnimationConduitGraph" => GraphKind::Transition,
                _ => *kind,
            };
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
                    name: self.object(index).and_then(|g| niagara::graph_name(self, g).or(editor_graph::graph_name(g))).unwrap_or_else(|| self.name(index)),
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
            pins: niagara::pins(n, editor_graph::pins(self, n, n.pins().iter().map(|p| self.pin(p)).collect())),
            properties: self.node_settings(n),
        }
    }

    fn node_settings(&self, n: &Object) -> Vec<Entry> {
        if let Some(settings) = editor_graph::settings(self, n).or_else(|| niagara::settings(self, n)) {
            return settings;
        }
        if !n.class.starts_with("AnimGraphNode_") {
            return self.entries(&n.properties, |name| NODE_NOISE.contains(&name));
        }
        // What the node does is in one large structure, and the values it takes from variables are in another object.
        let mut out = self.flat(&n.properties, |name| NODE_NOISE.contains(&name) || name == "Binding");
        for entry in &mut out {
            if let Some(name) = entry.name.strip_prefix("Node.") {
                entry.name = name.to_string();
            }
        }
        if let Some(binding) = self.target_of(n, "Binding") {
            out.extend(self.flat(&binding.properties, |_| false));
        }
        out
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
                category: known(&t.category),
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
        if let Some(title) = editor_graph::title(self, n).or_else(|| niagara::title(self, n)) {
            return title;
        }
        let text = |name: &str| self.text(n.prop(name));
        let object = |name: &str| names::class(&n.prop(name).and_then(|v| v.as_object()).map(|i| self.name(i)).unwrap_or_default()).to_string();
        let member = |name: &str| -> (String, String) {
            let Some(s) = n.prop(name).and_then(|v| v.as_struct()) else { return Default::default() };
            let parent = s.get("MemberParent").and_then(|v| v.as_object()).filter(|i| *i != 0).map(|i| self.name(i)).unwrap_or_default();
            (self.text(s.get("MemberName")), names::class(&parent).to_string())
        };
        // Animation nodes keep their settings in a structure.
        let inner = |name: &str| match n.prop("Node").and_then(|v| v.as_struct()).and_then(|s| s.get(name)) {
            Some(Value::Object(i)) if *i != 0 => names::class(&self.name(*i)).to_string(),
            Some(Value::Object(_)) | None => String::new(),
            v => self.text(v),
        };
        let on = |parent: &str| if parent.is_empty() { String::new() } else { format!("Target is {}", names::readable(parent)) };
        let plain = |title: String| (title, String::new());
        let short = n.class.strip_prefix("K2Node_").or(n.class.strip_prefix("AnimGraphNode_")).unwrap_or(&n.class);

        let (title, subtitle) = match n.class.as_str() {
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
            "AnimStateNode" => (object("BoundGraph"), "State".into()),
            "AnimStateConduitNode" => (object("BoundGraph"), "Conduit".into()),
            "AnimStateAliasNode" => (text("StateAliasName"), "State Alias".into()),
            "AnimStateEntryNode" => plain("Entry".into()),
            "AnimStateTransitionNode" => {
                let state = |output: bool| {
                    let pin = n.pins().iter().find(|p| p.is_output() == output)?;
                    self.object(pin.linked_to.first()?.node).filter(|o| o.class != n.class).map(|o| self.title(o).0)
                };
                match (state(false), state(true)) {
                    (Some(from), Some(to)) => (format!("{from} to {to}"), "Transition".into()),
                    _ => plain("Transition".into()),
                }
            }
            "AnimGraphNode_Root" => plain("Output Pose".into()),
            "AnimGraphNode_StateResult" => plain("Output Animation Pose".into()),
            "AnimGraphNode_TransitionResult" => plain("Result".into()),
            "AnimGraphNode_SequencePlayer" => match inner("Sequence") {
                name if name.is_empty() => plain("Play Animation".into()),
                name => plain(format!("Play {name}")),
            },
            "AnimGraphNode_BlendSpacePlayer" => (inner("BlendSpace"), "Blend Space Player".into()),
            "AnimGraphNode_SaveCachedPose" => plain(format!("Save cached pose '{}'", text("CacheName"))),
            "AnimGraphNode_UseCachedPose" => {
                let saved = self.target_of(n, "SaveCachedPoseNode").map(|o| self.text(o.prop("CacheName"))).unwrap_or_default();
                plain(format!("Use cached pose '{}'", if saved.is_empty() { text("NameOfCache") } else { saved }))
            }
            "AnimGraphNode_Slot" => match inner("SlotName") {
                name if name.is_empty() => plain("Slot 'DefaultSlot'".into()),
                name => plain(format!("Slot '{name}'")),
            },
            "AnimGraphNode_LinkedInputPose" => plain("Input Pose".into()),
            "AnimGraphNode_LinkedAnimLayer" => (inner("Layer"), "Linked Anim Layer".into()),
            "AnimGraphNode_LinkedAnimGraph" => (inner("InstanceClass"), "Linked Anim Graph".into()),
            _ if n.prop("FunctionReference").is_some() => {
                let (name, parent) = member("FunctionReference");
                (names::readable(&name), self.target(n, &parent).map(|t| on(&t)).unwrap_or_default())
            }
            _ => plain(names::readable(short)),
        };
        // A node that refers to nothing yet still needs a name.
        if title.is_empty() && n.class.starts_with("Anim") { (names::readable(short), String::new()) } else { (title, subtitle) }
    }
}
