"""Run with: python -m unittest discover -s tests -v (no live Supabase needed)."""
import importlib
import sys
import types
import unittest
from pathlib import Path
from io import BytesIO
from unittest.mock import patch


class Query:
    def __init__(self, database, table):
        self.database, self.table = database, table
        self.filters, self.bounds, self.values = {}, None, None
        self.or_owner = None
        self.upsert_row = None

    def select(self, *args):
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def is_(self, key, value):
        self.filters[key] = None if value == 'null' else value
        return self

    def or_(self, expression):
        self.or_owner = expression.split('doctor_id.eq.')[1].split(')')[0]
        return self

    def limit(self, value):
        self.bounds = (0, value - 1)
        return self

    def order(self, *args, **kwargs):
        return self

    def range(self, start, end):
        self.bounds = (start, end)
        return self

    def update(self, values):
        self.values = values
        return self

    def upsert(self, values, **kwargs):
        self.upsert_row = values
        return self

    def insert(self, values):
        self.insert_row = values
        return self

    def execute(self):
        if self.database.failed:
            raise RuntimeError('Database unavailable')
        if hasattr(self, 'insert_row'):
            from uuid import uuid4
            row = dict(self.insert_row)
            row.setdefault('id', str(uuid4()))
            self.database.rows.setdefault(self.table, []).append(row)
            return types.SimpleNamespace(data=[row])
        if self.upsert_row is not None:
            target = self.database.rows.setdefault(self.table, [])
            existing = next((r for r in target if r.get('doctor_id') == self.upsert_row.get('doctor_id')), None)
            if existing:
                existing.update(self.upsert_row)
            else:
                target.append(self.upsert_row.copy())
            return types.SimpleNamespace(data=[self.upsert_row.copy()])
        rows = [r for r in self.database.rows.get(self.table, [])
                if all(r.get(k) == v for k, v in self.filters.items())]
        if self.or_owner:
            rows = [r for r in rows if (r['kind'] == 'diagnosis' and r.get('doctor_id') is None)
                    or (r['kind'] == 'rx' and r.get('doctor_id') == self.or_owner)]
        if self.bounds:
            start, end = self.bounds
            # Simulate a server row cap smaller than the requested page.
            rows = rows[start:min(end + 1, start + 200)]
        if self.values is not None:
            for row in rows:
                row.update(self.values)
        return types.SimpleNamespace(data=rows)


class Database:
    def __init__(self):
        self.rows, self.failed = {}, False

    def table(self, name):
        return Query(self, name)

    def rpc(self, name, args):
        raise RuntimeError('RPC unavailable')


class RegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Stub configuration before importing the app; never load real credentials.
        config = types.ModuleType('config')
        config.SECRET_KEY = 'test-only'
        config.IS_PRODUCTION = False
        config.MAX_REQUEST_BYTES = 8 * 1024 * 1024
        db = types.ModuleType('db')
        cls.database = Database()
        db.supabase = cls.database
        db.log_action = lambda *args: None
        cls.modules = patch.dict(sys.modules, {'config': config, 'db': db})
        cls.modules.start()
        cls.app = importlib.import_module('app').create_app()
        cls.app.config['TESTING'] = True
        cls.app.logger.disabled = True

    @classmethod
    def tearDownClass(cls):
        cls.modules.stop()

    def setUp(self):
        self.database.failed = False
        self.database.rows = {'users': [{'id': 'doctor-id', 'full_name': 'Doctor',
                                        'role': 'doctor', 'is_active': True}]}
        self.client = self.app.test_client()
        with self.client.session_transaction() as session:
            session['user'] = {'id': 'doctor-id', 'name': 'Doctor', 'role': 'doctor'}

    def test_disabled_account_loses_existing_session(self):
        self.database.rows['users'][0]['is_active'] = False
        self.assertEqual(self.client.get('/api/settings').status_code, 401)
        with self.client.session_transaction() as session:
            self.assertNotIn('user', session)

    def test_hosting_health_check_needs_no_login_or_database(self):
        self.database.failed = True
        response = self.app.test_client().get('/health')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {'status': 'ok'})

    def test_production_session_cookie_is_secure(self):
        config = sys.modules['config']
        with patch.object(config, 'IS_PRODUCTION', True):
            production = importlib.import_module('app').create_app()
        # Force a session write so the response exposes the cookie attributes.
        with production.test_request_context('/'):
            from flask import session
            session['check'] = True
            response = production.make_response('ok')
            production.session_interface.save_session(production, session, response)
            cookie = response.headers['Set-Cookie']
        self.assertIn('Secure;', cookie)
        self.assertIn('HttpOnly;', cookie)
        self.assertIn('SameSite=Lax', cookie)

    def test_doctor_pages_and_assets_still_render(self):
        for path in ['/', '/intake', '/paper', '/diagnosis-file', '/rx-file', '/users',
                     '/static/js/intake.js', '/static/js/dataset.js', '/static/js/users.js']:
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                response.close()

    def test_role_changes_apply_to_existing_session(self):
        self.database.rows['users'][0]['role'] = 'staff'
        self.assertEqual(self.client.get('/api/settings').status_code, 403)

    def test_database_failure_does_not_authorize_or_log_out(self):
        self.database.failed = True
        self.assertEqual(self.client.get('/api/settings').status_code, 503)
        with self.client.session_transaction() as session:
            self.assertIn('user', session)

    def test_update_cannot_write_another_patients_record(self):
        self.database.rows['prescriptions'] = [
            {'id': 'rx-id', 'doctor_id': 'doctor-id', 'patient_id': 'patient-a', 'rx_text': 'Original'}]
        response = self.client.put('/api/prescriptions/rx-id',
            json={'patient_id': 'patient-b', 'rx_text': 'Wrong patient'},
            headers={'X-Requested-With': 'fetch'})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.database.rows['prescriptions'][0]['rx_text'], 'Original')
        response = self.client.put('/api/prescriptions/rx-id',
            json={'patient_id': 'patient-a', 'rx_text': 'Correct update'},
            headers={'X-Requested-With': 'fetch'})
        self.assertEqual(response.status_code, 200)

    def test_backup_fetches_all_rows_even_with_server_cap(self):
        self.database.rows['patients'] = [{'id': str(i)} for i in range(1251)]
        response = self.client.get('/api/backup')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json['patients']), 1251)

    def test_failed_dataset_rpc_leaves_previous_version_alone(self):
        from excel_io import rows_to_xlsx
        self.database.rows['users'][0]['role'] = 'admin'
        self.database.rows['dataset_versions'] = [
            {'id': 'old', 'kind': 'diagnosis', 'is_active': True}]
        content = rows_to_xlsx('diagnosis', [{'symptom': 'pain', 'diagnosis': 'Example'}]).getvalue()
        response = self.client.post('/api/datasets/diagnosis/upload',
            data={'file': (BytesIO(content), 'diagnosis.xlsx')},
            headers={'X-Requested-With': 'fetch'})
        self.assertEqual(response.status_code, 503)
        self.assertTrue(self.database.rows['dataset_versions'][0]['is_active'])

    def test_doctor_cannot_change_shared_symptoms(self):
        self.assertEqual(self.client.post('/api/datasets/diagnosis/upload',
            headers={'X-Requested-With': 'fetch'}).status_code, 403)
        self.assertEqual(self.client.post('/api/datasets/diagnosis/versions/v1/activate',
            headers={'X-Requested-With': 'fetch'}).status_code, 403)

    def test_other_doctors_versions_are_hidden_from_every_endpoint(self):
        self.database.rows['dataset_versions'] = [
            {'id': 'other-version', 'kind': 'rx', 'doctor_id': 'other', 'version_no': 1,
             'is_active': True, 'filename': 'private.xlsx', 'rows': []}]
        self.assertEqual(self.client.get('/api/datasets/rx/versions').json, [])
        self.assertIsNone(self.client.get('/api/datasets/rx/active').json['version'])
        for suffix in ['', '/download', '/activate']:
            path = '/api/datasets/rx/versions/other-version' + suffix
            response = self.client.post(path, headers={'X-Requested-With': 'fetch'}) if suffix == '/activate' else self.client.get(path)
            self.assertEqual(response.status_code, 404)

    def test_suggestions_and_medicine_lookup_use_only_own_mappings(self):
        self.database.rows['dataset_versions'] = [{'id': 'shared-version', 'kind': 'diagnosis', 'doctor_id': None,
            'is_active': True, 'rows': [{'symptom': 'pain', 'diagnosis': 'Example'}]}]
        self.database.rows['doctor_rx_mappings'] = [
            {'id': 'foreign', 'doctor_id': 'other', 'diagnosis': 'Example',
             'diagnosis_key': 'example', 'medicines': 'Other doctor medicine'}]
        response = self.client.post('/api/diagnosis/suggest', json={'text': 'pain', 'dataset_version': 'shared-version',
                                   'confirmed_symptoms': ['pain'], 'confirmed_risks': []},
                                   headers={'X-Requested-With': 'fetch'})
        self.assertFalse(response.json[0]['has_rx'])
        self.assertEqual(self.client.get('/api/diagnosis/rx?name=Example').status_code, 404)
        self.database.rows['doctor_rx_mappings'].append({'id': 'own', 'doctor_id': 'doctor-id',
            'diagnosis': 'Example', 'diagnosis_key': 'example', 'medicines': 'Own medicine'})
        self.assertEqual(self.client.get('/api/diagnosis/rx?name=Example').json['medicines'], 'Own medicine')
        active = self.client.get('/api/datasets/rx/active').json
        self.assertEqual([r['id'] for r in active['rows']], ['own'])

    def test_blank_medicines_are_drafts_not_loadable_suggestions(self):
        self.database.rows['doctor_rx_mappings'] = [{'id': 'own', 'doctor_id': 'doctor-id',
            'diagnosis': 'Example', 'diagnosis_key': 'example', 'medicines': ''}]
        self.assertEqual(self.client.get('/api/diagnosis/rx?name=Example').status_code, 404)

    def test_mapping_save_uses_session_doctor_not_payload_doctor(self):
        row = {'id': 'own', 'doctor_id': 'doctor-id', 'diagnosis': 'Example', 'medicines': 'Text'}
        with patch.object(self.database, 'rpc', return_value=types.SimpleNamespace(
                execute=lambda: types.SimpleNamespace(data=[row]))) as rpc:
            response = self.client.post('/api/rx-mappings', json={
                'diagnosis': 'Example', 'medicines': 'Text', 'doctor_id': 'other'},
                headers={'X-Requested-With': 'fetch'})
            self.assertEqual(response.status_code, 201)
            self.assertEqual(rpc.call_args.args[1]['p_doctor_id'], 'doctor-id')
        with patch.object(self.database, 'rpc', return_value=types.SimpleNamespace(
                execute=lambda: types.SimpleNamespace(data=[]))):
            response = self.client.put('/api/rx-mappings/foreign', json={'diagnosis': 'Example'},
                headers={'X-Requested-With': 'fetch'})
            self.assertEqual(response.status_code, 404)

    def test_backup_hides_other_doctors_mappings_and_rx_versions(self):
        self.database.rows['doctor_rx_mappings'] = [
            {'id': 'mine', 'doctor_id': 'doctor-id'}, {'id': 'theirs', 'doctor_id': 'other'}]
        self.database.rows['dataset_versions'] = [
            {'id': 'shared', 'kind': 'diagnosis', 'doctor_id': None},
            {'id': 'private', 'kind': 'rx', 'doctor_id': 'other'},
            {'id': 'own', 'kind': 'rx', 'doctor_id': 'doctor-id'},
            {'id': 'unowned-legacy', 'kind': 'rx', 'doctor_id': None}]
        response = self.client.get('/api/backup')
        self.assertEqual([r['id'] for r in response.json['doctor_rx_mappings']], ['mine'])
        self.assertEqual([r['id'] for r in response.json['dataset_versions']], ['shared', 'own'])

    def test_supplied_workbooks_import_and_export_without_losing_fields(self):
        from excel_io import parse_workbook, rows_to_xlsx, split_ailments
        for filename, kind, expected in [('eyenova_symptom_ailment_map.xlsx', 'diagnosis', 532),
                                         ('eyenova_diagnosis_rx_template.xlsx', 'rx', 280)]:
            rows, errors = parse_workbook(Path('document', filename).read_bytes(), kind)
            self.assertEqual(errors, [])
            self.assertEqual(len(rows), expected)
            again, errors = parse_workbook(rows_to_xlsx(kind, rows).getvalue(), kind)
            self.assertEqual(errors, [])
            # Export makes optional empty fields explicit; compare non-empty values.
            clean = lambda r: {k: str(v) for k, v in r.items() if v != ''}
            self.assertEqual([clean(r) for r in rows], [clean(r) for r in again])
        self.assertEqual(split_ailments('One (a, b), Two'), ['One (a, b)', 'Two'])

    def test_symptom_aliases_and_risk_flags_are_used(self):
        self.database.rows['dataset_versions'] = [{'id': 'shared-version', 'kind': 'diagnosis', 'doctor_id': None,
            'is_active': True, 'rows': [
                {'symptom': 'Red Eye', 'aliases': 'redness, laal aankh', 'diagnosis': 'Example'},
                {'symptom': '', 'risk_factor': 'Test Risk', 'risk_keywords': 'riskword',
                 'add_without_symptom': 'N', 'diagnosis': 'Hidden'},
                {'symptom': '', 'risk_factor': 'Test Risk', 'risk_keywords': 'riskword',
                 'add_without_symptom': 'Y', 'diagnosis': 'Allowed'}]}]
        headers = {'X-Requested-With': 'fetch'}
        response = self.client.post('/api/diagnosis/suggest', json={'text': 'laal aankh', 'dataset_version': 'shared-version',
            'confirmed_symptoms': ['red eye'], 'confirmed_risks': []}, headers=headers)
        self.assertEqual([r['diagnosis'] for r in response.json], ['Example'])
        response = self.client.post('/api/diagnosis/suggest', json={'text': 'riskword', 'dataset_version': 'shared-version',
            'confirmed_symptoms': [], 'confirmed_risks': ['test risk']}, headers=headers)
        self.assertEqual([r['diagnosis'] for r in response.json], ['Allowed'])

    def symptom_fixture(self):
        self.database.rows['dataset_versions'] = [{'id': 'shared-version', 'kind': 'diagnosis',
            'doctor_id': None, 'is_active': True, 'rows': [
                {'symptom': 'Pain', 'aliases': 'eye pain, dard', 'diagnosis': 'Pain example'},
                {'symptom': 'Red Eye', 'aliases': 'redness', 'diagnosis': 'Redness example'},
                {'risk_factor': 'Risk', 'risk_keywords': 'riskword', 'diagnosis': 'Risk example',
                 'add_without_symptom': 'Y'}]}]

    def test_recognition_returns_mentions_and_evidence_without_diseases(self):
        self.symptom_fixture()
        response = self.client.post('/api/diagnosis/recognize', json={'text': 'redness, no eye pain, riskword'},
                                    headers={'X-Requested-With': 'fetch'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['dataset_version'], 'shared-version')
        self.assertEqual([x['id'] for x in response.json['symptoms']], ['pain', 'red eye'])
        self.assertIn('eye pain', response.json['symptoms'][0]['matched_phrases'])
        self.assertEqual([x['id'] for x in response.json['risk_factors']], ['risk'])
        self.assertNotIn('diagnosis', response.json)

    def test_disease_suggestions_require_explicit_confirmation(self):
        self.symptom_fixture()
        response = self.client.post('/api/diagnosis/suggest', json={'text': 'pain'},
                                   headers={'X-Requested-With': 'fetch'})
        self.assertEqual(response.status_code, 400)

    def test_unselected_symptoms_and_risks_cannot_influence_suggestions(self):
        self.symptom_fixture()
        response = self.client.post('/api/diagnosis/suggest', json={
            'text': 'redness, no pain, riskword', 'dataset_version': 'shared-version',
            'confirmed_symptoms': ['red eye'], 'confirmed_risks': []},
            headers={'X-Requested-With': 'fetch'})
        self.assertEqual([r['diagnosis'] for r in response.json], ['Redness example'])

    def test_empty_or_unrecognized_selection_produces_no_disease_suggestions(self):
        self.symptom_fixture()
        for selected in [[], ['made-up symptom'], ['red eye']]:
            response = self.client.post('/api/diagnosis/suggest', json={
                'text': 'pain', 'dataset_version': 'shared-version',
                'confirmed_symptoms': selected, 'confirmed_risks': []},
                headers={'X-Requested-With': 'fetch'})
            self.assertEqual(response.json, [])

    def test_changed_dataset_requires_fresh_recognition(self):
        self.symptom_fixture()
        response = self.client.post('/api/diagnosis/suggest', json={
            'text': 'pain', 'dataset_version': 'old-version',
            'confirmed_symptoms': ['pain'], 'confirmed_risks': []},
            headers={'X-Requested-With': 'fetch'})
        self.assertEqual(response.status_code, 409)

    def test_hospital_template_is_private_and_uses_session_doctor(self):
        from prescription_template import defaults
        self.database.rows['doctor_prescription_templates'] = [dict(defaults(), doctor_id='other', hospital_name='Other clinic')]
        response = self.client.get('/api/prescription-template')
        self.assertIsNone(response.json['template'])
        template = defaults('My Doctor')
        template.update(hospital_name='My clinic', doctor_id='other')
        response = self.client.put('/api/prescription-template', json=template, headers={'X-Requested-With': 'fetch'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['template']['doctor_id'], 'doctor-id')
        self.assertEqual(self.database.rows['doctor_prescription_templates'][0]['hospital_name'], 'Other clinic')
        self.assertEqual(self.client.get('/api/prescription-template').json['template']['hospital_name'], 'My clinic')

    def test_template_validates_logo_position_overlap_and_section_order(self):
        from prescription_template import defaults
        headers = {'X-Requested-With': 'fetch'}
        for logo in ['data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,bm90IGEgcG5n', 'data:image/png;base64,###']:
            template = defaults(); template['logo_data_url'] = logo
            self.assertEqual(self.client.put('/api/prescription-template', json=template, headers=headers).status_code, 400)
        template = defaults(); template['layout']['notes']['top'] = 99
        self.assertEqual(self.client.put('/api/prescription-template', json=template, headers=headers).status_code, 400)
        template = defaults(); template['layout']['logo'] = template['layout']['header'].copy()
        self.assertEqual(self.client.put('/api/prescription-template', json=template, headers=headers).status_code, 400)
        template = defaults(); template['section_order'] = ['rx'] * 9
        self.assertEqual(self.client.put('/api/prescription-template', json=template, headers=headers).status_code, 400)

    def test_continuation_pages_are_saved_and_reopened(self):
        self.database.rows['prescriptions'] = [{'id': 'rx-id', 'doctor_id': 'doctor-id', 'patient_id': 'patient-a'}]
        pages = [{'text': 'Additional advice', 'strokes': [{'pts': [[10, 20]], 'size': 2, 'color': '#000000'}]}]
        response = self.client.put('/api/prescriptions/rx-id', json={'patient_id': 'patient-a', 'continuation_pages': pages},
                                   headers={'X-Requested-With': 'fetch'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get('/api/prescriptions/rx-id').json['continuation_pages'], pages)
        for invalid in [None, [{}] * 20, [{'text': [], 'strokes': []}], [{'text': '', 'strokes': [{'pts': [[-1, 20]], 'size': 2}]}]]:
            response = self.client.put('/api/prescriptions/rx-id', json={'patient_id': 'patient-a', 'continuation_pages': invalid},
                                       headers={'X-Requested-With': 'fetch'})
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.database.rows['prescriptions'][0]['continuation_pages'], pages)

    def test_staff_can_sign_in_and_open_the_mentor_dashboard(self):
        from werkzeug.security import generate_password_hash
        account = self.database.rows['users'][0]
        account.update(role='staff', user_id='staff-test', password_hash=generate_password_hash('staff1234'))
        client = self.app.test_client()
        response = client.post('/login', data={'user_id': 'staff-test', 'password': 'staff1234'})
        self.assertEqual(response.status_code, 302)
        response = client.get('/')
        self.assertEqual(response.status_code, 200)
        self.assertIn(b'mentor-shell.js', response.data)
        self.assertEqual(client.get('/intake').status_code, 302)

    def test_doctor_cannot_perform_staff_mutations(self):
        for path in ['patients','queue','dispensing','bills']:
            response = self.client.post('/api/mentor/' + path, json={}, headers={'X-Requested-With': 'fetch'})
            self.assertEqual(response.status_code, 403, path)

    def test_staff_cannot_write_prescriptions_templates_or_medicine_mappings(self):
        self.database.rows['users'][0]['role'] = 'staff'
        for path in ['/api/mentor/visits','/api/mentor/formats','/api/rx-mappings']:
            self.assertEqual(self.client.post(path, json={}, headers={'X-Requested-With': 'fetch'}).status_code, 403)
        self.assertEqual(self.client.put('/api/prescription-template', json={}, headers={'X-Requested-With': 'fetch'}).status_code, 403)

    def test_registration_uses_atomic_rpc_and_does_not_return_aadhaar_hash(self):
        self.database.rows['users'][0]['role'] = 'staff'
        patient = {'id':'10000000-0000-0000-0000-000000000002','patient_code':'1812202601',
                   'first_name':'Sample','surname':'Patient','age':0,'sex':'Female','village':'Pune',
                   'mobile':'9876543210','aadhaar_hash':'private','aadhaar_last4':'9012','created_at':'2026-12-18T05:00:00+00:00'}
        queue = {'id':'q','patient_id':patient['id'],'day':'2026-12-18','queue_no':1,'visit_type':'New',
                 'created_by':'doctor-id','created_at':'2026-12-18T05:00:00+00:00'}
        result = {'duplicate':False,'patient':patient,'queue':queue}
        with patch.object(self.database,'rpc',return_value=types.SimpleNamespace(execute=lambda:types.SimpleNamespace(data=result))) as rpc:
            response=self.client.post('/api/mentor/patients',json={'name':'Sample','surname':'Patient','age':'0','sex':'Female',
                'village':'Pune','mobile':'+91 9876543210','aadhaar':'123456789012','actor_id':'forged'},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,201)
        params=rpc.call_args.args[1]
        self.assertEqual(params['p_actor_id'],'doctor-id')
        self.assertEqual(params['p_mobile'],'9876543210')
        self.assertEqual(len(params['p_aadhaar_hash']),64)
        self.assertEqual(params['p_age'],0)
        self.assertNotIn('aadhaar_hash',response.json['patient'])
        self.assertNotIn('123456789012',response.get_data(as_text=True))

    def test_invalid_registration_does_not_call_the_rpc(self):
        self.database.rows['users'][0]['role']='staff'
        with patch.object(self.database,'rpc') as rpc:
            for age in [-1,121,'1.5',True]:
                response=self.client.post('/api/mentor/patients',json={'name':'A','surname':'B','age':age,'sex':'Male',
                    'village':'Pune','mobile':'9876543210'},headers={'X-Requested-With':'fetch'})
                self.assertEqual(response.status_code,400)
            rpc.assert_not_called()

    def test_dispensing_uses_saved_medicine_text_and_session_actor(self):
        self.database.rows['users'][0]['role']='staff'
        record='10000000-0000-0000-0000-000000000003'
        self.database.rows['prescriptions']=[{'id':record,'rx_text':'Sample drops - prescribed dose\nAdvice: sample advice\nReview: 1 week'}]
        with patch.object(self.database,'rpc',return_value=types.SimpleNamespace(execute=lambda:types.SimpleNamespace(data=[{}]))) as rpc:
            response=self.client.post('/api/mentor/dispensing',json={'prescription_id':record,
                'items':[{'index':0,'quantity':2,'medicine':'forged name'}]},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,200)
        args=rpc.call_args.args[1]
        self.assertEqual(args['p_actor_id'],'doctor-id')
        self.assertEqual(args['p_items'],[{'line_index':0,'medicine':'Sample drops','dosage':'prescribed dose','quantity':2}])
        for items in [[{'index':0,'quantity':1},{'index':0,'quantity':2}],[{'index':1,'quantity':1}],[{'index':0,'quantity':True}]]:
            response=self.client.post('/api/mentor/dispensing',json={'prescription_id':record,'items':items},headers={'X-Requested-With':'fetch'})
            self.assertEqual(response.status_code,400)

    def test_bill_ignores_client_total_and_allocates_number_in_database(self):
        self.database.rows['users'][0]['role']='staff'
        pid='10000000-0000-0000-0000-000000000002'
        self.database.rows['patients']=[{'id':pid,'patient_code':'SAMPLE','first_name':'Sample','surname':'Patient'}]
        saved={'id':'bill','bill_no':'BILL-20261218-0001','patient_id':pid,'consulting_paise':10000,'procedure_paise':2500,
               'medicine_paise':500,'total_paise':13000,'billed_by':'doctor-id','created_at':'2026-12-18T05:00:00+00:00'}
        with patch.object(self.database,'rpc',return_value=types.SimpleNamespace(execute=lambda:types.SimpleNamespace(data=[saved]))) as rpc:
            response=self.client.post('/api/mentor/bills',json={'patient_id':pid,'cons':10000,'proc':2500,'med':500,'total':1,'no':'forged'},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,201)
        self.assertEqual(response.json['total'],13000)
        self.assertEqual(rpc.call_args.args[1],{'p_actor_id':'doctor-id','p_patient_id':pid,'p_cons':10000,'p_proc':2500,'p_med':500})

    def test_document_import_removes_scripts_and_rejects_invalid_strokes(self):
        from mentor_document import clean_document
        document={'app':'eyenova_prescription_main','fields':{},'pages':[{'typed':'<div class="tform"><div class="f" data-field="rx" onclick="alert(1)">Medicine<script>alert(1)</script><img src=x onerror=alert(1)></div></div>','strokes':[]}]}
        cleaned=clean_document(document)
        markup=cleaned['pages'][0]['typed']
        self.assertIn('Medicine',markup)
        self.assertIn('data-field="rx"',markup)
        self.assertNotIn('script',markup)
        self.assertNotIn('onclick',markup)
        self.assertNotIn('<img',markup)
        document['pages'][0]['strokes']=[{'c':'#000000','w':2,'p':[[2,0,.5]]}]
        with self.assertRaises(ValueError):clean_document(document)

    def test_mentor_visit_stores_complete_document_and_cannot_update_other_doctor(self):
        document={'app':'eyenova_prescription_main','fields':{},'pages':[{'typed':'<div class="tform"><div class="f" data-field="complaints">Sample</div></div>','strokes':[]},{'typed':'Page two','strokes':[]}]}
        response=self.client.post('/api/mentor/visits',json={'patient_id':'10000000-0000-0000-0000-000000000002',
            'document':document,'exam':{'complaints':'Sample','rx':'Example medicine - dose'},'doctor_id':'forged'},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,200)
        rid=response.json['id']
        saved=self.database.rows['prescriptions'][0]
        self.assertEqual(saved['doctor_id'],'doctor-id')
        self.assertEqual(len(saved['mentor_document']['pages']),2)
        self.assertEqual(self.client.get('/api/mentor/visits/'+rid).json['rx_text'],'Example medicine - dose')
        saved['doctor_id']='other'
        self.assertEqual(self.client.get('/api/mentor/visits/'+rid).status_code,404)
        response=self.client.post('/api/mentor/visits',json={'id':rid,'patient_id':saved['patient_id'],'document':document,'exam':{}},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,404)

    def test_other_doctor_paper_formats_are_private(self):
        fid='10000000-0000-0000-0000-000000000005'
        self.database.rows['prescription_formats']=[{'id':fid,'doctor_id':'other'}]
        self.assertEqual(self.client.get('/api/mentor/formats').json,[])
        self.assertEqual(self.client.get('/api/mentor/formats/'+fid).status_code,404)
        response=self.client.put('/api/mentor/settings',json={'mentor_active_format_id':fid},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,400)

    def test_recovery_code_is_hashed_and_rotated_after_use(self):
        from werkzeug.security import generate_password_hash,check_password_hash
        account=self.database.rows['users'][0]
        account.update(user_id='doc-test',password_hash=generate_password_hash('oldpass123'))
        response=self.client.post('/api/mentor/recovery-code',json={'password':'oldpass123'},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,200)
        code=response.json['recovery_code']
        self.assertNotEqual(account['recovery_code_hash'],code)
        client=self.app.test_client()
        response=client.post('/api/mentor/recover',json={'user_id':'doc-test','recovery_code':code,'new_password':'newpass123'},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,200)
        self.assertNotEqual(response.json['recovery_code'],code)
        self.assertTrue(check_password_hash(account['password_hash'],'newpass123'))
        response=client.post('/api/mentor/recover',json={'user_id':'doc-test','recovery_code':code,'new_password':'again1234'},headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,400)

    def test_mentor_ranking_preserves_onset_laterality_and_pain_filters(self):
        self.database.rows['dataset_versions']=[{'id':'shared-version','kind':'diagnosis','doctor_id':None,'is_active':True,
            'rows':[{'symptom':'Blurred vision','diagnosis':name,'context':context,'rank':1} for name,context in [
                ('Matching context','one eye, sudden, painless, more common causes'),
                ('Wrong side','both eyes, sudden, painless, more common causes'),
                ('Wrong pain','one eye, sudden, painful, more common causes'),
                ('Wrong onset','one eye, gradual, painless, more common causes')]]}]
        payload={'text':'Sudden blurred vision in right eye, painless','chief':'Sudden blurred vision in right eye, painless',
                 'dataset_version':'shared-version','confirmed_symptoms':['blurred vision'],'confirmed_risks':[]}
        response=self.client.post('/api/mentor/diagnosis/suggest',json=payload,headers={'X-Requested-With':'fetch'})
        self.assertEqual(response.status_code,200)
        self.assertEqual([row['diagnosis'] for row in response.json],['Matching context'])
        payload['confirmed_symptoms']=[]
        self.assertEqual(self.client.post('/api/mentor/diagnosis/suggest',json=payload,headers={'X-Requested-With':'fetch'}).json,[])
        payload['dataset_version']='stale'
        self.assertEqual(self.client.post('/api/mentor/diagnosis/suggest',json=payload,headers={'X-Requested-With':'fetch'}).status_code,409)


if __name__ == '__main__':
    unittest.main()
