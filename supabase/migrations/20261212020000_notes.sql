-- Notes & reminders (POS header and Dashboard). Private: each person sees only their own notes.
-- remind_at is the wall-clock time the writer picked (shop local time), so it is stored without a time zone.
create table if not exists public.notes (
  id          bigserial primary key,
  user_id     bigint not null references public.users(id) on delete cascade,
  title       text not null default '',
  body        text not null default '',
  note_date   date not null default current_date,
  status      text not null default 'open' check (status in ('open', 'done')),
  priority    text not null default 'normal' check (priority in ('normal', 'important', 'urgent')),
  remind_at   timestamp,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists notes_user_idx on public.notes (user_id, status);
alter table public.notes enable row level security;
