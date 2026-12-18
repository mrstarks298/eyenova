from flask import Blueprint, render_template, request, session, redirect, url_for
from werkzeug.security import check_password_hash
from db import supabase, log_action
from auth import login_required, is_locked, record_fail, clear_fails

bp = Blueprint("pages", __name__)
DOCTOR_SIDE = ["doctor", "admin"]
APP_ROLES = ["doctor", "staff", "admin"]


@bp.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "GET":
        return render_template("login.html")

    uid = request.form.get("user_id", "").strip()
    pw = request.form.get("password", "")
    if is_locked(uid):
        return render_template("login.html", error="Too many attempts. Try again in a few minutes."), 429

    res = supabase.table("users").select("*").eq("user_id", uid).limit(1).execute()
    user = res.data[0] if res.data else None
    # One message for every failure so IDs cannot be guessed
    if not user or not user["is_active"] or not check_password_hash(user["password_hash"], pw):
        record_fail(uid)
        return render_template("login.html", error="Invalid ID or password."), 401
    if user["role"] not in APP_ROLES:
        return render_template("login.html", error="This account cannot use the app."), 403

    clear_fails(uid)
    session.clear()
    session.permanent = True
    session["user"] = {"id": user["id"], "name": user["full_name"], "role": user["role"]}
    log_action(user["id"], "login")
    return redirect(url_for("pages.dashboard"))


@bp.route("/logout")
def logout():
    if session.get("user"):
        log_action(session["user"]["id"], "logout")
    session.clear()
    return redirect(url_for("pages.login"))


def _page(template, title):
    return render_template(template, user=session["user"], title=title)


@bp.route("/")
@login_required(APP_ROLES)
def dashboard():
    return render_template('mentor.html', user=session['user'], start_screen='dash')


@bp.route("/intake")
@login_required(["doctor"])        # only doctors write prescriptions
def intake():
    return render_template('mentor.html', user=session['user'], start_screen='intake')


@bp.route('/advanced-intake')
@login_required(['doctor'])
def advanced_intake():
    return _page('intake.html', 'Advanced Patient Intake')


@bp.route("/paper")
@login_required(["doctor"])
def paper():
    return _page("paper.html", "Prescription Paper")


@bp.route("/diagnosis-file")
@login_required(DOCTOR_SIDE)
def diagnosis_file():
    return render_template("dataset.html", user=session["user"], kind="diagnosis",
                           title="Shared Symptoms & Diseases")


@bp.route("/rx-file")
@login_required(["doctor"])
def rx_file():
    return render_template("dataset.html", user=session["user"], kind="rx",
                           title="My Medicines & Disease Mappings")


@bp.route("/users")
@login_required(DOCTOR_SIDE)
def users():
    return _page("users.html", "Users & Backup")
