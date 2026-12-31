//! Every kind of asset that has no view of its own: meshes, skeletons, sounds, animation sequences, physics assets and
//! the classes of plugins. Its settings, what the Content Browser says about it, and its preview.

use rust_uasset::object::Object;
use rust_uasset::errors::Result;

use crate::convert::Source;
use crate::model::{Entry, Table, Widget};
use crate::{anim, data, image, names, table};

/// What the engine computes, what has a table of its own, and links to data that is only for the engine.
const NOISE: &[&str] = &[
    "AssetImportData", "ThumbnailInfo", "NativeClass", "StateId", "LightingGuid", "RawDataGuid", "Notifies", "AnimNotifyTracks", "AuthoredSyncMarkers", "DataModel", "DataModelInterface", "MeshEditorDataObject", "StaticMeshDescriptionBulkData",
    "HiResMeshDescriptionBulkData", "BoneTree", "VirtualBoneGuid", "Guid", "SkeletonGuid", "NumberOfSampledKeys", "NumberOfKeys", "NumFrames", "SequenceLength", "SoundCueGraph", "AllNodes", "FirstNode", "BodySetupGuid", "ExtendedBounds",
    "PositiveBoundsExtension", "NegativeBoundsExtension", "MaterialRemapIndexArray", "SectionInfoMap", "OriginalSectionInfoMap", "CompressedDataGuid", "RawCurveData", "SamplingInfo", "PreviewAttachedAssetContainer", "EditorCameraPosition", "UVChannelData", "LightmapUVDensity", "ImportVersion",
];
/// The Content Browser has these from the settings, or they change each time that the asset is built.
const TAG_NOISE: &[&str] = &[
    "AssetImportData", "DistanceFieldSize", "EstTotalCompressedSize", "EstNaniteCompressedSize", "Compressed Size (KB)", "Compression Ratio", "TotalSamples", "ImportFileFramerate", "ImportResampleFramerate", "PlatformTargetFrameRate",
    "TargetFrameRate", "NumberOfSampledKeys", "Source Frame Rate", "HasParentAsset", "AssetBundleData", "PrimaryAssetType", "PrimaryAssetName", "bHasVirtualizedDerivedData", "HasHiResMesh", "PhysicsSize",
];

/// The asset of a file, when it is of a class that nothing else shows. Levels are not only one asset.
pub fn is_other(src: &Source, o: &Object) -> bool {
    src.asset.package.exports[o.index as usize - 1].is_asset && !matches!(o.class.as_str(), "ObjectRedirector" | "MetaData" | "World" | "MapBuildDataRegistry") && !o.class.ends_with("GeneratedClass")
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let mut settings = vec![Entry { name: "Class".into(), value: names::class(&o.class).into() }];
    settings.extend(image::source_file(src, o));
    settings.extend(src.flat_with_inner(o, |n| NOISE.contains(&n)));
    settings.retain(|e| !e.name.split('.').any(|part| NOISE.contains(&part.split('[').next().unwrap_or_default())));
    let mut all = vec![table::settings(settings.clone())];
    if o.class.starts_with("Anim") {
        all.extend(anim::parts(src, o));
    }

    let pkg = &src.asset.package;
    let own = pkg.asset_registry.iter().find(|a| a.object_path.rsplit(['.', '/']).next() == Some(&src.name(o.index)));
    let known = |name: &str| settings.iter().any(|e| e.name.split(['.', '[']).next() == Some(name));
    let details = own.map(|a| a.tags.as_slice()).unwrap_or_default().iter().filter(|(name, value)| !TAG_NOISE.contains(&name.as_str()) && !known(name) && !matches!(value.as_str(), "" | "None" | ";" | "[]" | "()"));
    let details = details.map(|(name, value)| Entry { name: name.clone(), value: value.trim_matches(';').replace(';', "\n") }).collect();
    all.push(Table { title: "Details".into(), ..table::settings(details) });
    all.retain(|t| !t.rows.is_empty());
    all
}

/// Says what is not compared.
pub fn note(src: &Source, o: &Object) -> Option<String> {
    if data::is_data(src, o) {
        return None;
    }
    let what = match o.class.as_str() {
        "StaticMesh" | "SkeletalMesh" => "The shape of the mesh is not compared",
        "AnimSequence" => "The movement of the bones is not compared",
        "SoundWave" => "The sound itself is not compared",
        "Skeleton" | "SoundCue" => return None,
        _ => return src.unread(),
    };
    Some(format!("{what}: only its settings and what the Content Browser says about it."))
}

/// The bones of a skeleton, that are saved after its settings.
pub fn bones(src: &Source, o: &Object) -> Vec<Widget> {
    if o.class == "Skeleton" { read_bones(src, o).unwrap_or_default() } else { vec![] }
}

fn read_bones(src: &Source, o: &Object) -> Result<Vec<Widget>> {
    let pkg = &src.asset.package;
    let export = &pkg.exports[o.index as usize - 1];
    let mut r = pkg.reader();
    r.seek((export.serial_offset + export.serial_size) as usize - o.undecoded)?;
    let mut found: Vec<(String, i32)> = vec![];
    for _ in 0..r.count(12)? {
        let name = pkg.read_fname(&mut r)?;
        found.push((name, r.i32()?));
        r.fstring()?; // the name in the file that was imported
    }
    let mut out = vec![];
    let modes = o.prop("BoneTree").and_then(|v| v.as_array()).unwrap_or(&[]);
    let numbers = r.count(40)?;
    for (i, (name, parent)) in found.iter().enumerate().take(numbers) {
        let mut n = [0.0; 10];
        for x in &mut n {
            *x = if pkg.lwc() { r.f64()? } else { r.f32()? as f64 };
        }
        // A rotation and its opposite numbers are the same rotation.
        if n[3] < 0.0 {
            n[..4].iter_mut().for_each(|x| *x = -*x);
        }
        let mode = modes.get(i).and_then(|m| m.as_struct()).map(|m| src.text(m.get("TranslationRetargetingMode"))).unwrap_or_default();
        let list = |n: &[f64]| n.iter().map(|x| crate::widget::number(*x)).collect::<Vec<_>>().join(", ");
        let mut properties = vec![Entry { name: "Location".into(), value: list(&n[4..7]) }, Entry { name: "Rotation".into(), value: list(&n[..4]) }];
        let scale = list(&n[7..]);
        if scale != "1, 1, 1" {
            properties.push(Entry { name: "Scale".into(), value: scale });
        }
        if !mode.is_empty() {
            properties.push(Entry { name: "Translation retargeting".into(), value: mode });
        }
        let parent = usize::try_from(*parent).ok().and_then(|p| found.get(p)).map(|p| p.0.clone()).unwrap_or_default();
        out.push(Widget { id: name.clone(), name: name.clone(), class: "Bone".into(), parent, place: String::new(), slot: vec![], properties });
    }
    Ok(out)
}
