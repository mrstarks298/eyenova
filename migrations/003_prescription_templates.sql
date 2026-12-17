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
