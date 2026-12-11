use crate::models::{AppendSummary, DatasetMeta, DatasetSide, Row, SearchCriterion, SearchOperator};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;

#[derive(Default)]
pub struct StoredDataset {
    pub meta: DatasetMeta,
    pub rows: Vec<Row>,
    pub lower_rows: Vec<HashMap<String, String>>,
    pub equals_indexes: HashMap<String, HashMap<String, Vec<usize>>>,
}

impl StoredDataset {
    pub fn from_rows(meta: DatasetMeta, rows: Vec<Row>) -> Self {
        let mut lower_rows = Vec::with_capacity(rows.len());
        for row in &rows {
            lower_rows.push(build_lower_row(row));
        }
        Self {
            meta,
            rows,
            lower_rows,
            equals_indexes: HashMap::new(),
        }
    }

    pub fn clear(&mut self) {
        self.meta = DatasetMeta::default();
        self.rows.clear();
        self.lower_rows.clear();
        self.equals_indexes.clear();
    }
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
    pub rows: Vec<Row>,
}

fn value_to_lower_string(val: &Value) -> String {
    match val {
        Value::Null => String::new(),
        Value::String(s) => s.to_lowercase(),
        Value::Number(n) => n.to_string().to_lowercase(),
        Value::Bool(b) => b.to_string(),
        other => other.to_string().to_lowercase(),
    }
}

pub fn build_lower_row(row: &Row) -> HashMap<String, String> {
    let mut map = HashMap::with_capacity(row.len());
    for (k, v) in row {
        map.insert(k.clone(), value_to_lower_string(v));
    }
    map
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

    // Pre-build index maps for columns using `Equals`
    for (col, crit) in active_criteria {
        if crit.operator == SearchOperator::Equals && !dataset.equals_indexes.contains_key(col) {
            let mut map: HashMap<String, Vec<usize>> = HashMap::new();
            for (i, l_row) in dataset.lower_rows.iter().enumerate() {
                let val = l_row.get(col).map(String::as_str).unwrap_or("").to_string();
                map.entry(val).or_default().push(i);
            }
            dataset.equals_indexes.insert(col.clone(), map);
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

        let equals_col = term_row.iter().find_map(|(col, term)| {
            if !term.is_empty()
                && active_criteria.get(col).map(|c| c.operator) == Some(SearchOperator::Equals)
            {
                Some(col.as_str())
            } else {
                None
            }
        });

        let active_entries: Vec<(&str, SearchOperator, &str)> = term_row
            .iter()
            .filter_map(|(col, term)| {
                if term.is_empty() {
                    None
                } else {
                    active_criteria
                        .get(col)
                        .map(|c| (col.as_str(), c.operator, term.as_str()))
                }
            })
            .collect();

        let mut match_indices = Vec::new();
        if let Some(eq_col) = equals_col {
            let term_val = term_row.get(eq_col).map(String::as_str).unwrap_or("");
            if let Some(candidates) = dataset
                .equals_indexes
                .get(eq_col)
                .and_then(|idx_map| idx_map.get(term_val))
            {
                for &idx in candidates {
                    let l_row = &dataset.lower_rows[idx];
                    let matched = active_entries.iter().all(|(col, op, term)| {
                        let cell_val = l_row.get(*col).map(String::as_str).unwrap_or("");
                        check_match(cell_val, *op, term)
                    });
                    if matched {
                        match_indices.push(idx);
                    }
                }
            }
        } else {
            for (idx, l_row) in dataset.lower_rows.iter().enumerate() {
                let matched = active_entries.iter().all(|(col, op, term)| {
                    let cell_val = l_row.get(*col).map(String::as_str).unwrap_or("");
                    check_match(cell_val, *op, term)
                });
                if matched {
                    match_indices.push(idx);
                }
            }
        }

        if !match_indices.is_empty() {
            let mut new_matches_found = 0usize;
            for row_idx in match_indices {
                if found_row_indices.insert(row_idx) {
                    let mut out_row = dataset.rows[row_idx].clone();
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

pub fn merge_append_rows(
    existing: &mut Vec<Row>,
    incoming: Vec<Row>,
    id_column: Option<&str>,
) -> AppendSummary {
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut duplicates = 0usize;

    if let Some(id_col) = id_column.filter(|s| !s.trim().is_empty()) {
        let mut id_index: HashMap<String, usize> = HashMap::with_capacity(existing.len());
        for (idx, row) in existing.iter().enumerate() {
            if let Some(val) = row.get(id_col) {
                let key = value_to_lower_string(val);
                if !key.is_empty() {
                    id_index.insert(key, idx);
                }
            }
        }

        for row in incoming {
            let key = row.get(id_col).map(value_to_lower_string).unwrap_or_default();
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

        for row in incoming {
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
        let mut r1 = Row::new();
        r1.insert("ID".into(), json!("INV-001"));
        r1.insert("Name".into(), json!("Alpha"));
        let mut r2 = Row::new();
        r2.insert("ID".into(), json!("INV-002"));
        r2.insert("Name".into(), json!("Beta"));

        let mut ds = StoredDataset::from_rows(meta, vec![r1, r2]);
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
    fn test_merge_append_with_id_column() {
        let mut existing = vec![{
            let mut r = Row::new();
            r.insert("ID".into(), json!("1"));
            r.insert("Amount".into(), json!(100));
            r
        }];
        let incoming = vec![
            {
                let mut r = Row::new();
                r.insert("ID".into(), json!("1"));
                r.insert("Amount".into(), json!(200));
                r
            },
            {
                let mut r = Row::new();
                r.insert("ID".into(), json!("2"));
                r.insert("Amount".into(), json!(300));
                r
            },
        ];

        let summary = merge_append_rows(&mut existing, incoming, Some("ID"));
        assert_eq!(summary.updated, 1);
        assert_eq!(summary.added, 1);
        assert_eq!(existing.len(), 2);
        assert_eq!(existing[0].get("Amount"), Some(&json!(200)));
    }
}
