-- What each person may see and do (Users -> permissions). NULL = the same as their role
-- (settings.role_perms, or the built-in defaults). Admins can always do everything. Idempotent.
alter table public.users add column if not exists perms jsonb;
