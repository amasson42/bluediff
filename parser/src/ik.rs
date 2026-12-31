//! IK rigs and IK retargeters: goals, solvers, chains, and the steps of a retargeter.
//! Up to Unreal Engine 5.5 the parts are objects, later they are structures of any type.

use rust_uasset::object::Object;
use rust_uasset::property::{Property, Value, clean_field_name};

use crate::convert::Source;
use crate::model::{Entry, Table, Widget};
use crate::{names, table};

/// Copied from the mesh, or how the editor shows it.
const NOISE: &[&str] = &["Skeleton", "CurrentTransform", "PreviewGoals", "ThumbnailInfo", "AssetImportData", "Controller", "Name", "ParentOpName"];
/// The parts that have a view of their own.
const PARTS: &[&str] = &["Goals", "Solvers", "SolverStack", "RetargetDefinition", "ChainSettings", "RetargetOps", "SourceRetargetPoses", "TargetRetargetPoses", "Profiles"];
/// What names an item of a list, the best first.
const KEYS: &[&str] = &["TargetChainName", "TargetChain", "ChainName", "GoalName", "Goal", "BoneName", "Bone", "BoneToExclude"];

pub fn is_ik(o: &Object) -> bool {
    matches!(o.class.as_str(), "IKRigDefinition" | "IKRetargeter")
}

pub fn title(o: &Object) -> &'static str {
    if o.class == "IKRetargeter" { "Retargeting" } else { "Rig" }
}

/// The type and the settings of an object or of a structure.
fn parts<'a>(src: &Source<'a>, v: &'a Value) -> Option<(&'a str, &'a [Property])> {
    match v {
        Value::Object(i) => src.object(*i).map(|o| (o.class.as_str(), o.properties.as_slice())),
        Value::Struct(s) if s.type_name == "InstancedStruct" => s.get("Value").and_then(|v| v.as_struct()).map(|s| (s.type_name.as_str(), s.fields.as_slice())),
        Value::Struct(s) if !s.native => Some((s.type_name.as_str(), s.fields.as_slice())),
        _ => None,
    }
}

fn find<'a>(fields: &'a [Property], name: &str) -> Option<&'a Value> {
    fields.iter().find(|p| clean_field_name(&p.name) == name).map(|p| &p.value)
}

fn list<'a>(v: Option<&'a Value>) -> &'a [Value] {
    v.and_then(|v| v.as_array()).unwrap_or(&[])
}

/// The field that names this item, and the name.
fn key(src: &Source, fields: &[Property]) -> Option<(&'static str, String)> {
    KEYS.iter().find_map(|k| find(fields, k).map(|v| (*k, table::cell(src, v).trim_start_matches("BoneName: ").to_string())).filter(|(_, name)| !matches!(name.as_str(), "" | "None")))
}

/// "RetargetFKChainSettings" → "FK Chain"
fn kind(class: &str) -> String {
    let name = names::readable(class.trim_start_matches("IKRig_").trim_start_matches("IKRetarget").trim_start_matches("IKRig"));
    name.trim_start_matches("Retarget ").trim_end_matches(" Settings").trim_end_matches(" Op").into()
}

struct Tree<'s, 'a> {
    src: &'s Source<'a>,
    out: Vec<Widget>,
}

impl<'a> Tree<'_, 'a> {
    /// Adds a part, and under it the items of its lists that have a name.
    fn add(&mut self, id: String, name: String, class: String, parent: String, fields: &'a [Property], skip: &[&str]) {
        let at = self.out.len();
        self.out.push(Widget { id: id.clone(), name, class, parent, place: String::new(), slot: vec![], properties: vec![] });
        let mut own = vec![];
        self.read("", fields, &id, skip, &mut own);
        for e in &mut own {
            e.name = e.name.trim_start_matches("Settings.").trim_end_matches(".BoneName").into();
        }
        own.retain(|e| !matches!(e.value.as_str(), "None" | "[]"));
        self.out[at].properties = own;
    }

    fn read(&mut self, prefix: &str, fields: &'a [Property], id: &str, skip: &[&str], own: &mut Vec<Entry>) {
        for p in fields.iter().filter(|p| !NOISE.contains(&p.name.as_str()) && !skip.contains(&clean_field_name(&p.name).as_str())) {
            let name = format!("{prefix}{}", clean_field_name(&p.display_name()));
            let items: Vec<_> = list(Some(&p.value)).iter().map(|v| parts(self.src, v).and_then(|(class, f)| key(self.src, f).map(|k| (class, f, k)))).collect();
            if !items.is_empty() && items.iter().all(|i| i.is_some()) {
                for (class, f, (field, key)) in items.into_iter().flatten() {
                    // The name of a chain and the one that it copies: one line says it.
                    if let ([a, b], true) = (f, class.ends_with("Pair")) {
                        let value = if clean_field_name(&a.name) == field { b } else { a };
                        own.push(Entry { name: format!("{name}.{key}"), value: table::cell(self.src, &value.value) });
                        continue;
                    }
                    let mut child = format!("{id}/{name}/{key}");
                    while self.out.iter().any(|w| w.id == child) {
                        child.push('+');
                    }
                    self.add(child, key, kind(class), id.into(), f, &[field]);
                }
            } else if let Some((_, inner)) = p.value.as_struct().filter(|s| !s.native && !s.fields.is_empty()).and_then(|_| parts(self.src, &p.value)) {
                self.read(&format!("{}.", name), inner, id, &[], own);
            } else {
                self.src.flatten(name, &p.value, own);
            }
        }
    }
}

pub fn tree(src: &Source, o: &Object) -> Vec<Widget> {
    let mut t = Tree { src, out: vec![] };
    let o = src.object(o.index).unwrap();
    for (i, v) in list(o.prop("SolverStack").or(o.prop("Solvers"))).iter().enumerate() {
        if let Some((class, fields)) = parts(src, v) {
            t.add(format!("solver {}", i + 1), kind(class), format!("Solver {}", i + 1), String::new(), fields, &[]);
        }
    }
    for (label, items) in [
        ("Goal", list(o.prop("Goals"))),
        ("Chain", list(o.prop("RetargetDefinition").and_then(|d| d.as_struct()).and_then(|d| d.get("BoneChains")))),
        ("Chain", list(o.prop("ChainSettings"))),
    ] {
        for (_, fields) in items.iter().filter_map(|v| parts(src, v)) {
            let Some((field, name)) = key(src, fields) else { continue };
            t.add(format!("{label} {name}"), name, label.into(), String::new(), fields, &[field]);
        }
    }
    let steps: Vec<_> = list(o.prop("RetargetOps")).iter().filter_map(|v| parts(src, v)).collect();
    let name = |fields: &[Property], field: &str| src.text(find(fields, field));
    for (i, (class, fields)) in steps.iter().enumerate() {
        let mut title = name(fields, "Name");
        if title.is_empty() {
            title = kind(class);
        }
        let above = name(fields, "ParentOpName");
        let parent = if above != title && steps.iter().any(|(_, f)| name(f, "Name") == above) { format!("step {above}") } else { String::new() };
        let id = format!("step {title}");
        let id = if t.out.iter().any(|w| w.id == id) { format!("{id} {}", i + 1) } else { id };
        t.add(id, title, kind(class), parent, fields, &[]);
    }
    t.out
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let mut settings = src.flat_with_inner(o, |n| NOISE.contains(&n) || PARTS.contains(&n));
    for (name, from, field) in [("RetargetRoot", "RetargetDefinition", "RootBone"), ("ExcludedBones", "Skeleton", "ExcludedBones")] {
        let value = o.prop(from).and_then(|d| d.as_struct()).and_then(|d| d.get(field));
        let value = match value {
            Some(Value::Array(a)) => a.iter().map(|v| src.value(v)).collect::<Vec<_>>().join("\n"),
            other => src.text(other),
        };
        if !value.is_empty() {
            settings.push(Entry { name: name.into(), value });
        }
    }
    let mut poses = vec![];
    for (side, list) in [("Source", "SourceRetargetPoses"), ("Target", "TargetRetargetPoses")] {
        let Some(Value::Map(all)) = o.prop(list) else { continue };
        for (pose, v) in all {
            let (pose, Some(v)) = (src.value(pose), v.as_struct()) else { continue };
            let mut row = |what: String, value: String| poses.push((format!("{side} {pose} {what}"), vec![pose.clone(), side.into(), what, value]));
            row("Root offset".into(), src.text(v.get("RootTranslationOffset")));
            if let Some(Value::Map(bones)) = v.get("BoneRotationOffsets") {
                let mut bones: Vec<_> = bones.iter().map(|(b, r)| (src.value(b), src.value(r))).collect();
                bones.sort();
                bones.into_iter().for_each(|(bone, rotation)| row(bone, rotation));
            }
        }
    }
    let poses = Table { title: "Poses".into(), columns: ["Pose", "Skeleton", "Bone", "Offset"].map(String::from).into(), rows: table::unique(poses.into_iter()) };
    let mut all = vec![table::settings(settings), poses];
    all.retain(|t| !t.rows.is_empty());
    all
}
