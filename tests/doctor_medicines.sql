-- Regression checks for a disposable local database with schema.sql applied.
-- Do not run test fixtures against your live clinic database.
begin;
insert into users(id, full_name, user_id, password_hash, role) values
 ('10000000-0000-0000-0000-000000000001','Test Admin','test-admin-private-rx','test','admin'),
 ('10000000-0000-0000-0000-000000000002','Test Doctor A','test-doctor-a-private-rx','test','doctor'),
 ('10000000-0000-0000-0000-000000000003','Test Doctor B','test-doctor-b-private-rx','test','doctor');

DO $$
declare
  admin_id uuid := '10000000-0000-0000-0000-000000000001';
  doctor_a uuid := '10000000-0000-0000-0000-000000000002';
  doctor_b uuid := '10000000-0000-0000-0000-000000000003';
  first_a uuid;
  first_b uuid;
  mapping_b uuid;
  saved_patient uuid;
  affected int;
begin
  insert into patients(patient_code, first_name, surname) values ('TEST-RX-ONLY','Test','Patient') returning id into saved_patient;
  insert into prescriptions(patient_id,doctor_id,rx_text) values(saved_patient,doctor_a,'Original saved prescription');
  select id into first_a from publish_dataset_version('rx','a.xlsx',
    '[{"diagnosis":"Example","medicines":"A original"}]',doctor_a,doctor_a);
  select id into first_b from publish_dataset_version('rx','b.xlsx',
    '[{"diagnosis":"Example","medicines":"B original"}]',doctor_b,doctor_b);
  if (select count(*) from dataset_versions where kind='rx' and doctor_id in (doctor_a,doctor_b) and is_active) <> 2
    then raise exception 'Uploading for B deactivated A'; end if;
  if (select version_no from dataset_versions where id=first_b) <> 1
    then raise exception 'Version numbering is not private'; end if;

  select id into mapping_b from doctor_rx_mappings where doctor_id=doctor_b;
  select count(*) into affected from save_doctor_rx_mapping(doctor_a,mapping_b,'Example','Wrong','','');
  if affected <> 0 then raise exception 'Cross-doctor update was allowed'; end if;
  perform save_doctor_rx_mapping(doctor_a,null,'Manual disease','A manual','Advice','1 week');
  perform save_doctor_rx_mapping(doctor_b,mapping_b,'Example','B edited','','');
  if (select medicines from doctor_rx_mappings where doctor_id=doctor_b and diagnosis_key='example') <> 'B edited'
    then raise exception 'Manual edit was not stored'; end if;

  begin
    perform publish_dataset_version('rx','bad.xlsx',
      '[{"diagnosis":"Same","medicines":"1"},{"diagnosis":" same ","medicines":"2"}]',doctor_a,doctor_a);
    raise exception 'Expected duplicate failure';
  exception when unique_violation then null;
  end;
  if not exists(select 1 from doctor_rx_mappings where doctor_id=doctor_a and diagnosis_key='manual disease')
    then raise exception 'Failed import lost manual mappings'; end if;
  if not exists(select 1 from dataset_versions where id=first_a and is_active)
    then raise exception 'Failed import lost active version'; end if;

  begin
    perform activate_dataset_version('rx',first_b,doctor_a,doctor_a);
    raise exception 'Cross-doctor restore was allowed';
  exception when raise_exception then
    if SQLERRM <> 'Dataset version not found' then raise; end if;
  end;
  perform activate_dataset_version('rx',first_a,doctor_a,doctor_a);
  if exists(select 1 from doctor_rx_mappings where doctor_id=doctor_a and diagnosis_key='manual disease')
    then raise exception 'Restore did not replace current mappings'; end if;
  if (select medicines from doctor_rx_mappings where doctor_id=doctor_b and diagnosis_key='example') <> 'B edited'
    then raise exception 'Restore changed another doctor'; end if;
  if (select rx_text from prescriptions where patient_id=saved_patient) <> 'Original saved prescription'
    then raise exception 'Mapping change modified an existing prescription'; end if;

  begin
    perform publish_dataset_version('diagnosis','forbidden.xlsx',
      '[{"symptom":"pain","diagnosis":"Example"}]',doctor_a,null);
    raise exception 'Doctor changed shared symptoms';
  exception when raise_exception then
    if SQLERRM <> 'Only admins can update shared symptoms' then raise; end if;
  end;
  perform publish_dataset_version('diagnosis','shared.xlsx',
    '[{"symptom":"pain","diagnosis":"Example"}]',admin_id,null);
  if not exists(select 1 from dataset_versions where kind='diagnosis' and doctor_id is null and is_active)
    then raise exception 'Admin could not publish shared symptoms'; end if;
  if to_regprocedure('public.publish_dataset_version(text,text,jsonb,uuid)') is not null
    then raise exception 'Legacy unscoped RPC is still callable'; end if;
end $$;
rollback;
