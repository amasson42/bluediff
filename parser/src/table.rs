//! Data tables, and what every kind of table shares.

use rust_uasset::object::{Extra, Object};
use rust_uasset::property::{Property, Value, clean_field_name};

use crate::convert::Source;
use crate::model::{Entry, Row, Table};

const NOISE: &[&str] = &["AssetImportData", "RowStructPathName", "ThumbnailInfo"];

pub fn rows(o: &Object) -> Option<&[(String, Vec<Property>)]> {
    o.extras.iter().find_map(|e| if let Extra::DataTable(rows) = e { Some(rows.as_slice()) } else { None })
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let rows = rows(o).unwrap_or_default();
    // A row has the columns that its structure had when the row was last saved: they are not always all the same.
    let mut fields: Vec<String> = vec![];
    for (_, row) in rows {
        for p in row {
            let name = p.display_name();
            if !fields.contains(&name) {
                fields.push(name);
            }
        }
    }
    let content = rows
        .iter()
        .map(|(name, row)| {
            let cells = fields.iter().map(|f| row.iter().find(|p| p.display_name() == *f).map(|p| cell(src, &p.value)).unwrap_or_default());
            Row { id: name.clone(), cells: std::iter::once(name.clone()).chain(cells).collect() }
        })
        .collect();
    let columns = std::iter::once("Row".into()).chain(fields.iter().map(|f| clean_field_name(f))).collect();
    vec![Table { title: "Rows".into(), columns, rows: content }, settings(src.flat(&o.properties, |n| NOISE.contains(&n)))]
}

/// A value on one line, or a structure with one line for each value in it.
pub fn cell(src: &Source, v: &Value) -> String {
    let mut entries = vec![];
    src.flatten(String::new(), v, &mut entries);
    match entries.as_slice() {
        // A gameplay tag is a structure around its name.
        [one] if matches!(one.name.as_str(), "" | ".TagName") => one.value.clone(),
        _ => entries.iter().map(|e| format!("{}: {}", e.name.trim_start_matches('.'), e.value)).collect::<Vec<_>>().join("\n"),
    }
}

pub fn settings(entries: Vec<Entry>) -> Table {
    Table { title: "Settings".into(), columns: vec!["Name".into(), "Value".into()], rows: unique(entries.into_iter().map(|e| (e.name.clone(), vec![e.name, e.value]))) }
}

/// Rows with an ID each. A second row with the same ID gets a number.
pub fn unique(rows: impl Iterator<Item = (String, Vec<String>)>) -> Vec<Row> {
    let mut seen = std::collections::HashMap::new();
    rows.map(|(id, cells)| {
        let count = seen.entry(id.clone()).or_insert(0);
        *count += 1;
        Row { id: if *count == 1 { id } else { format!("{id}#{count}") }, cells }
    })
    .collect()
}
