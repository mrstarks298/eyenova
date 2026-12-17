-- Use only with a disposable local database after schema.sql / migration 003.
begin;
insert into users(id,full_name,user_id,password_hash,role) values
 ('30000000-0000-0000-0000-000000000001','Template Test Doctor','template-test-doctor','test','doctor');
insert into doctor_prescription_templates(doctor_id,hospital_name)
 values('30000000-0000-0000-0000-000000000001','Test Hospital');
insert into patients(patient_code,first_name,surname) values('TEMPLATE-TEST','Test','Patient');
insert into prescriptions(patient_id,doctor_id,rx_text)
 select id,'30000000-0000-0000-0000-000000000001','Original Rx' from patients where patient_code='TEMPLATE-TEST';
DO $$ begin
 if has_table_privilege('anon','public.doctor_prescription_templates','SELECT') or
    has_table_privilege('authenticated','public.doctor_prescription_templates','SELECT')
    then raise exception 'Client roles can read hospital templates'; end if;
 if not has_table_privilege('service_role','public.doctor_prescription_templates','SELECT,INSERT,UPDATE')
    then raise exception 'Backend role cannot manage templates'; end if;
 if not (select relrowsecurity from pg_class where oid='public.doctor_prescription_templates'::regclass)
    then raise exception 'Template RLS is disabled'; end if;
 if (select layout->'notes'->>'height' from doctor_prescription_templates where hospital_name='Test Hospital') <> '62'
    then raise exception 'Default layout missing'; end if;
 if (select continuation_pages from prescriptions where doctor_id='30000000-0000-0000-0000-000000000001') <> '[]'::jsonb
    then raise exception 'Existing prescription default missing'; end if;
 update prescriptions set continuation_pages='[{"text":"Page two notes","strokes":[]}]'
   where doctor_id='30000000-0000-0000-0000-000000000001';
 if not exists(select 1 from prescriptions where rx_text='Original Rx' and continuation_pages->0->>'text'='Page two notes')
    then raise exception 'Continuation notes did not round trip'; end if;
 begin
   update prescriptions set continuation_pages='{}' where doctor_id='30000000-0000-0000-0000-000000000001';
   raise exception 'Invalid page JSON was accepted';
 exception when check_violation then null;
 end;
 begin
   update doctor_prescription_templates set logo_data_url=repeat('x',2800001) where hospital_name='Test Hospital';
   raise exception 'Oversized logo accepted';
 exception when check_violation then null;
 end;
end $$;
rollback;
