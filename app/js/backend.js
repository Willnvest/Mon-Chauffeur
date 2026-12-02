// Accès aux données — implémentation Supabase.
// Toute l'application passe par ce fichier : il peut être remplacé (tests) sans toucher aux écrans.
// Bibliothèque Supabase servie par l'application elle-même (vendor/supabase.js, ajoutée à la publication) :
// aucune dépendance à un CDN tiers au moment de l'utilisation.
import { currentEndpoint } from './lib/push.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const PROFILE_PUBLIC = 'id, first_name, last_name, phone, email, avatar_url, created_at';
const DRIVER_PUBLIC = 'id, public_code, status, status_updated_at, bio, languages, amenities, vehicle_type, vehicle_brand, vehicle_model, vehicle_color, vehicle_seats, vehicle_plate, show_plate, vehicle_photo_url, card_tagline, card_color, created_at';

function check({ data, error }) {
  if (error) throw new Error(translateError(error.message || String(error)));
  return data;
}

export function translateError(msg) {
  const map = [
    [/Invalid login credentials/i, 'E-mail ou mot de passe incorrect.'],
    [/User already registered/i, 'Un compte existe déjà avec cet e-mail. Connectez-vous.'],
    [/Password should be at least/i, 'Le mot de passe doit contenir au moins 8 caractères.'],
    [/Email not confirmed/i, 'Confirmez votre adresse e-mail (lien reçu par e-mail) puis reconnectez-vous.'],
    [/rate limit/i, 'Trop de tentatives. Réessayez dans quelques minutes.'],
    [/Failed to fetch|NetworkError|Load failed/i, 'Pas de connexion Internet. Réessayez.'],
    [/JWT expired/i, 'Session expirée, reconnectez-vous.'],
  ];
  for (const [re, fr] of map) if (re.test(msg)) return fr;
  return msg;
}

export function createBackend() {
  if (!window.supabase?.createClient) throw new Error('Bibliothèque Supabase indisponible');
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }, // liens e-mail traités par l'application (app.js)
  });
  let uid = null;
  const me = () => { if (!uid) throw new Error('Connexion requise'); return uid; };

  const api = {
    // ---------- Authentification ----------
    async getSession() {
      const { data } = await sb.auth.getSession();
      uid = data.session?.user?.id || null;
      return data.session;
    },
    // Lien reçu par e-mail (confirmation, mot de passe) ouvert alors que l'application est déjà ouverte :
    // le navigateur ne recharge pas la page, on installe nous-mêmes la session contenue dans l'adresse.
    async consumeAuthFragment(fragment) {
      // l'adresse peut contenir deux « # » (ancien lien : #/nouveau-mot-de-passe#access_token=…) : on lit le dernier
      const p = new URLSearchParams(fragment.slice(fragment.lastIndexOf('#') + 1));
      if (p.get('error_description')) return { error: p.get('error_description').replace(/\+/g, ' ') };
      if (!p.get('access_token') || !p.get('refresh_token')) return null;
      const { data, error } = await sb.auth.setSession({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token') });
      if (error) return { error: error.message };
      uid = data.session?.user?.id || null;
      return { type: p.get('type') || 'signup' };
    },
    onAuthChange(cb) {
      return sb.auth.onAuthStateChange((event, session) => { uid = session?.user?.id || null; cb(event, session); });
    },
    async signUp({ email, password, role, first_name, last_name, phone }) {
      const data = check(await sb.auth.signUp({
        email, password,
        options: { data: { role, first_name, last_name, phone }, emailRedirectTo: location.origin + location.pathname },
      }));
      uid = data.session?.user?.id || null;
      return { needsConfirmation: !data.session };
    },
    async signIn(email, password) {
      const data = check(await sb.auth.signInWithPassword({ email, password }));
      uid = data.user.id; return data;
    },
    async signOut() {
      // cet appareil ne doit plus recevoir les notifications du compte qui se déconnecte
      try { const ep = await currentEndpoint(); if (ep && uid) await sb.from('push_subscriptions').delete().eq('endpoint', ep); } catch {}
      await sb.auth.signOut(); uid = null;
    },
    async resetPassword(email) {
      check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
    },
    async updatePassword(password) { check(await sb.auth.updateUser({ password })); },

    // ---------- Profil ----------
    async getMyProfile() { return check(await sb.from('profiles').select('*').eq('id', me()).single()); },
    async updateProfile(patch) { return check(await sb.from('profiles').update(patch).eq('id', me()).select().single()); },
    async uploadPhoto(file, kind) {
      const ext = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      const path = `${me()}/${kind}-${Date.now()}.${ext}`;
      check(await sb.storage.from('media').upload(path, file, { upsert: true, contentType: file.type, cacheControl: '31536000' }));
      return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
    },

    // ---------- Chauffeur ----------
    async getMyDriver() { return check(await sb.from('drivers').select('*').eq('id', me()).single()); },
    async updateDriver(patch) { return check(await sb.from('drivers').update(patch).eq('id', me()).select().single()); },
    async setStatus(status) { return api.updateDriver({ status }); },
    async getDriverPrivate() { return check(await sb.from('driver_private').select('*').eq('id', me()).single()); },
    async updateDriverPrivate(patch) { return check(await sb.from('driver_private').update(patch).eq('id', me()).select().single()); },
    async getDriverCard(code) {
      const rows = check(await sb.rpc('get_driver_card', { p_code: code }));
      return rows?.[0] || null;
    },
    async statusLog(from, to) {
      // on remonte un état avant « from » pour connaître le statut en début de période
      const before = check(await sb.from('driver_status_log').select('status, changed_at').eq('driver_id', me())
        .lt('changed_at', from.toISOString()).order('changed_at', { ascending: false }).limit(1));
      const within = check(await sb.from('driver_status_log').select('status, changed_at').eq('driver_id', me())
        .gte('changed_at', from.toISOString()).lt('changed_at', to.toISOString()).order('changed_at'));
      return [...before, ...within];
    },

    // ---------- Contacts ----------
    async addDriverByCode(code) { return check(await sb.rpc('add_driver_by_code', { p_code: code })); },
    async listMyDrivers() {
      return check(await sb.from('contacts')
        .select(`client_favorite, hidden_by_client, created_at, driver:drivers!contacts_driver_id_fkey(${DRIVER_PUBLIC}, profile:profiles!drivers_id_fkey(${PROFILE_PUBLIC}))`)
        .eq('client_id', me()).eq('hidden_by_client', false));
    },
    async getDriver(driverId) {
      return check(await sb.from('drivers').select(`${DRIVER_PUBLIC}, profile:profiles!drivers_id_fkey(${PROFILE_PUBLIC})`).eq('id', driverId).single());
    },
    async listMyClients() {
      return check(await sb.from('contacts')
        .select(`driver_favorite, driver_note, created_at, hidden_by_client, client:profiles!contacts_client_id_fkey(${PROFILE_PUBLIC})`)
        .eq('driver_id', me()));
    },
    async updateContact(clientId, driverId, patch) {
      return check(await sb.from('contacts').update(patch).eq('client_id', clientId).eq('driver_id', driverId).select().single());
    },

    // ---------- Disponibilités ----------
    async listAvailability(driverId, from, to) {
      return check(await sb.from('availability').select('*').eq('driver_id', driverId)
        .lt('starts_at', to.toISOString()).gt('ends_at', from.toISOString()).order('starts_at'));
    },
    async addAvailability(row) { return check(await sb.from('availability').insert({ ...row, driver_id: me() }).select().single()); },
    async removeAvailability(id) { check(await sb.from('availability').delete().eq('id', id)); },

    // ---------- Réservations ----------
    async listBookings({ from, to, status } = {}) {
      let q = sb.from('bookings').select(`*, client:profiles!bookings_client_id_fkey(${PROFILE_PUBLIC}),
        driver:drivers!bookings_driver_id_fkey(id, status, vehicle_brand, vehicle_model, vehicle_color, profile:profiles!drivers_id_fkey(${PROFILE_PUBLIC}))`)
        .or(`client_id.eq.${me()},driver_id.eq.${me()}`).order('pickup_at', { ascending: true });
      if (from) q = q.gte('pickup_at', from.toISOString());
      if (to) q = q.lt('pickup_at', to.toISOString());
      if (status) q = q.in('status', status);
      return check(await q);
    },
    async listCompletedBookings(from, to) {
      return check(await sb.from('bookings').select('id, price, started_at, completed_at, status, client_id, pickup_address, dropoff_address')
        .eq('driver_id', me()).eq('status', 'completed')
        .gte('completed_at', from.toISOString()).lt('completed_at', to.toISOString()));
    },
    async getBooking(id) {
      return check(await sb.from('bookings').select(`*, client:profiles!bookings_client_id_fkey(${PROFILE_PUBLIC}),
        driver:drivers!bookings_driver_id_fkey(${DRIVER_PUBLIC}, profile:profiles!drivers_id_fkey(${PROFILE_PUBLIC}))`).eq('id', id).single());
    },
    async createBooking(b) { return check(await sb.from('bookings').insert({ ...b, client_id: me() }).select().single()); },
    async updateBooking(id, patch) { return check(await sb.from('bookings').update(patch).eq('id', id).select().single()); },

    // ---------- Messagerie ----------
    async listMessages(clientId, driverId, limit = 200) {
      const rows = check(await sb.from('messages').select('*').eq('client_id', clientId).eq('driver_id', driverId)
        .order('created_at', { ascending: false }).limit(limit));
      return rows.reverse();
    },
    async listRecentMessages() {
      return check(await sb.from('messages').select('*').or(`client_id.eq.${me()},driver_id.eq.${me()}`)
        .order('created_at', { ascending: false }).limit(500));
    },
    // L'identifiant est créé par le téléphone : un envoi rejoué après une coupure ne crée jamais de doublon
    async sendMessage({ id = crypto.randomUUID(), client_id, driver_id, body, booking_id = null }) {
      const r = await sb.from('messages').insert({ id, client_id, driver_id, body, booking_id, sender_id: me() }).select().single();
      if (r.error?.code === '23505') return check(await sb.from('messages').select('*').eq('id', id).single());
      return check(r);
    },
    async bookingConflicts(id) { return check(await sb.rpc('booking_conflicts', { p_booking: id })); },
    async markRead(clientId, driverId) { return check(await sb.rpc('mark_conversation_read', { p_client: clientId, p_driver: driverId })); },

    // ---------- Finances ----------
    async listExpenses(from, to) {
      return check(await sb.from('expenses').select('*').eq('driver_id', me())
        .gte('spent_on', from).lte('spent_on', to).order('spent_on', { ascending: false }));
    },
    async addExpense(row) { return check(await sb.from('expenses').insert({ ...row, driver_id: me() }).select().single()); },
    async removeExpense(id) { check(await sb.from('expenses').delete().eq('id', id)); },
    async listRevenues(from, to) {
      return check(await sb.from('revenues').select('*').eq('driver_id', me())
        .gte('earned_on', from).lte('earned_on', to).order('earned_on', { ascending: false }));
    },
    async addRevenue(row) { return check(await sb.from('revenues').insert({ ...row, driver_id: me() }).select().single()); },
    async removeRevenue(id) { check(await sb.from('revenues').delete().eq('id', id)); },

    // ---------- Facturation ----------
    async listInvoices() {
      return check(await sb.from('invoices').select('*').order('created_at', { ascending: false }));
    },
    async getInvoice(id) {
      const inv = check(await sb.from('invoices').select('*').eq('id', id).single());
      const lines = check(await sb.from('invoice_lines').select('*').eq('invoice_id', id).order('position'));
      const events = inv.driver_id === uid
        ? check(await sb.from('invoice_events').select('*').eq('invoice_id', id).order('at')) : [];
      return { inv, lines, events };
    },
    async createInvoice(row) { return check(await sb.from('invoices').insert({ ...row, driver_id: me() }).select().single()); },
    async updateInvoice(id, patch) { return check(await sb.from('invoices').update(patch).eq('id', id).select().single()); },
    async replaceLines(invoiceId, lines) {
      check(await sb.from('invoice_lines').delete().eq('invoice_id', invoiceId));
      if (!lines.length) return [];
      return check(await sb.from('invoice_lines').insert(lines.map((l, i) => ({
        invoice_id: invoiceId, position: i, description: l.description, quantity: l.quantity,
        unit_price_ht: l.unit_price_ht, vat_rate: l.vat_rate,
      }))).select());
    },
    async deleteDraft(id) { check(await sb.from('invoices').delete().eq('id', id).eq('status', 'draft')); },
    async issueInvoice(id, issueDate) {
      return check(await sb.rpc('issue_invoice', { p_invoice: id, ...(issueDate ? { p_issue_date: issueDate } : {}) }));
    },
    async createCreditNote(id) { return check(await sb.rpc('create_credit_note', { p_invoice: id })); },

    // ---------- Temps réel ----------
    subscribe(name, table, filter, cb) {
      const ch = sb.channel(`${name}-${Math.random().toString(36).slice(2)}`)
        .on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, (p) => cb(p))
        .subscribe();
      return () => sb.removeChannel(ch);
    },

    // ---------- Sauvegarde ----------
    async exportAll() {
      // Chaque table est filtrée sur l'utilisateur : un administrateur n'exporte que SES données.
      const u = me();
      const filters = {
        profiles: `id.eq.${u}`, drivers: `id.eq.${u}`, driver_private: `id.eq.${u}`,
        contacts: `client_id.eq.${u},driver_id.eq.${u}`, availability: `driver_id.eq.${u}`,
        bookings: `client_id.eq.${u},driver_id.eq.${u}`, messages: `client_id.eq.${u},driver_id.eq.${u}`,
        expenses: `driver_id.eq.${u}`, revenues: `driver_id.eq.${u}`,
        invoices: `driver_id.eq.${u},client_profile_id.eq.${u}`, driver_documents: `driver_id.eq.${u}`,
        entitlements: `user_id.eq.${u}`, trusted_contacts: `user_id.eq.${u}`, reports: `reporter_id.eq.${u}`,
        safety_alerts: `user_id.eq.${u}`, quotes: `driver_id.eq.${u},client_id.eq.${u}`, driver_pricing: `driver_id.eq.${u}`,
        driver_flat_rates: `driver_id.eq.${u}`, loyalty_programs: `driver_id.eq.${u}`, loyalty_redemptions: `driver_id.eq.${u},client_id.eq.${u}`,
      };
      const out = { exported_at: new Date().toISOString(), user_id: u, tables: {} };
      for (const [t, f] of Object.entries(filters)) {
        const { data, error } = await sb.from(t).select('*').or(f).limit(10000);
        out.tables[t] = error ? { error: error.message } : data;
      }
      const ids = (out.tables.invoices || []).map?.((i) => i.id) || [];
      if (ids.length) {
        out.tables.invoice_lines = check(await sb.from('invoice_lines').select('*').in('invoice_id', ids));
        out.tables.invoice_events = (await sb.from('invoice_events').select('*').in('invoice_id', ids)).data || [];
      }
      return out;
    },

    // ---------- Abonnement (paiement par Stripe ; les prix viennent du centre de tarification) ----------
    async publicPlans() { return check(await sb.rpc('public_plans')) || []; },
    async myEntitlements() {
      return check(await sb.from('entitlements').select('id, plan_key, source, starts_at, ends_at, revoked_at, stripe_subscription_id')
        .eq('user_id', me()).order('created_at', { ascending: false }));
    },
    async payment(action, extra = {}) {
      const { data } = await sb.auth.getSession();
      if (!data.session) throw new Error('Connexion requise');
      let r;
      try {
        r = await fetch(`${SUPABASE_URL}/functions/v1/paiements`, { method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${data.session.access_token}` },
          body: JSON.stringify({ action, return_url: location.origin + location.pathname, ...extra }) });
      } catch { throw new Error('Paiement injoignable : vérifiez votre connexion.'); }
      const out = await r.json().catch(() => ({}));
      if (r.status === 404 && !out.error) throw new Error('Le paiement en ligne n\'est pas encore activé.');
      if (!r.ok || !out.url) throw new Error(out.error || 'Paiement indisponible pour le moment.');
      return out.url;
    },

    // ---------- Outils pro (grille, devis, fidélité, page pro) ----------
    async serviceAccess(key) { const { data, error } = await sb.rpc('service_access', { p_service: key }); return error ? { available: true, reason: 'inconnu' } : data; },
    async getPricing() { return (await sb.from('driver_pricing').select('*').eq('driver_id', me()).maybeSingle()).data; },
    async savePricing(g) { return check(await sb.from('driver_pricing').upsert({ ...g, driver_id: me() }).select().single()); },
    async listFlatRates() { return check(await sb.from('driver_flat_rates').select('*').eq('driver_id', me()).order('position').order('created_at')); },
    async addFlatRate(label, price) { return check(await sb.from('driver_flat_rates').insert({ driver_id: me(), label, price }).select().single()); },
    async deleteFlatRate(id) { return check(await sb.from('driver_flat_rates').delete().eq('id', id)); },
    async listQuotes() { return check(await sb.from('quotes').select('*').or(`driver_id.eq.${me()},client_id.eq.${me()}`).order('created_at', { ascending: false })); },
    async getQuote(id) { return check(await sb.from('quotes').select('*').eq('id', id).single()); },
    async saveQuote(q) {
      if (q.id) { const { id, ...patch } = q; return check(await sb.from('quotes').update(patch).eq('id', id).select().single()); }
      return check(await sb.from('quotes').insert({ ...q, driver_id: me() }).select().single());
    },
    async deleteQuote(id) { return check(await sb.from('quotes').delete().eq('id', id)); },
    async sendQuote(id) { return check(await sb.rpc('send_quote', { p_id: id })); },
    async answerQuote(id, accept, phone, reason) { return check(await sb.rpc('answer_quote', { p_id: id, p_accept: accept, p_phone: phone || null, p_reason: reason || null })); },
    async cancelQuote(id) { return check(await sb.rpc('cancel_quote', { p_id: id })); },
    async getLoyaltyProgram() { return (await sb.from('loyalty_programs').select('*').eq('driver_id', me()).maybeSingle()).data; },
    async saveLoyaltyProgram(p) { return check(await sb.from('loyalty_programs').upsert({ ...p, driver_id: me() }).select().single()); },
    async loyaltyStatus(driverId, clientId) { const { data, error } = await sb.rpc('loyalty_status', { p_driver: driverId, p_client: clientId }); return error ? { enabled: false } : data; },
    async redeemLoyalty(bookingId) { return check(await sb.rpc('redeem_loyalty', { p_booking: bookingId })); },
    async getDriverProPage(code) { const { data, error } = await sb.rpc('get_driver_pro_page', { p_code: code }); return error ? null : data; },

    // ---------- Sécurité ----------
    async triggerSos(bookingId, lat, lng, accuracy) { return check(await sb.rpc('trigger_sos', { p_booking: bookingId, p_lat: lat, p_lng: lng, p_accuracy: accuracy })); },
    async listTrustedContacts() { return check(await sb.from('trusted_contacts').select('*').eq('user_id', me()).order('created_at')); },
    async addTrustedContact(name, phone) { return check(await sb.from('trusted_contacts').insert({ user_id: me(), name, phone }).select().single()); },
    async deleteTrustedContact(id) { return check(await sb.from('trusted_contacts').delete().eq('id', id)); },
    async listMyReports() { return check(await sb.from('reports').select('id, category, status, created_at').eq('reporter_id', me()).order('created_at', { ascending: false })); },
    async createReport(reported, category, description, bookingId) { return check(await sb.rpc('create_report', { p_reported: reported, p_category: category, p_description: description, p_booking: bookingId })); },
    async setBlocked(clientId, driverId, as, value) {
      return check(await sb.from('contacts').update({ [as === 'driver' ? 'blocked_by_driver' : 'blocked_by_client']: value }).eq('client_id', clientId).eq('driver_id', driverId));
    },
    async adminListIncidents(status = 'open') { return check(await sb.rpc('admin_list_incidents', { p_status: status })); },
    async adminGetAlert(id, withLocation = false) { return check(await sb.rpc('admin_get_alert', { p_id: id, p_location: withLocation })); },
    async adminGetReport(id) { return check(await sb.rpc('admin_get_report', { p_id: id })); },
    async adminHandleIncident(kind, id, status, note) { return check(await sb.rpc('admin_handle_incident', { p_kind: kind, p_id: id, p_status: status, p_note: note || null })); },
    async adminLocationLog(id) { return check(await sb.rpc('admin_location_log', { p_id: id })); },

    // ---------- Suppression du compte (RGPD) ----------
    async accountDeletionPreview() { return check(await sb.rpc('account_deletion_preview')); },
    async deleteMyAccount(confirm) {
      const u = me();
      // Fichiers (photos, documents) effacés d'abord : la base ne peut pas les supprimer elle-même
      for (const bucket of ['media', 'documents']) {
        const { data } = await sb.storage.from(bucket).list(u, { limit: 1000 });
        const paths = (data || []).filter((f) => f.name && f.id).map((f) => `${u}/${f.name}`);
        if (paths.length) await sb.storage.from(bucket).remove(paths);
      }
      check(await sb.rpc('delete_my_account', { p_confirm: confirm }));
      try { await sb.auth.signOut(); } catch {}
      uid = null;
    },

    // ---------- Documents professionnels (chauffeur) ----------
    async listMyDocuments() {
      return check(await sb.from('driver_documents').select('*').eq('driver_id', me()).order('created_at', { ascending: false }));
    },
    async uploadDocument(file, kind, expiresOn) {
      const ext = (file.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'pdf';
      const path = `${me()}/${kind}-${Date.now()}.${ext}`;
      check(await sb.storage.from('documents').upload(path, file, { contentType: file.type || 'application/octet-stream' }));
      try {
        return check(await sb.from('driver_documents').insert({
          driver_id: me(), kind, file_path: path, file_name: file.name.slice(0, 200), expires_on: expiresOn || null,
        }).select().single());
      } catch (e) { await sb.storage.from('documents').remove([path]); throw e; }
    },
    async removeDocument(doc) {
      check(await sb.from('driver_documents').delete().eq('id', doc.id));
      await sb.storage.from('documents').remove([doc.file_path]);
    },
    async documentUrl(path) {
      return check(await sb.storage.from('documents').createSignedUrl(path, 300)).signedUrl;
    },

    // ---------- Notifications push ----------
    async pushPublicKey() { const { data, error } = await sb.rpc('push_public_key'); return error ? null : data; },
    async pushRegister(endpoint, p256dh, auth, ua) { return check(await sb.rpc('push_register', { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_user_agent: ua })); },
    async adminInitPush(pub, jwk, url) { return check(await sb.rpc('admin_init_push', { p_public_key: pub, p_private_jwk: jwk, p_function_url: url })); },

    // ---------- Administration ----------
    async myAdmin() {
      const { data, error } = await sb.rpc('my_admin');
      return error ? null : data; // avant l'installation de la migration 004 : pas d'administration
    },
    async adminStats() { return check(await sb.rpc('admin_stats')); },
    async adminListProfiles({ search = '', role = '', suspended = false, limit = 100 } = {}) {
      let q = sb.from('profiles').select('id, role, first_name, last_name, email, phone, created_at, suspended_at, suspended_reason')
        .order('created_at', { ascending: false }).limit(limit);
      if (role) q = q.eq('role', role);
      if (suspended) q = q.not('suspended_at', 'is', null);
      const s = search.trim().replace(/[%,()]/g, ' ');
      if (s) q = q.or(`first_name.ilike.%${s}%,last_name.ilike.%${s}%,email.ilike.%${s}%,phone.ilike.%${s}%`);
      return check(await q);
    },
    async adminGetAccount(id) {
      const profile = check(await sb.from('profiles').select('*').eq('id', id).single());
      const out = { profile, driver: null, legal: null, documents: [], entitlements: [], bookings: 0, overrides: [] };
      if (profile.role === 'driver') {
        out.driver = (await sb.from('drivers').select('*').eq('id', id).maybeSingle()).data;
        out.legal = (await sb.from('driver_private').select('*').eq('id', id).maybeSingle()).data;
        out.documents = (await sb.from('driver_documents').select('*').eq('driver_id', id).order('created_at', { ascending: false })).data || [];
      }
      out.entitlements = (await sb.from('entitlements').select('*').eq('user_id', id).order('created_at', { ascending: false })).data || [];
      out.overrides = (await sb.from('billing_overrides').select('*').eq('user_id', id)).data || [];
      const { count } = await sb.from('bookings').select('id', { count: 'exact', head: true }).or(`client_id.eq.${id},driver_id.eq.${id}`);
      out.bookings = count || 0;
      return out;
    },
    async adminSetSuspended(userId, suspend, reason) {
      check(await sb.rpc('admin_set_suspended', { p_user: userId, p_suspend: suspend, p_reason: reason || null }));
    },
    async adminListDocuments(status = 'pending') {
      let q = sb.from('driver_documents').select('*, driver:drivers!driver_documents_driver_id_fkey(id, profile:profiles!drivers_id_fkey(first_name, last_name, email))')
        .order('created_at', { ascending: true }).limit(200);
      if (status) q = q.eq('status', status);
      return check(await q);
    },
    async adminReviewDocument(id, approve, reason) {
      check(await sb.rpc('admin_review_document', { p_doc: id, p_approve: approve, p_reason: reason || null }));
    },
    async adminListAdmins() {
      return check(await sb.from('admins').select('*, profile:profiles!admins_user_id_fkey(first_name, last_name, email)').order('created_at'));
    },
    async adminUpsert(email, permissions) { return check(await sb.rpc('admin_upsert', { p_email: email, p_permissions: permissions })); },
    async adminRemove(userId) { check(await sb.rpc('admin_remove', { p_user: userId })); },
    async adminAudit({ before = null, limit = 50, type = '' } = {}) {
      let q = sb.from('audit_log').select('*').order('id', { ascending: false }).limit(limit);
      if (before) q = q.lt('id', before);
      if (type) q = q.eq('target_type', type);
      return check(await q);
    },
    async listServices() { return check(await sb.from('platform_services').select('*').order('position')); },
    async updateService(key, patch) { return check(await sb.from('platform_services').update(patch).eq('key', key).select().single()); },
    async listPlans() { return check(await sb.from('plans').select('*').order('position')); },
    async updatePlan(key, patch) { return check(await sb.from('plans').update(patch).eq('key', key).select().single()); },
    async listPlanServices() { return check(await sb.from('plan_services').select('*')); },
    async setPlanService(plan, service, on) {
      if (on) check(await sb.from('plan_services').upsert({ plan_key: plan, service_key: service }));
      else check(await sb.from('plan_services').delete().eq('plan_key', plan).eq('service_key', service));
    },
    async listPromotions() { return check(await sb.from('promotions').select('*').order('created_at', { ascending: false })); },
    async savePromotion(row) {
      const { id, ...rest } = row;
      if (id) return check(await sb.from('promotions').update(rest).eq('id', id).select().single());
      return check(await sb.from('promotions').insert(rest).select().single());
    },
    async adminGrant(userIds, plan, days, source, note) {
      return check(await sb.rpc('admin_grant', { p_users: userIds, p_plan: plan, p_days: days || null, p_source: source, p_note: note || null }));
    },
    async adminRevokeEntitlement(id) { check(await sb.rpc('admin_revoke_entitlement', { p_id: id })); },
    async adminListEntitlements() {
      return check(await sb.from('entitlements').select('*, profile:profiles!entitlements_user_id_fkey(first_name, last_name, email)')
        .order('created_at', { ascending: false }).limit(200));
    },
    async setBillingOverride(userId, service, billingEnabled, note) {
      if (billingEnabled === null) check(await sb.from('billing_overrides').delete().eq('user_id', userId).eq('service_key', service));
      else check(await sb.from('billing_overrides').upsert({ user_id: userId, service_key: service, billing_enabled: billingEnabled, note: note || null }));
    },
    async listSettings() { return check(await sb.from('platform_settings').select('*').order('key')); },
    async saveSetting(key, value) { return check(await sb.from('platform_settings').upsert({ key, value }).select().single()); },
    get uid() { return uid; },
  };
  return api;
}
