import os
from dotenv import load_dotenv

load_dotenv()  # read .env so secrets stay out of source control

SECRET_KEY = os.environ["FLASK_SECRET_KEY"]                 # signs the session cookie
SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_SERVICE_KEY = os.environ["SUPABASE_SERVICE_KEY"]   # sb_secret_... or legacy service_role; server-side only

IS_PRODUCTION = (os.getenv("APP_ENV") == "production" or os.getenv("VERCEL") == "1"
                 or os.getenv("RENDER") == "true")
# Leave room below Vercel's default 4.5 MB function request limit.
MAX_REQUEST_BYTES = (4 if os.getenv("VERCEL") == "1" else 8) * 1024 * 1024
