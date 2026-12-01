-- =====================================================================
-- Mon Chauffeur — migration 005 : données du bon de réservation
-- (arrêté du 6 août 2025, justificatif de réservation préalable VTC)
--  - date et heure de réservation fixées par le serveur (non falsifiables)
--  - nom et téléphone du client figés au moment de la réservation
-- =====================================================================
alter table public.bookings add column if not exists client_name  text check (char_length(client_name) <= 170);
alter table public.bookings add column if not exists client_phone text check (char_length(client_phone) <= 30);

create or replace function public.booking_slip_data() returns trigger
language plpgsql security definer set search_path = public as $$
declare p profiles;
begin
  if tg_op = 'INSERT' then
    new.created_at := now();                       -- heure de réservation = heure du serveur
    select * into p from profiles where id = new.client_id;
    new.client_name := btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, ''));
    new.client_phone := coalesce(nullif(btrim(new.client_phone), ''), nullif(btrim(p.phone), ''));
    if new.client_phone is null then
      raise exception 'Indiquez votre numéro de téléphone : il figure obligatoirement sur le bon de réservation';
    end if;
    return new;
  end if;
  if auth.uid() is null then return new; end if;
  -- le client peut corriger son téléphone tant que la demande est en attente ; ensuite, plus rien ne change
  if new.client_name is distinct from old.client_name
     or (new.client_phone is distinct from old.client_phone and not (old.status = 'pending' and auth.uid() = old.client_id)) then
    raise exception 'Les informations du bon de réservation ne peuvent plus être modifiées';
  end if;
  if new.client_phone is distinct from old.client_phone and coalesce(btrim(new.client_phone), '') = '' then
    raise exception 'Le numéro de téléphone du client est obligatoire';
  end if;
  return new;
end $$;

create trigger t_bookings_slip before insert or update on public.bookings
  for each row execute function public.booking_slip_data();

-- Réservations déjà existantes : on reprend le nom et le téléphone actuels du profil
update public.bookings b set client_name = btrim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')),
                             client_phone = coalesce(b.client_phone, p.phone)
  from public.profiles p where p.id = b.client_id and b.client_name is null;

insert into public.schema_version (version, description)
values ('20261202000005', 'Bon de réservation : heure serveur, nom et téléphone du client figés');
