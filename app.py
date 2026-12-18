from datetime import timedelta
from flask import Flask, request, jsonify
import config
from routes_pages import bp as pages_bp
from routes_clinical import bp as clinical_bp
from routes_data import bp as data_bp
from routes_admin import bp as admin_bp
from routes_templates import bp as templates_bp
from routes_mentor import bp as mentor_bp


def create_app():
    app = Flask(__name__)
    app.secret_key = config.SECRET_KEY
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,          # JS cannot read the session cookie
        SESSION_COOKIE_SECURE=config.IS_PRODUCTION,
        SESSION_COOKIE_SAMESITE="Lax",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=10),
        MAX_CONTENT_LENGTH=config.MAX_REQUEST_BYTES,
    )

    @app.before_request
    def block_cross_site_writes():
        # Every state-changing API call must come from our own JS (api() adds this
        # header). A forged cross-site form post cannot set a custom header.
        if request.path.startswith("/api/") and request.method in ("POST", "PUT", "PATCH", "DELETE"):
            if request.headers.get("X-Requested-With") != "fetch":
                return jsonify(error="Bad request"), 400

    @app.errorhandler(413)
    def too_big(_):
        limit = app.config['MAX_CONTENT_LENGTH'] // (1024 * 1024)
        return jsonify(error=f"Request is too large (limit {limit} MB)."), 413

    @app.route('/health')
    def health():
        # Hosting liveness check; no secrets or database records are returned.
        return jsonify(status='ok')

    for bp in (pages_bp, clinical_bp, data_bp, admin_bp, templates_bp, mentor_bp):
        app.register_blueprint(bp)
    return app


app = create_app()

if __name__ == "__main__":
    app.run(debug=not config.IS_PRODUCTION)
