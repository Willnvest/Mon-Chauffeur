-- =====================================================================
-- Migration 008 — Fiabilité des réservations et de la messagerie
-- Anti-doublon, limites anti-abus, demandes expirées, conflits d'horaires.
-- =====================================================================

create or replace function public.booking_limits() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is null then return new; end if;
    -- double appui / réseau instable : la même demande n'est enregistrée qu'une fois
    if exists (select 1 from bookings where client_id = new.client_id and driver_id = new.driver_id
                 and status in ('pending','accepted') and abs(extract(epoch from (pickup_at - new.pickup_at))) < 300) then
      raise exception 'Vous avez déjà une demande auprès de ce chauffeur à cette heure-là';
    end if;
    if (select count(*) from bookings where client_id = new.client_id and driver_id = new.driver_id and status = 'pending') >= 5 then
      raise exception 'Trop de demandes en attente auprès de ce chauffeur : attendez sa réponse';
    end if;
    if (select count(*) from bookings where client_id = new.client_id and status = 'pending') >= 10 then
      raise exception 'Trop de demandes en attente : attendez les réponses de vos chauffeurs';
    end if;
    return new;
  end if;
  -- une demande dont l'heure est passée depuis plus de 2 h ne peut plus être acceptée
  if old.status = 'pending' and new.status = 'accepted' and old.pickup_at < now() - interval '2 hours' then
    raise exception 'Cette demande a expiré (heure de prise en charge dépassée)';
  end if;
  return new;
end $$;
drop trigger if exists t_bookings_limits on public.bookings;
create trigger t_bookings_limits before insert or update of status on public.bookings
  for each row execute function public.booking_limits();

create or replace function public.message_limits() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (select count(*) from messages where sender_id = new.sender_id and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Trop de messages envoyés en une minute : patientez un instant';
  end if;
  return new;
end $$;
drop trigger if exists t_messages_limits on public.messages;
create trigger t_messages_limits before insert on public.messages for each row execute function public.message_limits();

-- Courses du chauffeur qui se chevauchent avec celle-ci (± 1 h) : affiché avant d'accepter
create or replace function public.booking_conflicts(p_booking uuid)
returns table (id uuid, pickup_at timestamptz, pickup_address text, status text)
language sql stable security definer set search_path = public as $$
  select o.id, o.pickup_at, o.pickup_address, o.status
    from bookings b join bookings o on o.driver_id = b.driver_id and o.id <> b.id
   where b.id = p_booking and b.driver_id = auth.uid()
     and o.status in ('accepted','in_progress')
     and o.pickup_at between b.pickup_at - interval '1 hour' and b.pickup_at + interval '1 hour'
   order by o.pickup_at;
$$;
grant execute on function public.booking_conflicts(uuid) to authenticated;

insert into public.schema_version (version, description) values ('20261202000008', 'Fiabilité : anti-doublon, limites, conflits d''horaires');
