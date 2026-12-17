from datetime import datetime, timezone
from flask import Blueprint, jsonify, request, session, current_app
from auth import login_required
from db import supabase, log_action
from prescription_template import defaults, validate_template

bp = Blueprint('templates', __name__)


@bp.route('/api/prescription-template', methods=['GET', 'PUT'])
@login_required(['doctor'])
def prescription_template():
    doctor_id = session['user']['id']
    if request.method == 'GET':
        try:
            rows = (supabase.table('doctor_prescription_templates').select('*')
                    .eq('doctor_id', doctor_id).limit(1).execute().data)
        except Exception:
            current_app.logger.exception('Could not load prescription template')
            return jsonify(error='Could not load your template. Run migration 003 in Supabase if it has not been applied.'), 503
        return jsonify(template=rows[0] if rows else None, defaults=defaults(session['user']['name']))
    try:
        template = validate_template(request.get_json(silent=True))
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    try:
        rows = supabase.table('doctor_prescription_templates').upsert({
            **template, 'doctor_id': doctor_id, 'updated_at': datetime.now(timezone.utc).isoformat(),
        }, on_conflict='doctor_id').execute().data
    except Exception:
        current_app.logger.exception('Could not save prescription template')
        return jsonify(error='Could not save your template. Check the database connection and migration 003.'), 503
    log_action(doctor_id, 'save_prescription_template')
    return jsonify(template=rows[0])
