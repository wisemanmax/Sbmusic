-- Apply AFTER the site that calls subscribe() is live (see 20261225063550): until then the
-- published page still inserts directly, and this would turn its sign-ups away. A visitor on a
-- cached copy of the old page isn't lost: the sign-up is queued in their browser and re-sent
-- through subscribe() on their next visit.
drop policy if exists "anon can subscribe" on public.subscribers;
revoke insert on public.subscribers from anon, authenticated;
