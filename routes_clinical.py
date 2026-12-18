"""Patient search, prescriptions, per-doctor settings, diagnosis suggestions."""
import re
from datetime import datetime, timezone
from flask import Blueprint, request, jsonify, session
from db import supabase, log_action
from auth import login_required
from diagnosis import suggest, rx_for, recognize, active_version
from prescription_template import clean_pages

bp = Blueprint("clinical", __name__)
DOCTOR = ["doctor"]

PATIENT_COLS = "id,patient_code,first_name,surname,age,sex,village,mobile"


@bp.route("/api/patients")
@login_required(DOCTOR)
def search_patients():
    q = request.args.get("q", "").strip()
    # Strip characters that have meaning inside a PostgREST or_() filter
    q = re.sub(r"[,()%*\\]", " ", q)[:60].strip()
    query = supabase.table("patients").select(PATIENT_COLS)
    if q:
        cols = ["first_name", "surname", "village", "mobile", "patient_code"]
        query = query.or_(",".join(f"{c}.ilike.%{q}%" for c in cols))
    return jsonify(query.order("created_at", desc=True).limit(25).execute().data)


# ---------------- prescriptions ----------------
def _clean(d):
    """Pick only the fields we store, with basic type checks."""
    exam = d.get("exam") if isinstance(d.get("exam"), dict) else {}
    strokes = d.get("strokes") if isinstance(d.get("strokes"), list) else []
    return {
        "exam": {str(k)[:40]: str(v)[:5000] for k, v in exam.items()},
        "strokes": strokes[:5000],
        "final_diagnosis": str(d.get("final_diagnosis", ""))[:1000],
        "rx_text": str(d.get("rx_text", ""))[:5000],
        "continuation_pages": clean_pages(d.get("continuation_pages", [])),
    }


@bp.route("/api/prescriptions", methods=["POST"])
@login_required(DOCTOR)
def create_rx():
    d = request.get_json(silent=True) or {}
    if not d.get("patient_id"):
        return jsonify(error="Select a patient first."), 400
    try:
        row = {**_clean(d), "patient_id": d["patient_id"], "doctor_id": session["user"]["id"]}
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    try:
        res = supabase.table("prescriptions").insert(row).execute()
    except Exception:
        return jsonify(error="Could not save. Check that the patient exists."), 400
    log_action(session["user"]["id"], "create_prescription", d["patient_id"])
    return jsonify(id=res.data[0]["id"]), 201


@bp.route("/api/prescriptions/<rid>", methods=["PUT"])
@login_required(DOCTOR)
def update_rx(rid):
    d = request.get_json(silent=True) or {}
    if not d.get("patient_id"):
        return jsonify(error="Select a patient first."), 400
    try:
        cleaned = _clean(d)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    # Doctors may only edit their own prescriptions
    res = (supabase.table("prescriptions").update(
        {**cleaned, "mentor_document": None, "updated_at": datetime.now(timezone.utc).isoformat()})
        .eq("id", rid).eq("doctor_id", session["user"]["id"])
        .eq("patient_id", d["patient_id"]).execute())
    if not res.data:
        return jsonify(error="Prescription not found."), 404
    log_action(session["user"]["id"], "update_prescription", rid)
    return jsonify(id=rid)


@bp.route("/api/patients/<pid>/prescriptions")
@login_required(DOCTOR)
def patient_history(pid):
    res = (supabase.table("prescriptions")
           .select("id,final_diagnosis,created_at,doctor_id")
           .eq("patient_id", pid).order("created_at", desc=True).limit(50).execute())
    return jsonify(res.data)


@bp.route("/api/prescriptions/<rid>")
@login_required(DOCTOR)
def get_rx(rid):
    res = supabase.table("prescriptions").select("*").eq("id", rid).limit(1).execute()
    if not res.data:
        return jsonify(error="Not found"), 404
    return jsonify(res.data[0])


# ---------------- diagnosis assistance ----------------
@bp.route("/api/diagnosis/recognize", methods=["POST"])
@login_required(DOCTOR)
def recognize_symptoms():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("text"), str):
        return jsonify(error="Enter complaints and history first."), 400
    return jsonify(recognize(data["text"][:5000]))


@bp.route("/api/diagnosis/suggest", methods=["POST"])
@login_required(DOCTOR)
def diagnosis_suggest():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("text"), str):
        return jsonify(error="Enter complaints and history first."), 400
    for field in ("confirmed_symptoms", "confirmed_risks"):
        values = data.get(field)
        if not isinstance(values, list) or len(values) > 200 or any(not isinstance(x, str) for x in values):
            return jsonify(error="Review and confirm the recognized symptoms and risk factors first."), 400
    dataset = active_version("diagnosis")
    if not dataset:
        return jsonify(error="The administrator needs to upload the shared symptom file first."), 400
    if data.get("dataset_version") != dataset["id"]:
        return jsonify(error="The shared symptom file changed. Recognize and confirm the symptoms again."), 409
    return jsonify(suggest(data["text"][:5000], session["user"]["id"],
                          confirmed_symptoms=data["confirmed_symptoms"], confirmed_risks=data["confirmed_risks"],
                          dataset=dataset))


@bp.route("/api/diagnosis/rx")
@login_required(DOCTOR)
def diagnosis_rx():
    r = rx_for(request.args.get("name", ""), session["user"]["id"])
    return jsonify(r) if r else (jsonify(error="No Rx mapping"), 404)


# ---------------- per-doctor settings ----------------
SETTING_KEYS = ("fonts", "phrases", "paper", "header_footer")


@bp.route("/api/settings")
@login_required(DOCTOR)
def get_settings():
    res = (supabase.table("doctor_settings").select("*")
           .eq("doctor_id", session["user"]["id"]).limit(1).execute())
    row = res.data[0] if res.data else {}
    return jsonify({k: row.get(k) for k in SETTING_KEYS})


@bp.route("/api/settings", methods=["PUT"])
@login_required(DOCTOR)
def put_settings():
    d = request.get_json(silent=True) or {}
    update = {k: d[k] for k in SETTING_KEYS if k in d}
    if "paper" in update and update["paper"]:
        img = update["paper"].get("image", "")
        if img and not re.match(r"^data:image/(png|jpeg);base64,", img):
            return jsonify(error="Paper must be a JPG or PNG image."), 400
        if len(img) > 5_000_000:
            return jsonify(error="Paper image is too large."), 400
    if "phrases" in update and update["phrases"] is not None:
        if not isinstance(update["phrases"], list):
            return jsonify(error="Invalid phrases."), 400
        update["phrases"] = [str(p)[:120] for p in update["phrases"]][:100]
    update.update(doctor_id=session["user"]["id"],
                  updated_at=datetime.now(timezone.utc).isoformat())
    supabase.table("doctor_settings").upsert(update, on_conflict="doctor_id").execute()
    return jsonify(ok=True)
