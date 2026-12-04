-- 0032: стартовые сетапы, ошибки и эмоции — на языке пользователя (аудит 04.12.2026).
-- Раньше handle_new_user всегда писал русские названия, и новичок на английском сайте видел «Пробой уровня», «FOMO», «Спокоен».
-- Язык — raw_user_meta_data ->> 'lang' (регистрация и демо передают язык сайта): 'en' — английские названия, иначе — русские.
-- Названия обязаны совпадать с src/lib/starterLists.ts (проверяет src/lib/starterLists.test.ts).
-- Уже созданные списки не трогаем: человек мог их переименовать.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tz text := new.raw_user_meta_data ->> 'timezone';
  en boolean := coalesce(new.raw_user_meta_data ->> 'lang', '') = 'en';
begin
  insert into public.profiles (id, timezone, plan, plan_until, plan_trial)
  values (new.id, case when tz is not null and public.is_valid_timezone(tz) then tz else 'UTC' end,
          'pro_plus', now() + interval '7 days', true);

  insert into public.setups (user_id, name, sort_order)
  select new.id, x.name, x.ord
  from unnest(case when en then array[
    'Breakout', 'Level bounce', 'Retest', 'With the trend', 'Countertrend', 'News'
  ] else array[
    'Пробой уровня', 'Отбой от уровня', 'Ретест', 'По тренду', 'Контртренд', 'Новости'
  ] end) with ordinality as x(name, ord);

  insert into public.mistake_tags (user_id, name, sort_order)
  select new.id, x.name, x.ord
  from unnest(case when en then array[
    'FOMO', 'Early entry', 'Late entry', 'Moved the stop', 'No stop',
    'Too much risk', 'Early exit', 'Revenge trade', 'Overtrading', 'Off plan'
  ] else array[
    'FOMO', 'Ранний вход', 'Поздний вход', 'Двинул стоп', 'Без стопа',
    'Превысил риск', 'Ранний выход', 'Отыгрыш', 'Овертрейдинг', 'Не по плану'
  ] end) with ordinality as x(name, ord);

  insert into public.emotions (user_id, name, sort_order)
  select new.id, x.name, x.ord
  from unnest(case when en then array[
    'Calm', 'Confident', 'Doubt', 'Fear', 'Greed', 'Excitement', 'Boredom', 'Tilt'
  ] else array[
    'Спокоен', 'Уверен', 'Сомнение', 'Страх', 'Жадность', 'Азарт', 'Скука', 'Тильт'
  ] end) with ordinality as x(name, ord);

  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
