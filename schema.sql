-- Run once in the Supabase SQL editor.

create table users (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  user_id text unique not null,            -- login ID
  password_hash text not null,
  role text not null check (role in ('admin','doctor','staff')),
  is_active boolean not null default true,
  created_at timestamptz default now()
);

create table patients (
  id uuid primary key default gen_random_uuid(),
  patient_code text unique not null,       -- human readable ID shown to users
  first_name text not null,
  surname text not null,
  age int,
  sex text,
  village text,
  mobile text,
  created_at timestamptz default now()
);

-- One row per examination. exam = all text fields, strokes = pen/eraser data.
create table prescriptions (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patients(id),
  doctor_id uuid not null references users(id),
  exam jsonb not null default '{}',
  strokes jsonb not null default '[]',
  final_diagnosis text default '',
  rx_text text default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index on prescriptions (patient_id, created_at desc);

-- Per-doctor UI settings: fonts, quick phrases, stationery image, header/footer.
create table doctor_settings (
  doctor_id uuid primary key references users(id),
  fonts jsonb,
  phrases jsonb,
  paper jsonb,           -- {image: dataURL, width, height, region:{top,left,width,height}}
  header_footer jsonb,   -- {header: text, footer: text}
  updated_at timestamptz default now()
);

-- Every uploaded diagnosis / Rx Excel becomes a version. Rows are stored as JSON.
create table dataset_versions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('diagnosis','rx')),
  version_no int not null,
  filename text,
  row_count int,
  rows jsonb not null,
  is_active boolean not null default false,
  uploaded_by uuid references users(id),
  created_at timestamptz default now(),
  unique (kind, version_no)
);

create table audit_log (
  id bigserial primary key,
  user_id uuid,
  action text,
  detail text,
  at timestamptz default now()
);

-- RLS on with no policies: the anon key gets nothing, the Flask service key bypasses it.
alter table users enable row level security;
alter table patients enable row level security;
alter table prescriptions enable row level security;
alter table doctor_settings enable row level security;
alter table dataset_versions enable row level security;
alter table audit_log enable row level security;

-- Shared symptoms and private doctor medicine mappings.
-- Run once in Supabase SQL Editor after the existing schema. No tables are dropped.
begin;

create table if not exists public.doctor_rx_mappings (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.users(id),
  diagnosis text not null check (length(trim(diagnosis)) > 0),
  diagnosis_key text not null,
  medicines text not null default '',
  advice text not null default '',
  review_after text not null default '',
  updated_at timestamptz not null default now(),
  unique (doctor_id, diagnosis_key)
);
alter table public.doctor_rx_mappings enable row level security;
-- As with the existing tables, only the backend service key has access.

alter table public.dataset_versions add column if not exists doctor_id uuid references public.users(id);
update public.dataset_versions v set doctor_id = v.uploaded_by
  from public.users u where v.kind = 'rx' and v.doctor_id is null
  and u.id = v.uploaded_by and u.role = 'doctor';
alter table public.dataset_versions drop constraint if exists dataset_versions_kind_version_no_key;
create unique index if not exists dataset_shared_version_number
  on public.dataset_versions(kind, version_no) where doctor_id is null;
create unique index if not exists dataset_doctor_version_number
  on public.dataset_versions(kind, doctor_id, version_no) where doctor_id is not null;

-- Preserve the currently active legacy Rx only for the doctor who uploaded it.
-- Unowned legacy Rx versions stay archived; they are never shared with other doctors.
insert into public.doctor_rx_mappings(doctor_id, diagnosis, diagnosis_key, medicines, advice, review_after)
select v.doctor_id, r->>'diagnosis', lower(regexp_replace(trim(r->>'diagnosis'), '\s+', ' ', 'g')),
  coalesce(r->>'medicines', ''), coalesce(r->>'advice', ''), coalesce(r->>'review_after', '')
from public.dataset_versions v cross join lateral jsonb_array_elements(v.rows) r
where v.kind = 'rx' and v.is_active and v.doctor_id is not null and coalesce(trim(r->>'diagnosis'), '') <> ''
on conflict (doctor_id, diagnosis_key) do nothing;

drop function if exists public.publish_dataset_version(text, text, jsonb, uuid);
drop function if exists public.activate_dataset_version(text, uuid);

create or replace function public.publish_dataset_version(
  p_kind text, p_filename text, p_rows jsonb, p_uploaded_by uuid, p_doctor_id uuid default null
) returns setof public.dataset_versions
language plpgsql security invoker set search_path = public
as $$
declare next_no int;
begin
  if p_kind = 'diagnosis' then
    if p_doctor_id is not null or not exists (
      select 1 from public.users where id = p_uploaded_by and role = 'admin' and is_active
    ) then raise exception 'Only admins can update shared symptoms'; end if;
  elsif p_kind = 'rx' then
    if p_doctor_id is null or p_doctor_id <> p_uploaded_by or not exists (
      select 1 from public.users where id = p_doctor_id and role = 'doctor' and is_active
    ) then raise exception 'Invalid doctor'; end if;
  else raise exception 'Unknown dataset kind'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Expected dataset rows'; end if;
  if jsonb_array_length(p_rows) = 0 then raise exception 'Dataset must contain rows'; end if;
  perform pg_advisory_xact_lock(hashtextextended('eyenova:dataset:' || p_kind || ':' || coalesce(p_doctor_id::text, 'shared'), 0));
  select coalesce(max(version_no), 0) + 1 into next_no from public.dataset_versions
    where kind = p_kind and doctor_id is not distinct from p_doctor_id;
  update public.dataset_versions set is_active = false
    where kind = p_kind and doctor_id is not distinct from p_doctor_id and is_active;
  if p_kind = 'rx' then
    delete from public.doctor_rx_mappings where doctor_id = p_doctor_id;
    insert into public.doctor_rx_mappings(doctor_id, diagnosis, diagnosis_key, medicines, advice, review_after)
    select p_doctor_id, r->>'diagnosis', lower(regexp_replace(trim(r->>'diagnosis'), '\s+', ' ', 'g')),
      coalesce(r->>'medicines', ''), coalesce(r->>'advice', ''), coalesce(r->>'review_after', '')
    from jsonb_array_elements(p_rows) r;
  end if;
  return query insert into public.dataset_versions(kind, doctor_id, version_no, filename, row_count, rows, is_active, uploaded_by)
    values(p_kind, p_doctor_id, next_no, p_filename, jsonb_array_length(p_rows), p_rows, true, p_uploaded_by) returning *;
end;
$$;

create or replace function public.activate_dataset_version(
  p_kind text, p_id uuid, p_actor_id uuid, p_doctor_id uuid default null
) returns void language plpgsql security invoker set search_path = public
as $$
declare saved public.dataset_versions;
begin
  if p_kind = 'diagnosis' then
    if p_doctor_id is not null or not exists (
      select 1 from public.users where id = p_actor_id and role = 'admin' and is_active
    ) then raise exception 'Only admins can update shared symptoms'; end if;
  elsif p_kind = 'rx' then
    if p_doctor_id is null or p_doctor_id <> p_actor_id or not exists (
      select 1 from public.users where id = p_doctor_id and role = 'doctor' and is_active
    ) then raise exception 'Invalid doctor'; end if;
  else raise exception 'Unknown dataset kind'; end if;
  perform pg_advisory_xact_lock(hashtextextended('eyenova:dataset:' || p_kind || ':' || coalesce(p_doctor_id::text, 'shared'), 0));
  select * into saved from public.dataset_versions where id = p_id and kind = p_kind
    and doctor_id is not distinct from p_doctor_id for update;
  if not found then raise exception 'Dataset version not found'; end if;
  update public.dataset_versions set is_active = false where kind = p_kind
    and doctor_id is not distinct from p_doctor_id and is_active;
  update public.dataset_versions set is_active = true where id = p_id;
  if p_kind = 'rx' then
    delete from public.doctor_rx_mappings where doctor_id = p_doctor_id;
    insert into public.doctor_rx_mappings(doctor_id, diagnosis, diagnosis_key, medicines, advice, review_after)
    select p_doctor_id, r->>'diagnosis', lower(regexp_replace(trim(r->>'diagnosis'), '\s+', ' ', 'g')),
      coalesce(r->>'medicines', ''), coalesce(r->>'advice', ''), coalesce(r->>'review_after', '')
    from jsonb_array_elements(saved.rows) r;
  end if;
end;
$$;

-- Serialize manual edits with imports/restores for the same doctor.
create or replace function public.save_doctor_rx_mapping(
  p_doctor_id uuid, p_id uuid, p_diagnosis text, p_medicines text, p_advice text, p_review_after text
) returns setof public.doctor_rx_mappings
language plpgsql security invoker set search_path = public
as $$
declare name_key text := lower(regexp_replace(trim(p_diagnosis), '\s+', ' ', 'g'));
begin
  if not exists (select 1 from public.users where id = p_doctor_id and role = 'doctor' and is_active)
    then raise exception 'Invalid doctor'; end if;
  perform pg_advisory_xact_lock(hashtextextended('eyenova:dataset:rx:' || p_doctor_id::text, 0));
  if p_id is null then
    return query insert into public.doctor_rx_mappings(doctor_id, diagnosis, diagnosis_key, medicines, advice, review_after)
      values(p_doctor_id, trim(p_diagnosis), name_key, p_medicines, p_advice, p_review_after) returning *;
  else
    return query update public.doctor_rx_mappings set diagnosis = trim(p_diagnosis), diagnosis_key = name_key,
      medicines = p_medicines, advice = p_advice, review_after = p_review_after, updated_at = now()
      where id = p_id and doctor_id = p_doctor_id returning *;
  end if;
end;
$$;

revoke all on function public.publish_dataset_version(text,text,jsonb,uuid,uuid) from public, anon, authenticated;
revoke all on function public.activate_dataset_version(text,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.save_doctor_rx_mapping(uuid,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.publish_dataset_version(text,text,jsonb,uuid,uuid) to service_role;
grant execute on function public.activate_dataset_version(text,uuid,uuid,uuid) to service_role;
grant execute on function public.save_doctor_rx_mapping(uuid,uuid,text,text,text,text) to service_role;
commit;

-- Hospital stationery templates and continuation pages.
-- Run in Supabase SQL Editor. Existing tables and prescriptions are preserved.
begin;

create table if not exists public.doctor_prescription_templates (
  doctor_id uuid primary key references public.users(id),
  hospital_name text not null default '',
  address text not null default '',
  phone text not null default '',
  doctor_name text not null default '',
  qualifications text not null default '',
  registration_number text not null default '',
  footer_text text not null default '',
  logo_data_url text not null default '' check (length(logo_data_url) <= 2800000),
  layout jsonb not null default '{"logo":{"top":4,"left":4,"width":16,"height":12},"header":{"top":4,"left":22,"width":73,"height":12},"patient":{"top":18,"left":5,"width":90,"height":7},"notes":{"top":27,"left":5,"width":90,"height":62},"footer":{"top":92,"left":5,"width":90,"height":5}}',
  section_order jsonb not null default '["complaints","systemic","ocular_surgery","va","sle","acceptance","fundus","impression","rx"]',
  updated_at timestamptz not null default now(),
  constraint template_layout_is_object check (jsonb_typeof(layout) = 'object'),
  constraint template_sections_is_array check (jsonb_typeof(section_order) = 'array')
);

alter table public.doctor_prescription_templates enable row level security;
revoke all on public.doctor_prescription_templates from anon, authenticated;
grant select, insert, update, delete on public.doctor_prescription_templates to service_role;

alter table public.prescriptions add column if not exists continuation_pages jsonb not null default '[]';
-- Each continuation page holds typed notes and its own pen strokes. Maximum 20 pages total.
DO $$ begin
  if not exists (select 1 from pg_constraint where conname = 'prescription_continuation_pages_valid'
                 and conrelid = 'public.prescriptions'::regclass) then
    alter table public.prescriptions add constraint prescription_continuation_pages_valid
      check (jsonb_typeof(continuation_pages) = 'array' and jsonb_array_length(continuation_pages) <= 19);
  end if;
end $$;
commit;

-- Mentor doctor/staff workflow upgrade (migration 004).
-- Existing EyeNova database: run after migrations 002 and 003.
-- Additive migration: existing accounts, patients, prescriptions and templates remain.
begin;

alter table public.users add column if not exists recovery_code_hash text;
alter table public.patients add column if not exists aadhaar_hash text;
alter table public.patients add column if not exists aadhaar_last4 text not null default '';
alter table public.patients add column if not exists registered_by uuid references public.users(id);
create unique index if not exists patients_aadhaar_hash_unique on public.patients(aadhaar_hash) where aadhaar_hash is not null;
alter table public.prescriptions add column if not exists mentor_document jsonb;

create table if not exists public.mentor_counters (
  kind text not null, day date not null, value bigint not null default 0,
  primary key(kind, day)
);
create table if not exists public.patient_queue (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id),
  day date not null default (now() at time zone 'Asia/Kolkata')::date,
  queue_no bigint not null check(queue_no > 0),
  visit_type text not null check(visit_type in ('New','Follow-up')),
  created_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(day, patient_id), unique(day, queue_no)
);
create table if not exists public.dispensing (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id),
  prescription_id uuid not null references public.prescriptions(id),
  line_index int not null check(line_index >= 0),
  medicine text not null check(length(trim(medicine)) > 0),
  dosage text not null default '',
  quantity int not null check(quantity between 1 and 9999),
  dispensed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(prescription_id, line_index)
);
create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  bill_no text not null unique,
  patient_id uuid not null references public.patients(id),
  consulting_paise bigint not null check(consulting_paise between 0 and 100000000000),
  procedure_paise bigint not null check(procedure_paise between 0 and 100000000000),
  medicine_paise bigint not null check(medicine_paise between 0 and 100000000000),
  total_paise bigint generated always as (consulting_paise + procedure_paise + medicine_paise) stored,
  billed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  check(consulting_paise + procedure_paise + medicine_paise > 0)
);
create table if not exists public.prescription_formats (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.users(id),
  version_no int not null,
  filename text not null,
  mime_type text not null check(mime_type in ('image/png','image/jpeg')),
  data_url text not null check(length(data_url) <= 2800000),
  region jsonb not null check(jsonb_typeof(region) = 'object'),
  created_at timestamptz not null default now(),
  unique(doctor_id, version_no)
);
alter table public.doctor_settings add column if not exists mentor_active_format_id uuid references public.prescription_formats(id);
alter table public.doctor_settings add column if not exists mentor_phrases jsonb;
alter table public.doctor_settings add column if not exists mentor_fonts jsonb;

create index if not exists dispensing_patient_time on public.dispensing(patient_id, created_at desc);
create index if not exists dispensing_time on public.dispensing(created_at);
create index if not exists bills_patient_time on public.bills(patient_id, created_at desc);
create index if not exists bills_time on public.bills(created_at);

alter table public.mentor_counters enable row level security;
alter table public.patient_queue enable row level security;
alter table public.dispensing enable row level security;
alter table public.bills enable row level security;
alter table public.prescription_formats enable row level security;
revoke all on public.mentor_counters, public.patient_queue, public.dispensing, public.bills, public.prescription_formats from anon, authenticated;
grant select, insert, update, delete on public.mentor_counters, public.patient_queue, public.dispensing, public.bills, public.prescription_formats to service_role;

create or replace function public.mentor_next_number(p_kind text, p_day date)
returns bigint language plpgsql security invoker set search_path = public as $$
declare result bigint;
begin
  if p_kind not in ('patient','queue','bill') then raise exception 'Invalid counter'; end if;
  insert into mentor_counters(kind,day,value) values(p_kind,p_day,1)
    on conflict(kind,day) do update set value=mentor_counters.value+1 returning value into result;
  return result;
end $$;

create or replace function public.mentor_queue_patient(p_actor_id uuid, p_patient_id uuid, p_type text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; saved patient_queue;
begin
  if not exists(select 1 from users where id=p_actor_id and is_active and role in ('staff','admin'))
    then raise exception 'Staff access required'; end if;
  if p_type not in ('New','Follow-up') then raise exception 'Invalid visit type'; end if;
  if not exists(select 1 from patients where id=p_patient_id) then raise exception 'Patient not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('eyenova:queue:' || today::text,0));
  select * into saved from patient_queue where day=today and patient_id=p_patient_id;
  if found then return jsonb_build_object('duplicate',true,'entry',to_jsonb(saved)); end if;
  insert into patient_queue(patient_id,day,queue_no,visit_type,created_by)
    values(p_patient_id,today,mentor_next_number('queue',today),p_type,p_actor_id) returning * into saved;
  return jsonb_build_object('duplicate',false,'entry',to_jsonb(saved));
end $$;

create or replace function public.mentor_register_patient(
  p_actor_id uuid, p_first_name text, p_surname text, p_age int, p_sex text,
  p_village text, p_mobile text, p_aadhaar_hash text, p_aadhaar_last4 text
) returns jsonb language plpgsql security invoker set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; saved patients; code text; q jsonb; n bigint;
begin
  if not exists(select 1 from users where id=p_actor_id and is_active and role in ('staff','admin'))
    then raise exception 'Staff access required'; end if;
  if length(trim(p_first_name)) not between 1 and 100 or length(trim(p_surname)) not between 1 and 100
    or length(trim(p_village)) not between 1 and 300 or p_mobile !~ '^[6-9][0-9]{9}$'
    or (p_age is not null and (p_age<0 or p_age>120)) or p_sex not in ('','Male','Female','Other')
    or (p_aadhaar_hash is not null and p_aadhaar_hash !~ '^[a-f0-9]{64}$')
    or p_aadhaar_last4 !~ '^([0-9]{4})?$'
    then raise exception 'Invalid patient details'; end if;
  -- Serializes duplicate detection, ID allocation and the matching queue insert.
  perform pg_advisory_xact_lock(hashtextextended('eyenova:register',0));
  select * into saved from patients where
    (p_aadhaar_hash is not null and aadhaar_hash=p_aadhaar_hash) or
    (mobile=p_mobile and lower(trim(first_name))=lower(trim(p_first_name)) and lower(trim(surname))=lower(trim(p_surname)))
    order by created_at limit 1;
  if found then return jsonb_build_object('duplicate',true,'patient',to_jsonb(saved)); end if;
  loop
    n := mentor_next_number('patient',today);
    code := to_char(today,'DDMMYYYY') || lpad(n::text,greatest(2,length(n::text)),'0');
    exit when not exists(select 1 from patients where patient_code=code);
  end loop;
  insert into patients(patient_code,first_name,surname,age,sex,village,mobile,aadhaar_hash,aadhaar_last4,registered_by)
    values(code,trim(p_first_name),trim(p_surname),p_age,p_sex,trim(p_village),p_mobile,p_aadhaar_hash,p_aadhaar_last4,p_actor_id)
    returning * into saved;
  q := mentor_queue_patient(p_actor_id,saved.id,'New');
  return jsonb_build_object('duplicate',false,'patient',to_jsonb(saved),'queue',q->'entry');
end $$;

create or replace function public.mentor_create_bill(p_actor_id uuid,p_patient_id uuid,p_cons bigint,p_proc bigint,p_med bigint)
returns setof public.bills language plpgsql security invoker set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; number text; n bigint;
begin
  if not exists(select 1 from users where id=p_actor_id and is_active and role in ('staff','admin'))
    then raise exception 'Staff access required'; end if;
  n := mentor_next_number('bill',today);
  number := 'BILL-' || to_char(today,'YYYYMMDD') || '-' || lpad(n::text,greatest(4,length(n::text)),'0');
  return query insert into bills(bill_no,patient_id,consulting_paise,procedure_paise,medicine_paise,billed_by)
    values(number,p_patient_id,p_cons,p_proc,p_med,p_actor_id) returning *;
end $$;

create or replace function public.mentor_dispense(p_actor_id uuid,p_prescription_id uuid,p_expected_rx text,p_items jsonb)
returns setof public.dispensing language plpgsql security invoker set search_path = public as $$
declare saved prescriptions;
begin
  if not exists(select 1 from users where id=p_actor_id and is_active and role in ('staff','admin'))
    then raise exception 'Staff access required'; end if;
  select * into saved from prescriptions where id=p_prescription_id for update;
  if not found then raise exception 'Prescription not found'; end if;
  if saved.rx_text is distinct from p_expected_rx then raise exception 'Prescription changed. Refresh before dispensing'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100
    then raise exception 'Choose medicines'; end if;
  return query insert into dispensing(patient_id,prescription_id,line_index,medicine,dosage,quantity,dispensed_by)
    select saved.patient_id,saved.id,(x->>'line_index')::int,x->>'medicine',coalesce(x->>'dosage',''),(x->>'quantity')::int,p_actor_id
    from jsonb_array_elements(p_items) x returning *;
end $$;

create or replace function public.mentor_save_format(p_doctor_id uuid,p_filename text,p_mime_type text,p_data_url text,p_region jsonb)
returns setof public.prescription_formats language plpgsql security invoker set search_path = public as $$
declare next_version int; saved prescription_formats;
begin
  if not exists(select 1 from users where id=p_doctor_id and is_active and role='doctor') then raise exception 'Doctor access required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('eyenova:format:' || p_doctor_id::text,0));
  select coalesce(max(version_no),0)+1 into next_version from prescription_formats where doctor_id=p_doctor_id;
  insert into prescription_formats(doctor_id,version_no,filename,mime_type,data_url,region)
    values(p_doctor_id,next_version,p_filename,p_mime_type,p_data_url,p_region) returning * into saved;
  insert into doctor_settings(doctor_id,mentor_active_format_id) values(p_doctor_id,saved.id)
    on conflict(doctor_id) do update set mentor_active_format_id=excluded.mentor_active_format_id,updated_at=now();
  return next saved;
end $$;

revoke all on function public.mentor_next_number(text,date) from public,anon,authenticated;
revoke all on function public.mentor_queue_patient(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.mentor_register_patient(uuid,text,text,int,text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.mentor_create_bill(uuid,uuid,bigint,bigint,bigint) from public,anon,authenticated;
revoke all on function public.mentor_dispense(uuid,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.mentor_save_format(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.mentor_next_number(text,date) to service_role;
grant execute on function public.mentor_queue_patient(uuid,uuid,text) to service_role;
grant execute on function public.mentor_register_patient(uuid,text,text,int,text,text,text,text,text) to service_role;
grant execute on function public.mentor_create_bill(uuid,uuid,bigint,bigint,bigint) to service_role;
grant execute on function public.mentor_dispense(uuid,uuid,text,jsonb) to service_role;
grant execute on function public.mentor_save_format(uuid,text,text,text,jsonb) to service_role;

-- A dispensed line must continue to refer to the medicine the staff actually gave.
create or replace function public.mentor_protect_dispensed_rx()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.rx_text is distinct from old.rx_text and exists(select 1 from dispensing where prescription_id=old.id)
    then raise exception 'Cannot change medicines on a dispensed prescription. Start a new visit'; end if;
  return new;
end $$;
drop trigger if exists protect_dispensed_rx on public.prescriptions;
create trigger protect_dispensed_rx before update of rx_text on public.prescriptions
  for each row execute function public.mentor_protect_dispensed_rx();
commit;
