//! Physics assets: the shapes that stand for the bones of a mesh, and the constraints between them.

use std::collections::{HashMap, HashSet};

use rust_uasset::errors::Result;
use rust_uasset::object::Object;

use crate::convert::{Source, objects};
use crate::model::{Entry, Table, Widget};
use crate::table;

/// What the engine computes from the shapes.
const NOISE: &[&str] = &["BodySetupGuid", "BoneName", "VertexData", "IndexData", "ThumbnailInfo", "BoundsBodies", "SkeletalBodySetups", "ConstraintSetup", "AssetImportData"];
const SHAPES: &[(&str, &str)] = &[("SphereElems", "Sphere"), ("BoxElems", "Box"), ("SphylElems", "Capsule"), ("ConvexElems", "Convex"), ("TaperedCapsuleElems", "Tapered capsule"), ("LevelSetElems", "Level set"), ("SkinnedLevelSetElems", "Skinned level set")];

pub fn is_physics(o: &Object) -> bool {
    o.class == "PhysicsAsset"
}

/// Each body is under the one that a constraint ties it to, like in the editor.
pub fn tree(src: &Source, o: &Object) -> Vec<Widget> {
    let bodies: Vec<&Object> = objects(o.prop("SkeletalBodySetups")).into_iter().filter_map(|i| src.object(i)).collect();
    let bone = |b: &Object| src.text(b.prop("BoneName"));
    let known: HashSet<String> = bodies.iter().map(|b| bone(b)).collect();
    let constraints: Vec<(String, String, &Object)> = objects(o.prop("ConstraintSetup"))
        .into_iter()
        .filter_map(|i| {
            let c = src.object(i)?;
            let instance = c.prop("DefaultInstance")?.as_struct()?;
            Some((src.text(instance.get("ConstraintBone1")), src.text(instance.get("ConstraintBone2")), c))
        })
        .collect();
    let mut above: HashMap<&str, &str> = HashMap::new();
    for (child, parent, _) in &constraints {
        // Constraints can make a loop, a tree cannot.
        let mut up = Some(parent.as_str());
        while let Some(x) = up.filter(|x| x != child) {
            up = above.get(x).copied();
        }
        if up.is_none() && known.contains(parent) && !above.contains_key(child.as_str()) {
            above.insert(child, parent);
        }
    }
    let apart = no_collision(src, o).unwrap_or_default();

    let mut out = vec![];
    let mut seen = HashSet::new();
    for (i, body) in bodies.iter().enumerate() {
        let name = bone(body);
        if !seen.insert(name.clone()) {
            continue;
        }
        let mut properties = shapes(src, body);
        properties.extend(src.flat(&body.properties, |n| n == "AggGeom" || NOISE.contains(&n)));
        let mut free: Vec<String> = apart.iter().filter_map(|(a, b)| if *a == i { Some(b) } else if *b == i { Some(a) } else { None }).filter_map(|x| bodies.get(*x)).map(|b| bone(b)).collect();
        free.sort();
        if !free.is_empty() {
            properties.push(Entry { name: "Does not collide with".into(), value: free.join("\n") });
        }
        let parent = above.get(name.as_str()).copied().unwrap_or_default().to_string();
        out.push(Widget { id: name.clone(), name: name.clone(), class: "Body".into(), parent, place: String::new(), slot: vec![], properties });
        for (_, to, c) in constraints.iter().filter(|(child, ..)| *child == name) {
            let id = format!("{name} to {to}");
            if seen.insert(id.clone()) {
                let mut properties = src.flat(&c.properties, |n| NOISE.contains(&n));
                properties.iter_mut().for_each(|e| e.name = e.name.trim_start_matches("DefaultInstance.").into());
                properties.retain(|e| !matches!(e.name.as_str(), "JointName" | "ConstraintBone1" | "ConstraintBone2"));
                out.push(Widget { id: id.clone(), name: id, class: "Constraint".into(), parent: name.clone(), place: String::new(), slot: vec![], properties });
            }
        }
    }
    out
}

/// "Box 1.Center": the number starts at 1 for each kind of shape.
fn shapes(src: &Source, body: &Object) -> Vec<Entry> {
    let mut out = vec![];
    let geometry = body.prop("AggGeom").and_then(|g| g.as_struct());
    for (list, name) in SHAPES {
        for (i, shape) in geometry.and_then(|g| g.get(list)).and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|s| s.as_struct()).enumerate() {
            let label = format!("{name} {}", i + 1);
            if let Some(points) = shape.get("VertexData").and_then(|v| v.as_array()) {
                out.push(Entry { name: format!("{label}.Points"), value: points.len().to_string() });
            }
            let mut entries = src.flat(&shape.fields, |n| NOISE.contains(&n));
            // Unreal writes these for every shape. Only another value says something.
            entries.retain(|e| !matches!((e.name.as_str(), e.value.as_str()), ("Name", "None") | ("RestOffset", "0.0") | ("bIsGenerated", _) | ("bContributeToMass", "true") | ("CollisionEnabled", "ECollisionEnabled::QueryAndPhysics")));
            out.extend(entries.into_iter().map(|e| Entry { name: format!("{label}.{}", e.name), value: e.value }));
        }
    }
    out
}

/// The pairs of bodies that go through each other, saved after the settings.
fn no_collision(src: &Source, o: &Object) -> Result<Vec<(usize, usize)>> {
    let export = &src.asset.package.exports[o.index as usize - 1];
    let mut r = src.asset.package.reader();
    r.seek((export.serial_offset + export.serial_size) as usize - o.undecoded)?;
    let mut out = vec![];
    for _ in 0..r.count(12)? {
        out.push((r.i32()? as usize, r.i32()? as usize));
        r.i32()?; // always false: the pair is in the list for that
    }
    Ok(out)
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let mut all = vec![table::settings(src.flat(&o.properties, |n| NOISE.contains(&n)))];
    all.retain(|t| !t.rows.is_empty());
    all
}

pub fn note(src: &Source, o: &Object) -> Option<String> {
    let convex = objects(o.prop("SkeletalBodySetups")).into_iter().filter_map(|i| src.object(i)).any(|b| shapes(src, b).iter().any(|e| e.name.ends_with(".Points")));
    convex.then(|| "Of a convex shape, only the size and the number of points are compared.".into())
}
