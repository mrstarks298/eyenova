"""Rule-based diagnosis suggestions. No ML: it only matches the doctor's typed
text against the symptom/risk table from the active diagnosis Excel version."""
import re
from db import supabase


def scoped_versions(kind, doctor_id=None, columns="*"):
    """Never fall back from a doctor's private Rx to a global or other doctor's Rx."""
    query = supabase.table("dataset_versions").select(columns)
    return query.eq("doctor_id", doctor_id) if kind == "rx" else query.is_("doctor_id", "null")


def active_version(kind, doctor_id=None):
    if kind == "rx" and not doctor_id:
        return None
    res = (scoped_versions(kind, doctor_id, "id,version_no,filename,rows")
           .eq("kind", kind).eq("is_active", True).limit(1).execute())
    return res.data[0] if res.data else None


def doctor_mappings(doctor_id):
    rows, offset = [], 0
    while True:
        page = (supabase.table("doctor_rx_mappings").select("*").eq("doctor_id", doctor_id)
                .order("diagnosis_key").range(offset, offset + 499).execute().data)
        if not page:
            return rows
        rows.extend(page)
        offset += len(page)


def norm(s):
    return " ".join(str(s).lower().split())


def _contains(text, phrase):
    # Whole-word match so 'pain' does not match 'painting'
    return re.search(r"(?<!\w)" + re.escape(phrase) + r"(?!\w)", text) is not None


def recognize(text, dataset=None):
    """Find mentions only. A mention is not confirmation that a symptom is present."""
    dataset = dataset if dataset is not None else active_version("diagnosis")
    result = {"dataset_version": dataset["id"] if dataset else None, "symptoms": [], "risk_factors": []}
    if not dataset:
        return result
    text = norm(text)
    for field, aliases_key, output in (("symptom", "aliases", "symptoms"),
                                       ("risk_factor", "risk_keywords", "risk_factors")):
        catalog = {}
        for row in dataset["rows"]:
            name = str(row.get(field, "")).strip()
            if not name:
                continue
            entry = catalog.setdefault(norm(name), {"name": name, "phrases": set()})
            entry["phrases"].update([norm(name), *[norm(x) for x in str(row.get(aliases_key, "")).split(",") if x.strip()]])
        for key, entry in sorted(catalog.items()):
            matches = sorted(phrase for phrase in entry["phrases"] if phrase and _contains(text, phrase))
            if matches:
                result[output].append({"id": key, "name": entry["name"], "matched_phrases": matches})
    return result


def suggest(text, doctor_id=None, limit=10, *, confirmed_symptoms, confirmed_risks, dataset=None):
    """Rank matches using symptoms, risk factors, situations and workbook order.
    Risk-only suggestions require the workbook's explicit Y flag. Negations such
    as 'no pain' are NOT detected; the doctor makes the final call."""
    t = norm(text)
    ds = dataset if dataset is not None else active_version("diagnosis")
    if not t or not ds:
        return []
    # Only confirmed mentions can contribute to a disease's score.
    mentions = recognize(text, ds)
    symptoms = {norm(x) for x in confirmed_symptoms} & {x["id"] for x in mentions["symptoms"]}
    risks = {norm(x) for x in confirmed_risks} & {x["id"] for x in mentions["risk_factors"]}
    if not symptoms and not risks:
        return []
    rx_names = {norm(r["diagnosis"]) for r in doctor_mappings(doctor_id)
                if r.get("medicines", "").strip()} if doctor_id else set()

    groups = {}
    for r in ds["rows"]:
        g = groups.setdefault(norm(r["diagnosis"]),
                              {"name": r["diagnosis"], "sym": set(), "risk": set(), "add": False,
                               "rows": []})
        if r.get("symptom"):
            g["sym"].add(norm(r["symptom"]))
        if r.get("risk_factor"):
            g["risk"].add(norm(r["risk_factor"]))
            g["add"] |= str(r.get("add_without_symptom", "N")).upper() == "Y"
        g["rows"].append(r)

    out = []
    for key, g in groups.items():
        ms = sorted(s for s in g["sym"] if s in symptoms)
        mr = sorted(s for s in g["risk"] if s in risks)
        if not ms and not (mr and g["add"]):
            continue
        # Preserve the workbook's disease order as a tie-break, using matched rows only.
        matched_rows = [r for r in g["rows"] if norm(r.get("symptom", "")) in ms
                        or norm(r.get("risk_factor", "")) in mr]
        rank = min((int(r.get("rank") or 999) for r in matched_rows), default=999)
        contexts = [norm(r.get("context", "")) for r in matched_rows]
        context_hits = sum(1 for c in set(contexts) if c and c not in ("more common causes", "less common causes")
                           and all(_contains(t, part.strip()) for part in c.split(",") if part.strip()))
        out.append({
            "diagnosis": g["name"],
            "score": 2 * len(ms) + len(mr) + context_hits,
            "matched_symptoms": ms,
            "matched_risks": mr,
            "coverage": round(len(ms) / len(g["sym"]), 2) if g["sym"] else 0,
            "has_rx": key in rx_names,
            "rank": rank,
        })
    out.sort(key=lambda x: (-x["score"], -x["coverage"], x["rank"]))
    return out[:limit]


def rx_for(diagnosis, doctor_id):
    if not doctor_id:
        return None
    rows = (supabase.table("doctor_rx_mappings").select("*").eq("doctor_id", doctor_id)
            .eq("diagnosis_key", norm(diagnosis)).limit(1).execute().data)
    return rows[0] if rows and rows[0].get("medicines", "").strip() else None
