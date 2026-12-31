//! Reads an Unreal Engine asset from memory and returns the model that Bluediff compares and draws.

mod actor;
mod anim;
mod blueprint;
mod convert;
mod data;
mod editor_graph;
mod ik;
mod image;
mod material;
mod metasound;
pub mod model;
mod names;
mod niagara;
mod other;
mod pcg;
mod physics;
mod rig;
mod sequence;
mod state_tree;
mod table;
#[cfg(target_arch = "wasm32")]
mod wasm;
mod widget;
mod world;

use model::Model;
use rust_uasset::Asset;
use rust_uasset::errors::ParseError;
use serde::Serialize;

/// Why a file has nothing to show. `code` is stable; `message` is for people.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReadError {
    pub code: &'static str,
    pub message: String,
}

impl ReadError {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

pub fn read(data: Vec<u8>) -> Result<Model, ReadError> {
    if data.starts_with(b"version https://git-lfs.github.com/spec/") {
        return Err(ReadError::new("lfs_pointer", "This is a Git LFS pointer, not the file itself."));
    }
    if is_unversioned(&data) {
        return Err(ReadError::new("cooked", convert::COOKED));
    }
    let too_new = is_too_new(&data);
    let asset = Asset::from_bytes(data).map_err(|e| match e {
        ParseError::InvalidTag => ReadError::new("not_an_asset", "This is not an Unreal Engine asset."),
        ParseError::UnsupportedLegacyVersion(_) | ParseError::Unsupported(_) => ReadError::new("unsupported_version", e.to_string()),
        _ if too_new => ReadError::new("unsupported_version", "This file was saved by an Unreal Engine version newer than Bluediff supports."),
        _ => ReadError::new("damaged", e.to_string()),
    })?;
    convert::model(&asset)
}

/// Looks at the UE5 file version, which has the same place in every UE5 file. Newer files often still read well,
/// so this only explains a failure.
fn is_too_new(data: &[u8]) -> bool {
    int(data, 4).is_some_and(|legacy| legacy <= -8) && int(data, 16).is_some_and(|ue5| ue5 > rust_uasset::versions::ue5::LATEST)
}

/// Packaged files usually have no version at all, so they cannot be read far enough to see that they are packaged.
fn is_unversioned(data: &[u8]) -> bool {
    data.starts_with(&[0xC1, 0x83, 0x2A, 0x9E]) && int(data, 4).is_some_and(|legacy| (-9..=-7).contains(&legacy)) && int(data, 12) == Some(0) && (int(data, 4) == Some(-7) || int(data, 16) == Some(0))
}

fn int(data: &[u8], at: usize) -> Option<i32> {
    data.get(at..at + 4).map(|b| i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// JSON for the page: `{"ok": model}` or `{"error": {"code", "message"}}`.
pub fn read_json(data: Vec<u8>) -> String {
    #[derive(Serialize)]
    #[serde(rename_all = "lowercase")]
    enum Reply {
        Ok(Box<Model>),
        Error(ReadError),
    }
    let reply = match read(data) {
        Ok(m) => Reply::Ok(Box::new(m)),
        Err(e) => Reply::Error(e),
    };
    serde_json::to_string(&reply).expect("the model only holds plain data")
}
