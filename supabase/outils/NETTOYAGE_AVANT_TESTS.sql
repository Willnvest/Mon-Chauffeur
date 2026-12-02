-- MON CHAUFFEUR — Nettoyage avant les tests réels
-- Supprime TOUS les comptes sauf l'administrateur principal (et les autres administrateurs),
-- avec leurs courses, messages, contacts, brouillons de facture, formules et données liées.
-- Utilise la même procédure que « Mes données › Supprimer mon compte » (testée).
-- Ne touche ni aux réglages, ni aux tarifs, ni aux informations légales, ni aux clés de notification.
do $$
declare r record; n int := 0;
begin
  for r in select p.id, p.email from public.profiles p
           where not exists (select 1 from public.admins a where a.user_id = p.id)
  loop
    -- une course restée « en cours » bloquerait la suppression : elle est close d'abord
    perform set_config('vtc.deleting', 'on', true);
    update public.bookings set status = 'completed', completed_at = coalesce(completed_at, now())
     where (client_id = r.id or driver_id = r.id) and status = 'in_progress';
    perform set_config('vtc.deleting', '', true);
    perform set_config('request.jwt.claim.sub', r.id::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated')::text, true);
    perform public.delete_my_account('SUPPRIMER');
    n := n + 1;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  raise notice '% compte(s) supprimé(s)', n;
end $$;

-- Courses orphelines (les deux personnes supprimées) et données de test restantes
do $$ begin
  perform set_config('vtc.deleting', 'on', true);
  delete from public.bookings b where b.client_id is null and b.driver_id is null
    and not exists (select 1 from public.invoices i where i.booking_id = b.id);
  perform set_config('vtc.deleting', '', true);
end $$;
delete from public.entitlements where source = 'paid';
delete from public.stripe_customers;
delete from public.payments;

select 'NETTOYAGE OK' as resultat, string_agg(email, ', ') as comptes_restants,
  (select count(*) from public.bookings) as courses_restantes from public.profiles;
