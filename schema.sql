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
