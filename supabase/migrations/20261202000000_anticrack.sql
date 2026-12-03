-- Contro i furbi: la prova ricordata per dispositivo (reinstallare non la fa ripartire) e il limite
-- ai cambi di dispositivo (account prestato a rotazione). Come le altre tabelle: RLS attivo, nessuna regola.

create table if not exists trials (
  device_id  text primary key check (device_id ~ '^[0-9a-f-]{16,64}$'),  -- impronta, mai l'identità vera
  started_at timestamptz not null
);

create table if not exists device_changes (
  email text not null,
  at    timestamptz not null default now()
);
create index if not exists device_changes_email_at on device_changes (email, at);

alter table trials         enable row level security;
alter table device_changes enable row level security;
revoke all on trials, device_changes from anon, authenticated;

-- Libera un dispositivo rispettando il limite di cambi, anche con richieste in contemporanea.
-- Restituisce 'ok', 'missing' (non era attivo: non conta) o 'changes:<millisecondi del primo cambio>'.
create or replace function remove_device(p_email text, p_id text, p_max int default 3, p_days int default 30)
returns text language plpgsql security definer set search_path = public as $$
declare
  recent int;
  oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext(p_email));
  if not exists (select 1 from devices where email = p_email and id = p_id) then
    return 'missing';
  end if;
  select count(*), min(at) into recent, oldest from device_changes
   where email = p_email and at > now() - make_interval(days => p_days);
  if recent >= p_max then
    return 'changes:' || floor(extract(epoch from oldest) * 1000)::bigint;
  end if;
  delete from devices where email = p_email and id = p_id;
  insert into device_changes (email) values (p_email);
  return 'ok';
end $$;
revoke all on function remove_device from public, anon, authenticated;

-- Inizio della prova di un dispositivo: vale il più vecchio tra quelli visti. Restituisce quello salvato.
create or replace function sync_trial(p_device text, p_start timestamptz)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  saved timestamptz;
begin
  if p_start is not null then
    insert into trials (device_id, started_at) values (p_device, p_start)
    on conflict (device_id) do update set started_at = least(trials.started_at, excluded.started_at);
  end if;
  select started_at into saved from trials where device_id = p_device;
  return saved;
end $$;
revoke all on function sync_trial from public, anon, authenticated;
