
# EyeNova

Doctor and patient records using Python, Flask, Supabase PostgreSQL, and plain HTML, CSS and JavaScript. Excel import/export uses `openpyxl`; Gunicorn serves Flask on Render. Local development requires no frontend build step. Vercel's build only copies static assets. There is no FastAPI, OCR, vector database or AI model in this application.

## Run locally

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
```

Skip copying `.env.example` if `.env` already contains your credentials. Fill in `FLASK_SECRET_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_KEY`. The Supabase secret/service key stays in Flask; the browser never receives it.

For a **new, empty database**, run [schema.sql](schema.sql) in the Supabase SQL editor. Then run `python seed.py` once to create the first administrator. `python seed.py --demo` optionally creates sample accounts/patients; normal startup never seeds data.

For an **existing database**, keep its records and apply only missing migrations:

- [002_doctor_medicines.sql](migrations/002_doctor_medicines.sql): private doctor medicine mappings and shared symptom imports. This replaces the old dataset functions in migration 001.
- [003_prescription_templates.sql](migrations/003_prescription_templates.sql): hospital templates and continuation pages.

Do not rerun the full schema against an existing database. Do not apply migration 001 after 002; it contains superseded dataset functions. Flask reads and writes tables; SQL creates them.

Start the development server:

```bash
python app.py
```

Open `http://127.0.0.1:5000`. This command uses Flask's development server and debug mode.

## Deploy

Choose **Render + Supabase** or **Vercel + Supabase**. One host serves both Flask pages and API routes; you do not need Render behind Vercel. Supabase remains the existing database, including doctor accounts and templates. No database migration is needed for these hosting changes.

### Render: recommended for a demo of the current app

1. Put this project in a private GitHub/GitLab repository. Keep `.env` out of Git.
2. In Render, create a **Blueprint** from the repository. [render.yaml](render.yaml) creates one Free Python Web Service and generates its session secret. It does not create another database.
3. Enter `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` when prompted. Use the backend secret/service key from your existing Supabase project.
4. Deploy. Visit `/health` for `{"status":"ok"}`, then `/login` and use an existing account. The health route checks that Flask responds, not Supabase availability.

Alternatively, create a Web Service manually with these settings:

| Setting | Value |
| --- | --- |
| Root directory | Folder containing `app.py` and `requirements.txt` |
| Build command | `pip install -r requirements.txt` |
| Start command | `gunicorn app:app --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 60` |
| Health check | `/health` |
| Environment | `APP_ENV=production`, `FLASK_SECRET_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` |

For manual creation, generate a secret locally with `python -c "import secrets; print(secrets.token_hex(32))"` and paste it into Render's environment settings. Keep the secret stable across redeploys; changing it logs everyone out. The `.python-version` file selects Python 3.12.

Render's free service sleeps after 15 idle minutes and can take about a minute to resume. Its documentation describes free instances as suitable for previews rather than production. [Render free-service details](https://render.com/docs/free), [Flask deployment](https://render.com/docs/deploy-flask).

### Vercel: alternative for a personal demo

1. Import the repository into Vercel. Set the project root to the folder containing `app.py`; select/check the **Flask** framework preset.
2. Add `APP_ENV=production`, `FLASK_SECRET_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_KEY` in the project environment settings for the environments you deploy. Use a stable, randomly generated Flask secret as described above.
3. Deploy using [vercel.json](vercel.json). Vercel detects `app` in `app.py`, installs `requirements.txt`, and runs the configured static-file copy. The generated `public/static/` serves the existing `/static/...` URLs; templates and JavaScript need no URL changes. [Vercel Flask guide](https://vercel.com/docs/frameworks/backend/flask).
4. Check `/health`, `/login`, and `/static/css/style.css`. Sign in, save a hospital template, reopen Intake, then test Save to record and Print / Save PDF with sample data.

`.vercelignore` excludes local environment files, virtual environments, source workbooks and SQL scripts from upload. [vercel.json](vercel.json) also excludes non-runtime files from the function. Set credentials in the dashboard; do not upload `.env`.

Vercel Hobby is for personal, non-commercial use. A commercial SaaS needs an eligible paid plan. [Hobby plan terms](https://vercel.com/docs/plans/hobby).

Vercel has default 4.5 MB function request/response limits. This app caps Vercel requests at 4 MiB to return a useful error before the platform limit. A 2 MB logo fits, but large multi-page stroke payloads or JSON backups can exceed platform limits. Prefer Render for larger imports/exports. [Function limits](https://vercel.com/docs/functions/limitations).

### Hosting behavior

- HTTPS session cookies are enabled when `APP_ENV=production`, `VERCEL=1`, or `RENDER=true`. Local HTTP development keeps them disabled. Hosted entrypoints do not start the Flask debug server.
- Uploads, templates and clinical records go to Supabase. PDF generation stays in the browser. A persistent disk or separate PDF server is unnecessary for the current features.
- Apply missing SQL migrations and create the first admin before deployment. Builds and restarts do not run `seed.py` or modify the schema.
- Login attempt counters currently live in process memory. They reset on restarts/cold starts and are not shared between serverless instances. This is not a durable distributed login limit.
- Hosting configuration does not add clinic isolation or historical prescription snapshots. The current boundaries below still apply; use sample data for a public demo.

## Database flow

```mermaid
flowchart LR
    Browser[HTML / CSS / JavaScript] -->|Session cookie + JSON requests| Flask[Flask routes]
    Flask -->|Validate active account and role| Accounts[(users)]
    Flask -->|Backend service key| DB[(Supabase PostgreSQL)]
    DB --> Settings[Doctor settings and hospital templates]
    DB --> Clinical[Patients and prescriptions]
    DB --> Knowledge[Shared symptoms and private medicine mappings]
    Flask --> Audit[(audit_log)]
```

All application tables have RLS enabled. Browser roles have no application access policies. Flask uses the privileged backend key, so ownership and role checks in Flask are essential. Authentication uses the application's `users` table and a signed Flask session, rather than Supabase Auth.

| Table | Stored data | Relationships and current access |
| --- | --- | --- |
| `users` | UUID, login ID, full name, password hash, role, active status, creation date | Admin creates accounts. `id` identifies the doctor in other tables. Passwords are hashed. |
| `patients` | Patient code, name, age, sex, village, mobile | Shared patient directory. No doctor or clinic ownership column currently exists. |
| `prescriptions` | Exam fields as JSON, pen strokes, final diagnosis, Rx text, continuation pages, timestamps | `patient_id → patients.id`; `doctor_id → users.id`. Only the author can update a prescription. Current history/detail reads are shared between doctors. |
| `doctor_prescription_templates` | Hospital name, address, phone, doctor display name, qualifications, registration number, footer, Base64 logo, block positions, section order | One row per doctor: `doctor_id → users.id` is the primary key. Doctors read/update their own row. |
| `doctor_settings` | Fonts, quick phrases, optional scanned pad, legacy header/footer | One row per doctor: `doctor_id → users.id`. |
| `doctor_rx_mappings` | Disease name/key, medicines, advice, review interval | Many rows per doctor. Unique `(doctor_id, diagnosis_key)`. Doctors read/write only their own mappings. |
| `dataset_versions` | Uploaded Excel rows as JSON, filename, version, active flag, uploader | `kind=diagnosis, doctor_id=NULL`: shared symptoms/diseases maintained by admin. `kind=rx, doctor_id=<doctor>`: private medicine import versions. `uploaded_by → users.id`. |
| `audit_log` | Actor UUID, action, detail, timestamp | Written by Flask for account, prescription, template, dataset and backup actions. `user_id` is an actor ID, without a database foreign key. |

```mermaid
erDiagram
    users ||--o{ prescriptions : writes
    patients ||--o{ prescriptions : has
    users ||--o| doctor_prescription_templates : owns
    users ||--o| doctor_settings : owns
    users ||--o{ doctor_rx_mappings : owns
    users ||--o{ dataset_versions : uploads
```

Hospital details remain in the database across logout, browser closure and server restart. The logo is a PNG/JPEG data URL, with a 2 MB uploaded-image limit. Saving the template updates the existing doctor's row; it does not create a new table for that doctor. The doctor name on paper can differ from the account's full name.

## Workflow

1. **Administrator:** sign in and open Users & Backup. Create the doctor's account with a login ID and password. Staff accounts can be created, but the staff panel and patient-registration workflow are not integrated yet.
2. **Shared symptoms:** admin opens Shared Symptoms & Diseases and uploads `document/eyenova_symptom_ailment_map.xlsx`. Upload validates the workbook and saves an active shared version in one database transaction. Copying a workbook into `document/` alone does not import it.
3. **Doctor medicines:** doctor opens My Medicines and adds/edits disease-to-medicine mappings, or imports `document/eyenova_diagnosis_rx_template.xlsx`. Blank medicine rows are drafts and cannot be loaded as Rx suggestions. Importing/restoring a medicine version replaces that doctor's current mappings; manual edits are included in the current export.
4. **Hospital template:** doctor opens Prescription Paper, enters details, uploads the logo and arranges the blocks. Auto align restores default positions. Test PDF previews the current design with a sample patient, including unsaved changes. It does not save the template or create a patient record. Click **Save template** to store the template in Supabase.
5. **Intake:** open/reload Patient Intake. It fetches the signed-in doctor's template from `/api/prescription-template`, applies the saved section order and writing area, and selects **Hospital template + notes** when a saved template exists. The toolbar reports whether a saved template loaded. A designer tab's unsaved changes do not affect Intake; an already-open Intake tab needs a reload after saving a new layout.
6. **Patient:** select an existing patient. Patient details and the current date populate the template. Patients must already exist in the shared directory until staff registration is integrated.
7. **Examination:** type findings or use the pen/eraser. Quick phrases and font preferences are saved separately in `doctor_settings`.
8. **Optional diagnosis assistance:** recognize symptoms in complaints/history, review the unchecked mentions, confirm findings and request disease suggestions. Matching uses normalized words/aliases from the shared workbook. The doctor chooses a diagnosis; Load Rx uses only that doctor's medicine mappings. Suggestions do not prescribe automatically. Notes changes invalidate the previous confirmation.
9. **More pages:** Add page creates a continuation page with the same hospital layout, patient details and page numbering. Each page has separate notes and strokes. Maximum 20 pages total. Move overflowing notes manually; text does not automatically flow between pages.
10. **Save to record:** exam, strokes, diagnosis, Rx and continuation pages are stored in `prescriptions` with the signed-in doctor's UUID and selected patient's UUID. Saving an opened record updates it. Saving a new visit creates a separate record.
11. **Print / Save PDF:** choose the print mode and use the browser's print dialog. Full mode includes the hospital template; Notes only hides branding for pre-printed paper; Notes on uploaded paper uses the optional scanned pad. Printing does not save a database record, and generated PDFs are downloaded locally rather than stored in Supabase.
12. **Reopen / export:** Past visits opens stored examination data. Save editable copy downloads a JSON file. Users & Backup exports JSON database data; doctor-specific tables are filtered to the current doctor, while the patient directory is shared. Password hashes and audit logs are not included. Backup restore is not implemented.

```mermaid
flowchart TD
    A[Admin creates doctor] --> B[Doctor signs in]
    B --> C[Set hospital details and logo]
    C --> D[Test PDF and save template]
    D --> E[Open Intake and select patient]
    E --> F[Write examination notes]
    F --> G[Confirm symptoms and choose diagnosis]
    G --> H[Load or edit own medicine text]
    H --> I[Add continuation pages if needed]
    I --> J[Save to patient record]
    J --> K[Print or download PDF]
    J --> L[Reopen past visit later]
```

The symptom-assistance step is optional; doctors can enter diagnosis and medicines directly.

## Current boundaries

- This is currently a shared patient directory, with private doctor templates/settings/medicine mappings. Separate-clinic patient isolation is not implemented. Visit history/detail reads and patient backup data are shared; this needs an explicit clinic/doctor ownership model before onboarding unrelated clinics into the same database.
- Saved prescriptions hold clinical data, but do not snapshot hospital stationery or patient demographics. Reprinting a past visit uses the current template, current patient details and current date. Download a PDF when an unchanged historical copy is needed.
- Recognition uses aliases, not BM25/vector search or automated clinical decisions. OCR is unnecessary for the manual hospital setup.
- No staff registration UI, billing, scheduling or backup-restore implementation is included.

## Files

| Location | Purpose |
| --- | --- |
| `app.py`, `config.py`, `db.py`, `auth.py` | Flask setup, environment, database connection and session/role checks |
| `routes_pages.py` | Login and page routes |
| `routes_clinical.py` | Patient lookup, prescriptions, diagnosis assistance and doctor settings |
| `routes_templates.py`, `prescription_template.py` | Template persistence and template/continuation validation |
| `routes_data.py`, `excel_io.py`, `diagnosis.py` | Workbook import/export, private medicine mappings and symptom matching |
| `routes_admin.py`, `seed.py` | Account management, backup export and initial admin setup |
| `templates/`, `static/css/`, `static/js/` | Active Jinja HTML, CSS and JavaScript |
| `schema.sql`, `migrations/` | Fresh database setup and upgrades for existing databases |
| `document/*.xlsx` | Original workbooks; upload through the app to store their data |
| `document/reference/` | Original standalone HTML prototypes, retained as reference and not served by Flask |
| `tests/` | Backend/frontend regression checks and SQL checks for a disposable database |

## Checks

```bash
python -m unittest discover -s tests -v
node tests/frontend_regressions.js
```

Python tests use a fake database and never read real credentials. Node is optional for these frontend checks and is not required to run the app. The SQL checks in `tests/` are intended for a disposable database, not production.
