# EyeNova — mentor application, connected to Supabase

This deployable version starts from `document/reference/eyenova_prescription_printonlynotes (2).html`, supplied by the mentor. It keeps that application's stationery, prescription controls, doctor/staff dashboard and staff workflow. Browser-local accounts and IndexedDB records have been replaced with the existing Flask/Supabase backend.

The earlier application remains separate in the parent workspace. The mentor version also includes the hospital paper designer, Test PDF, private editable medicine mappings, symptom confirmation, continuation pages, and an optional Advanced Intake route. See [FEATURES.md](FEATURES.md) for the feature-by-feature review.

Python, Flask, plain HTML/CSS/JavaScript, Supabase, `openpyxl`, and Gunicorn are used. No FastAPI, OCR service, AI model or frontend framework is required.

## Update your existing Supabase database first

Run **[migrations/004_mentor_staff.sql](migrations/004_mentor_staff.sql)** in the Supabase SQL editor. It assumes migrations 002 and 003 are already applied, as in the current EyeNova database.

The migration adds staff tables and a few columns; it does not drop or recreate existing accounts, patients, prescriptions, medicine mappings or hospital templates. It is safe to apply again. Existing passwords continue to work.

Do **not** run `schema.sql` against your existing database. That file is only for a new empty Supabase project and includes all four migrations' final structures. Do not run `seed.py` again if your admin account already exists.

New tables:

| Table | Purpose |
| --- | --- |
| `patient_queue` | One entry per patient per Indian calendar day, with an atomic queue number |
| `dispensing` | Saved prescription line, medicine, dosage, quantity, staff actor and time |
| `bills` | Patient, unique bill number, charges in integer paise, generated total and staff actor |
| `prescription_formats` | Per-doctor paper-upload versions, image data URL and confirmed writing region |
| `mentor_counters` | Transactional patient, queue and bill numbering |

Additional columns store the optional masked Aadhaar reference, the complete mentor-editor document, a hashed recovery code, and per-doctor font/phrase/active-paper preferences. Full Aadhaar numbers are not stored; only an HMAC and the last four digits are kept. The HMAC uses the Flask secret, so keep that secret stable across deployments.

## Vercel deployment

1. Upload this folder's **contents** to your GitHub repository. `app.py`, `requirements.txt`, and `vercel.json` must be at the repository root. Include `.python-version`, `.gitignore`, `.vercelignore`, and `.env.example`.
2. Import the repository into Vercel. Root Directory: **`./`**. Framework: **Flask**. `vercel.json` explicitly sets `"framework": "flask"`; retain this setting to avoid the unmatched `app.py` function error.
3. Add the following environment variables in Vercel. Use your existing Supabase values and stable Flask secret; never upload `.env`.

| Variable | Value |
| --- | --- |
| `APP_ENV` | `production` |
| `FLASK_SECRET_KEY` | Your existing long random secret |
| `SUPABASE_URL` | Your existing Supabase project URL |
| `SUPABASE_SERVICE_KEY` | Your existing backend secret/service-role key |

4. Deploy. `/health` should return `{"status":"ok"}`. It checks Flask liveness, not database connectivity. Open `/login` and use your existing admin account.
5. In **Users & backup**, create a Staff account and any needed Doctor accounts. Sign in separately as each role to test the full workflow.

Vercel hosts the pages and backend together; Supabase holds the records. Render is optional, not an additional required host. `render.yaml` remains available if you prefer a Render deployment. Vercel builds copy `static/` into `public/static/` for its CDN, preserving existing asset URLs.

Uploaded paper/logo images are limited to 2 MB each. Vercel requests are capped at 4 MiB in Flask. Backups use a streaming JSON response, but very large datasets still face host duration and memory limits. Credentials, tests, original HTML and SQL scripts are excluded from the Vercel upload/bundle. Original workbook downloads are intentionally served from `static/workbooks/`.

## Local development

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
# Fill .env with your own existing configuration.
python app.py
```

Do not overwrite an existing configured `.env`. For a genuinely new empty database, run `schema.sql`, then `python seed.py` once to create the first admin. The app never seeds data or changes tables during deployment/startup.

The production entrypoint is `app:app`. Render starts it with Gunicorn; Vercel imports it directly. HTTPS cookies and debug-off behavior are enabled in production.

## Clinic workflow

1. **Admin:** maintain accounts and the shared symptom/disease workbook. Doctor-specific Rx mappings and paper templates remain private to that doctor.
2. **Staff registration:** enter name, surname, age/sex, village and mobile. Aadhaar is optional. The server detects duplicates, generates the date-based Patient ID and adds the patient to today's queue in one transaction.
3. **Staff follow-up:** find an existing patient by ID or name/mobile and add them to today's queue. A patient already queued that day is not added twice. Queue dates use `Asia/Kolkata`.
4. **Doctor intake:** select a patient and write complaints, history, eye findings, impressions and Rx. Use the mentor's Type/Pen/Eraser/Undo controls or quick phrases.
5. **Diagnosis assistance:** recognize mentions, explicitly confirm relevant symptoms/risk factors, then select a disease. Final diagnosis loads only the signed-in doctor's saved Rx mapping when available. Doctors can always type medicines directly. This is workbook matching, not an AI diagnosis.
6. **Paper:** by default the built-in mentor stationery uses Letter size and prints notes only. Tick **Print header and footer** for full stationery. Paper Upload finds a candidate blank region using image pixels; the doctor reviews/adjusts it and saves a private version. Paper designer provides manual details/logo/layout/Test PDF on A4. An explicitly selected scan takes precedence over the saved manual template; **Use saved hospital template** switches back.
7. **More pages:** Add page creates continuation notes with separate drawing surfaces. Up to 20 pages are supported. Move overflowing notes manually; PDF/printing warns instead of silently clipping them.
8. **Save/reopen:** Save to patient record stores all fields, page HTML and pressure strokes in the existing `prescriptions` table. Past visits reopens the author's saved mentor document. Save PDF creates a browser-generated PDF; Save for editing creates a standalone HTML copy that reopens offline. Staff/database actions are unavailable in that offline file.
9. **Dispense:** staff finds the patient, selects a saved prescription, ticks medicines and enters quantities. Flask derives medicine names/doses from the saved Rx, and the entire selection is committed atomically. A line can be dispensed once. After dispensing, the Rx text is protected from changes; the doctor starts a new visit for a changed prescription.
10. **Bill:** staff enters consulting, procedure and medicine charges. The server allocates the bill number and computes the total in paise. Earlier bills can be viewed and receipts printed. Billing is manual; dispensing does not automatically calculate medicine prices.
11. **Daily reports:** staff chooses a date and views dispensed medicines or bills. Excel downloads include medicine totals or charge totals in a second sheet.
12. **Accounts/backup:** admin creates, disables and resets accounts. Each user can change their password or generate a recovery code after confirming the current password. Recovery rotates the code. Doctor/admin can export the database records; passwords and recovery hashes are excluded. Backup restore is not implemented.

## Data flow and relationships

```mermaid
flowchart LR
    UI[Mentor HTML / CSS / JavaScript] -->|Session cookie + JSON| Flask[Flask: active-account and role checks]
    Flask -->|Backend-only service key| DB[(Existing Supabase database)]
    Staff[Staff registration] --> Patients[patients]
    Patients --> Queue[patient_queue]
    Doctor[Doctor intake] --> Rx[prescriptions]
    Patients --> Rx
    Rx --> Disp[dispensing]
    Patients --> Bills[bills]
    Disp --> Reports[Daily reports / Excel]
    Bills --> Reports
    Designer[Paper designer / upload] --> Paper[doctor_prescription_templates / prescription_formats]
    Paper --> Doctor
```

```mermaid
erDiagram
    users ||--o{ prescriptions : authors
    users ||--o{ dispensing : dispenses
    users ||--o{ bills : bills
    users ||--o{ patient_queue : registers
    patients ||--o{ prescriptions : receives
    patients ||--o{ patient_queue : joins
    patients ||--o{ bills : pays
    prescriptions ||--o{ dispensing : supplies
    users ||--o| doctor_prescription_templates : owns
    users ||--o| doctor_settings : owns
    users ||--o{ prescription_formats : owns
    users ||--o{ doctor_rx_mappings : owns
```

Browser roles cannot access the staff tables/RPCs directly. Flask checks the live account and role for every protected request and derives actors/ownership from the session. The service key never appears in HTML or JavaScript. SQL transactions enforce numbering, queue uniqueness, billing totals and dispensing integrity.

## Current boundaries

- This version is a **single-clinic application** using the existing shared patient directory. Separate-clinic tenancy is not implemented. Do not onboard unrelated clinics into the same database as if their patient records were isolated.
- Staff can read the clinical summaries necessary for dispensing. Doctor paper formats/settings/medicine mappings are scoped to the signed-in doctor. Account administration and shared-symptom changes are admin-only.
- No stock inventory, partial dispensing/re-dispensing, payment gateway, tax accounting, bill reversal or automatic text pagination is included; the mentor file did not provide these workflows.
- Native Save PDF embeds page images, so its text is not searchable. Browser Print/Save as PDF is also available. Paper upload uses JPG/PNG pixel analysis, not OCR or PDF extraction.
- Existing records from the previous editor can be opened as text in the mentor editor. Use `/advanced-intake` for previous-format drawings and continuation data. Editing via that editor invalidates a stale mentor snapshot. Historical branding/demographics are not frozen with database visits; keep an exported PDF when an unchanged printed copy is needed.
- Existing browser-only IndexedDB records are not automatically migrated. This port uses the current Supabase accounts and records. There is no public first-account setup screen; existing admin provisioning remains the authority. Existing users generate a recovery code after first sign-in.
- Login throttling is process-local, as in the existing app; it resets with serverless restarts and is not a distributed persistent limit. Free hosting limits still apply. Use sample data for a public demonstration.

## Verification

```bash
python -m unittest discover -s tests -v
node tests/frontend_regressions.js
# Optional: full doctor/staff browser checks, if Chrome/Chromium is installed.
python tests/browser_mentor.py
```

The Python tests use a fake database. `tests/mentor_staff.sql` is only for a **disposable local PostgreSQL database** after the schema; it verifies transactions, duplicates, counter rollover, dispensing guards and browser-role permissions, then rolls back its fixtures.

Browser checks exercised doctor/staff workflows at desktop and narrow widths, two-page Letter/A4 PDFs, receipt totals, two-sheet Excel exports, paper detection/version activation, and standalone offline reopening. These checks used sample data; the live Supabase migration is deliberately left for you to run in the SQL editor.
