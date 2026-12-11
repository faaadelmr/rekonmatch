use crate::db::compact_row_to_map;
use crate::models::{
    AppendSummary, CompactRow, DatasetMeta, DatasetSide, Row, SearchCriterion, SearchOperator,
};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;

#[derive(Default)]
pub struct StoredDataset {
    pub meta: DatasetMeta,
    pub loaded: bool,
    pub rows: Vec<CompactRow>,
    pub col_index: HashMap<String, usize>,
    pub lower_cols: HashMap<usize, Vec<String>>,
    pub equals_indexes: HashMap<usize, HashMap<String, Vec<usize>>>,
}

impl StoredDataset {
    pub fn from_meta_unloaded(meta: DatasetMeta) -> Self {
        let col_index = build_col_index(&meta.headers);
        let loaded = meta.row_count == 0;
        Self {
            meta,
            loaded,
            rows: Vec::new(),
            col_index,
            lower_cols: HashMap::new(),
            equals_indexes: HashMap::new(),
        }
    }

    pub fn from_compact(meta: DatasetMeta, rows: Vec<CompactRow>) -> Self {
        let col_index = build_col_index(&meta.headers);
        Self {
            meta,
            loaded: true,
            rows,
            col_index,
            lower_cols: HashMap::new(),
            equals_indexes: HashMap::new(),
        }
    }

    pub fn invalidate_indexes(&mut self) {
        self.lower_cols.clear();
        self.equals_indexes.clear();
        self.col_index = build_col_index(&self.meta.headers);
    }

    pub fn clear(&mut self) {
        self.meta = DatasetMeta::default();
        self.loaded = true;
        self.rows.clear();
        self.col_index.clear();
        self.lower_cols.clear();
        self.equals_indexes.clear();
    }

    fn ensure_lower_col(&mut self, col_idx: usize) {
        if self.lower_cols.contains_key(&col_idx) {
            return;
        }
        let mut col_vals = Vec::with_capacity(self.rows.len());
        for row in &self.rows {
            let s = row
                .get(col_idx)
                .map(value_to_lower_string)
                .unwrap_or_default();
            col_vals.push(s);
        }
        self.lower_cols.insert(col_idx, col_vals);
    }

    fn ensure_equals_index(&mut self, col_idx: usize) {
        if self.equals_indexes.contains_key(&col_idx) {
            return;
        }
        self.ensure_lower_col(col_idx);
        let mut map: HashMap<String, Vec<usize>> = HashMap::new();
        if let Some(lower_col) = self.lower_cols.get(&col_idx) {
            for (row_idx, val) in lower_col.iter().enumerate() {
                map.entry(val.clone()).or_default().push(row_idx);
            }
        }
        self.equals_indexes.insert(col_idx, map);
    }
}

fn build_col_index(headers: &[String]) -> HashMap<String, usize> {
    headers
        .iter()
        .enumerate()
        .map(|(i, h)| (h.clone(), i))
        .collect()
}

#[derive(Default)]
pub struct MatcherState {
    pub primary: Mutex<StoredDataset>,
    pub secondary: Mutex<StoredDataset>,
    pub pending_upload: Mutex<Option<PendingUpload>>,
}

pub struct PendingUpload {
    pub side: DatasetSide,
    pub file_name: String,
    pub headers: Vec<String>,
    pub rows: Vec<CompactRow>,
}

pub fn value_to_lower_string(val: &Value) -> String {
    match val {
        Value::Null => String::new(),
        Value::String(s) => s.to_lowercase(),
        Value::Number(n) => n.to_string().to_lowercase(),
        Value::Bool(b) => b.to_string(),
        other => other.to_string().to_lowercase(),
    }
}

fn check_match(lower_val: &str, operator: SearchOperator, lower_term: &str) -> bool {
    if lower_term.is_empty() {
        return false;
    }
    match operator {
        SearchOperator::Contains => lower_val.contains(lower_term),
        SearchOperator::Equals => lower_val == lower_term,
        SearchOperator::StartsWith => lower_val.starts_with(lower_term),
        SearchOperator::EndsWith => lower_val.ends_with(lower_term),
    }
}

pub fn run_query(
    dataset: &mut StoredDataset,
    active_criteria: &HashMap<String, SearchCriterion>,
    include_empty_rows: bool,
) -> Vec<Row> {
    if dataset.rows.is_empty() || active_criteria.is_empty() {
        return Vec::new();
    }

    let mut criteria_values_by_col: HashMap<String, Vec<String>> = HashMap::new();
    let mut max_len = 0usize;

    for (col, crit) in active_criteria {
        let lines: Vec<String> = crit
            .value
            .split('\n')
            .map(|s| s.trim_end_matches('\r').trim().to_lowercase())
            .collect();
        max_len = max_len.max(lines.len());
        criteria_values_by_col.insert(col.clone(), lines);
    }

    let mut parsed_criteria_by_row: Vec<BTreeMap<String, String>> = Vec::with_capacity(max_len);
    for i in 0..max_len {
        let mut row_criteria = BTreeMap::new();
        for col in active_criteria.keys() {
            let val = criteria_values_by_col
                .get(col)
                .and_then(|v| v.get(i))
                .cloned()
                .unwrap_or_default();
            row_criteria.insert(col.clone(), val);
        }
        parsed_criteria_by_row.push(row_criteria);
    }

    // Build on-demand lowercase columns & equals indexes ONLY for searched columns
    for (col, crit) in active_criteria {
        if let Some(&col_idx) = dataset.col_index.get(col) {
            dataset.ensure_lower_col(col_idx);
            if crit.operator == SearchOperator::Equals {
                dataset.ensure_equals_index(col_idx);
            }
        }
    }

    let mut final_results = Vec::new();
    let mut processed_criteria = HashSet::new();
    let mut found_row_indices = HashSet::new();

    for term_row in &parsed_criteria_by_row {
        let term_key = serde_json::to_string(term_row).unwrap_or_default();
        let is_empty = term_row.values().all(|t| t.is_empty());

        let search_criteria_val = Value::Object(
            term_row
                .iter()
                .map(|(k, v)| (k.clone(), Value::String(v.clone())))
                .collect::<Map<String, Value>>(),
        );

        if is_empty {
            if include_empty_rows {
                let mut r = Row::new();
                r.insert("__isEmpty".into(), Value::Bool(true));
                r.insert("__searchCriteria".into(), search_criteria_val);
                final_results.push(r);
            }
            continue;
        }

        if !processed_criteria.insert(term_key) {
            if include_empty_rows {
                let mut r = Row::new();
                r.insert("__isDuplicate".into(), Value::Bool(true));
                r.insert("__searchCriteria".into(), search_criteria_val);
                final_results.push(r);
            }
            continue;
        }

        let equals_col: Option<(usize, &str)> = term_row.iter().find_map(|(col, term)| {
            if !term.is_empty()
                && active_criteria.get(col).map(|c| c.operator) == Some(SearchOperator::Equals)
            {
                dataset
                    .col_index
                    .get(col)
                    .map(|&idx| (idx, term.as_str()))
            } else {
                None
            }
        });

        let active_entries: Vec<(Option<usize>, SearchOperator, &str)> = term_row
            .iter()
            .filter_map(|(col, term)| {
                if term.is_empty() {
                    None
                } else {
                    active_criteria
                        .get(col)
                        .map(|c| (dataset.col_index.get(col).copied(), c.operator, term.as_str()))
                }
            })
            .collect();

        let mut match_indices = Vec::new();
        if let Some((eq_col_idx, term_val)) = equals_col {
            if let Some(candidates) = dataset
                .equals_indexes
                .get(&eq_col_idx)
                .and_then(|idx_map| idx_map.get(term_val))
            {
                for &row_idx in candidates {
                    let matched = active_entries.iter().all(|(col_opt, op, term)| {
                        let cell_val = col_opt
                            .and_then(|ci| dataset.lower_cols.get(&ci))
                            .and_then(|v| v.get(row_idx))
                            .map(String::as_str)
                            .unwrap_or("");
                        check_match(cell_val, *op, term)
                    });
                    if matched {
                        match_indices.push(row_idx);
                    }
                }
            }
        } else {
            for row_idx in 0..dataset.rows.len() {
                let matched = active_entries.iter().all(|(col_opt, op, term)| {
                    let cell_val = col_opt
                        .and_then(|ci| dataset.lower_cols.get(&ci))
                        .and_then(|v| v.get(row_idx))
                        .map(String::as_str)
                        .unwrap_or("");
                    check_match(cell_val, *op, term)
                });
                if matched {
                    match_indices.push(row_idx);
                }
            }
        }

        if !match_indices.is_empty() {
            let mut new_matches_found = 0usize;
            for row_idx in match_indices {
                if found_row_indices.insert(row_idx) {
                    let mut out_row = compact_row_to_map(&dataset.meta.headers, &dataset.rows[row_idx]);
                    out_row.insert("__searchCriteria".into(), search_criteria_val.clone());
                    final_results.push(out_row);
                    new_matches_found += 1;
                }
            }
            if new_matches_found == 0 && include_empty_rows {
                let mut r = Row::new();
                r.insert("__isDuplicate".into(), Value::Bool(true));
                r.insert("__searchCriteria".into(), search_criteria_val);
                final_results.push(r);
            }
        } else {
            let mut not_found_row = Row::new();
            not_found_row.insert("__isNotFound".into(), Value::Bool(true));
            not_found_row.insert("__searchCriteria".into(), search_criteria_val);
            for header in &dataset.meta.headers {
                let term_val = term_row.get(header).cloned().unwrap_or_default();
                not_found_row.insert(header.clone(), Value::String(term_val));
            }
            final_results.push(not_found_row);
        }
    }

    final_results
}

pub fn align_rows_to_headers(
    incoming: Vec<CompactRow>,
    incoming_headers: &[String],
    target_headers: &[String],
) -> Vec<CompactRow> {
    if incoming_headers == target_headers {
        return incoming;
    }
    let incoming_map: HashMap<&str, usize> = incoming_headers
        .iter()
        .enumerate()
        .map(|(i, h)| (h.as_str(), i))
        .collect();
    let mapping: Vec<Option<usize>> = target_headers
        .iter()
        .map(|h| incoming_map.get(h.as_str()).copied())
        .collect();

    incoming
        .into_iter()
        .map(|row| {
            mapping
                .iter()
                .map(|opt| {
                    opt.and_then(|idx| row.get(idx).cloned())
                        .unwrap_or_else(|| Value::String(String::new()))
                })
                .collect()
        })
        .collect()
}

pub fn merge_append_compact(
    existing: &mut Vec<CompactRow>,
    target_headers: &[String],
    incoming: Vec<CompactRow>,
    incoming_headers: &[String],
    id_column: Option<&str>,
) -> AppendSummary {
    // Pad existing rows if target_headers grew
    for row in existing.iter_mut() {
        if row.len() < target_headers.len() {
            row.resize(target_headers.len(), Value::String(String::new()));
        }
    }

    let aligned = align_rows_to_headers(incoming, incoming_headers, target_headers);
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut duplicates = 0usize;

    let id_col_idx = id_column
        .filter(|s| !s.trim().is_empty())
        .and_then(|col| target_headers.iter().position(|h| h == col));

    if let Some(col_idx) = id_col_idx {
        let mut id_index: HashMap<String, usize> = HashMap::with_capacity(existing.len());
        for (idx, row) in existing.iter().enumerate() {
            if let Some(val) = row.get(col_idx) {
                let key = value_to_lower_string(val);
                if !key.is_empty() {
                    id_index.insert(key, idx);
                }
            }
        }

        for row in aligned {
            let key = row.get(col_idx).map(value_to_lower_string).unwrap_or_default();
            if !key.is_empty() {
                if let Some(&existing_idx) = id_index.get(&key) {
                    existing[existing_idx] = row;
                    updated += 1;
                    continue;
                }
                id_index.insert(key, existing.len());
            }
            existing.push(row);
            added += 1;
        }
    } else {
        let mut seen: HashSet<String> = existing
            .iter()
            .map(|r| serde_json::to_string(r).unwrap_or_default())
            .collect();

        for row in aligned {
            let sig = serde_json::to_string(&row).unwrap_or_default();
            if seen.insert(sig) {
                existing.push(row);
                added += 1;
            } else {
                duplicates += 1;
            }
        }
    }

    AppendSummary {
        added,
        updated,
        duplicates,
        total_rows: existing.len(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_run_query_equals_and_not_found() {
        let meta = DatasetMeta {
            file_name: Some("data.xlsx".into()),
            file_list: vec!["data.xlsx".into()],
            headers: vec!["ID".into(), "Name".into()],
            row_count: 2,
        };
        let rows = vec![
            vec![json!("INV-001"), json!("Alpha")],
            vec![json!("INV-002"), json!("Beta")],
        ];

        let mut ds = StoredDataset::from_compact(meta, rows);
        let mut criteria = HashMap::new();
        criteria.insert(
            "ID".into(),
            SearchCriterion {
                value: "inv-001\ninv-999\ninv-001".into(),
                operator: SearchOperator::Equals,
            },
        );

        let results = run_query(&mut ds, &criteria, true);
        assert_eq!(results.len(), 3);
        assert_eq!(results[0].get("Name"), Some(&json!("Alpha")));
        assert_eq!(results[1].get("__isNotFound"), Some(&json!(true)));
        assert_eq!(results[2].get("__isDuplicate"), Some(&json!(true)));
    }

    #[test]
    fn test_merge_append_compact_with_id_column() {
        let headers = vec!["ID".into(), "Amount".into()];
        let mut existing = vec![vec![json!("1"), json!(100)]];
        let incoming = vec![
            vec![json!("1"), json!(200)],
            vec![json!("2"), json!(300)],
        ];

        let summary = merge_append_compact(&mut existing, &headers, incoming, &headers, Some("ID"));
        assert_eq!(summary.updated, 1);
        assert_eq!(summary.added, 1);
        assert_eq!(existing.len(), 2);
        assert_eq!(existing[0][1], json!(200));
    }
}
