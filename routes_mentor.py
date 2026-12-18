"""Server persistence for the mentor's doctor/staff interface."""
from datetime import datetime, timezone
import hashlib
import hmac
import math
import re
import secrets
from uuid import UUID

from flask import Blueprint, jsonify, request, session, current_app
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.exceptions import HTTPException
from auth import login_required, password_problem, is_locked, record_fail, clear_fails
from db import supabase, log_action
from prescription_template import defaults, validate_template
from mentor_document import clean_document, rx_lines
from mentor_ranking import suggest_mentor
from diagnosis import active_version
import config

bp = Blueprint('mentor', __name__)
READERS = ['doctor', 'staff', 'admin']
STAFF = ['staff', 'admin']
PATIENT_FIELDS = 'id,patient_code,first_name,surname,age,sex,village,mobile,aadhaar_last4,created_at'


@bp.route('/api/mentor/diagnosis/suggest', methods=['POST'])
@login_required(['doctor'])
def mentor_diagnosis():
    data = body()
    clinical = text(data,'text',5000)
    chief = text(data,'chief',5000)
    for key in ['confirmed_symptoms','confirmed_risks']:
        if not isinstance(data.get(key),list) or len(data[key]) > 200 or any(not isinstance(v,str) for v in data[key]):
            raise ValueError('Confirm recognized symptoms and risk factors first.')
    dataset = active_version('diagnosis')
    if not dataset:
        raise ValueError('The administrator needs to upload the shared symptom file.')
    if data.get('dataset_version') != dataset['id']:
        return jsonify(error='The shared file changed. Recognize and confirm the symptoms again.'),409
    return jsonify(suggest_mentor(clinical,chief,session['user']['id'],dataset,data['confirmed_symptoms'],data['confirmed_risks']))


@bp.errorhandler(ValueError)
def invalid(error):
    return jsonify(error=str(error)), 400


@bp.errorhandler(Exception)
def unavailable(error):
    if isinstance(error, HTTPException):
        return jsonify(error=error.description), error.code
    code = str(getattr(error, 'code', ''))
    message = str(getattr(error, 'message', ''))
    if code == '23505':
        return jsonify(error='This entry already exists. Refresh the screen before trying again.'), 409
    if 'Prescription changed' in message or 'dispensed prescription' in message:
        return jsonify(error='This prescription changed or has already been dispensed. Refresh and start a new visit if needed.'), 409
    current_app.logger.error('Mentor database operation failed: %s', type(error).__name__)
    return jsonify(error='Could not complete this database operation. Check the connection and run migration 004 if it is missing.'), 503


def body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ValueError('Expected a JSON object.')
    return data


def uid(value):
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        raise ValueError('Invalid record ID.') from None


def text(data, key, limit, required=False):
    value = data.get(key, '')
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f'{key.replace("_", " ").title()} must be text up to {limit} characters.')
    return value.strip()


def all_rows(table, columns='*', filters=None, order='id'):
    rows, offset = [], 0
    while True:
        query = supabase.table(table).select(columns)
        for key, value in (filters or {}).items():
            query = query.eq(key, value)
        page = query.order(order).range(offset, offset + 499).execute().data
        if not page:
            return rows
        rows.extend(page)
        offset += len(page)


def timestamp(value):
    if not value:
        return 0
    return int(datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp() * 1000)


def names():
    return {r['id']: r['full_name'] for r in all_rows('users', 'id,full_name')}


def patients():
    return {r['id']: r for r in all_rows('patients', PATIENT_FIELDS)}


def patient_view(row):
    return {'id': row['id'], 'pid': row['patient_code'], 'name': row['first_name'], 'surname': row['surname'],
            'age': row.get('age') if row.get('age') is not None else '', 'sex': row.get('sex') or '',
            'village': row.get('village') or '', 'mobile': row.get('mobile') or '', 'a4': row.get('aadhaar_last4') or '',
            'created': timestamp(row.get('created_at'))}


def queue_view(row, people=None, actors=None):
    people, actors = people if people is not None else patients(), actors if actors is not None else names()
    return {'id': row['id'], 'pid': people[row['patient_id']]['patient_code'], 'patient_id': row['patient_id'],
            'day': row['day'], 'no': row['queue_no'], 'type': row['visit_type'],
            'ts': timestamp(row['created_at']), 'by': actors.get(row['created_by'], '')}


@bp.route('/api/mentor/patients', methods=['GET', 'POST'])
@login_required(READERS)
def patient_records():
    if request.method == 'GET':
        filters = {'patient_code': request.args['code']} if request.args.get('code') else {}
        return jsonify([patient_view(r) for r in all_rows('patients', PATIENT_FIELDS, filters)])
    if session['user']['role'] not in STAFF:
        return jsonify(error='Staff access required.'), 403
    data = body()
    first, surname = text(data, 'name', 100, True), text(data, 'surname', 100, True)
    village, mobile = text(data, 'village', 300, True), text(data, 'mobile', 20, True)
    mobile = re.sub(r'^(?:\+91|91|0)(?=\d{10}$)', '', re.sub(r'[\s-]', '', mobile))
    if not re.fullmatch(r'[6-9]\d{9}', mobile):
        raise ValueError('Enter a 10-digit mobile number.')
    age = data.get('age')
    if age in ('', None):
        age = None
    elif isinstance(age, bool) or not re.fullmatch(r'\d{1,3}', str(age)) or not 0 <= int(age) <= 120:
        raise ValueError('Age must be a whole number between 0 and 120.')
    else:
        age = int(age)
    sex = text(data, 'sex', 10)
    if sex not in ('', 'Male', 'Female', 'Other'):
        raise ValueError('Choose Male, Female or Other, or leave sex empty.')
    aadhaar = re.sub(r'[\s-]', '', text(data, 'aadhaar', 20))
    if aadhaar and not re.fullmatch(r'\d{12}', aadhaar):
        raise ValueError('Aadhaar must contain 12 digits or be empty.')
    digest = hmac.new(config.SECRET_KEY.encode(), ('aadhaar:' + aadhaar).encode(), hashlib.sha256).hexdigest() if aadhaar else None
    result = supabase.rpc('mentor_register_patient', {'p_actor_id': session['user']['id'],
        'p_first_name': first, 'p_surname': surname, 'p_age': age, 'p_sex': sex, 'p_village': village,
        'p_mobile': mobile, 'p_aadhaar_hash': digest, 'p_aadhaar_last4': aadhaar[-4:] if aadhaar else ''}).execute().data
    response = {'duplicate': result['duplicate'], 'patient': patient_view(result['patient'])}
    if result.get('queue'):
        response['queue'] = queue_view(result['queue'], {result['patient']['id']: result['patient']},
                                       {session['user']['id']: session['user']['name']})
    log_action(session['user']['id'], 'register_patient' if not result['duplicate'] else 'find_duplicate_patient')
    return jsonify(response), 200 if result['duplicate'] else 201


@bp.route('/api/mentor/queue', methods=['GET', 'POST'])
@login_required(READERS)
def queue_records():
    if request.method == 'POST':
        if session['user']['role'] not in STAFF:
            return jsonify(error='Staff access required.'), 403
        data = body()
        result = supabase.rpc('mentor_queue_patient', {'p_actor_id': session['user']['id'],
            'p_patient_id': uid(data.get('patient_id')), 'p_type': 'Follow-up'}).execute().data
        log_action(session['user']['id'], 'queue_patient')
        return jsonify(dup=result['duplicate'], entry=queue_view(result['entry']))
    people, actors = patients(), names()
    return jsonify([queue_view(r, people, actors) for r in all_rows('patient_queue')])


def visit_view(row, people, actors):
    return {'id': row['id'], 'pid': people[row['patient_id']]['patient_code'], 'patient_id': row['patient_id'],
            'ts': timestamp(row['created_at']), 'by': actors.get(row['doctor_id'], ''),
            'chief': (row.get('exam') or {}).get('complaints', ''), 'impr': row.get('final_diagnosis') or '',
            'rx': row.get('rx_text') or '', 'doctor_id': row['doctor_id']}


@bp.route('/api/mentor/visits', methods=['GET', 'POST'])
@login_required(READERS)
def visits():
    if request.method == 'GET':
        people, actors = patients(), names()
        filters = {'patient_id': uid(request.args['patient_id'])} if request.args.get('patient_id') else {}
        rows = all_rows('prescriptions', 'id,patient_id,doctor_id,exam,final_diagnosis,rx_text,created_at', filters)
        # The editor document is fetched separately, never exposed to staff here.
        return jsonify([visit_view(r, people, actors) for r in rows])
    if session['user']['role'] != 'doctor':
        return jsonify(error='Only doctors can save prescriptions.'), 403
    data = body()
    document = clean_document(data.get('document'))
    exam = data.get('exam')
    keys = ['complaints','systemic','ocular_surgery','va_od','va_os','sle_od','sle_os',
            'acceptance_od','acceptance_os','fundus_od','fundus_os','impression','rx']
    if not isinstance(exam, dict):
        raise ValueError('Invalid examination data.')
    exam = {key: text(exam, key, 5000) for key in keys}
    patient_id = uid(data.get('patient_id'))
    row = {'patient_id': patient_id, 'doctor_id': session['user']['id'], 'exam': exam,
           'final_diagnosis': exam['impression'], 'rx_text': exam['rx'], 'mentor_document': document}
    if data.get('id'):
        row['updated_at'] = datetime.now(timezone.utc).isoformat()
        result = (supabase.table('prescriptions').update(row).eq('id', uid(data['id']))
                  .eq('doctor_id', session['user']['id']).eq('patient_id', patient_id).execute().data)
        if not result:
            return jsonify(error='Your prescription was not found for this patient.'), 404
    else:
        result = supabase.table('prescriptions').insert(row).execute().data
    log_action(session['user']['id'], 'save_mentor_prescription', result[0]['id'])
    return jsonify(id=result[0]['id'])


@bp.route('/api/mentor/visits/<record_id>')
@login_required(['doctor'])
def visit_document(record_id):
    rows = (supabase.table('prescriptions').select('*').eq('id', uid(record_id))
            .eq('doctor_id', session['user']['id']).limit(1).execute().data)
    if not rows:
        return jsonify(error='Your prescription was not found.'), 404
    return jsonify(rows[0])


def dispensing_view(row, people, actors):
    return {'id': row['id'], 'pid': people[row['patient_id']]['patient_code'], 'visitId': row['prescription_id'],
            'idx': row['line_index'], 'medicine': row['medicine'], 'dose': row['dosage'], 'qty': row['quantity'],
            'ts': timestamp(row['created_at']), 'by': actors.get(row['dispensed_by'], '')}


@bp.route('/api/mentor/dispensing', methods=['GET', 'POST'])
@login_required(STAFF)
def dispensing():
    if request.method == 'GET':
        people, actors = patients(), names()
        return jsonify([dispensing_view(r, people, actors) for r in all_rows('dispensing')])
    data = body()
    record_id = uid(data.get('prescription_id'))
    saved = supabase.table('prescriptions').select('id,rx_text').eq('id', record_id).limit(1).execute().data
    if not saved:
        return jsonify(error='Prescription not found.'), 404
    lines, items = rx_lines(saved[0]['rx_text']), data.get('items')
    if not isinstance(items, list) or not 1 <= len(items) <= 100:
        raise ValueError('Tick the medicines being given.')
    clean, selected = [], set()
    for item in items:
        if not isinstance(item, dict):
            raise ValueError('Invalid dispensing selection.')
        index, quantity = item.get('index'), item.get('quantity')
        if (type(index) is not int or not 0 <= index < len(lines) or index in selected
                or type(quantity) is not int or not 1 <= quantity <= 9999):
            raise ValueError('Choose each medicine once and enter a quantity between 1 and 9999.')
        selected.add(index)
        clean.append({'line_index': index, 'medicine': lines[index]['name'], 'dosage': lines[index]['dose'], 'quantity': quantity})
    result = supabase.rpc('mentor_dispense', {'p_actor_id': session['user']['id'], 'p_prescription_id': record_id,
        'p_expected_rx': saved[0]['rx_text'], 'p_items': clean}).execute().data
    log_action(session['user']['id'], 'dispense_medicines', record_id)
    return jsonify(count=len(result))


def bill_view(row, people, actors):
    return {'id': row['id'], 'no': row['bill_no'], 'pid': people[row['patient_id']]['patient_code'],
            'cons': row['consulting_paise'], 'proc': row['procedure_paise'], 'med': row['medicine_paise'],
            'total': row['total_paise'], 'ts': timestamp(row['created_at']), 'by': actors.get(row['billed_by'], '')}


@bp.route('/api/mentor/bills', methods=['GET', 'POST'])
@login_required(STAFF)
def bills():
    if request.method == 'GET':
        people, actors = patients(), names()
        return jsonify([bill_view(r, people, actors) for r in all_rows('bills')])
    data = body()
    amounts = [data.get(key) for key in ['cons','proc','med']]
    if any(type(v) is not int or not 0 <= v <= 100000000000 for v in amounts) or sum(amounts) <= 0:
        raise ValueError('Enter non-negative charges in paise, with at least one positive charge.')
    patient_id = uid(data.get('patient_id'))
    result = supabase.rpc('mentor_create_bill', {'p_actor_id': session['user']['id'], 'p_patient_id': patient_id,
        'p_cons': amounts[0], 'p_proc': amounts[1], 'p_med': amounts[2]}).execute().data[0]
    log_action(session['user']['id'], 'create_bill', result['bill_no'])
    return jsonify(bill_view(result, patients(), names())), 201


def format_view(row):
    value = {'id': row['id'], 'cat': 'Format', 'ver': row['version_no'], 'name': row['filename'],
             'type': row['mime_type'], 'ts': timestamp(row['created_at']), 'by': session['user']['name'], 'rect': row['region']}
    if 'data_url' in row:
        value['data_url'] = row['data_url']
    return value


@bp.route('/api/mentor/formats', methods=['GET', 'POST'])
@login_required(['doctor'])
def formats():
    owner = session['user']['id']
    if request.method == 'GET':
        columns = 'id,version_no,filename,mime_type,region,created_at'
        return jsonify([format_view(r) for r in all_rows('prescription_formats', columns, {'doctor_id': owner})])
    data = body()
    check = defaults(); check['logo_data_url'] = data.get('data_url')
    image = validate_template(check)['logo_data_url']
    if not image:
        raise ValueError('Upload a JPG or PNG paper image.')
    region = data.get('rect')
    if (not isinstance(region, dict) or set(region) != {'x','y','w','h'}
            or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in region.values())
            or region['x'] < 0 or region['y'] < 0 or region['w'] < .1 or region['h'] < .1
            or region['x'] + region['w'] > 1.00001 or region['y'] + region['h'] > 1.00001):
        raise ValueError('The writing area must fit within the paper (minimum width/height 10%).')
    result = supabase.rpc('mentor_save_format', {'p_doctor_id': owner, 'p_filename': text(data, 'name', 200, True),
        'p_mime_type': 'image/png' if image.startswith('data:image/png') else 'image/jpeg',
        'p_data_url': image, 'p_region': region}).execute().data[0]
    log_action(owner, 'save_prescription_format')
    return jsonify(format_view(result)), 201


@bp.route('/api/mentor/formats/<record_id>')
@login_required(['doctor'])
def format_detail(record_id):
    rows = (supabase.table('prescription_formats').select('*').eq('id', uid(record_id))
            .eq('doctor_id', session['user']['id']).limit(1).execute().data)
    if not rows:
        return jsonify(error='Paper format not found.'), 404
    return jsonify(format_view(rows[0]))


@bp.route('/api/mentor/settings', methods=['GET', 'PUT'])
@login_required(['doctor'])
def settings():
    owner = session['user']['id']
    if request.method == 'GET':
        rows = (supabase.table('doctor_settings').select('mentor_active_format_id,mentor_fonts,mentor_phrases')
                .eq('doctor_id', owner).limit(1).execute().data)
        return jsonify(rows[0] if rows else {})
    data, update = body(), {'doctor_id': owner, 'updated_at': datetime.now(timezone.utc).isoformat()}
    if 'mentor_active_format_id' in data:
        value = data['mentor_active_format_id']
        if value:
            value = uid(value)
            have = (supabase.table('prescription_formats').select('id').eq('id', value)
                    .eq('doctor_id', owner).limit(1).execute().data)
            if not have:
                raise ValueError('Choose one of your own paper formats.')
        update['mentor_active_format_id'] = value or None
    if 'mentor_fonts' in data:
        value = data['mentor_fonts']
        if (not isinstance(value, dict) or set(value) != {'--lab-font','--lab-size','--f-font','--f-size'}
                or any(not isinstance(v, str) or len(v) > 100 for v in value.values())
                or any(not re.fullmatch(r'(?:9|1[0-9]|2[0-8])px', value[k]) for k in ['--lab-size','--f-size'])):
            raise ValueError('Invalid font settings.')
        update['mentor_fonts'] = value
    if 'mentor_phrases' in data:
        value = data['mentor_phrases']
        if not isinstance(value, dict) or set(value) != {'left','right'}:
            raise ValueError('Invalid quick phrases.')
        for side in value.values():
            if not isinstance(side, list) or len(side) > 10:
                raise ValueError('Invalid quick phrase groups.')
            for group in side:
                if (not isinstance(group, dict) or group.get('field') not in ('chief','systemic','ocular')
                        or not isinstance(group.get('title'), str) or len(group['title']) > 120
                        or group.get('sep') not in (', ', '\n', '; ')
                        or not isinstance(group.get('items'), list) or len(group['items']) > 100
                        or any(not isinstance(v, str) or len(v) > 120 for v in group['items'])):
                    raise ValueError('Invalid quick phrase text.')
        update['mentor_phrases'] = value
    supabase.table('doctor_settings').upsert(update, on_conflict='doctor_id').execute()
    return jsonify(ok=True)


def recovery_code():
    return '-'.join(secrets.token_hex(3).upper() for _ in range(4))


def normal_code(value):
    return re.sub('[^A-Z0-9]', '', value.upper())


@bp.route('/api/mentor/recovery-code', methods=['POST'])
@login_required(READERS)
def issue_recovery_code():
    data = body()
    rows = supabase.table('users').select('password_hash').eq('id', session['user']['id']).limit(1).execute().data
    if not rows or not check_password_hash(rows[0]['password_hash'], text(data, 'password', 1000, True)):
        return jsonify(error='Current password is incorrect.'), 400
    code = recovery_code()
    supabase.table('users').update({'recovery_code_hash': generate_password_hash(normal_code(code))}).eq('id', session['user']['id']).execute()
    log_action(session['user']['id'], 'issue_recovery_code')
    return jsonify(recovery_code=code)


@bp.route('/api/mentor/recover', methods=['POST'])
def recover_password():
    data = body()
    login_id = text(data, 'user_id', 100, True)
    if is_locked(login_id):
        return jsonify(error='Too many attempts. Please try again later.'), 429
    password = text(data, 'new_password', 1000, True)
    problem = password_problem(password)
    if problem:
        raise ValueError(problem)
    rows = supabase.table('users').select('id,is_active,recovery_code_hash').eq('user_id', login_id).limit(1).execute().data
    account = rows[0] if rows else None
    code = normal_code(text(data, 'recovery_code', 100, True))
    if not account or not account['is_active'] or not account.get('recovery_code_hash') or not check_password_hash(account['recovery_code_hash'], code):
        record_fail(login_id)
        return jsonify(error='User ID or recovery code is incorrect.'), 400
    new_code = recovery_code()
    saved = (supabase.table('users').update({'password_hash': generate_password_hash(password),
             'recovery_code_hash': generate_password_hash(normal_code(new_code))})
             .eq('id', account['id']).eq('recovery_code_hash', account['recovery_code_hash']).execute().data)
    if not saved:
        return jsonify(error='This recovery code has already been used.'), 409
    clear_fails(login_id)
    log_action(account['id'], 'recover_password')
    return jsonify(recovery_code=new_code)
