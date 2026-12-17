"""Diagnosis / Rx Excel modules: upload, validation, versions, restore."""
from flask import Blueprint, request, jsonify, session, send_file, current_app
from db import supabase, log_action
from auth import login_required
from excel_io import parse_workbook, rows_to_xlsx, SPEC
from diagnosis import active_version, norm, scoped_versions, doctor_mappings

bp = Blueprint("data", __name__)
READERS = ["doctor", "admin"]


def _owner(kind):
    return session["user"]["id"] if kind == "rx" else None


def _access(kind, write=False):
    if kind not in SPEC:
        return jsonify(error="Unknown dataset"), 404
    role = session["user"]["role"]
    if (kind == "rx" and role != "doctor") or (kind == "diagnosis" and write and role != "admin"):
        return jsonify(error="Only administrators can change shared symptoms." if kind == "diagnosis"
                       else "Medicine mappings belong to individual doctors."), 403


@bp.route("/api/datasets/<kind>/versions")
@login_required(READERS)
def list_versions(kind):
    error = _access(kind)
    if error:
        return error
    res = (scoped_versions(kind, _owner(kind), "id,version_no,filename,row_count,is_active,created_at")
           .eq("kind", kind).order("version_no", desc=True).execute())
    return jsonify(res.data)


@bp.route("/api/datasets/<kind>/active")
@login_required(READERS)
def active(kind):
    error = _access(kind)
    if error:
        return error
    v = active_version(kind, _owner(kind))
    if kind == "rx":
        return jsonify(version={k: v[k] for k in ("id", "version_no", "filename")} if v else None,
                       rows=doctor_mappings(_owner(kind)))
    if not v:
        return jsonify(version=None, rows=[])
    rows = v["rows"]
    if kind == "diagnosis":
        # Flag diagnoses that already have an Rx mapping
        rx_names = {norm(r["diagnosis"]) for r in doctor_mappings(session["user"]["id"])
                    if r.get("medicines", "").strip()} if session["user"]["role"] == "doctor" else set()
        rows = [{**r, "has_rx": norm(r["diagnosis"]) in rx_names} for r in rows]
    return jsonify(version={"id": v["id"], "version_no": v["version_no"], "filename": v["filename"]},
                   rows=rows)


def _get_version(kind, vid):
    res = (scoped_versions(kind, _owner(kind))
           .eq("id", vid).eq("kind", kind).limit(1).execute())
    return res.data[0] if res.data else None


@bp.route("/api/datasets/<kind>/versions/<vid>")
@login_required(READERS)
def preview_version(kind, vid):
    error = _access(kind)
    if error:
        return error
    v = _get_version(kind, vid)
    if not v:
        return jsonify(error="Version not found"), 404
    return jsonify(version_no=v["version_no"], filename=v["filename"], rows=v["rows"])


@bp.route("/api/datasets/<kind>/versions/<vid>/download")
@login_required(READERS)
def download_version(kind, vid):
    error = _access(kind)
    if error:
        return error
    v = _get_version(kind, vid)
    if not v:
        return jsonify(error="Version not found"), 404
    buf = rows_to_xlsx(kind, v["rows"])
    return send_file(buf, as_attachment=True, download_name=f"{kind}_v{v['version_no']}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp.route("/api/datasets/<kind>/upload", methods=["POST"])
@login_required(READERS)
def upload(kind):
    error = _access(kind, write=True)
    if error:
        return error
    f = request.files.get("file")
    if not f or not f.filename.lower().endswith(".xlsx"):
        return jsonify(error="Please choose an .xlsx file.", problems=[]), 400

    rows, problems = parse_workbook(f.read(), kind)
    if problems:
        # Nothing is saved unless the whole file is valid
        return jsonify(error="Validation failed. Nothing was changed.", problems=problems), 422

    # The database function serializes uploads and activates inside one transaction.
    try:
        ins = supabase.rpc("publish_dataset_version", {
            "p_kind": kind, "p_filename": f.filename[:200], "p_rows": rows,
            "p_uploaded_by": session["user"]["id"],
            "p_doctor_id": _owner(kind),
        }).execute()
    except Exception:
        current_app.logger.exception("Dataset publication failed")
        return jsonify(error="Could not activate the upload. The previous dataset was kept."), 503
    version = ins.data[0]
    next_no = version["version_no"]
    log_action(session["user"]["id"], f"upload_{kind}", f"v{next_no}, {len(rows)} rows")
    return jsonify(version_no=next_no, row_count=len(rows), id=version["id"]), 201


@bp.route("/api/datasets/<kind>/versions/<vid>/activate", methods=["POST"])
@login_required(READERS)
def activate(kind, vid):
    error = _access(kind, write=True)
    if error:
        return error
    v = _get_version(kind, vid)
    if not v:
        return jsonify(error="Version not found"), 404
    try:
        supabase.rpc("activate_dataset_version", {"p_kind": kind, "p_id": vid,
                     "p_actor_id": session["user"]["id"], "p_doctor_id": _owner(kind)}).execute()
    except Exception:
        current_app.logger.exception("Dataset restore failed")
        return jsonify(error="Could not restore this version. The previous dataset was kept."), 503
    log_action(session["user"]["id"], f"restore_{kind}", f"v{v['version_no']}")
    return jsonify(ok=True)


@bp.route("/api/datasets/rx/download")
@login_required(["doctor"])
def download_current_rx():
    return send_file(rows_to_xlsx("rx", doctor_mappings(session["user"]["id"])),
                     as_attachment=True, download_name="my_medicines.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp.route("/api/rx-mappings", methods=["POST"])
@bp.route("/api/rx-mappings/<mapping_id>", methods=["PUT"])
@login_required(["doctor"])
def save_mapping(mapping_id=None):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Expected mapping fields."), 400
    fields = {}
    for key, limit in (("diagnosis", 1000), ("medicines", 5000), ("advice", 5000), ("review_after", 500)):
        value = data.get(key, "")
        if not isinstance(value, str) or len(value) > limit:
            return jsonify(error=f"Invalid {key}. Maximum {limit} characters."), 400
        fields["p_" + key] = value.strip()
    if not fields["p_diagnosis"]:
        return jsonify(error="Disease / diagnosis is required."), 400
    try:
        result = supabase.rpc("save_doctor_rx_mapping", {
            "p_doctor_id": session["user"]["id"], "p_id": mapping_id, **fields,
        }).execute()
    except Exception as exc:
        if getattr(exc, "code", None) == "23505":
            return jsonify(error="You already have a mapping for this disease. Edit that entry."), 409
        if getattr(exc, "code", None) == "22P02":
            return jsonify(error="Invalid mapping ID."), 400
        current_app.logger.exception("Medicine mapping save failed")
        return jsonify(error="Could not save this mapping. Check the database migration and try again."), 503
    if not result.data:
        return jsonify(error="Mapping not found."), 404
    log_action(session["user"]["id"], "update_rx_mapping" if mapping_id else "create_rx_mapping",
               result.data[0]["id"])
    return jsonify(result.data[0]), 200 if mapping_id else 201
