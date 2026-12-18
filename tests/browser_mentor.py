"""Optional Chrome integration check. Generates only local sample data, never uses Supabase.
Run: python tests/browser_mentor.py
Requires google-chrome and the project's Python dependencies.
"""
from pathlib import Path
import base64
import json
import re
import shutil
import subprocess
import sys
import tempfile
import types

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# Rendering needs route names but does not need real configuration or a database.
config = types.ModuleType('config')
config.SECRET_KEY = 'browser-test-only'
config.IS_PRODUCTION = False
config.MAX_REQUEST_BYTES = 8 * 1024 * 1024
db = types.ModuleType('db')
db.supabase = None
db.log_action = lambda *args: None
sys.modules.update(config=config, db=db)
from app import app
from flask import render_template


def report_from(html, marker='browserReport'):
    start = f'<script id="{marker}" type="application/json">'
    return json.loads(html.rsplit(start, 1)[1].rsplit('</script>', 1)[0])


def chrome_run(chrome, html, output, width, profile):
    result = subprocess.run([chrome, '--headless', '--no-sandbox', '--disable-gpu',
        '--disable-dev-shm-usage', '--disable-background-networking', '--allow-file-access-from-files',
        '--no-first-run', '--no-default-browser-check', f'--user-data-dir={profile}',
        f'--window-size={width},1100', '--virtual-time-budget=20000', '--dump-dom', html.as_uri()],
        capture_output=True, text=True, timeout=45)
    if result.returncode:
        raise RuntimeError('Chrome check failed: ' + result.stderr[-500:])
    output.write_text(result.stdout)
    return result.stdout


def main():
    chrome = shutil.which('google-chrome') or shutil.which('chromium')
    if not chrome:
        raise SystemExit('Install Chrome/Chromium to run these optional browser checks.')
    output = Path(tempfile.mkdtemp(prefix='eyenova-mentor-check-'))
    for role in ['doctor', 'staff']:
        with app.test_request_context('/'):
            html = render_template('mentor.html', user={'id':'50000000-0000-0000-0000-000000000001',
                'name':'Sample ' + role.title(), 'role':role}, start_screen='intake' if role == 'doctor' else 'dash')
        html = html.replace('/static/', (ROOT/'static').as_uri() + '/')
        mock = (ROOT/'tests/browser/mock.js').read_text()
        html = html.replace('<script src=', '<script id="fixture-mock">' + mock + '</script><script src=', 1)
        exercise = (ROOT/f'tests/browser/{role}.js').read_text()
        wrapper = """<script id="fixture-exercise">window.addEventListener('load',()=>setTimeout(async()=>{let result;try{result=await(async()=>{EXERCISE})();}catch(error){result={failure:String(error),stack:error.stack,errors:browserErrors,alerts};}const node=document.createElement('script');node.id='browserReport';node.type='application/json';node.textContent=JSON.stringify(result);document.body.append(node);},500));</script>"""
        html = html.replace('</body>', wrapper.replace('EXERCISE', exercise) + '</body>')
        fixture = output/(role+'.html'); fixture.write_text(html)
        for width in [1440, 500]:
            raw = chrome_run(chrome, fixture, output/f'{role}-{width}.html', width, output/f'profile-{role}-{width}')
            result = report_from(raw)
            assert not result.get('failure'), result
            assert result['errors'] == [], result['errors']
            assert result['width'] <= result['viewport'], 'Horizontal layout overflow'
            if role == 'doctor':
                for key in ['initiallyUnchecked','suggested','privateRx','savedTemplateApplied','paperSaved','detectedPaper','slowSavePreservedDraft']:
                    assert result[key], key
                assert result['savedPages'] == result['reopenedPages'] == result['templatePatient'] == 2
                assert not result['overflow']
                assert result['externalScripts'] == result['externalStyles'] == 0
                for key, filename in [('pdfData','letter.pdf'), ('customPdfData','a4.pdf')]:
                    data = base64.b64decode(result[key].split(',')[1]); assert data.startswith(b'%PDF-1.4')
                    (output/filename).write_bytes(data)
                standalone = re.sub(r'<script id=["\']fixture-(?:mock|exercise)["\'][^>]*>.*?</script>', '', result['editableHtml'], flags=re.S)
                offline_check = """<script>window.addEventListener('load',()=>setTimeout(()=>{const result={pages:document.querySelectorAll('.page').length,complaint:document.querySelector('[data-field="complaints"]')?.innerText,disabled:document.getElementById('bSaveRec').disabled};const tag=document.createElement('script');tag.id='offlineReport';tag.type='application/json';tag.textContent=JSON.stringify(result);document.body.append(tag);},300));</script>"""
                offline = output/'offline.html'; offline.write_text(standalone.replace('</body>', offline_check+'</body>'))
                state = report_from(chrome_run(chrome, offline, output/'offline-result.html', width, output/f'profile-offline-{width}'), 'offlineReport')
                assert state == {'pages':2, 'complaint':'Redness', 'disabled':True}, state
            else:
                for key in ['registered','queue','duplicateQueue','dispensed','receipt','reportTotals']:
                    assert result[key], key
                assert result['bill'] == 13550 and result['exportCount'] == 2
                from openpyxl import load_workbook
                for index, encoded in enumerate(result['exports']):
                    path = output/f'report-{index}.xlsx'; path.write_bytes(base64.b64decode(encoded))
                    assert len(load_workbook(path).sheetnames) == 2
            print(f'PASS: {role} workflow at {width}px')
    print('Sample PDFs, spreadsheets and browser output:', output)


if __name__ == '__main__':
    main()
