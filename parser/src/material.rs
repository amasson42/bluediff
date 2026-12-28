//! Materials. Their file has no pins: each expression only says which output of another one goes in each of its inputs.

use std::collections::{BTreeMap, HashMap, HashSet};

use rust_uasset::object::Object;
use rust_uasset::property::{Property, StructValue, Value};

use crate::convert::{Source, objects};
use crate::model::{Entry, Graph, GraphKind, Link, Node, Pin, PinType, Table};
use crate::{names, table};

/// Settings that have their own place in the model, or that only matter to the editor.
const NOISE: &[&str] = &[
    "MaterialExpressionEditorX", "MaterialExpressionEditorY", "MaterialExpressionGuid", "Material", "Function", "ExpressionGUID",
    "bRealtimePreview", "bNeedToUpdatePreview", "bCollapsed", "bPreviewExpression", "bLastPreviewed", "Outputs", "GraphNode", "bShowOutputNameOnPin", "bHidePreviewWindow",
    "bShowMaskColorsOnPin", "bShowInputs", "bShowOutputs", "SubgraphExpression", "bCommentBubbleVisible", "bCommentBubbleVisible_InDetailsPanel",
    "Desc", "Text", "SizeX", "SizeY", "FunctionInputs", "FunctionOutputs", "Declaration", "DeclarationGuid", "VariableGuid", "Id", "ParameterId",
];
/// The same for the material itself. The content of its graph is in the graph.
const MATERIAL_NOISE: &[&str] = &[
    "ExpressionCollection", "Expressions", "FunctionExpressions", "EditorComments", "FunctionEditorComments", "StateId", "LightingGuid", "ThumbnailInfo",
    "ReferencedTextureGuids", "ReferencedDefaultTextures", "CachedExpressionData", "EditorX", "EditorY", "EditorPitch", "EditorYaw", "MaterialGraph", "ParameterGroupData",
    "bCanMaskedBeAssumedOpaque", "DependentFunctionExpressionCandidates", "CombinedInputTypes", "CombinedOutputTypes", "EditorOnlyData", "ParameterOverviewExpansion",
    "PreviewMesh", "TextureStreamingData", "TextureStreamingDataVersion", "ParameterStateId", "bHasStaticPermutationResource", "StaticParameters", "StaticParametersRuntime",
    "BasePropertyOverrides", "CachedReferencedTextures", "ShadingModels",
];
/// Lists of an instance: where they are, what the parameters are, and the field with the value.
const PARAMETERS: &[(&str, &str, &str)] = &[
    ("ScalarParameterValues", "Scalar", "ParameterValue"),
    ("VectorParameterValues", "Vector", "ParameterValue"),
    ("DoubleVectorParameterValues", "Double Vector", "ParameterValue"),
    ("TextureParameterValues", "Texture", "ParameterValue"),
    ("TextureCollectionParameterValues", "Texture Collection", "ParameterValue"),
    ("RuntimeVirtualTextureParameterValues", "Virtual Texture", "ParameterValue"),
    ("SparseVolumeTextureParameterValues", "Volume Texture", "ParameterValue"),
    ("ParameterCollectionParameterValues", "Parameter Collection", "ParameterValue"),
    ("FontParameterValues", "Font", "FontValue"),
];
const RGBA: &[&str] = &["", "R", "G", "B", "A"];
const TEXTURE: &[&str] = &["RGB", "R", "G", "B", "A", "RGBA"];
const ATTRIBUTES: &[&str] = &[
    "BaseColor", "Metallic", "Specular", "Roughness", "Anisotropy", "EmissiveColor", "Opacity", "OpacityMask", "Normal", "Tangent", "WorldPositionOffset", "SubsurfaceColor",
    "ClearCoat", "ClearCoatRoughness", "AmbientOcclusion", "Refraction", "CustomizedUV0", "CustomizedUV1", "CustomizedUV2", "CustomizedUV3", "CustomizedUV4", "CustomizedUV5",
    "CustomizedUV6", "CustomizedUV7", "PixelDepthOffset", "ShadingModel", "Displacement",
];

pub fn is_material(class: &str) -> bool {
    matches!(class, "Material" | "MaterialFunction" | "MaterialFunctionMaterialLayer" | "MaterialFunctionMaterialLayerBlend") || is_instance(class)
}

fn is_instance(class: &str) -> bool {
    class.ends_with("MaterialInstanceConstant") || (class.starts_with("MaterialFunction") && class.ends_with("Instance"))
}

/// Inputs that the file leaves out when nothing goes in, with the setting that is used instead and its value in the engine.
fn known_inputs(class: &str) -> &'static [(&'static str, &'static str, &'static str)] {
    match class {
        "Add" | "Multiply" => &[("A", "ConstA", "0.0"), ("B", "ConstB", "1.0")],
        "Subtract" => &[("A", "ConstA", "1.0"), ("B", "ConstB", "1.0")],
        "Divide" => &[("A", "ConstA", "1.0"), ("B", "ConstB", "2.0")],
        "LinearInterpolate" => &[("A", "ConstA", "0.0"), ("B", "ConstB", "1.0"), ("Alpha", "ConstAlpha", "0.5")],
        "Min" | "Max" => &[("A", "ConstA", "0.0"), ("B", "ConstB", "1.0")],
        "Power" => &[("Base", "", ""), ("Exponent", "ConstExponent", "2.0")],
        "Clamp" => &[("Input", "", ""), ("Min", "MinDefault", "0.0"), ("Max", "MaxDefault", "1.0")],
        "Step" => &[("Y", "ConstY", "0.0"), ("X", "ConstX", "1.0")],
        "SmoothStep" => &[("Min", "ConstMin", "0.0"), ("Max", "ConstMax", "1.0"), ("Value", "ConstValue", "0.0")],
        "AppendVector" | "DotProduct" | "CrossProduct" | "Distance" | "Fmod" | "Modulo" | "StaticSwitchParameter" => &[("A", "", ""), ("B", "", "")],
        "StaticSwitch" => &[("A", "", ""), ("B", "", ""), ("Value", "DefaultValue", "true")],
        "If" => &[("A", "", ""), ("B", "ConstB", "0.0"), ("AGreaterThanB", "", ""), ("AEqualsB", "", ""), ("ALessThanB", "", "")],
        "OneMinus" | "Saturate" | "Abs" | "Floor" | "Ceil" | "Frac" | "Round" | "Truncate" | "Sign" | "Sine" | "Cosine" | "Tangent" | "SquareRoot" | "Length" | "ComponentMask" | "DDX"
        | "DDY" | "Reroute" | "NamedRerouteDeclaration" => &[("Input", "", "")],
        "Normalize" => &[("VectorInput", "", "")],
        "Panner" => &[("Coordinate", "", ""), ("Time", "", ""), ("Speed", "", "")],
        "FunctionOutput" => &[("A", "", "")],
        _ => &[],
    }
}

/// The value that an expression is there for, and what it is when the file leaves it out. It is shown next to the first output.
fn own_value(src: &Source, e: &Object) -> Option<String> {
    let number = |name: &str| e.prop(name).map(|v| src.value(v)).unwrap_or_else(|| "0.0".into());
    let color = |name: &str| e.prop(name).map(|v| src.value(v)).unwrap_or_else(|| "(R=0.0, G=0.0, B=0.0, A=0.0)".into());
    Some(match short(e) {
        "Constant" => number("R"),
        "Constant2Vector" => format!("{}, {}", number("R"), number("G")),
        "Constant3Vector" | "Constant4Vector" => color("Constant"),
        "ScalarParameter" => number("DefaultValue"),
        "VectorParameter" => color("DefaultValue"),
        _ => return None,
    })
}

/// Outputs that the file does not name.
fn known_outputs(class: &str) -> &'static [&'static str] {
    match class {
        "Constant2Vector" => &["", "R", "G"],
        "Constant3Vector" => &["", "R", "G", "B"],
        "Constant4Vector" | "VectorParameter" | "VertexColor" | "ParticleColor" | "ChannelMaskParameter" => RGBA,
        "BreakMaterialAttributes" => ATTRIBUTES,
        "FunctionOutput" | "Comment" => &[],
        _ if class.contains("TextureSample") || matches!(class, "ParticleSubUV" | "FontSample" | "FontSampleParameter") => TEXTURE,
        _ if class.ends_with("CustomOutput") => &[],
        _ => &[""],
    }
}

/// What goes in an input: an output of another expression.
struct From {
    expression: i32,
    output: usize,
    /// The channels it takes, such as "RG". It names outputs that are not known by name.
    mask: String,
}

struct Input {
    name: String,
    from: Option<From>,
    default: String,
}

fn as_input(v: &Value) -> Option<&StructValue> {
    v.as_struct().filter(|s| s.get("Expression").is_some() && s.get("OutputIndex").is_some())
}

fn from(s: &StructValue) -> Option<From> {
    let on = |k: &str| s.get(k).is_some_and(|v| v.as_i64().unwrap_or(0) != 0 || v.as_bool() == Some(true));
    let expression = s.get("Expression")?.as_object().filter(|i| *i > 0)?;
    let output = s.get("OutputIndex").and_then(|v| v.as_i64()).and_then(|i| usize::try_from(i).ok()).filter(|i| *i < 256).unwrap_or(0);
    let mask = if on("Mask") { [("MaskR", 'R'), ("MaskG", 'G'), ("MaskB", 'B'), ("MaskA", 'A')].iter().filter(|(k, _)| on(k)).map(|(_, c)| *c).collect() } else { String::new() };
    Some(From { expression, output, mask })
}

fn short(o: &Object) -> &str {
    o.class.strip_prefix("MaterialExpression").unwrap_or(&o.class)
}

/// The object that holds what is only used in the editor. It exists since 5.1; before, the material holds everything.
fn properties<'a>(src: &Source<'a>, o: &'a Object) -> Vec<&'a Property> {
    let more = src.asset.objects.iter().filter(|x| x.class.ends_with("EditorOnlyData") && src.asset.package.outer_of(x.index) == o.index);
    o.properties.iter().chain(more.flat_map(|x| &x.properties)).collect()
}

// --- Graph ---------------------------------------------------------------------------------------------------------

/// What the material lists, and all that these use, in the order of the file.
/// The list can miss some that are used, and the file can hold others that nothing uses any more.
fn expressions<'a>(src: &Source<'a>, main: &'a Object) -> Vec<&'a Object> {
    let mut listed: HashSet<i32> = HashSet::new();
    for p in properties(src, main) {
        match (p.name.as_str(), p.value.as_struct()) {
            ("ExpressionCollection", Some(s)) => listed.extend(s.fields.iter().flat_map(|f| objects(Some(&f.value)))),
            ("Expressions" | "FunctionExpressions" | "EditorComments" | "FunctionEditorComments", _) => listed.extend(objects(Some(&p.value))),
            _ => {}
        }
    }
    let all: Vec<&Object> = src.asset.objects.iter().filter(|o| o.class.starts_with("MaterialExpression") && src.asset.package.outer_of(o.index) == main.index).collect();
    if listed.is_empty() {
        return all;
    }
    let sources = |inputs: Vec<Input>| inputs.into_iter().filter_map(|i| Some(i.from?.expression)).collect::<Vec<_>>();
    let mut next: Vec<i32> = listed.iter().copied().collect();
    if main.class == "Material" {
        next.extend(sources(results(src, main)));
    }
    let by_index: HashMap<i32, &Object> = all.iter().map(|o| (o.index, *o)).collect();
    let mut shown = HashSet::new();
    while let Some(index) = next.pop() {
        let Some(o) = by_index.get(&index).filter(|_| shown.insert(index)) else { continue };
        next.extend(sources(inputs_of(src, o)));
    }
    all.into_iter().filter(|o| shown.contains(&o.index)).collect()
}

pub fn graphs(src: &Source, main: &Object) -> Vec<Graph> {
    if is_instance(&main.class) {
        return vec![];
    }
    let expressions = expressions(src, main);
    let mut inputs: HashMap<i32, Vec<Input>> = expressions.iter().map(|e| (e.index, inputs_of(src, e))).collect();
    // The material is the last node, where everything ends. It is not an expression: its index in the file stands for it.
    if main.class == "Material" {
        inputs.insert(main.index, results(src, main));
    }

    let known: HashSet<i32> = expressions.iter().map(|e| e.index).collect();
    let mut links: HashMap<(i32, usize), Vec<Link>> = HashMap::new();
    let mut used: HashMap<i32, BTreeMap<usize, String>> = HashMap::new();
    for owner in expressions.iter().map(|e| e.index).chain([main.index]) {
        let Some(list) = inputs.get(&owner) else { continue };
        for (i, input) in list.iter().enumerate() {
            let Some(f) = input.from.as_ref().filter(|f| known.contains(&f.expression)) else { continue };
            links.entry((f.expression, f.output)).or_default().push(Link { node: src.name(owner), pin: input_id(list, i) });
            used.entry(f.expression).or_default().insert(f.output, f.mask.clone());
        }
    }
    let outputs: HashMap<i32, Vec<String>> = expressions.iter().map(|e| (e.index, outputs_of(src, e, used.get(&e.index)))).collect();

    let pins = |index: i32| -> Vec<Pin> {
        let list = inputs.get(&index).map_or(&[][..], |l| l);
        let ins = list.iter().enumerate().map(|(i, input)| {
            let from = input.from.as_ref().filter(|f| known.contains(&f.expression));
            let links = from.map(|f| Link { node: src.name(f.expression), pin: output_id(&outputs[&f.expression], f.output) }).into_iter().collect();
            pin(input_id(list, i), &input.name, false, input.default.clone(), links)
        });
        let names = outputs.get(&index).map_or(&[][..], |l| l);
        let outs = names.iter().enumerate().map(|(i, name)| pin(output_id(names, i), name, true, String::new(), links.get(&(index, i)).cloned().unwrap_or_default()));
        let mut pins: Vec<Pin> = ins.chain(outs).collect();
        if let Some(value) = src.object(index).and_then(|e| own_value(src, e)) {
            if let Some(first) = pins.iter_mut().find(|p| p.output) {
                if value.starts_with('(') {
                    first.r#type.object = "/Script/CoreUObject.LinearColor".into();
                }
                first.default = value;
            }
        }
        pins
    };

    let mut ids: HashMap<i32, String> = HashMap::new();
    let mut seen: HashMap<String, usize> = HashMap::new();
    for e in &expressions {
        let guid = match e.prop("MaterialExpressionGuid") {
            Some(Value::Guid(g)) if !g.is_zero() => g.to_string(),
            _ => format!("name:{}", src.name(e.index)),
        };
        // Copied expressions share their GUID.
        let count = seen.entry(guid.clone()).or_insert(0);
        *count += 1;
        ids.insert(e.index, if *count == 1 { guid } else { format!("{guid}#{count}") });
    }

    // Expressions that were collapsed say which node contains them.
    let mut groups: BTreeMap<i32, Vec<Node>> = BTreeMap::new();
    groups.insert(0, vec![]);
    for e in &expressions {
        let owner = e.prop("SubgraphExpression").and_then(|v| v.as_object()).filter(|i| known.contains(i)).unwrap_or(0);
        groups.entry(owner).or_default().push(node(src, e, ids[&e.index].clone(), pins(e.index)));
    }
    if main.class == "Material" {
        groups.entry(0).or_default().push(result(src, main, pins(main.index)));
    }
    groups
        .into_iter()
        .map(|(owner, nodes)| Graph {
            id: String::new(),
            name: src.object(owner).map(|o| title(src, o).0).unwrap_or_else(|| src.name(main.index)),
            kind: if owner == 0 { GraphKind::Material } else { GraphKind::Collapsed },
            owner: ids.get(&owner).cloned(),
            nodes,
        })
        .collect()
}

fn pin(id: String, name: &str, output: bool, default: String, links: Vec<Link>) -> Pin {
    let r#type = PinType { category: "material".into(), sub_category: String::new(), object: String::new(), container: "", display: String::new() };
    Pin { id, name: name.into(), label: String::new(), output, r#type, default, hidden: false, advanced: false, orphaned: false, parent: None, links }
}

/// Pins go by name, because their order can change. Two pins can have the same name.
fn numbered<'n>(side: &str, names: impl Iterator<Item = &'n str>, i: usize) -> String {
    let names: Vec<&str> = names.take(i + 1).collect();
    let name = names.get(i).copied().unwrap_or("");
    match names.iter().filter(|n| **n == name).count() {
        0 | 1 => format!("{side}:{name}"),
        count => format!("{side}:{name}#{count}"),
    }
}

fn input_id(list: &[Input], i: usize) -> String {
    numbered("in", list.iter().map(|x| x.name.as_str()), i)
}

fn output_id(list: &[String], i: usize) -> String {
    numbered("out", list.iter().map(|x| x.as_str()), i)
}

fn inputs_of(src: &Source, e: &Object) -> Vec<Input> {
    let mut out: Vec<Input> = known_inputs(short(e))
        .iter()
        .map(|(name, constant, default)| {
            let default = e.prop(constant).map(|v| src.value(v)).unwrap_or_else(|| default.to_string());
            Input { name: name.to_string(), from: None, default }
        })
        .collect();
    let mut add = |name: String, s: &StructValue, own: bool| {
        let from = from(s);
        match out.iter_mut().find(|i| own && i.name == name) {
            Some(input) => input.from = from,
            None => out.push(Input { name, from, default: String::new() }),
        }
    };
    let named = |s: &StructValue| s.get("InputName").and_then(|v| v.as_str()).filter(|n| !n.is_empty() && *n != "None").map(String::from);
    for p in &e.properties {
        if let Some(s) = as_input(&p.value) {
            add(p.display_name(), s, true);
        }
        for (i, x) in p.value.as_array().unwrap_or(&[]).iter().enumerate() {
            let numbered = || format!("{} {}", names::readable(&p.name), i + 1);
            if let Some(s) = as_input(x) {
                add(named(s).unwrap_or_else(numbered), s, false);
            } else if let Some(outer) = x.as_struct() {
                // Function calls and custom code: a name next to the input, or in it.
                for f in &outer.fields {
                    if let Some(s) = as_input(&f.value) {
                        add(named(outer).or_else(|| named(s)).unwrap_or_else(numbered), s, false);
                    }
                }
            }
        }
    }
    out
}

/// The inputs of the material itself that are in use.
fn results(src: &Source, main: &Object) -> Vec<Input> {
    properties(src, main)
        .into_iter()
        .filter_map(|p| {
            let s = as_input(&p.value)?;
            let constant = s.get("UseConstant").and_then(|v| v.as_bool()) == Some(true);
            let default = s.get("Constant").filter(|_| constant).map(|v| src.value(v)).unwrap_or_default();
            let name = if p.name == "CustomizedUVs" { format!("CustomizedUV{}", p.array_index) } else { p.display_name() };
            Some(Input { name, from: from(s), default }).filter(|i| i.from.is_some() || constant)
        })
        .collect()
}

fn outputs_of(src: &Source, e: &Object, used: Option<&BTreeMap<usize, String>>) -> Vec<String> {
    let list = |property: &str, inner: Option<&str>| -> Vec<String> {
        let items = e.prop(property).and_then(|v| v.as_array()).unwrap_or(&[]);
        let output = |x: &Value| {
            let s = x.as_struct()?;
            let s = inner.map_or(Some(s), |i| s.get(i)?.as_struct())?;
            s.get("OutputName").map(|v| src.value(v)).filter(|n| n != "None")
        };
        items.iter().map(|x| output(x).unwrap_or_default()).collect()
    };
    let mut out = list("FunctionOutputs", Some("Output"));
    if out.is_empty() {
        out = list("Outputs", None);
        // The names are often missing here, and the engine knows them.
        if out.iter().all(|n| n.is_empty()) {
            out = known_outputs(short(e)).iter().map(|n| n.to_string()).collect();
        }
    }
    for (index, mask) in used.into_iter().flatten() {
        while out.len() <= *index {
            out.push(format!("Output {}", out.len() + 1));
        }
        if out[*index].starts_with("Output ") && !mask.is_empty() {
            out[*index] = mask.clone();
        }
    }
    out
}

fn node(src: &Source, e: &Object, id: String, pins: Vec<Pin>) -> Node {
    let int = |name: &str| e.prop(name).and_then(|v| v.as_i64());
    let comment = short(e) == "Comment";
    let (title, subtitle) = title(src, e);
    // These values are on the pins.
    let mut constants: HashSet<&str> = known_inputs(short(e)).iter().map(|(_, constant, _)| *constant).collect();
    if own_value(src, e).is_some() {
        constants.extend(["R", "G", "Constant", "DefaultValue"]);
    }
    let skip = |p: &&Property| !NOISE.contains(&p.name.as_str()) && !constants.contains(p.name.as_str()) && !holds_inputs(&p.value);
    let settings: Vec<Property> = e.properties.iter().filter(skip).cloned().collect();
    Node {
        id,
        name: src.name(e.index),
        // The viewer draws the boxes of every kind of graph in the same way.
        class: if comment { "EdGraphNode_Comment".into() } else { e.class.clone() },
        class_path: src.asset.package.ref_string(src.asset.package.exports[e.index as usize - 1].class_index),
        title,
        subtitle,
        x: int("MaterialExpressionEditorX").unwrap_or(0),
        y: int("MaterialExpressionEditorY").unwrap_or(0),
        width: int("SizeX").filter(|_| comment),
        height: int("SizeY").filter(|_| comment),
        comment: src.text(e.prop(if comment { "Text" } else { "Desc" })),
        enabled_state: String::new(),
        pins: if comment { vec![] } else { pins },
        properties: src.flat(&settings, |_| false),
    }
}

fn holds_inputs(v: &Value) -> bool {
    let input = |v: &Value| as_input(v).is_some() || v.as_struct().is_some_and(|s| s.fields.iter().any(|f| as_input(&f.value).is_some()));
    input(v) || v.as_array().is_some_and(|a| a.iter().any(input))
}

fn result(src: &Source, main: &Object, pins: Vec<Pin>) -> Node {
    let int = |name: &str| main.prop(name).and_then(|v| v.as_i64()).unwrap_or(0);
    Node {
        id: "material".into(),
        name: src.name(main.index),
        class: "Material".into(),
        class_path: src.asset.package.ref_string(src.asset.package.exports[main.index as usize - 1].class_index),
        title: src.name(main.index),
        subtitle: "Material".into(),
        x: int("EditorX"),
        y: int("EditorY"),
        width: None,
        height: None,
        comment: String::new(),
        enabled_state: String::new(),
        pins,
        properties: vec![],
    }
}

/// Title, and the second line. Close to the editor, which writes values in titles.
fn title(src: &Source, e: &Object) -> (String, String) {
    let class = short(e);
    let text = |name: &str| src.text(e.prop(name));
    let object = |name: &str| e.prop(name).and_then(|v| v.as_object()).filter(|i| *i != 0).map(|i| src.name(i)).unwrap_or_default();
    let kind = names::readable(class);
    let or_kind = |name: String| if name.is_empty() { (kind.clone(), String::new()) } else { (name, kind.clone()) };
    let on = |name: &str| e.prop(name).and_then(|v| v.as_bool()) == Some(true);
    match class {
        "Comment" => (text("Text"), String::new()),
        "ComponentMask" => {
            let channels: Vec<&str> = ["R", "G", "B", "A"].into_iter().filter(|c| on(c)).collect();
            (format!("Mask ({})", channels.join(" ")), String::new())
        }
        "TextureCoordinate" => (format!("TexCoord[{}]", e.prop("CoordinateIndex").and_then(|v| v.as_i64()).unwrap_or(0)), String::new()),
        "MaterialFunctionCall" | "MaterialLayerFunctionCall" => or_kind(object("MaterialFunction")),
        "FunctionInput" => (format!("Input {}", text("InputName")), text("InputType").rsplit("FunctionInput_").next().map(names::readable).unwrap_or_default()),
        "FunctionOutput" => (format!("Output {}", text("OutputName")), String::new()),
        "Custom" => or_kind(text("Description")),
        "NamedRerouteDeclaration" => or_kind(text("Name")),
        "NamedRerouteUsage" => or_kind(src.target_of(e, "Declaration").map(|d| src.text(d.prop("Name"))).unwrap_or_default()),
        "Composite" => or_kind(text("SubgraphName")),
        "CollectionParameter" => or_kind(text("ParameterName")),
        "TextureSample" | "TextureObject" => match object("Texture") {
            name if name.is_empty() => (kind, String::new()),
            name => (kind, name),
        },
        _ => or_kind(text("ParameterName")),
    }
}

// --- Tables --------------------------------------------------------------------------------------------------------

pub fn tables(src: &Source, main: &Object) -> Vec<Table> {
    let all = properties(src, main);
    let mut out = vec![];
    if is_instance(&main.class) {
        out.push(parameters(src, &all));
    }
    let skip = |p: &&&Property| !MATERIAL_NOISE.contains(&p.name.as_str()) && !holds_inputs(&p.value) && !PARAMETERS.iter().any(|(name, ..)| *name == p.name);
    let own: Vec<Property> = all.iter().filter(skip).map(|p| (*p).clone()).collect();
    let mut settings = src.flat(&own, |_| false);
    settings.extend(all.iter().filter(|p| p.name == "BasePropertyOverrides").filter_map(|p| p.value.as_struct()).flat_map(|s| overrides(src, s)));
    if !settings.is_empty() {
        out.push(table::settings(settings));
    }
    out
}

/// The settings of the parent that an instance replaces. The others are in the file too, without effect.
fn overrides(src: &Source, s: &StructValue) -> Vec<Entry> {
    let replaced = |name: &str| s.get(&format!("bOverride_{name}")).and_then(|v| v.as_bool()) == Some(true);
    s.fields.iter().filter(|f| replaced(&f.name)).map(|f| Entry { name: f.name.clone(), value: src.value(&f.value) }).collect()
}

fn parameters(src: &Source, all: &[&Property]) -> Table {
    let mut rows: Vec<(String, Vec<String>)> = vec![];
    let mut add = |s: &StructValue, kind: &str, value: String| {
        let Some(info) = s.get("ParameterInfo").and_then(|v| v.as_struct()) else { return };
        let mut name = src.text(info.get("Name"));
        // Materials made of layers have the same parameter in several of them.
        let place = src.text(info.get("Association")).rsplit("::").next().unwrap_or_default().to_string();
        if !place.is_empty() && place != "GlobalParameter" {
            name = format!("{name} ({} {})", names::readable(&place), src.text(info.get("Index")));
        }
        rows.push((format!("{kind} {name}"), vec![name, kind.to_string(), value]));
    };
    let list = |v: Option<&'_ Value>| -> Vec<StructValue> { v.and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|x| x.as_struct().cloned()).collect() };
    for p in all {
        if let Some((_, kind, field)) = PARAMETERS.iter().find(|(name, ..)| *name == p.name) {
            for s in list(Some(&p.value)) {
                add(&s, kind, s.get(field).map(|v| src.value(v)).unwrap_or_default());
            }
        }
        // 5.0 has these in the instance, later versions in the object with what the editor uses.
        let fixed = if matches!(p.name.as_str(), "StaticParameters" | "StaticParametersRuntime") { p.value.as_struct() } else { None };
        let Some(fixed) = fixed else { continue };
        let replaced = |s: &StructValue| s.get("bOverride").and_then(|v| v.as_bool()) == Some(true);
        for s in list(fixed.get("StaticSwitchParameters")).iter().filter(|s| replaced(s)) {
            add(s, "Static Switch", src.text(s.get("Value")));
        }
        for s in list(fixed.get("StaticComponentMaskParameters")).iter().filter(|s| replaced(s)) {
            let on = |c: &&str| s.get(c).and_then(|v| v.as_bool()) == Some(true);
            add(s, "Static Mask", ["R", "G", "B", "A"].into_iter().filter(on).collect::<Vec<_>>().join(" "));
        }
    }
    // A switch can be in both places.
    let mut seen = HashSet::new();
    rows.retain(|r| seen.insert(r.clone()));
    Table { title: "Parameters".into(), columns: ["Name", "Type", "Value"].map(String::from).into(), rows: table::unique(rows.into_iter()) }
}
