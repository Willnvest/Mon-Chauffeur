// Accès aux données — implémentation Supabase.
// Toute l'application passe par ce fichier : il peut être remplacé (tests) sans toucher aux écrans.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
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
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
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
    async signOut() { await sb.auth.signOut(); uid = null; },
    async resetPassword(email) {
      check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '#/nouveau-mot-de-passe' }));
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
    async sendMessage({ client_id, driver_id, body, booking_id = null }) {
      return check(await sb.from('messages').insert({ client_id, driver_id, body, booking_id, sender_id: me() }).select().single());
    },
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
      const tables = ['profiles', 'drivers', 'driver_private', 'contacts', 'availability', 'bookings', 'messages',
        'expenses', 'revenues', 'invoices', 'invoice_lines', 'invoice_events'];
      const out = { exported_at: new Date().toISOString(), user_id: me(), tables: {} };
      for (const t of tables) {
        const { data, error } = await sb.from(t).select('*').limit(10000);
        out.tables[t] = error ? { error: error.message } : data;
      }
      return out;
    },
    get uid() { return uid; },
  };
  return api;
}
