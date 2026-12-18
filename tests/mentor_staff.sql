-- Disposable local database only. Run after the schema and migration 004.
begin;
insert into users(id,full_name,user_id,password_hash,role) values
 ('40000000-0000-0000-0000-000000000001','Staff Test','mentor-sql-staff','test','staff'),
 ('40000000-0000-0000-0000-000000000002','Doctor Test','mentor-sql-doctor','test','doctor');
DO $$
declare staff uuid := '40000000-0000-0000-0000-000000000001';
 doc uuid := '40000000-0000-0000-0000-000000000002';
 today date := (now() at time zone 'Asia/Kolkata')::date;
 r jsonb; duplicate jsonb; p uuid; rx uuid; b bills; i int; total int; last_code text;
begin
  r := mentor_register_patient(staff,'SQL Test','Patient',0,'Female','Pune','9876543210',repeat('a',64),'1234');
  p := (r->'patient'->>'id')::uuid;
  if (r->>'duplicate')::boolean or (r->'queue'->>'queue_no')::int <> 1 then raise exception 'Registration/queue failed'; end if;
  duplicate := mentor_register_patient(staff,'SQL Test','Patient',0,'Female','Pune','9876543210',null,'');
  if not (duplicate->>'duplicate')::boolean then raise exception 'Duplicate patient not detected'; end if;
  duplicate := mentor_queue_patient(staff,p,'Follow-up');
  if not (duplicate->>'duplicate')::boolean then raise exception 'Duplicate queue entry allowed'; end if;
  if (select count(*) from patient_queue where patient_id=p and day=today)<>1 then raise exception 'Queue duplication'; end if;
  begin
    perform mentor_queue_patient(doc,p,'Follow-up');
    raise exception 'Doctor gained staff write permission';
  exception when raise_exception then
    if SQLERRM <> 'Staff access required' then raise; end if;
  end;
  -- Values above 99 must not be truncated by padding.
  update mentor_counters set value=99 where kind='patient' and day=today;
  r := mentor_register_patient(staff,'Patient Hundred','Unique',25,'Male','Pune','9876543211',null,'');
  last_code := r->'patient'->>'patient_code';
  if last_code <> to_char(today,'DDMMYYYY') || '100' then raise exception 'Patient number truncated'; end if;
  select * into b from mentor_create_bill(staff,p,10000,2500,500);
  if b.total_paise<>13000 or b.bill_no <> 'BILL-' || to_char(today,'YYYYMMDD') || '-0001' then raise exception 'Bill amounts/number wrong'; end if;
  select * into b from mentor_create_bill(staff,p,10000,0,0);
  if b.bill_no <> 'BILL-' || to_char(today,'YYYYMMDD') || '-0002' then raise exception 'Bill sequence wrong'; end if;
  insert into prescriptions(patient_id,doctor_id,rx_text) values(p,doc,E'Medicine A - dose\nMedicine B - dose') returning id into rx;
  begin
    perform mentor_dispense(staff,rx,'stale prescription','[{"line_index":0,"medicine":"A","quantity":1}]');
    raise exception 'Stale prescription allowed';
  exception when raise_exception then
    if SQLERRM not like 'Prescription changed%' then raise; end if;
  end;
  begin
    perform mentor_dispense(staff,rx,E'Medicine A - dose\nMedicine B - dose',
      '[{"line_index":0,"medicine":"Medicine A","quantity":1},{"line_index":1,"medicine":"Medicine B","quantity":0}]');
    raise exception 'Invalid batch accepted';
  exception when check_violation then null;
  end;
  if exists(select 1 from dispensing where prescription_id=rx) then raise exception 'Dispensing batch partly committed'; end if;
  perform mentor_dispense(staff,rx,E'Medicine A - dose\nMedicine B - dose',
    '[{"line_index":0,"medicine":"Medicine A","quantity":2},{"line_index":1,"medicine":"Medicine B","quantity":1}]');
  if (select count(*) from dispensing where prescription_id=rx)<>2 then raise exception 'Valid batch failed'; end if;
  begin
    perform mentor_dispense(staff,rx,E'Medicine A - dose\nMedicine B - dose','[{"line_index":0,"medicine":"Medicine A","quantity":1}]');
    raise exception 'Duplicate medicine dispensed';
  exception when unique_violation then null;
  end;
  begin
    update prescriptions set rx_text='Different medicine' where id=rx;
    raise exception 'Dispensed prescription changed';
  exception when raise_exception then
    if SQLERRM not like 'Cannot change medicines%' then raise; end if;
  end;
  if has_table_privilege('anon','public.bills','SELECT') or has_table_privilege('authenticated','public.dispensing','INSERT')
    then raise exception 'Browser roles can access clinical tables'; end if;
  if has_function_privilege('anon','public.mentor_create_bill(uuid,uuid,bigint,bigint,bigint)','EXECUTE')
    then raise exception 'Browser roles can invoke privileged RPC'; end if;
end $$;
rollback;
