"""Account management and JSON backup."""
import json
from datetime import datetime, timezone
from flask import Blueprint, request, jsonify, session, Response
from werkzeug.security import generate_password_hash, check_password_hash
from db import supabase, log_action
from auth import login_required, password_problem

bp = Blueprint("admin", __name__)
USER_COLS = "id,full_name,user_id,role,is_active,created_at"


# ---- own password (any logged-in user) ----
@bp.route("/api/me/password", methods=["POST"])
@login_required()
def change_own_password():
    d = request.get_json(silent=True) or {}
    me = supabase.table("users").select("password_hash").eq("id", session["user"]["id"]).execute().data[0]
    if not check_password_hash(me["password_hash"], d.get("current", "")):
        return jsonify(error="Current password is wrong."), 400
    problem = password_problem(d.get("new", ""))
    if problem:
        return jsonify(error=problem), 400
    supabase.table("users").update({"password_hash": generate_password_hash(d["new"]), "recovery_code_hash": None}) \
        .eq("id", session["user"]["id"]).execute()
    log_action(session["user"]["id"], "change_password")
    return jsonify(ok=True)


# ---- user management (admin only) ----
@bp.route("/api/admin/users")
@login_required(["admin"])
def list_users():
    return jsonify(supabase.table("users").select(USER_COLS).order("created_at").execute().data)


@bp.route("/api/admin/users", methods=["POST"])
@login_required(["admin"])
def create_user():
    d = request.get_json(silent=True) or {}
    name, uid = d.get("full_name", "").strip(), d.get("user_id", "").strip()
    role = d.get("role", "doctor")
    if not name or not uid:
        return jsonify(error="Name and User ID are required."), 400
    if role not in ("doctor", "staff", "admin"):
        return jsonify(error="Invalid role."), 400
    problem = password_problem(d.get("password", ""))
    if problem:
        return jsonify(error=problem), 400
    if supabase.table("users").select("id").eq("user_id", uid).execute().data:
        return jsonify(error="That User ID is already taken."), 409
    supabase.table("users").insert({
        "full_name": name, "user_id": uid, "role": role,
        "password_hash": generate_password_hash(d["password"]),
    }).execute()
    log_action(session["user"]["id"], "create_user", f"{uid} ({role})")
    return jsonify(ok=True), 201


@bp.route("/api/admin/users/<uid>/active", methods=["PATCH"])
@login_required(["admin"])
def set_active(uid):
    if uid == session["user"]["id"]:
        return jsonify(error="You cannot disable your own account."), 400
    active = bool((request.get_json(silent=True) or {}).get("is_active"))
    supabase.table("users").update({"is_active": active}).eq("id", uid).execute()
    log_action(session["user"]["id"], "enable_user" if active else "disable_user", uid)
    return jsonify(ok=True)


@bp.route("/api/admin/users/<uid>/password", methods=["POST"])
@login_required(["admin"])
def reset_password(uid):
    pw = (request.get_json(silent=True) or {}).get("password", "")
    problem = password_problem(pw)
    if problem:
        return jsonify(error=problem), 400
    supabase.table("users").update({"password_hash": generate_password_hash(pw), "recovery_code_hash": None}).eq("id", uid).execute()
    log_action(session["user"]["id"], "reset_password", uid)
    return jsonify(ok=True)


# ---- backup (download only; restore is not built) ----
@bp.route("/api/backup")
@login_required(["doctor", "admin"])
def backup():
    tables = {
        "patients": "*", "prescriptions": "*", "dataset_versions": "*",
        "doctor_settings": "*", "users": USER_COLS,   # never export password hashes
        "doctor_rx_mappings": "*",
        "doctor_prescription_templates": "*",
        "prescription_formats": "*", "patient_queue": "*", "dispensing": "*", "bills": "*",
    }
    # Fetch every page; Supabase can cap the number of rows in one response.
    data = {}
    for name, cols in tables.items():
        rows, offset = [], 0
        while True:
            query = supabase.table(name).select(cols)
            if session["user"]["role"] == "doctor":
                owner = session["user"]["id"]
                if name in ("doctor_settings", "prescriptions", "doctor_rx_mappings", "doctor_prescription_templates", "prescription_formats"):
                    query = query.eq("doctor_id", owner)
                elif name == "users":
                    query = query.eq("id", owner)
                elif name == "dataset_versions":
                    query = query.or_(f"and(kind.eq.diagnosis,doctor_id.is.null),and(kind.eq.rx,doctor_id.eq.{owner})")
            page = (query.order("doctor_id" if name in ("doctor_settings", "doctor_prescription_templates") else "id")
                    .range(offset, offset + 499).execute().data)
            if not page:
                break
            rows.extend(page)
            offset += len(page)
        data[name] = rows
    data["exported_at"] = datetime.now(timezone.utc).isoformat()
    log_action(session["user"]["id"], "backup_download")
    stamp = datetime.now().strftime("%Y%m%d_%H%M")
    return Response(json.JSONEncoder(default=str).iterencode(data), mimetype="application/json",
                    headers={"Content-Disposition": f"attachment; filename=eyenova_backup_{stamp}.json"})
