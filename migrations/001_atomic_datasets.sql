-- Existing installations: run this file in the Supabase SQL editor once.
-- Each RPC executes as one transaction, so failed writes restore the old active row.
create or replace function public.publish_dataset_version(
  p_kind text, p_filename text, p_rows jsonb, p_uploaded_by uuid
) returns setof public.dataset_versions
language plpgsql security invoker set search_path = public
as $$
declare
  next_no int;
begin
  if p_kind not in ('diagnosis', 'rx') or p_kind is null then
    raise exception 'Unknown dataset kind';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Dataset rows must be an array';
  end if;
  if jsonb_array_length(p_rows) = 0 then
    raise exception 'Dataset must contain rows';
  end if;
  -- Upload and restore share a lock per dataset kind, including the first upload.
  perform pg_advisory_xact_lock(hashtextextended('eyenova:dataset:' || p_kind, 0));
  select coalesce(max(version_no), 0) + 1 into next_no
    from public.dataset_versions where kind = p_kind;
  update public.dataset_versions set is_active = false where kind = p_kind and is_active;
  return query insert into public.dataset_versions
    (kind, version_no, filename, row_count, rows, is_active, uploaded_by)
    values (p_kind, next_no, p_filename, jsonb_array_length(p_rows), p_rows, true, p_uploaded_by)
    returning *;
end;
$$;

create or replace function public.activate_dataset_version(p_kind text, p_id uuid)
returns void
language plpgsql security invoker set search_path = public
as $$
begin
  if p_kind not in ('diagnosis', 'rx') or p_kind is null then
    raise exception 'Unknown dataset kind';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('eyenova:dataset:' || p_kind, 0));
  perform 1 from public.dataset_versions where id = p_id and kind = p_kind for update;
  if not found then
    raise exception 'Dataset version not found';
  end if;
  update public.dataset_versions set is_active = false where kind = p_kind and is_active;
  update public.dataset_versions set is_active = true where id = p_id and kind = p_kind;
end;
$$;

-- Only the Flask service client should invoke these functions.
revoke all on function public.publish_dataset_version(text, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.activate_dataset_version(text, uuid) from public, anon, authenticated;
grant execute on function public.publish_dataset_version(text, text, jsonb, uuid) to service_role;
grant execute on function public.activate_dataset_version(text, uuid) to service_role;
