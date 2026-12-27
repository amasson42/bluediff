//! Reads an Unreal Engine Blueprint from memory and returns the model that Bluediff compares and draws.

mod convert;
pub mod model;
mod names;
#[cfg(target_arch = "wasm32")]
mod wasm;

use model::Model;
use rust_uasset::Asset;
use rust_uasset::errors::ParseError;
use serde::Serialize;

/// Why a file has no graph to show. `code` is stable; `message` is for people.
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
    let int = |at: usize| data.get(at..at + 4).map(|b| i32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    int(4).is_some_and(|legacy| legacy <= -8) && int(16).is_some_and(|ue5| ue5 > rust_uasset::versions::ue5::LATEST)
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
