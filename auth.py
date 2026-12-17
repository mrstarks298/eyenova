import re
import time
from functools import wraps
from flask import session, redirect, url_for, jsonify, request, current_app
from db import supabase

# ---- Login throttling (in memory: fine for one process, use Redis for many) ----
MAX_FAILS = 5
LOCK_SECONDS = 300
_fails = {}  # key -> (count, first_fail_time)


def _key(user_id):
    return f"{request.remote_addr}|{user_id.lower()}"


def is_locked(user_id):
    count, since = _fails.get(_key(user_id), (0, 0))
    if count >= MAX_FAILS and time.time() - since < LOCK_SECONDS:
        return True
    if count >= MAX_FAILS:           # lock expired
        _fails.pop(_key(user_id), None)
    return False


def record_fail(user_id):
    count, since = _fails.get(_key(user_id), (0, time.time()))
    _fails[_key(user_id)] = (count + 1, since)


def clear_fails(user_id):
    _fails.pop(_key(user_id), None)


# ---- Password rules ----
def password_problem(pw):
    """Return a message if the password is too weak, otherwise None."""
    if len(pw) < 8:
        return "Password must be at least 8 characters."
    if not re.search(r"[A-Za-z]", pw) or not re.search(r"\d", pw):
        return "Password must contain at least one letter and one digit."
    return None


# ---- Route protection ----
def login_required(roles=None):
    """Require a logged-in user, optionally restricted to the given roles."""
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = session.get("user")
            if user:
                # Session cookies may outlive an account disable or role change.
                try:
                    rows = (supabase.table("users").select("id,full_name,role,is_active")
                            .eq("id", user["id"]).limit(1).execute().data)
                except Exception:
                    current_app.logger.exception("Could not validate the current account")
                    if request.path.startswith("/api/"):
                        return jsonify(error="Unable to verify your account. Please try again."), 503
                    return "Unable to verify your account. Please try again.", 503
                account = rows[0] if rows else None
                if not account or not account["is_active"]:
                    session.clear()
                    user = None
                else:
                    user = {"id": account["id"], "name": account["full_name"], "role": account["role"]}
                    session["user"] = user
            if not user:
                if request.path.startswith("/api/"):
                    return jsonify(error="Not logged in"), 401
                return redirect(url_for("pages.login"))
            if roles and user["role"] not in roles:
                if request.path.startswith("/api/"):
                    return jsonify(error="Not allowed"), 403
                return redirect(url_for("pages.dashboard"))
            return fn(*args, **kwargs)
        return wrapper
    return decorator
