//! Pictures inside a file. Only their place is given to the page, which has the file: the browser decodes them.
//!
//! The picture that an artist imported is in the file, most often as a PNG. When it is compressed in a way that only
//! Unreal reads, the small preview of the Content Browser is used instead.

use rust_uasset::object::Object;
use rust_uasset::property::Value;
use rust_uasset::reader::Reader;

use crate::convert::Source;
use crate::model::{Entry, Image, Table};
use crate::table;

/// A picture above this size would make the page slow. The preview is shown instead.
const MAX_BYTES: usize = 32 << 20;

pub fn is_texture(o: &Object) -> bool {
    o.class.contains("Texture") && o.prop("Source").is_some_and(|v| v.as_struct().is_some())
}

/// What the engine computes, and what the picture shows by itself.
/// `Source.Id` stays: it can be the only sign of a change that is too small for the preview.
const NOISE: &[&str] = &["bGuidIsHash", "BlockDataOffsets", "LayerFormat", "LightingGuid", "ImportedSize", "OodleTextureSdkVersion", "AssetImportData", "ThumbnailInfo"];

pub fn tables(src: &Source, o: &Object, picture: Option<&Image>) -> Vec<Table> {
    let mut settings = vec![Entry { name: "Class".into(), value: o.class.clone() }];
    // So that a new picture is a change in the settings too, and two new ones a conflict.
    settings.extend(picture.map(|p| Entry { name: "Picture".into(), value: format!("{} × {}, {}", p.width, p.height, &p.id[..8]) }));
    settings.extend(source_file(src, o));
    settings.extend(src.flat(&o.properties, |n| NOISE.contains(&n)));
    settings.retain(|e| !NOISE.iter().any(|n| e.name.strip_prefix("Source.") == Some(n)));
    vec![table::settings(settings)]
}

/// The file that an asset was imported from.
pub fn source_file(src: &Source, o: &Object) -> Option<Entry> {
    let data = src.target_of(o, "AssetImportData")?.prop("SourceData")?;
    let files: Vec<String> = match data {
        Value::Str(json) => serde_json::from_str::<Vec<serde_json::Value>>(json).ok()?.iter().filter_map(|f| Some(f.get("RelativeFilename")?.as_str()?.to_string())).collect(),
        _ => return None,
    };
    (!files.is_empty()).then(|| Entry { name: "Imported from".into(), value: files.join("\n") })
}

/// The picture of an asset: its source, or its preview.
pub fn of(src: &Source, o: &Object) -> Option<Image> {
    source(src, o).or_else(|| preview(src, &src.name(o.index)))
}

/// Why the picture is not the one that the artist imported.
pub fn note(image: Option<&Image>) -> Option<String> {
    let shown = match image.map(|i| i.title.as_str()) {
        Some("Image") => return None,
        Some(_) => "the small preview of the editor is shown",
        None => "only its settings are shown",
    };
    Some(format!("Only Unreal can read the picture in this file, so {shown}."))
}

/// What the artist imported.
fn source(src: &Source, o: &Object) -> Option<Image> {
    let info = o.prop("Source")?.as_struct()?;
    let number = |name: &str| info.get(name).and_then(|v| v.as_i64()).unwrap_or(0);
    let (width, height) = (number("SizeX") as u32, number("SizeY") as u32);
    // Cube maps and volumes have several pictures one after the other.
    if number("NumSlices") > 1 {
        return None;
    }
    let data = &src.asset.package.data;
    let (start, size) = payload(src, o)?;
    if size > MAX_BYTES {
        return None;
    }
    let format = src.text(info.get("Format"));
    let kind = match kind(data.get(start..start + size)?) {
        Some(kind) => kind,
        None if format.ends_with("TSF_BGRA8") => "bgra8",
        None if format.ends_with("TSF_G8") => "g8",
        None => return None,
    };
    // Without compression, the smaller copies follow the picture.
    let size = match kind {
        "bgra8" => width as usize * height as usize * 4,
        "g8" => width as usize * height as usize,
        _ => size,
    };
    (width > 0 && height > 0 && start + size <= data.len()).then_some(Image { title: "Image".into(), id: fingerprint(data.get(start..start + size)?), kind: kind.into(), offset: start, size, width, height })
}

/// FNV-1a.
fn fingerprint(bytes: &[u8]) -> String {
    format!("{:016x}", bytes.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x100_0000_01b3)))
}

fn kind(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xFF, 0xD8, 0xFF, ..] => Some("image/jpeg"),
        _ => None,
    }
}

/// Where the data of an object is, when it is stored as it is. Each block of data (FCompressedBuffer) has a header of 64 bytes
/// with the hash of its content, and the object says which hash is its own. Method 0 is no compression: the others need Unreal.
fn payload(src: &Source, o: &Object) -> Option<(usize, usize)> {
    const MAGIC: [u8; 4] = [0xB7, 0x75, 0x63, 0x62];
    let pkg = &src.asset.package;
    let export = &pkg.exports[o.index as usize - 1];
    let end = (export.serial_offset + export.serial_size) as usize;
    let own = pkg.data.get(end.checked_sub(o.undecoded)?..end)?;
    let mut from = 0;
    while let Some(at) = pkg.data.get(from..)?.windows(4).position(|w| w == MAGIC).map(|i| from + i) {
        let header = pkg.data.get(at..at + 64)?;
        if own.windows(20).any(|w| w == &header[32..52]) {
            let size = usize::try_from(u64::from_be_bytes(header[16..24].try_into().ok()?)).ok()?;
            return (header[8] == 0 && at + 64 + size <= pkg.data.len()).then_some((at + 64, size));
        }
        from = at + 4;
    }
    None
}

/// The preview of the Content Browser.
pub fn preview(src: &Source, name: &str) -> Option<Image> {
    let pkg = &src.asset.package;
    let mut r = pkg.reader();
    r.seek(usize::try_from(pkg.summary.thumbnail_table_offset).ok().filter(|o| *o > 0)?).ok()?;
    let mut place = None;
    for _ in 0..r.count(12).ok()? {
        r.fstring().ok()?; // class
        let object = r.fstring().ok()?;
        let offset = r.i32().ok()?;
        if object.rsplit(['.', '/']).next() == Some(name) {
            place = usize::try_from(offset).ok();
        }
    }
    r.seek(place?).ok()?;
    let read = |r: &mut Reader| r.i32().ok();
    let (width, height, size) = (read(&mut r)?, read(&mut r)?, read(&mut r)?);
    let (start, size) = (r.pos(), usize::try_from(size).ok()?);
    let kind = kind(pkg.data.get(start..start.checked_add(size)?)?)?;
    // A negative height says that it is a JPEG.
    Some(Image { title: "Preview".into(), id: fingerprint(&pkg.data[start..start + size]), kind: kind.into(), offset: start, size, width: width.unsigned_abs(), height: height.unsigned_abs() })
}
