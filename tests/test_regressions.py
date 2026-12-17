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

    def execute(self):
        if self.database.failed:
            raise RuntimeError('Database unavailable')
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


if __name__ == '__main__':
    unittest.main()
