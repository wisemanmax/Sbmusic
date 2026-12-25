-- Sign-ups that don't reveal who is already on the list.
--
-- A direct INSERT into `subscribers` answers 201 for a new address and 409 for one already
-- there, so anyone holding the public key could test whether a given person had signed up.
-- subscribe() gives the same empty answer either way. (Skipping duplicates in a trigger isn't
-- enough: `Prefer: count=exact` would still report 0 rows vs 1.)
--
-- This step only ADDS the function, so the site version still inserting directly keeps working.
-- 20261225120500 closes the direct route once the new site is live.

create or replace function public.subscribe(p_email text, p_phone text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  -- the same limits as the table's insert policy, checked before the address is looked up
  if char_length(v_email) not between 5 and 320 or position('@' in v_email) <= 1 then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  if char_length(coalesce(v_phone, '')) > 40 then
    raise exception 'invalid phone' using errcode = '22023';
  end if;
  insert into public.subscribers (email, phone) values (v_email, v_phone)
  on conflict (email) do nothing;
end $$;

revoke all on function public.subscribe(text, text) from public;
grant execute on function public.subscribe(text, text) to anon, authenticated, service_role;

-- The public roles never needed more than INSERT here. Row-level security already blocked the
-- rest, except TRUNCATE, which row-level security does not cover.
revoke select, update, delete, truncate, references, trigger on public.subscribers from anon, authenticated;
