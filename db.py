from supabase import create_client
import config

# Single shared client. It uses the service key, so only the backend may touch it.
supabase = create_client(config.SUPABASE_URL, config.SUPABASE_SERVICE_KEY)


def log_action(user_id, action, detail=""):
    """Append an audit entry. Failure to log must never break the request."""
    try:
        supabase.table("audit_log").insert(
            {"user_id": user_id, "action": action, "detail": str(detail)[:500]}
        ).execute()
    except Exception:
        pass
