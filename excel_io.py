"""Read, validate and write the two Excel files the doctor maintains.

diagnosis file columns: Symptom | Diagnosis | Risk Factor (optional)
rx file columns:        Final Diagnosis | Medicines (Rx) | Advice | Review After
"""
from io import BytesIO
from openpyxl import Workbook, load_workbook

MAX_ROWS = 20000
MAX_ERRORS = 50

# internal key -> header shown in Excel
SPEC = {
    "diagnosis": {
        "required": {"symptom": "Symptom", "diagnosis": "Diagnosis"},
        "optional": {"risk_factor": "Risk Factor", "context": "Situation", "aliases": "Symptom Aliases",
                     "rank": "Order", "risk_keywords": "Risk Keywords", "add_without_symptom": "Add Without Symptom"},
    },
    "rx": {
        "required": {"diagnosis": "Final Diagnosis", "medicines": "Medicines (Rx)"},
        "optional": {"advice": "Advice", "review_after": "Review After"},
    },
}


def _n(s):
    return " ".join(str(s or "").lower().split())


def split_ailments(value):
    """Split disease lists without splitting commas inside parentheses."""
    result, part, depth = [], [], 0
    for char in str(value or ""):
        if char == '(':
            depth += 1
        elif char == ')':
            depth = max(0, depth - 1)
        if char in ',;\n' and depth == 0:
            if ''.join(part).strip():
                result.append(''.join(part).strip())
            part = []
        else:
            part.append(char)
    if ''.join(part).strip():
        result.append(''.join(part).strip())
    return result


def _clinical_workbook(wb):
    """Convert the supplied two-sheet symptom workbook into stored mapping rows."""
    required = {
        "Symptoms and ailments": ("Symptom", "When / which kind", "Possible ailments (most likely first)", "Also typed as (optional)"),
        "Illness and risk factors": ("Illness / risk factor", "Words to look for in the notes",
                                    "Makes these ailments more likely (strongest first)",
                                    "Add them even if the symptom list does not have them? (Y/N)"),
    }
    rows, errors, sheets = [], [], {}
    for name, headers in required.items():
        if name not in wb.sheetnames:
            errors.append(f'Missing sheet: {name}')
            continue
        sheet = wb[name]
        if sheet.max_row and sheet.max_row > MAX_ROWS + 1:
            errors.append(f'{name}: too many rows (limit {MAX_ROWS}).')
            continue
        iterator = sheet.iter_rows(values_only=True)
        actual = next(iterator, ())
        if [_n(x) for x in actual[:4]] != [_n(x) for x in headers]:
            errors.append(f'{name}: incorrect column headers.')
            continue
        sheets[name] = [tuple(str(x).strip() if x is not None else '' for x in raw[:4])
                        for raw in iterator if any(x is not None and str(x).strip() for x in raw)]
    if errors:
        return [], errors
    synonyms = {}
    for raw in sheets['Symptoms and ailments']:
        symptom, _, _, aliases = (*raw, '', '', '', '')[:4]
        synonyms.setdefault(_n(symptom), set()).update(x.strip() for x in aliases.split(',') if x.strip())
    seen = set()
    for line, raw in enumerate(sheets['Symptoms and ailments'], 2):
        symptom, context, names, _ = (*raw, '', '', '', '')[:4]
        diseases = split_ailments(names)
        if not symptom or not diseases:
            errors.append(f'Symptoms and ailments row {line}: symptom and ailments are required.')
            continue
        key = (_n(symptom), _n(context))
        if key in seen:
            errors.append(f'Symptoms and ailments row {line}: duplicate symptom and situation.')
        seen.add(key)
        for rank, name in enumerate(diseases, 1):
            rows.append(dict(symptom=symptom, diagnosis=name, context=context,
                             aliases=', '.join(sorted(synonyms[_n(symptom)])), rank=rank))
    seen = set()
    for line, raw in enumerate(sheets['Illness and risk factors'], 2):
        risk, keywords, names, add = (*raw, '', '', '', '')[:4]
        diseases = split_ailments(names)
        if not risk or not keywords or not diseases or add.upper() not in ('', 'Y', 'N'):
            errors.append(f'Illness and risk factors row {line}: risk, keywords, ailments and a valid Y/N flag are required.')
            continue
        if _n(risk) in seen:
            errors.append(f'Illness and risk factors row {line}: duplicate risk factor.')
        seen.add(_n(risk))
        for rank, name in enumerate(diseases, 1):
            rows.append(dict(symptom='', diagnosis=name, risk_factor=risk, risk_keywords=keywords,
                             add_without_symptom=add.upper() or 'N', rank=rank))
    if not rows:
        errors.append('No symptom or risk data found.')
    if len(rows) > MAX_ROWS:
        errors.append(f'Too many expanded mappings (limit {MAX_ROWS}).')
    return rows, errors[:MAX_ERRORS]


def parse_workbook(file_bytes, kind):
    """Return (rows, errors). If errors is non-empty the file must be rejected."""
    spec = SPEC[kind]
    try:
        wb = load_workbook(BytesIO(file_bytes), read_only=True, data_only=True)
    except Exception:
        return [], ["This is not a valid .xlsx file."]
    try:
        if kind == 'diagnosis' and 'Symptoms and ailments' in wb.sheetnames:
            return _clinical_workbook(wb)
        sheet = wb.worksheets[0]
        it = sheet.iter_rows(values_only=True)
        header = next(it, None)
        if not header:
            return [], ["The first sheet is empty."]
        headers = [_n(h) for h in header]
        headers = ['review after' if h == 'review after (optional)' else h for h in headers]

        # Catch the commonest mistake: the right file in the wrong module
        if kind == "diagnosis" and ("final diagnosis" in headers or "medicines (rx)" in headers):
            return [], ["This looks like an Rx file. Upload it in Rx File Update."]
        if kind == "rx" and "symptom" in headers:
            return [], ["This looks like a symptom/diagnosis file. Upload it in Diagnosis File Update."]

        all_cols = {**spec["required"], **spec["optional"]}
        col_idx, errors = {}, []
        for key, title in all_cols.items():
            if _n(title) in headers:
                col_idx[key] = headers.index(_n(title))
            elif key in spec["required"]:
                errors.append(f"Missing required column: {title}")
        if errors:
            return [], errors

        rows, seen = [], set()
        for line_no, raw in enumerate(it, start=2):
            if line_no > MAX_ROWS + 1:
                errors.append(f"Too many rows (limit {MAX_ROWS}).")
                break
            row = {k: str(raw[i]).strip() if i < len(raw) and raw[i] is not None else ""
                   for k, i in col_idx.items()}
            if not any(row.values()):
                continue                              # skip blank lines
            # A prefilled disease with blank medicines is a valid doctor's draft.
            missing = [spec["required"][k] for k in spec["required"] if not row[k]
                       and not (kind == 'rx' and k == 'medicines')
                       and not (kind == 'diagnosis' and k == 'symptom' and row.get('risk_factor'))]
            if missing:
                errors.append(f"Row {line_no}: missing {', '.join(missing)}")
                continue
            if kind == 'diagnosis' and row.get('rank'):
                try:
                    if int(row['rank']) < 1:
                        raise ValueError
                except ValueError:
                    errors.append(f'Row {line_no}: Order must be a positive integer.')
                    continue
            if kind == 'diagnosis' and row.get('add_without_symptom', '').upper() not in ('', 'Y', 'N'):
                errors.append(f'Row {line_no}: Add Without Symptom must be Y or N.')
                continue
            # Duplicate rule: diagnosis file = same symptom+diagnosis; rx file = same diagnosis
            ident = (_n(row["symptom"]), _n(row["diagnosis"]), _n(row.get('context')),
                     _n(row.get('risk_factor'))) if kind == "diagnosis" else _n(row["diagnosis"])
            if ident in seen:
                errors.append(f"Row {line_no}: duplicate entry for '{row['diagnosis']}'")
                continue
            seen.add(ident)
            rows.append(row)
        if not rows and not errors:
            errors.append("The file has a header but no data rows.")
        return rows, errors[:MAX_ERRORS]
    finally:
        wb.close()


def rows_to_xlsx(kind, rows):
    """Rebuild an .xlsx from stored JSON rows (used for downloads)."""
    spec = SPEC[kind]
    cols = {**spec["required"], **spec["optional"]}
    wb = Workbook()
    ws = wb.active
    ws.append(list(cols.values()))
    for r in rows:
        ws.append([r.get(k, "") for k in cols])
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf
