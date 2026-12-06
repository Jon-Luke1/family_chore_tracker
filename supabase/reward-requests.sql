-- ============================================
-- Buying rewards (child asks -> parent approves or declines)
-- ============================================
-- Run this in the Supabase SQL editor after schema.sql and rls-policies.sql. Safe to re-run.
--
-- When a child buys a reward, its cost comes off their token balance right away and the request
-- goes to a parent. If a parent approves, the tokens stay spent. If a parent declines, the
-- tokens are put back. Every step is logged in token_transactions.

create table if not exists reward_requests (
  id uuid primary key default gen_random_uuid(),
  reward_id uuid references rewards(id) on delete set null,
  reward_name text not null,          -- kept even if the reward is deleted later
  cost int not null check (cost >= 0), -- the price when it was bought
  child_id uuid not null references profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  requested_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references profiles(id) on delete set null,
  note text
);
create index if not exists reward_requests_status_idx on reward_requests (status);
create index if not exists reward_requests_child_idx on reward_requests (child_id);

alter table reward_requests enable row level security;
drop policy if exists "Parents can view reward requests" on reward_requests;
drop policy if exists "Children can view their reward requests" on reward_requests;
create policy "Parents can view reward requests" on reward_requests
  for select using (is_parent());
create policy "Children can view their reward requests" on reward_requests
  for select using (is_child() and child_id = auth.uid());

-- Reads only: all changes go through the functions below
revoke insert, update, delete on reward_requests from authenticated, anon;
grant select on reward_requests to authenticated;

-- A child buys a reward. The cost comes off their balance now.
create or replace function public.request_reward(p_reward_id uuid)
returns void as $$
declare
  v_reward rewards%rowtype;
  v_balance int;
  v_id uuid;
begin
  if not is_child() then
    raise exception 'Only children can buy rewards';
  end if;

  select * into v_reward from rewards where id = p_reward_id and is_available = true;
  if not found then
    raise exception 'That reward is not available';
  end if;

  insert into child_balances (child_id, balance) values (auth.uid(), 0)
  on conflict (child_id) do nothing;
  select balance into v_balance from child_balances where child_id = auth.uid() for update;

  if v_balance < v_reward.token_cost then
    raise exception 'Not enough tokens: % costs % and you have %', v_reward.name, v_reward.token_cost, v_balance;
  end if;

  insert into reward_requests (reward_id, reward_name, cost, child_id)
  values (v_reward.id, v_reward.name, v_reward.token_cost, auth.uid())
  returning id into v_id;

  -- The on_token_transaction trigger applies the amount to child_balances
  insert into token_transactions (child_id, type, amount, reference_id, description)
  values (auth.uid(), 'reward_claimed', -v_reward.token_cost, v_id, 'Bought: ' || v_reward.name);
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function public.request_reward(uuid) from public, anon;
grant execute on function public.request_reward(uuid) to authenticated;

-- A parent approves (the tokens stay spent) or declines (the tokens go back to the child)
create or replace function public.resolve_reward_request(
  p_request_id uuid,
  p_approve boolean,
  p_note text default null
)
returns void as $$
declare
  v_req reward_requests%rowtype;
begin
  if not is_parent() then
    raise exception 'Only parents can do this';
  end if;

  select * into v_req from reward_requests
  where id = p_request_id and status = 'pending'
  for update;
  if not found then
    raise exception 'Request not found or already handled';
  end if;

  if not p_approve then
    insert into token_transactions (child_id, type, amount, reference_id, description)
    values (v_req.child_id, 'manual_adjustment', v_req.cost, v_req.id,
            'Refund: ' || v_req.reward_name || ' was declined');
  end if;

  update reward_requests
  set status = case when p_approve then 'approved' else 'declined' end,
      resolved_at = now(),
      resolved_by = auth.uid(),
      note = nullif(trim(p_note), '')
  where id = v_req.id;
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function public.resolve_reward_request(uuid, boolean, text) from public, anon;
grant execute on function public.resolve_reward_request(uuid, boolean, text) to authenticated;
