-- ============================================
-- Kitchen display (kiosk)
-- ============================================
-- Run this in the Supabase SQL editor AFTER schema.sql and rls-policies.sql. Safe to re-run.
--
-- The kitchen TV signs in as its own limited "kiosk" account (not a parent). It can only:
--   * read the chore board (kiosk_board), and
--   * send a chore in for a child (kiosk_submit_chore). That goes to the parents' Approvals
--     tab exactly like a chore a child sends from a phone: no tokens until a parent approves.
--   * look after a child's pets (kiosk_pet_use_item, kiosk_pet_cuddle) and buy care items for them
--     with that child's Pet Tokens (kiosk_pet_buy_item). It cannot adopt, sell, revive or dress up pets.
-- It can see each child's pets, care items and Pet Token balance, but not regular token balances or
-- rewards, and cannot approve or edit anything.
-- Run pets.sql before this file.
--
-- To create the account (see docs/raspberry-pi-kiosk.md):
--   1. Supabase dashboard -> Authentication -> Users -> Add user (email + password, auto confirm).
--   2. Run:  update profiles set role = 'kiosk', display_name = 'Kitchen'
--            where id = (select id from auth.users where email = 'kitchen@example.com');

alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('parent', 'child', 'kiosk'));

create or replace function public.is_kiosk()
returns boolean as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'kiosk'
  );
$$ language sql security definer stable set search_path = public;

grant execute on function public.is_kiosk() to authenticated;

-- Everything the kitchen board needs in one call (including each child's pets). Parents may use it too (handy for testing
-- the board from a phone). The board works out what each child can do from this data.
create or replace function public.kiosk_board()
returns jsonb as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York';
  v_pets jsonb := '[]'::jsonb;
  r record;
begin
  if not (is_kiosk() or is_parent()) then
    raise exception 'Only the kitchen display can do this';
  end if;

  -- Each child's pets, brought up to date for the time that has passed (the same thing happens when a
  -- parent looks at a child's pets). Only what the board shows: mood-related stats, level, clothes.
  for r in
    select p.id, p.owner_id from pets p
    join profiles c on c.id = p.owner_id and c.role = 'child'
    order by p.adopted_at, p.id
  loop
    v_pets := v_pets || jsonb_build_array(
      jsonb_build_object('child_id', r.owner_id) || public._pet_json(public._pet_tick(r.id, r.owner_id)));
  end loop;

  return jsonb_build_object(
    -- The family clock: hour 0-23 and weekday 1 (Mon) - 7 (Sun) in the family timezone
    'hour', extract(hour from now() at time zone 'America/New_York')::int,
    'isodow', extract(isodow from now() at time zone 'America/New_York')::int,
    'children', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name) order by p.created_at, p.display_name)
      from profiles p where p.role = 'child'), '[]'::jsonb),
    'chores', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'description', c.description, 'token_reward', c.token_reward,
        'frequency', c.frequency, 'assigned_to', c.assigned_to, 'assign_all', c.assign_all,
        'available_days', c.available_days, 'available_time', c.available_time, 'kind', c.kind)
        order by c.created_at)
      from chores c where c.is_active), '[]'::jsonb),
    'done_today', coalesce((
      select jsonb_agg(jsonb_build_object('child_id', t.child_id, 'chore_id', t.chore_id))
      from completed_tasks t where t.chore_id is not null and t.completed_at >= v_day_start), '[]'::jsonb),
    'done_once', coalesce((
      select jsonb_agg(distinct jsonb_build_object('child_id', t.child_id, 'chore_id', t.chore_id))
      from completed_tasks t join chores c on c.id = t.chore_id where c.frequency = 'once'), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(jsonb_build_object('child_id', s.child_id, 'chore_id', s.chore_id))
      from chore_submissions s where s.status = 'pending'), '[]'::jsonb),
    'pets', v_pets,
    -- Each child's care items (food, treats, toys, grooming, beds) for looking after pets at the board
    'care_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'child_id', i.owner_id, 'id', it.id, 'name', it.name, 'emoji', it.emoji, 'category', it.category,
        'qty', i.qty, 'for_tier', it.for_tier) order by it.category, it.sort, it.id)
      from pet_inventory i
      join pet_items it on it.id = i.item_id
      join profiles c on c.id = i.owner_id and c.role = 'child'
      where i.qty > 0 and it.category in ('food', 'treat', 'toy', 'groom', 'bed')), '[]'::jsonb),
    -- Pet tier by species, so the board only offers food and treats that suit the pet
    'species_tiers', coalesce((select jsonb_object_agg(id, tier) from pet_species), '{}'::jsonb),
    -- Each child's Pet Tokens, for the shop
    'pet_tokens', coalesce((
      select jsonb_agg(jsonb_build_object('child_id', c.id, 'tokens', coalesce(w.tokens, 0)))
      from profiles c left join pet_wallets w on w.owner_id = c.id
      where c.role = 'child'), '[]'::jsonb),
    -- Care items for sale right now (seasonal ones only in season). Clothes stay on the phone.
    'shop', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', it.id, 'name', it.name, 'emoji', it.emoji, 'category', it.category, 'cost', it.cost,
        'for_tier', it.for_tier, 'fullness', it.fullness, 'love', it.love, 'clean', it.clean, 'rest', it.rest)
        order by it.category, it.sort, it.id)
      from pet_items it
      where it.is_available and it.category in ('food', 'treat', 'toy', 'groom', 'bed')
        and (it.season is null or it.season = any (public._active_seasons()))), '[]'::jsonb)
  );
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function public.kiosk_board() from public, anon;
grant execute on function public.kiosk_board() to authenticated;

-- Marks a chore done for a child from the kitchen display. It waits for a parent, and all the
-- usual rules apply (right day and time of day, not already taken or done, and so on).
create or replace function public.kiosk_submit_chore(p_child_id uuid, p_chore_id uuid)
returns void as $$
begin
  if not (is_kiosk() or is_parent()) then
    raise exception 'Only the kitchen display can do this';
  end if;
  if not exists (select 1 from profiles where id = p_child_id and role = 'child') then
    raise exception 'Child not found';
  end if;
  perform public._submit_chore(p_child_id, p_chore_id);
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function public.kiosk_submit_chore(uuid, uuid) from public, anon;
grant execute on function public.kiosk_submit_chore(uuid, uuid) to authenticated;

-- The kitchen display can show the children's profile pictures (read only)
drop policy if exists "Avatars: kitchen reads all" on storage.objects;
create policy "Avatars: kitchen reads all" on storage.objects
  for select
  using (bucket_id = 'avatars' and is_kiosk());

-- ============================================
-- Pet care from the kitchen display
-- ============================================
-- The same rules as on a phone (and the same XP), using items from that child's bag.
create or replace function public._kiosk_check_child(p_child_id uuid)
returns void as $$
begin
  if not (is_kiosk() or is_parent()) then
    raise exception 'Only the kitchen display can do this';
  end if;
  if not exists (select 1 from profiles where id = p_child_id and role = 'child') then
    raise exception 'Child not found';
  end if;
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function public._kiosk_check_child(uuid) from public, anon, authenticated;

create or replace function public.kiosk_pet_use_item(p_child_id uuid, p_pet_id uuid, p_item_id text)
returns void as $$
begin
  perform public._kiosk_check_child(p_child_id);
  perform public._pet_use_item(p_child_id, p_pet_id, p_item_id);
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function public.kiosk_pet_use_item(uuid, uuid, text) from public, anon;
grant execute on function public.kiosk_pet_use_item(uuid, uuid, text) to authenticated;

create or replace function public.kiosk_pet_cuddle(p_child_id uuid, p_pet_id uuid)
returns void as $$
begin
  perform public._kiosk_check_child(p_child_id);
  perform public._pet_do_cuddle(p_child_id, p_pet_id);
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function public.kiosk_pet_cuddle(uuid, uuid) from public, anon;
grant execute on function public.kiosk_pet_cuddle(uuid, uuid) to authenticated;

-- Buys a care item for a child with their Pet Tokens (the same rules as on a phone)
create or replace function public.kiosk_pet_buy_item(p_child_id uuid, p_item_id text)
returns void as $$
declare
  v_category text;
begin
  perform public._kiosk_check_child(p_child_id);
  select category into v_category from pet_items where id = p_item_id;
  if v_category is null or v_category not in ('food', 'treat', 'toy', 'groom', 'bed') then
    raise exception 'That item is not sold here';
  end if;
  perform public._pet_buy_item(p_child_id, p_item_id);
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function public.kiosk_pet_buy_item(uuid, text) from public, anon;
grant execute on function public.kiosk_pet_buy_item(uuid, text) to authenticated;
