use crate::error::AppError;
use crate::models::{CompactRow, Row};
use calamine::{open_workbook_auto, open_workbook_auto_from_rs, Data, Reader};
use rust_xlsxwriter::Workbook;
use serde_json::{Number, Value};
use std::io::Cursor;
use std::path::Path;

fn calamine_cell_to_json(cell: &Data) -> Value {
    match cell {
        Data::Empty => Value::String(String::new()),
        Data::String(s) => Value::String(s.clone()),
        Data::Int(i) => Value::Number(Number::from(*i)),
        Data::Float(f) => {
            if f.is_finite() {
                if f.fract() == 0.0 && *f >= i64::MIN as f64 && *f <= i64::MAX as f64 {
                    Value::Number(Number::from(*f as i64))
                } else if let Some(n) = Number::from_f64(*f) {
                    Value::Number(n)
                } else {
                    Value::String(f.to_string())
                }
            } else {
                Value::String(String::new())
            }
        }
        Data::Bool(b) => Value::Bool(*b),
        Data::DateTime(dt) => {
            let serial = dt.as_f64();
            if let Some(n) = Number::from_f64(serial) {
                Value::Number(n)
            } else {
                Value::String(dt.to_string())
            }
        }
        Data::DateTimeIso(s) | Data::DurationIso(s) => Value::String(s.clone()),
        Data::Error(e) => Value::String(format!("#{e:?}")),
    }
}

fn range_to_compact_rows(range: &calamine::Range<Data>) -> (Vec<String>, Vec<CompactRow>) {
    let mut rows_iter = range.rows();
    let Some(header_cells) = rows_iter.next() else {
        return (Vec::new(), Vec::new());
    };

    let col_count = header_cells.len();
    let mut headers = Vec::with_capacity(col_count);
    for (idx, cell) in header_cells.iter().enumerate() {
        let raw = match calamine_cell_to_json(cell) {
            Value::String(s) => s.trim().to_string(),
            other => other.to_string(),
        };
        if raw.is_empty() {
            headers.push(format!("Column_{}", idx + 1));
        } else {
            headers.push(raw);
        }
    }

    let mut rows = Vec::with_capacity(range.height().saturating_sub(1));
    for data_row in rows_iter {
        let mut row_vals = Vec::with_capacity(col_count);
        let mut has_any_value = false;
        for idx in 0..col_count {
            let val = data_row
                .get(idx)
                .map(calamine_cell_to_json)
                .unwrap_or_else(|| Value::String(String::new()));
            if !matches!(&val, Value::String(s) if s.is_empty()) && !val.is_null() {
                has_any_value = true;
            }
            row_vals.push(val);
        }
        if has_any_value {
            rows.push(row_vals);
        }
    }

    (headers, rows)
}

fn parse_csv_reader_compact<R: std::io::Read>(
    reader: R,
) -> Result<(Vec<String>, Vec<CompactRow>), AppError> {
    let mut rdr = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(reader);

    let headers_rec = rdr.headers()?.clone();
    let headers: Vec<String> = headers_rec
        .iter()
        .enumerate()
        .map(|(i, h)| {
            let trimmed = h.trim();
            if trimmed.is_empty() {
                format!("Column_{}", i + 1)
            } else {
                trimmed.to_string()
            }
        })
        .collect();

    let col_count = headers.len();
    let mut rows = Vec::new();
    for result in rdr.records() {
        let record = result?;
        let mut row_vals = Vec::with_capacity(col_count);
        let mut has_any = false;
        for idx in 0..col_count {
            let raw = record.get(idx).unwrap_or("").trim().to_string();
            if !raw.is_empty() {
                has_any = true;
            }
            row_vals.push(Value::String(raw));
        }
        if has_any {
            rows.push(row_vals);
        }
    }

    Ok((headers, rows))
}

pub fn parse_spreadsheet_file_compact(path: &Path) -> Result<(Vec<String>, Vec<CompactRow>), AppError> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if ext == "csv" {
        let file = std::fs::File::open(path)?;
        return parse_csv_reader_compact(file);
    }

    let mut workbook = open_workbook_auto(path)?;
    let sheet_names = workbook.sheet_names();
    let first_sheet = sheet_names
        .first()
        .ok_or_else(|| AppError::Validation("Spreadsheet contains no sheets".into()))?
        .clone();

    let range = workbook.worksheet_range(&first_sheet)?;
    Ok(range_to_compact_rows(&range))
}

pub fn parse_spreadsheet_bytes_compact(
    file_name: &str,
    bytes: &[u8],
) -> Result<(Vec<String>, Vec<CompactRow>), AppError> {
    let ext = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if ext == "csv" {
        return parse_csv_reader_compact(Cursor::new(bytes));
    }

    let mut workbook = open_workbook_auto_from_rs(Cursor::new(bytes))?;
    let sheet_names = workbook.sheet_names();
    let first_sheet = sheet_names
        .first()
        .ok_or_else(|| AppError::Validation("Spreadsheet contains no sheets".into()))?
        .clone();

    let range = workbook.worksheet_range(&first_sheet)?;
    Ok(range_to_compact_rows(&range))
}

pub fn export_to_excel(
    path: &Path,
    sheet_name: &str,
    headers: &[String],
    rows: &[Row],
) -> Result<(), AppError> {
    let mut workbook = Workbook::new();
    let worksheet = workbook.add_worksheet();
    let safe_sheet: String = sheet_name
        .chars()
        .filter(|c| !matches!(c, '\\' | '/' | '?' | '*' | '[' | ']' | ':'))
        .take(31)
        .collect();
    if !safe_sheet.is_empty() {
        worksheet.set_name(&safe_sheet)?;
    }

    for (col_idx, header) in headers.iter().enumerate() {
        worksheet.write_string(0, col_idx as u16, header)?;
    }

    for (row_idx, row) in rows.iter().enumerate() {
        let excel_row = (row_idx + 1) as u32;
        for (col_idx, header) in headers.iter().enumerate() {
            let excel_col = col_idx as u16;
            match row.get(header) {
                Some(Value::String(s)) => {
                    worksheet.write_string(excel_row, excel_col, s)?;
                }
                Some(Value::Number(n)) => {
                    if let Some(f) = n.as_f64() {
                        worksheet.write_number(excel_row, excel_col, f)?;
                    } else {
                        worksheet.write_string(excel_row, excel_col, n.to_string())?;
                    }
                }
                Some(Value::Bool(b)) => {
                    worksheet.write_boolean(excel_row, excel_col, *b)?;
                }
                Some(Value::Null) | None => {
                    worksheet.write_string(excel_row, excel_col, "")?;
                }
                Some(other) => {
                    worksheet.write_string(excel_row, excel_col, other.to_string())?;
                }
            }
        }
    }

    workbook.save(path)?;
    Ok(())
}

/// Converts scientific notation (e.g., `"1.23E+15"` or `1.23e15`) into full decimal string.
pub fn scientific_to_full(value: &Value) -> Value {
    let raw = match value {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => {
            let s = n.to_string();
            if !s.contains('e') && !s.contains('E') {
                return value.clone();
            }
            s
        }
        _ => return value.clone(),
    };

    if (!raw.contains('e') && !raw.contains('E')) || raw.parse::<f64>().is_err() {
        return value.clone();
    }

    let parts: Vec<&str> = raw.split(['e', 'E']).collect();
    if parts.len() != 2 {
        return value.clone();
    }

    let mantissa = parts[0];
    let Ok(exp) = parts[1].parse::<i32>() else {
        return value.clone();
    };

    let mut mantissa_parts = mantissa.split('.');
    let lead = mantissa_parts.next().unwrap_or("");
    let decimal = mantissa_parts.next().unwrap_or("");
    let sign = if lead.starts_with('-') { "-" } else { "" };
    let abs_lead = lead.trim_start_matches(['-', '+']);

    let mut num_str = if exp > 0 {
        let exp_u = exp as usize;
        if decimal.len() <= exp_u {
            let pad = "0".repeat(exp_u - decimal.len());
            format!("{sign}{abs_lead}{decimal}{pad}")
        } else {
            format!(
                "{sign}{abs_lead}{}.{}",
                &decimal[..exp_u],
                &decimal[exp_u..]
            )
        }
    } else {
        let abs_exp = exp.unsigned_abs() as usize;
        if abs_exp >= abs_lead.len() {
            let pad = "0".repeat(abs_exp - abs_lead.len());
            format!("{sign}0.{pad}{abs_lead}{decimal}")
        } else {
            let split_idx = abs_lead.len() - abs_exp;
            format!(
                "{sign}{}.{}{decimal}",
                &abs_lead[..split_idx],
                &abs_lead[split_idx..]
            )
        }
    };

    if num_str.ends_with('.') {
        num_str.pop();
    }

    Value::String(num_str)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_scientific_to_full_positive_exp() {
        assert_eq!(scientific_to_full(&json!("1.23E+15")), json!("1230000000000000"));
        assert_eq!(scientific_to_full(&json!("4.567e+2")), json!("456.7"));
        assert_eq!(scientific_to_full(&json!("plain-text")), json!("plain-text"));
    }

    #[test]
    fn test_export_and_parse_excel_roundtrip() {
        let tmp_dir = std::env::temp_dir().join(format!("rekonmatch_xlsx_{}", std::process::id()));
        std::fs::create_dir_all(&tmp_dir).expect("mkdir");
        let xlsx_path = tmp_dir.join("out.xlsx");

        let headers = vec!["RefNo".into(), "Amount".into()];
        let mut row = Row::new();
        row.insert("RefNo".into(), json!("TRX-001"));
        row.insert("Amount".into(), json!(50000));

        export_to_excel(&xlsx_path, "Results", &headers, &[row]).expect("export");
        let (parsed_headers, parsed_rows) = parse_spreadsheet_file_compact(&xlsx_path).expect("parse");

        assert_eq!(parsed_headers, headers);
        assert_eq!(parsed_rows.len(), 1);
        assert_eq!(parsed_rows[0][0], json!("TRX-001"));
        assert_eq!(parsed_rows[0][1], json!(50000));

        let _ = std::fs::remove_dir_all(tmp_dir);
    }
}
