# Mentor HTML feature review

Source reviewed: `document/reference/eyenova_prescription_printonlynotes (2).html` (1,795 lines). The original stores accounts/records in IndexedDB and uses localStorage for settings/rules. This port keeps its presentation and working editor, replacing local persistence and account trust with Flask/Supabase.

| Feature in the supplied file | Implementation in this version |
| --- | --- |
| Login, password validation, show/hide password | Existing server accounts, hashed passwords, live role/active checks; mentor-style login page |
| First-time Doctor setup in the browser | Adapted to existing admin provisioning (`seed.py` only for a new database); no public account bootstrap |
| Forgot password / single-use recovery code | Server-generated, hashed recovery code; code rotates on recovery; users issue one after confirming their current password |
| Doctor/Staff dashboard, locked role tiles, back navigation, logout | Mentor dashboard retained; Admin role added for existing account administration and shared data |
| Patient selection and search by name, surname, village, mobile or ID | Mentor controls use the shared Supabase patient directory |
| New patient registration, age/sex, Indian mobile validation | Staff/admin endpoint with server validation; age zero preserved |
| Optional Aadhaar and duplicate detection | HMAC plus last four digits only; duplicate check serialized on the server |
| Date-based Patient IDs | Database counter; supports numbers above 99 without truncation |
| Automatic queue entry for a new patient | Registration and initial queue entry in one transaction |
| Follow-up registration/search | Original staff flow retained |
| Today's queue: number, ID, patient, type, time, actor, counts | Persistent `patient_queue`; one entry per patient/day, Indian calendar day |
| Original Eye Nova letterhead, patient header and faint guide | Retained, including Letter dimensions and source hospital/doctor branding |
| Print notes only by default | Retained; header/footer remains unticked on entry |
| Optional full header/footer and patient auto-fill | Retained; manual templates also repeat patient details across pages |
| Chief complaints, systemic and ocular history | Original contenteditable fields and spacing retained |
| OD/OS acuity, anterior segment, acceptance and fundus | Original field groups and heading layout retained |
| Impressions and Rx | Original fields, stored as plain clinical values plus a sanitized full document |
| Type, pressure-aware pen, colour/thickness controls | Original normalized pressure stroke model retained |
| Paint-style eraser, eraser cursor/size, Undo, clear drawing | Original stroke-cutting and undo logic retained |
| Editable left/right quick-phrase groups | Original groups, add/remove/reset UI; persisted per doctor in Supabase |
| Heading/writing font and size controls | Original options; persisted per doctor and embedded in editable HTML |
| Diagnosis panel: Impression and Final diagnosis actions | Same actions, now preceded by explicit symptom/risk confirmation; existing server matching is used |
| Browser-side symptom/risk ranking | Mentor onset/laterality/pain filters, common/rare weights, ordered-disease weights, priors and trauma/risk boosts ported to `mentor_ranking.py`. Only doctor-confirmed mentions contribute. Negated mentions may appear unchecked; confirmation replaces automatic negation exclusion |
| Rx loading after selecting a diagnosis | Loads only the signed-in doctor's mapping; doctor confirms replacement of existing Rx text |
| Load Excel from the intake toolbar | Imports private Rx Excel; shared symptom uploads are admin-only in Diagnosis File Update |
| Diagnosis and Rx download/upload/preview/version history/restore | Same workflow, using existing transactional dataset endpoints and server workbook validation |
| Built-in original workbook downloads | Supplied original workbooks served from `static/workbooks/`; no embedded custom ZIP/XLSX parser needed |
| Blank paper JPG/PNG upload, signature check, progress | Mentor upload UI retained; 2 MB cap for hosting instead of the original browser-only 25 MB |
| Photo paper detection/crop and blank-region suggestion | Original pixel-analysis functions retained; doctor reviews/adjusts the region; no OCR |
| Numeric writing-region adjustment and preview | Retained, with server-side bounds validation |
| Paper format version history, preview and activation | Persistent, per-doctor `prescription_formats`; server allocates versions |
| Direct Save PDF without printer dialog | Original canvas/PDF writer retained; all added pages included; Letter/A4 dimensions match the selected paper |
| Print notes / browser PDF | Original print action; continuation pages included; overflow warning prevents silent clipping through the buttons |
| Save for editing / reopen HTML or older JSON | Standalone HTML embeds assets, data and settings; imports sanitize HTML and validate strokes; offline copies edit/print without access to database screens |
| Save to patient record | Existing `prescriptions` table holds all fields/pages/strokes, not only the original three-field summary |
| Dispense saved Rx lines, dosage, quantity, status and staff/time | Original staff screen; medicine text derived from saved Rx on server; batch atomicity and duplicate protection added |
| Dispensing history | Retained in Supabase across browsers/restarts |
| Consulting/procedure/medicine charges and total | Original form; server computes integer-paise total and bill number |
| Earlier bills / printable hospital receipt | Retained; receipt is actually visible under print CSS |
| Daily dispensed-medicine report and medicine totals | Original date-based table and two-sheet Excel export retained |
| Daily bill report and charge totals | Original table/summary and two-sheet Excel export retained |
| Add/reset/disable accounts and download backup | Admin manages accounts; doctor/staff can manage own password/recovery; doctor/admin backup excludes credentials |
| Local browser-only storage notice | Replaced with accurate shared Supabase persistence notice |

## Additional features from the earlier application

- Manual hospital details, Base64 logo, drag/resize block layout, Auto align, section order and Test PDF.
- Automatic use of a doctor's saved manual template when no scanned format is selected; explicit switch back from scan to template.
- Private, manually editable disease-to-medicine mappings in addition to Excel import/export.
- Recognized symptoms are unchecked until confirmed; changing complaints/history invalidates suggestions.
- Add/remove continuation pages (20 total), separate notes/drawings, patient branding and page numbers.
- Past visits restores the complete mentor prescription; slow saves cannot attach their record ID to a newly selected patient.
- Imported HTML is sanitized; paste inserts text rather than active markup.
- HTTPS session cookies, liveness endpoint, Vercel/Render configuration and existing audit entries.
- Optional previous editor at `/advanced-intake` for previous-format records and drawings.

## Boundaries to review before use

The shared patient registry is for one clinic. This is not multi-clinic patient isolation. Recovery codes from old browser-only accounts are not imported. Native PDF output is rasterized. Paper images are limited to 2 MB. Historical database visits use current branding/demographics, and offline copies cannot save to Supabase. Stock management, payment integration, automatic pagination and backup restore are not included.
