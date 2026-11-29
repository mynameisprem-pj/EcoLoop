alter table public.listings
  add column if not exists auto_route_to_shelter boolean not null default true,
  add column if not exists composted_by_id text,
  add column if not exists composted_at bigint;

create index if not exists listings_status_expires_at_idx
  on public.listings (status, expires_at);

update public.listings
   set status = 'available_for_compost'
 where status = 'expired'
   and expires_at <= floor(extract(epoch from clock_timestamp()) * 1000)::bigint
   and claimed_by_id is null;

create or replace function public.claim_surplus_listing(
  p_claim_id text,
  p_listing_id text,
  p_receiver_id text,
  p_receiver_name text,
  p_pickup_code text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  listing_row public.listings%rowtype;
  claim_time_ms bigint;
begin
  if auth.uid() is not null and p_receiver_id <> auth.uid()::text then
    raise exception 'Claims must belong to the authenticated user.'
      using errcode = '42501';
  end if;

  select *
    into listing_row
    from public.listings
   where id = p_listing_id
   for update;

  if not found
     or listing_row.status not in ('available', 'ngo_available')
     or listing_row.expires_at <= floor(extract(epoch from clock_timestamp()) * 1000)::bigint then
    raise exception 'This listing is no longer available for food rescue.';
  end if;

  claim_time_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;

  update public.listings
     set status = 'claimed',
         claimed_by_id = p_receiver_id,
         claimed_by_name = p_receiver_name,
         claimed_at = claim_time_ms,
         pickup_code = p_pickup_code
   where id = p_listing_id;

  insert into public.claims (
    id,
    listing_id,
    listing_title,
    donor_name,
    receiver_id,
    receiver_name,
    claimed_at,
    completed_at,
    pickup_code,
    status,
    weight_kg,
    co2_saved_kg,
    meals_saved
  )
  values (
    p_claim_id,
    listing_row.id,
    listing_row.title,
    listing_row.donor_name,
    p_receiver_id,
    p_receiver_name,
    claim_time_ms,
    null,
    p_pickup_code,
    'pending_pickup',
    listing_row.weight_kg,
    listing_row.co2_saved_kg,
    listing_row.estimated_meals
  );
end;
$$;

create or replace function public.compost_surplus_listing(
  p_listing_id text,
  p_composter_id text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  compost_time_ms bigint;
  updated_count integer;
begin
  if auth.uid() is not null and p_composter_id <> auth.uid()::text then
    raise exception 'Composting records must belong to the authenticated user.'
      using errcode = '42501';
  end if;

  compost_time_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;

  update public.listings
     set status = 'composted',
         composted_by_id = p_composter_id,
         composted_at = compost_time_ms
   where id = p_listing_id
     and status = 'available_for_compost';

  get diagnostics updated_count = row_count;
  if updated_count = 0 then
    raise exception 'This listing is no longer available for composting.';
  end if;
end;
$$;

revoke all on function public.claim_surplus_listing(text, text, text, text, text)
  from public;
grant execute on function public.claim_surplus_listing(text, text, text, text, text)
  to anon, authenticated;

revoke all on function public.compost_surplus_listing(text, text)
  from public;
grant execute on function public.compost_surplus_listing(text, text)
  to anon, authenticated;

notify pgrst, 'reload schema';
