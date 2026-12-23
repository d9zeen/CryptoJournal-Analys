-- =====================================================================
-- 0048 — «Сообщить о проблеме» в окошке «Поддержка» (владелец 23.12.2026: «временно в саппорте репорт… хранилище в админке… чтобы приходила в телегу»).
--  * problem_reports — сообщения: текст, на какой странице был человек, какой браузер. Пишет только функция report_problem:
--    вошедший, не гость демо, не больше 10 за сутки;
--  * статус: new «На рассмотрении» → working «Увидели, решаем» → solved «Решено». Меняет только админ (admin_list_reports, admin_set_report_status);
--    сам человек видит только свои строки и их статус — в том же окошке «Поддержка»;
--  * новое сообщение сразу уходит в Телеграм: база → pg_net → функция support-bot (секрет cj_sync_secret из Vault, как у sync-worker) → чат поддержки.
--    В Телеграм — без почты человека: она только в админке. Телеграм не ответил — сообщение всё равно в админке.
--
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run. Один раз. Потом выложить support-bot (index.ts + logic.ts).
-- =====================================================================

create table public.problem_reports (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  text        text not null check (char_length(text) between 3 and 2000),
  page        text check (char_length(page) <= 300),      -- адрес внутри сайта: /trades?side=long
  agent       text check (char_length(agent) <= 400),     -- браузер и размер окна
  created_at  timestamptz not null default now(),
  status      text not null default 'new' check (status in ('new', 'working', 'solved')),
  status_at   timestamptz                                  -- когда админ последний раз менял статус
);
create index problem_reports_user on public.problem_reports (user_id, created_at desc);

alter table public.problem_reports enable row level security;
create policy problem_reports_select on public.problem_reports for select to authenticated using (user_id = (select auth.uid()));
create policy problem_reports_mfa on public.problem_reports
  as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
revoke all on public.problem_reports from anon, authenticated;
grant select on public.problem_reports to authenticated, service_role;

-- ---------- отправить сообщение ----------
create or replace function public.report_problem(p_text text, p_page text default null, p_agent text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid    uuid := auth.uid();
  body   text := btrim(coalesce(p_text, ''), E' \t\r\n');
  rid    uuid;
  base   text;
  secret text;
begin
  if uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if public.is_guest() then raise exception 'GUEST_FORBIDDEN' using errcode = '42501'; end if;
  if not public.mfa_ok() then raise exception 'MFA_REQUIRED' using errcode = '42501'; end if;
  if char_length(body) not between 3 and 2000 then raise exception 'REPORT_TEXT' using errcode = '22023'; end if;
  -- два запроса сразу не обойдут лимит: считаем по одному на человека
  perform pg_advisory_xact_lock(hashtextextended('problem_reports:' || uid::text, 0));
  if (select count(*) from public.problem_reports where user_id = uid and created_at > now() - interval '1 day') >= 10 then
    raise exception 'REPORT_LIMIT' using errcode = 'P0001';
  end if;

  insert into public.problem_reports (user_id, text, page, agent)
  values (uid, body, nullif(left(p_page, 300), ''), nullif(left(p_agent, 400), ''))
  returning id into rid;

  -- в Телеграм — отдельно: что бы там ни случилось, сообщение уже записано
  begin
    select decrypted_secret into base from vault.decrypted_secrets where name = 'cj_project_url';
    select decrypted_secret into secret from vault.decrypted_secrets where name = 'cj_sync_secret';
    if base is not null and secret is not null then
      perform net.http_post(
        url := rtrim(base, '/') || '/functions/v1/support-bot',
        body := jsonb_build_object('reportId', rid),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-secret', secret),
        timeout_milliseconds := 15000
      );
    end if;
  exception when others then
    raise warning 'report_problem: в Телеграм не ушло: %', sqlerrm;
  end;
  return rid;
end;
$$;
revoke execute on function public.report_problem(text, text, text) from public, anon;
grant  execute on function public.report_problem(text, text, text) to authenticated;

-- ---------- админка: список (сначала новые, решённые — в конце) и статус ----------
create or replace function public.admin_list_reports()
returns table (id uuid, email text, text text, page text, agent text, created_at timestamptz, status text, status_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = '42501'; end if;
  return query
    select r.id, u.email::text, r.text, r.page, r.agent, r.created_at, r.status, r.status_at
      from public.problem_reports r
      join auth.users u on u.id = r.user_id
     order by array_position(array['new', 'working', 'solved'], r.status), r.created_at desc
     limit 300;
end;
$$;
revoke execute on function public.admin_list_reports() from public, anon;
grant  execute on function public.admin_list_reports() to authenticated;

create or replace function public.admin_set_report_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('new', 'working', 'solved') then raise exception 'BAD_STATUS' using errcode = '22023'; end if;
  update public.problem_reports set status = p_status, status_at = now() where id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
end;
$$;
revoke execute on function public.admin_set_report_status(uuid, text) from public, anon;
grant  execute on function public.admin_set_report_status(uuid, text) to authenticated;
