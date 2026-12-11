use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;

pub type Row = Map<String, Value>;
pub type CompactRow = Vec<Value>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DatasetSide {
    Primary,
    Secondary,
}

impl DatasetSide {
    pub fn as_str(&self) -> &'static str {
        match self {
            DatasetSide::Primary => "primary",
            DatasetSide::Secondary => "secondary",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SearchOperator {
    Contains,
    Equals,
    StartsWith,
    EndsWith,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchCriterion {
    pub value: String,
    pub operator: SearchOperator,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayTemplate {
    pub name: String,
    pub columns: Vec<String>,
    #[serde(default)]
    pub column_types: HashMap<String, String>,
    #[serde(default)]
    pub column_colors: HashMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatasetMeta {
    pub file_name: Option<String>,
    pub file_list: Vec<String>,
    pub headers: Vec<String>,
    pub row_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppendSummary {
    pub added: usize,
    pub updated: usize,
    pub duplicates: usize,
    pub total_rows: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub meta: DatasetMeta,
    pub headers_mismatch: bool,
    pub expected_headers: Vec<String>,
    pub incoming_headers: Vec<String>,
    pub append_summary: Option<AppendSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialStatePayload {
    pub primary: DatasetMeta,
    pub secondary: DatasetMeta,
    pub primary_templates: Vec<DisplayTemplate>,
    pub secondary_templates: Vec<DisplayTemplate>,
    pub settings: HashMap<String, Value>,
    pub db_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificConvertResult {
    pub converted_cells: usize,
    pub updated_rows: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupDataset {
    pub meta: DatasetMeta,
    pub rows: Vec<Row>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPayload {
    pub version: u32,
    pub exported_at: String,
    pub primary: Option<BackupDataset>,
    pub secondary: Option<BackupDataset>,
    pub primary_templates: Vec<DisplayTemplate>,
    pub secondary_templates: Vec<DisplayTemplate>,
    pub settings: HashMap<String, Value>,
}
