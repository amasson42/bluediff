//! Niagara effects, like the editor shows them: each emitter with its stages, the modules of each stage and their inputs.

use std::collections::{BTreeMap, HashMap, HashSet};

use rust_uasset::graph::Pin as RawPin;
use rust_uasset::object::Object;
use rust_uasset::property::{StructValue, Value};

use crate::convert::{Source, objects};
use crate::model::{Entry, GraphKind, Pin, Table, Widget};
use crate::{names, table};

/// What the engine compiles or keeps for the editor window.
const NOISE: &[&str] = &[
    "EmitterHandles", "SystemSpawnScript", "SystemUpdateScript", "SystemCompiledData", "ExposedParameters", "EditorData", "EditorOnlyAddedParameters", "EditorParameters", "ScratchPadScripts", "ThumbnailInfo", "ThumbnailImage",
    "AssetGuid", "ChangeId", "UniqueEmitterName", "ExposedVersion", "VersionData", "Version", "VersionChangeDescription", "UpdateScriptExecution", "PythonUpdateScript", "ScriptAsset", "bDeprecated", "DeprecationMessage",
    "UpdateScriptProps", "SpawnScriptProps", "EmitterSpawnScriptProps", "EmitterUpdateScriptProps", "EventHandlerScriptProps", "SimulationStages", "SimStageExecutionLoops", "SimStageExecutionLoopEditorData", "RendererProperties",
    "RendererBindings", "RendererBindingsExternalObjects", "ResolvedDIBindings", "GraphSource", "ScratchPads", "ParentScratchPads", "VersionedParentAtLastMerge", "GPUComputeScript", "SharedEventGeneratorIds",
    "EmitterCompiledData", "UserDINamesReadInSystemScripts", "EmitterExecutionOrder", "RendererPostTickOrder", "RendererCompletionOrder", "SystemStateData", "bHasSystemScriptDIsWithPerInstanceData", "bNeedsGPUContextInitForDataInterfaces",
    "ParentAtLastMerge", "ParentInstance", "bParametersMigrated", "NumWarmupTicks", "bFullyLoaded", "InitialStreamingRange", "Script", "MessageKeyToMessageMap", "ActiveCompilations", "bCompileForEdit", "BakerSettings", "BakerGeneratedSettings",
    "InheritedScratchPads", "PlatformSetRedirect", "NiagaraMessageStore", "AssetTags", "EffectTypeEventHandlers", "LibraryVisibility",
];
const BINDINGS: &[&str] = &["NiagaraVariableAttributeBinding", "NiagaraMaterialAttributeBinding", "NiagaraVariableBase", "NiagaraVariable", "NiagaraParameterBinding"];

pub fn is_niagara(o: &Object) -> bool {
    matches!(o.class.as_str(), "NiagaraSystem" | "NiagaraEmitter" | "NiagaraScript")
}

/// Leaves out what the editor keeps for itself about a type or a link that is not used.
fn quiet(all: &mut Vec<Entry>) {
    // The value of a range is only the bytes of its numbers, with the type next to it.
    let numbers: Vec<String> = all.iter().filter(|e| ["Float", "Vector", "Color", "Position", "Quat"].iter().any(|t| e.value.contains(t))).filter_map(|e| Some(e.name.strip_suffix("ResolvedParameter.TypeDef.ClassStructOrEnum")?.to_string())).collect();
    for e in all.iter_mut().filter(|e| e.name.strip_suffix("DefaultValue").is_some_and(|p| numbers.iter().any(|n| n == p))) {
        let bytes: Option<Vec<u8>> = e.value.lines().map(|l| l.parse().ok()).collect();
        if let Some(b) = bytes.filter(|b| b.len() % 4 == 0) {
            e.value = b.chunks(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]).to_string()).collect::<Vec<_>>().join(", ");
        }
    }
    all.retain(|e| {
        let last = e.name.rsplit('.').next().unwrap_or_default();
        let unused = e.value == "None" && last == "Name" && ["Binding.", "ResolvedParameter.", "AliasedParameter."].iter().any(|n| e.name.contains(n));
        // The largest number is for "no value".
        !unused && !e.name.contains(".TypeDef.") && !e.value.starts_with("3402823") && !matches!(last, "UnderlyingType" | "Flags" | "VarData" | "MergeId" | "CachedChangeIdHash")
    });
}

fn field<'v>(s: &'v StructValue, name: &str) -> Option<&'v StructValue> {
    s.get(name)?.as_struct()
}

fn list<'v>(v: Option<&'v Value>) -> Vec<&'v StructValue> {
    v.and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|v| v.as_struct()).collect()
}

/// The version of an emitter or of a script that is in use. Before 5.0 there was only one, in the object itself.
fn version<'v>(src: &Source, o: &'v Object) -> Option<&'v StructValue> {
    let all = list(o.prop("VersionData"));
    let wanted = src.text(o.prop("ExposedVersion"));
    all.iter().find(|v| field(v, "Version").is_some_and(|x| src.text(x.get("VersionGuid")) == wanted)).or(all.last()).copied()
}

fn setting<'v>(src: &Source, o: &'v Object, name: &str) -> Option<&'v Value> {
    version(src, o).and_then(|v| v.get(name)).or_else(|| o.prop(name))
}

fn graph_of<'a>(src: &Source<'a>, source: Option<&Value>) -> Option<&'a Object> {
    src.target_of(src.object(source?.as_object()?)?, "NodeGraph")
}

/// Reads one value of a parameter store: numbers in a row.
fn number_list(ty: &str, data: &[u8]) -> Option<String> {
    let at = |i: usize| -> Option<[u8; 4]> { data.get(i * 4..i * 4 + 4)?.try_into().ok() };
    let floats = |n: usize| -> Option<Vec<String>> {
        (0..n).map(|i| {
            let f = f32::from_le_bytes(at(i)?);
            let text = format!("{f}");
            Some(if text.contains('.') || !f.is_finite() { text } else { format!("{text}.0") })
        }).collect()
    };
    let named = |parts: &[&str]| -> Option<String> { Some(format!("({})", parts.iter().zip(floats(parts.len())?).map(|(p, v)| format!("{p}={v}")).collect::<Vec<_>>().join(", "))) };
    match ty {
        "NiagaraFloat" => Some(floats(1)?.remove(0)),
        "NiagaraBool" => Some((i32::from_le_bytes(at(0)?) != 0).to_string()),
        "Vector2f" | "Vector2D" => named(&["X", "Y"]),
        "Vector3f" | "Vector" | "NiagaraPosition" => named(&["X", "Y", "Z"]),
        "Vector4f" | "Vector4" | "Quat4f" | "Quat" => named(&["X", "Y", "Z", "W"]),
        "LinearColor" => named(&["R", "G", "B", "A"]),
        // Whole numbers, and the place in an enumeration.
        _ => Some(i32::from_le_bytes(at(0)?).to_string()),
    }
}

/// Name, type and value of everything in a parameter store.
fn store(src: &Source, store: Option<&Value>) -> Vec<(String, String, String)> {
    let Some(s) = store.and_then(|v| v.as_struct()) else { return vec![] };
    let data: Vec<u8> = match s.get("ParameterData") {
        Some(Value::Array(a)) => a.iter().map(|b| b.as_i64().unwrap_or(0) as u8).collect(),
        Some(Value::Raw { bytes, .. }) => bytes.clone(),
        _ => vec![],
    };
    let objects: Vec<&Value> = ["DataInterfaces", "UObjects"].iter().filter_map(|n| s.get(n)?.as_array()).flatten().collect();
    list(s.get("SortedParameterOffsets"))
        .into_iter()
        .map(|p| {
            let path = field(p, "TypeDef").or(field(p, "TypeDefHandle")).map(|t| src.text(t.get("ClassStructOrEnum").or(t.get("Struct")))).unwrap_or_default();
            let ty = path.rsplit('.').next().unwrap_or_default().to_string();
            let offset = p.get("Offset").and_then(|v| v.as_i64()).unwrap_or(-1) as usize;
            // Objects have a place in another list, which begins with the data interfaces.
            let is_object = !path.starts_with("/Script/CoreUObject") && (ty.starts_with("NiagaraDataInterface") || !path.starts_with("/Script/Niagara")) && data.get(offset..offset.wrapping_add(4)).is_none();
            let value = if is_object { objects.get(offset).map(|v| src.value(v)).unwrap_or_default() } else { data.get(offset..).and_then(|d| number_list(&ty, d)).unwrap_or_default() };
            (src.text(p.get("Name")), names::readable(ty.trim_start_matches("Niagara")), value)
        })
        .collect()
}

/// Function in a graph → its inputs → their values.
type Inputs = HashMap<String, BTreeMap<String, String>>;

/// The numbers that people type in the inputs of a module are not in the graph, but next to the compiled script.
fn typed_inputs(src: &Source, owner: &Object, emitter: bool) -> Inputs {
    let mut out = Inputs::new();
    for script in src.asset.objects.iter().filter(|o| o.class == "NiagaraScript" && src.asset.package.outer_of(o.index) == owner.index) {
        for (name, _, value) in store(src, script.prop("RapidIterationParameters")) {
            let Some(rest) = name.strip_prefix("Constants.") else { continue };
            let rest = if emitter { rest.split_once('.').map_or("", |(_, r)| r) } else { rest };
            if let Some((function, input)) = rest.split_once('.') {
                out.entry(function.into()).or_default().entry(input.into()).or_insert(value);
            }
        }
    }
    out
}

fn function_name(src: &Source, n: &Object) -> String {
    let own = src.text(n.prop("FunctionDisplayName"));
    if !own.is_empty() {
        return own;
    }
    src.text(n.prop("FunctionScript")).rsplit('.').next().unwrap_or_default().to_string()
}

struct Stack<'s, 'a> {
    src: &'s Source<'a>,
    items: Vec<Widget>,
    ids: HashSet<String>,
}

impl<'a> Stack<'_, 'a> {
    fn add(&mut self, id: String, name: String, class: &str, parent: &str, properties: Vec<Entry>) -> String {
        let mut id = id;
        while id.is_empty() || !self.ids.insert(id.clone()) {
            id.push('+');
        }
        self.items.push(Widget { id: id.clone(), name, class: class.into(), parent: parent.into(), place: String::new(), slot: vec![], properties });
        id
    }

    /// The other end of a link into this pin.
    fn before(&self, pin: &RawPin) -> Option<(&'a Object, &'a RawPin)> {
        let link = pin.linked_to.first()?;
        let node = self.src.object(link.node)?;
        Some((node, node.pins().iter().find(|p| p.id == link.pin)?))
    }

    /// The modules of a stage are in one line that ends at its output.
    fn stages(&mut self, graph: &'a Object, typed: &Inputs, parent: &str, stages: &[(String, String, Vec<Entry>)]) {
        let src = self.src;
        let nodes: Vec<&'a Object> = objects(graph.prop("Nodes")).into_iter().filter_map(|i| src.object(i)).collect();
        // Inputs that get their value from the graph: "Module.Input" on a node that is before the module.
        let mut set: HashMap<&str, Vec<(&str, &'a RawPin)>> = HashMap::new();
        for pin in nodes.iter().filter(|n| n.class == "NiagaraNodeParameterMapSet").flat_map(|n| n.pins()).filter(|p| !p.is_output()) {
            if let Some((function, input)) = pin.name.split_once('.') {
                set.entry(function).or_default().push((input, pin));
            }
        }
        const ORDER: &[&str] = &["SystemSpawnScript", "SystemUpdateScript", "EmitterSpawnScript", "EmitterUpdateScript", "ParticleSpawnScript", "ParticleUpdateScript", "ParticleEventScript", "ParticleSimulationStageScript"];
        let usage = |n: &Object| src.text(n.prop("ScriptType")).rsplit("::").next().unwrap_or_default().to_string();
        let mut outputs: Vec<&'a Object> = nodes.iter().filter(|n| n.class == "NiagaraNodeOutput").copied().collect();
        outputs.sort_by_key(|n| ORDER.iter().position(|u| *u == usage(n)).unwrap_or(ORDER.len()));
        for output in outputs {
            let usage = usage(output);
            let stage = stages.iter().find(|(id, ..)| *id == src.text(output.prop("ScriptTypeId")));
            // What is left of a stage that somebody removed.
            if stage.is_none() && matches!(usage.as_str(), "ParticleEventScript" | "ParticleSimulationStageScript") {
                continue;
            }
            let title = match stage {
                Some((_, name, _)) => name.clone(),
                None => names::readable(usage.trim_end_matches("Script")),
            };
            let group = self.add(src.text(output.prop("NodeGuid")), title, "Stage", parent, stage.map(|s| s.2.clone()).unwrap_or_default());
            let mut modules = vec![];
            let mut seen = HashSet::new();
            let mut node = Some(output);
            while let Some(n) = node.filter(|n| seen.insert(n.index)) {
                if matches!(n.class.as_str(), "NiagaraNodeFunctionCall" | "NiagaraNodeAssignment" | "NiagaraNodeCustomHlsl") {
                    modules.push(n);
                }
                let inward = n.pins().iter().filter(|p| !p.is_output());
                node = inward.into_iter().find(|p| !p.linked_to.is_empty() && matches!(p.name.as_str(), "Out" | "InputMap" | "Source")).or(n.pins().iter().find(|p| !p.is_output() && !p.linked_to.is_empty())).and_then(|p| self.before(p)).map(|(n, _)| n);
            }
            for n in modules.into_iter().rev() {
                let function = function_name(src, n);
                let mut inputs = BTreeMap::new();
                self.inputs(n, "", typed, &set, &mut inputs, 0);
                let mut properties: Vec<Entry> = vec![];
                if src.text(n.prop("EnabledState")).ends_with("Disabled") {
                    properties.push(Entry { name: "Enabled".into(), value: "false".into() });
                }
                properties.extend(["FunctionScript", "SelectedScriptVersion", "NodeComment", "CustomHlsl"].iter().filter_map(|p| Some(Entry { name: p.to_string(), value: Some(src.text(n.prop(p))).filter(|v| !v.is_empty())? })));
                properties.extend(inputs.into_iter().map(|(name, value)| Entry { name, value }));
                let name = if n.class == "NiagaraNodeAssignment" { "Set Parameters".into() } else { names::readable(&function) };
                self.add(src.text(n.prop("NodeGuid")), name, "Module", &group, properties);
            }
        }
    }

    /// The inputs of a module, and of the functions that compute them.
    fn inputs(&self, n: &'a Object, start: &str, typed: &Inputs, set: &HashMap<&str, Vec<(&str, &'a RawPin)>>, out: &mut BTreeMap<String, String>, depth: usize) {
        let function = function_name(self.src, n);
        for (input, value) in typed.get(&function).into_iter().flatten() {
            out.insert(format!("{start}{input}"), value.clone());
        }
        // Switches are pins of the module.
        for p in n.pins().iter().filter(|p| !p.is_output() && !p.default_value.is_empty() && !matches!(p.name.as_str(), "InputMap" | "Add")) {
            out.insert(format!("{start}{}", p.name), p.default_value.clone());
        }
        for (input, pin) in set.get(function.as_str()).into_iter().flatten() {
            let name = format!("{start}{input}");
            match self.before(pin) {
                None => {
                    out.insert(name, pin.default_value.clone());
                }
                Some((from, other)) => match from.class.as_str() {
                    "NiagaraNodeParameterMapGet" => {
                        out.insert(name, format!("← {}", other.name));
                    }
                    "NiagaraNodeInput" => {
                        // A curve, a mesh or something else with settings.
                        let object = ["DataInterface", "ObjectAsset"].iter().find_map(|p| self.src.target_of(from, p));
                        out.insert(name.clone(), object.map(|o| names::readable(o.class.trim_start_matches("NiagaraDataInterface"))).unwrap_or_else(|| self.src.text(from.prop("ObjectAsset").or(from.prop("DataInterface")))));
                        for e in object.map(|o| self.src.flat_with_inner(o, |p| matches!(p, "ShaderLUT" | "LUTNumSamplesMinusOne" | "ChangeId" | "MergeId"))).unwrap_or_default() {
                            out.insert(format!("{name}.{}", e.name), e.value);
                        }
                    }
                    _ => {
                        let called = function_name(self.src, from);
                        let hlsl = self.src.text(from.prop("CustomHlsl"));
                        out.insert(name.clone(), if hlsl.is_empty() { format!("← {}", names::readable(&called)) } else { hlsl });
                        if depth < 8 {
                            self.inputs(from, &format!("{name}."), typed, set, out, depth + 1);
                        }
                    }
                },
            }
        }
    }

    fn renderers(&mut self, list: Option<&Value>, parent: &str) {
        let src = self.src;
        for r in objects(list).into_iter().filter_map(|i| src.object(i)) {
            let mut properties = vec![];
            for p in r.properties.iter().filter(|p| !NOISE.contains(&p.name.as_str()) && !matches!(p.name.as_str(), "OuterEmitterVersion" | "MergeId" | "MaterialParameterBindings" | "ParticleSortKeyDataType")) {
                match p.value.as_struct().filter(|s| BINDINGS.contains(&s.type_name.as_str())) {
                    // Which value of the particles it takes.
                    Some(s) => {
                        let to = ["CachedDisplayName", "DataSetName"].iter().map(|n| src.text(s.get(n))).find(|t| !t.is_empty()).unwrap_or_default();
                        if !to.is_empty() {
                            properties.push(Entry { name: p.display_name(), value: format!("← {to}") });
                        }
                    }
                    None => src.flatten(p.display_name(), &p.value, &mut properties),
                }
            }
            properties.retain(|e| !e.name.contains("Binding."));
            self.add(src.name(r.index), names::readable(r.class.trim_start_matches("Niagara").trim_end_matches("Properties")), "Renderer", parent, properties);
        }
    }

    fn emitter(&mut self, o: &'a Object, id: String, name: String, mut properties: Vec<Entry>) {
        let src = self.src;
        let own = version(src, o);
        let fields = own.map(|v| &v.fields).unwrap_or(&o.properties);
        properties.extend(src.flat(fields, |n| NOISE.contains(&n)));
        properties.retain(|e| !(e.name.starts_with("VersionedParent") && matches!(e.value.as_str(), "None" | "00000000000000000000000000000000")));
        let parent = self.add(id, name, "Emitter", "", properties);
        let script_id = |s: Option<&Value>| s.and_then(|v| src.object(v.as_object()?)).map(|s| src.text(s.prop("UsageId"))).unwrap_or_default();
        let mut stages: Vec<(String, String, Vec<Entry>)> = vec![];
        for e in list(setting(src, o, "EventHandlerScriptProps")) {
            let name = format!("Event Handler {}", src.text(e.get("SourceEventName")));
            stages.push((script_id(e.get("Script")), name.trim().into(), src.flat(&e.fields, |n| matches!(n, "Script" | "EventReceivers" | "EventGenerators"))));
        }
        for s in objects(setting(src, o, "SimulationStages")).into_iter().filter_map(|i| src.object(i)) {
            let name = Some(src.text(s.prop("SimulationStageName"))).filter(|n| !n.is_empty()).unwrap_or_else(|| "Simulation Stage".into());
            stages.push((script_id(s.prop("Script")), name, src.flat(&s.properties, |n| matches!(n, "Script" | "OuterEmitterVersion"))));
        }
        if let Some(graph) = graph_of(src, setting(src, o, "GraphSource")) {
            self.stages(graph, &typed_inputs(src, o, true), &parent, &stages);
        }
        // Lightweight emitters have no graph, only a list.
        for m in objects(o.prop("Modules")).into_iter().filter_map(|i| src.object(i)) {
            self.add(src.name(m.index), names::readable(m.class.trim_start_matches("NiagaraStatelessModule_").trim_start_matches("Niagara")), "Module", &parent, src.flat_with_inner(m, |n| NOISE.contains(&n)));
        }
        self.items.iter_mut().for_each(|w| quiet(&mut w.properties));
        self.renderers(setting(src, o, "RendererProperties"), &parent);
    }
}

pub fn tree(src: &Source, o: &Object) -> Vec<Widget> {
    let mut stack = Stack { src, items: vec![], ids: HashSet::new() };
    let Some(o) = src.object(o.index) else { return vec![] };
    if o.class == "NiagaraEmitter" {
        stack.emitter(o, "emitter".into(), src.name(o.index), vec![]);
        return stack.items;
    }
    if o.class != "NiagaraSystem" {
        return vec![];
    }
    let script = src.target_of(o, "SystemUpdateScript").or(src.target_of(o, "SystemSpawnScript"));
    if let Some(graph) = script.and_then(|s| graph_of(src, setting(src, s, "Source"))) {
        let system = stack.add("system".into(), "System".into(), "System", "", vec![]);
        stack.stages(graph, &typed_inputs(src, o, false), &system, &[]);
    }
    for h in list(o.prop("EmitterHandles")) {
        let instance = h.get("VersionedInstance").and_then(|v| v.as_struct()).and_then(|v| v.get("Emitter")).or(h.get("Instance"));
        let target = |v: Option<&Value>| v.and_then(|v| src.object(v.as_object()?));
        let Some(emitter) = target(h.get("StatelessEmitter")).or(target(instance)) else { continue };
        let mut own = vec![];
        if matches!(h.get("bIsEnabled"), Some(Value::Bool(false))) {
            own.push(Entry { name: "Enabled".into(), value: "false".into() });
        }
        stack.emitter(emitter, src.text(h.get("Id")), src.text(h.get("Name")), own);
    }
    stack.items
}

/// The graphs that people make themselves: a script, and the ones that are only for this effect.
pub fn graphs(src: &Source, o: &Object) -> Vec<(i32, GraphKind)> {
    let scripts = src.asset.objects.iter().filter(|s| s.class == "NiagaraScript");
    let own = |s: &&Object| s.index == o.index || src.object(src.asset.package.outer_of(s.index)).is_some_and(|p| p.class == "NiagaraScratchPadContainer" || objects(o.prop("ScratchPadScripts")).contains(&s.index));
    scripts.filter(own).filter_map(|s| Some((graph_of(src, setting(src, s, "Source"))?.index, GraphKind::Function))).collect()
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let mut settings = src.flat_with_own(o, &src.asset.objects.iter().map(|o| o.index).collect(), |n| NOISE.contains(&n));
    if o.class == "NiagaraScript" {
        settings.extend(version(src, o).map(|v| src.flat(&v.fields, |n| NOISE.contains(&n) || matches!(n, "Source" | "LastGeneratedVMId" | "ParameterDefinitionsSubscriptions" | "InlineExpressionTokens"))).unwrap_or_default());
        settings.retain(|e| !e.name.starts_with("RapidIterationParameters") && !e.name.starts_with("CachedScriptVM") && !e.name.starts_with("CachedDefault"));
    }
    quiet(&mut settings);
    let user = store(src, o.prop("ExposedParameters")).into_iter().map(|(name, ty, value)| (name.clone(), vec![name, ty, value]));
    let user = Table { title: "User parameters".into(), columns: ["Name", "Type", "Value"].map(String::from).into(), rows: table::unique(user) };
    let mut all = vec![table::settings(settings), user];
    all.retain(|t| !t.rows.is_empty());
    all
}

// --- The graphs of scripts ---

fn is_node(n: &Object) -> bool {
    n.class.starts_with("NiagaraNode")
}

/// Every graph is a "NiagaraGraph_0". The name is on the script that it belongs to.
pub fn graph_name(src: &Source, graph: &Object) -> Option<String> {
    let outer = |o: &Object| src.object(src.asset.package.outer_of(o.index));
    outer(outer(graph).filter(|_| graph.class == "NiagaraGraph")?).map(|script| src.name(script.index))
}

pub fn title(src: &Source, n: &Object) -> Option<(String, String)> {
    if !is_node(n) {
        return None;
    }
    let input = |name: &str| n.prop(name).and_then(|v| v.as_struct()).map(|s| src.text(s.get("Name"))).unwrap_or_default();
    let what = names::readable(n.class.trim_start_matches("NiagaraNode"));
    Some(match n.class.as_str() {
        // "Numeric::Add".
        "NiagaraNodeOp" => (names::readable(src.text(n.prop("OpName")).rsplit("::").next().unwrap_or_default()), String::new()),
        "NiagaraNodeParameterMapGet" => ("Map Get".into(), String::new()),
        "NiagaraNodeParameterMapSet" => ("Map Set".into(), String::new()),
        "NiagaraNodeInput" => (input("Input"), what),
        "NiagaraNodeFunctionCall" | "NiagaraNodeCustomHlsl" => (Some(names::readable(&function_name(src, n))).filter(|t| !t.is_empty()).unwrap_or(what), String::new()),
        _ => (what, String::new()),
    })
}

pub fn settings(src: &Source, n: &Object) -> Option<Vec<Entry>> {
    const SKIP: &[&str] = &["ChangeId", "NodeGuid", "NodePosX", "NodePosY", "NodeWidth", "NodeHeight", "NodeComment", "EnabledState", "PinOutputToPinDefaultPersistentId", "CachedChangeId", "CallSortPriority", "OpName", "ErrorType", "ErrorMsg", "bCommentBubbleVisible", "AdvancedPinDisplay"];
    let mut all = if is_node(n) { src.flat(&n.properties, |p| SKIP.contains(&p)) } else { return None };
    quiet(&mut all);
    Some(all)
}

/// The type of a pin is always "Type", with the real one in another place.
pub fn pins(n: &Object, mut all: Vec<Pin>) -> Vec<Pin> {
    if !is_node(n) {
        return all;
    }
    all.retain(|p| p.r#type.category != "Misc" && p.name != "None");
    for p in &mut all {
        let ty = p.r#type.object.rsplit('.').next().unwrap_or_default().to_string();
        p.r#type.category = match ty.as_str() {
            "NiagaraParameterMap" => "exec",
            "NiagaraFloat" | "NiagaraHalf" => "real",
            "NiagaraInt32" => "int",
            "NiagaraBool" => "bool",
            "" | "NiagaraNumeric" | "NiagaraWildcard" => "wildcard",
            _ if ty.starts_with("NiagaraDataInterface") => "object",
            _ => "struct",
        }
        .into();
        p.r#type.sub_category.clear();
        p.r#type.display = if ty.is_empty() { "Any".into() } else { names::readable(ty.trim_start_matches("Niagara")) };
    }
    all
}
