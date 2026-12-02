// Faux serveur EN MÉMOIRE pour les tests d'interface (navigateur) uniquement.
// Il reproduit l'interface de app/js/backend.js. Les règles de sécurité réelles sont
// testées séparément sur PostgreSQL (tests/db). Rien ici n'est utilisé en production.
(function () {
  const iso = (d) => new Date(d).toISOString();
  const day = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const uuid = () => crypto.randomUUID();
  const now = Date.now();
  const H = 3600e3;
  const D1 = 'd0000000-0000-4000-8000-000000000001', C1 = 'c0000000-0000-4000-8000-000000000001', C2 = 'c0000000-0000-4000-8000-000000000002';
  const db = {
    push: { config: null, subs: [] }, pricing: null, flats: [], quotes: [], loyalty: null, redemptions: [], trusted: [], alerts: [], reports: [], locationViews: 0,
    users: [{ id: D1, email: 'karim@test.fr', password: 'motdepasse' }, { id: C1, email: 'lea@test.fr', password: 'motdepasse' }],
    profiles: [
      { id: D1, role: 'driver', first_name: 'Karim', last_name: 'Benali', phone: '0600000001', email: 'karim@test.fr', avatar_url: null, created_at: iso(now - 400 * 864e5) },
      { id: C1, role: 'client', first_name: 'Léa', last_name: 'Martin', phone: '0600000002', email: 'lea@test.fr', avatar_url: null, created_at: iso(now - 30 * 864e5) },
      { id: C2, role: 'client', first_name: 'Tom', last_name: 'Petit', phone: null, email: 'tom@test.fr', avatar_url: null, created_at: iso(now - 9 * 864e5) },
    ],
    drivers: [{ id: D1, public_code: 'KARIM01', status: 'online', status_updated_at: iso(now - 2 * H), bio: 'Ponctuel et discret.', languages: ['Français', 'Anglais'],
      amenities: ['Climatisation', 'Eau offerte'], vehicle_type: 'Berline électrique', vehicle_brand: 'Tesla', vehicle_model: 'Model 3', vehicle_color: 'Blanche',
      vehicle_seats: 4, vehicle_plate: 'AB-123-CD', show_plate: false, vehicle_photo_url: null, card_tagline: 'Réservez-moi en direct', card_color: '#0f1729', created_at: iso(now - 400 * 864e5) }],
    driver_private: [{ id: D1, legal_name: 'KB Transport', legal_form: 'SASU', siren: '123456789', siret: '12345678901234', vat_number: 'FR00123456789',
      address_line: '1 avenue de France', postal_code: '75013', city: 'Paris', vtc_card_number: 'VTC-75-0001', evtc_number: 'EVTC075000001',
      vat_regime: 'tva', vat_rate: 10, payment_terms: 'Paiement à réception', invoice_footer: null }],
    contacts: [{ client_id: C1, driver_id: D1, client_favorite: true, driver_favorite: false, driver_note: null, hidden_by_client: false, created_at: iso(now - 30 * 864e5) },
      { client_id: C2, driver_id: D1, client_favorite: false, driver_favorite: false, driver_note: null, hidden_by_client: false, created_at: iso(now - 9 * 864e5) }],
    availability: [{ id: uuid(), driver_id: D1, starts_at: iso(new Date().setHours(8, 0, 0, 0)), ends_at: iso(new Date().setHours(18, 0, 0, 0)), kind: 'available', note: null }],
    bookings: [
      { id: uuid(), client_id: C1, client_name: 'Léa Martin', client_phone: '0600000002', driver_id: D1, pickup_address: '12 rue de Rivoli, Paris 4e', dropoff_address: 'Gare de Lyon, Paris 12e', pickup_at: iso(now + 3 * H), passengers: 2, luggage: 2, notes: 'Train de 15h', status: 'pending', price: null, created_at: iso(now - 600e3) },
      { id: uuid(), client_id: C2, driver_id: D1, pickup_address: 'Gare du Nord', dropoff_address: 'Orly T3', pickup_at: iso(now + 26 * H), passengers: 1, luggage: 1, notes: null, status: 'accepted', price: 48, created_at: iso(now - 864e5) },
      { id: uuid(), client_id: C1, driver_id: D1, pickup_address: 'Bastille', dropoff_address: 'Roissy CDG T2', pickup_at: iso(now - 5 * H), passengers: 1, luggage: 1, notes: null, status: 'completed', price: 55, started_at: iso(now - 5 * H), completed_at: iso(now - 4.2 * H), created_at: iso(now - 2 * 864e5) },
    ],
    messages: [{ id: uuid(), client_id: C1, driver_id: D1, sender_id: C1, body: 'Bonjour Karim, vous êtes dispo demain matin ?', created_at: iso(now - 3600e3), read_at: null }],
    expenses: [{ id: uuid(), driver_id: D1, spent_on: day(now), category: 'carburant', label: 'Recharge', amount_ttc: 18.5, vat_amount: 3.08 }],
    revenues: [{ id: uuid(), driver_id: D1, earned_on: day(now), source: 'Uber', amount_ttc: 120, rides_count: 6, hours: 4, label: null }],
    invoices: [], invoice_lines: [], invoice_events: [], counters: {},
    status_log: [{ driver_id: D1, status: 'online', changed_at: iso(now - 2 * H) }],
    admins: [{ user_id: D1, is_owner: true, permissions: [], created_at: iso(now - 400 * 864e5) }],
    audit: [], documents: [],
    services: [['qr_card', 'QR code et carte de visite', false], ['bookings', 'Réservations', false], ['invoices', 'Facturation', false], ['quotes', 'Devis', false], ['safety', 'Sécurité réciproque', true]]
      .map(([key, name, is_safety], i) => ({ key, name, description: '', enabled: true, billing_enabled: false, is_safety, position: i })),
    plans: [{ key: 'activation', name: 'Frais d\'activation', kind: 'one_time', price_once_cents: 2990, billing_enabled: true, active: true, position: 1 },
      { key: 'pro', name: 'PRO', kind: 'subscription', price_month_cents: 990, price_year_cents: 9900, billing_enabled: true, active: true, position: 2 },
      { key: 'premium', name: 'PREMIUM', kind: 'subscription', price_month_cents: 1990, price_year_cents: 19900, billing_enabled: true, active: true, position: 3 }],
    plan_services: [], promotions: [], entitlements: [], overrides: [], settings: [{ key: 'trial_days', value: 14 }, { key: 'support_email', value: '' }],
  };
  window.__MOCK_DB__ = db;

  let uid = localStorage.getItem('mockUid') || null;
  const authCbs = [], subs = [];
  const me = () => { if (!uid) throw new Error('Connexion requise'); return uid; };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const prof = (id) => clone(db.profiles.find((p) => p.id === id) || null);
  const drv = (id) => { const d = db.drivers.find((x) => x.id === id); return d ? { ...clone(d), profile: prof(id) } : null; };
  const emit = (table, eventType, row, old = null) => subs.filter((s) => s.table === table).forEach((s) => setTimeout(() => s.cb({ eventType, new: clone(row), old: old && clone(old) }), 10));
  const wait = (v) => new Promise((r) => setTimeout(() => r(v), 15));
  const withRefs = (b) => ({ ...clone(b), client: prof(b.client_id), driver: drv(b.driver_id) });
  const linked = (c, d) => db.contacts.some((x) => x.client_id === c && x.driver_id === d);
  const r2 = (n) => Math.round(n * 100) / 100;

  window.__VTC_BACKEND__ = () => ({
    get uid() { return uid; },
    async getSession() { return uid ? { user: { id: uid } } : null; },
    async consumeAuthFragment(frag) {
      const p = new URLSearchParams(frag.slice(frag.lastIndexOf('#') + 1));
      if (p.get('error_description')) return { error: p.get('error_description') };
      const id = p.get('access_token'); if (!id || !db.profiles.find((x) => x.id === id)) return { error: 'invalid token' };
      uid = id; localStorage.setItem('mockUid', id); authCbs.forEach((cb) => cb('SIGNED_IN', { user: { id } }));
      return { type: p.get('type') || 'signup' };
    },
    onAuthChange(cb) { authCbs.push(cb); return { data: { subscription: { unsubscribe() {} } } }; },
    async signUp({ email, password, role, first_name, last_name, phone }) {
      if (db.users.some((u) => u.email === email)) throw new Error('Un compte existe déjà avec cet e-mail. Connectez-vous.');
      const id = uuid(); db.users.push({ id, email, password });
      db.profiles.push({ id, role, first_name, last_name, phone: phone || null, email, avatar_url: null, created_at: iso(Date.now()) });
      if (role === 'driver') {
        db.drivers.push({ id, public_code: 'NEW' + Math.random().toString(36).slice(2, 6).toUpperCase(), status: 'offline', languages: [], amenities: [], card_color: '#0f1729', created_at: iso(Date.now()) });
        db.driver_private.push({ id, vat_regime: 'franchise', vat_rate: 10 });
      }
      uid = id; localStorage.setItem('mockUid', id); authCbs.forEach((cb) => cb('SIGNED_IN', { user: { id } }));
      return { needsConfirmation: false };
    },
    async signIn(email, password) {
      const u = db.users.find((x) => x.email === email && x.password === password);
      if (!u) throw new Error('E-mail ou mot de passe incorrect.');
      uid = u.id; localStorage.setItem('mockUid', uid); authCbs.forEach((cb) => cb('SIGNED_IN', { user: { id: uid } })); return {};
    },
    async signOut() { uid = null; localStorage.removeItem('mockUid'); authCbs.forEach((cb) => cb('SIGNED_OUT', null)); },
    async resetPassword() {}, async updatePassword() {},
    async getMyProfile() { return wait(prof(me())); },
    async updateProfile(p) { Object.assign(db.profiles.find((x) => x.id === me()), p); return prof(me()); },
    async uploadPhoto() { return 'icons/icon-192.png'; },
    async getMyDriver() { return wait(clone(db.drivers.find((d) => d.id === me()))); },
    async updateDriver(p) {
      const d = db.drivers.find((x) => x.id === me()); const old = clone(d);
      if (p.status && p.status !== d.status) db.status_log.push({ driver_id: d.id, status: p.status, changed_at: iso(Date.now()) });
      Object.assign(d, p); emit('drivers', 'UPDATE', d, old); return clone(d);
    },
    async setStatus(status) { return this.updateDriver({ status }); },
    async getDriverPrivate() { return clone(db.driver_private.find((x) => x.id === me())); },
    async updateDriverPrivate(p) { const x = db.driver_private.find((y) => y.id === me()); Object.assign(x, p); return clone(x); },
    async getDriverCard(code) {
      const d = db.drivers.find((x) => x.public_code === code.toUpperCase()); if (!d) return null;
      const p = prof(d.id);
      return { ...clone(d), driver_id: d.id, first_name: p.first_name, last_initial: p.last_name[0], avatar_url: p.avatar_url,
        completed_rides: db.bookings.filter((b) => b.driver_id === d.id && b.status === 'completed').length };
    },
    async statusLog(from, to) { return clone(db.status_log.filter((s) => s.driver_id === me() && new Date(s.changed_at) < to)); },
    async addDriverByCode(code) {
      const d = db.drivers.find((x) => x.public_code === code.toUpperCase());
      if (!d) throw new Error('Code chauffeur inconnu');
      if (!linked(me(), d.id)) db.contacts.push({ client_id: me(), driver_id: d.id, client_favorite: false, driver_favorite: false, hidden_by_client: false, created_at: iso(Date.now()) });
      else db.contacts.find((c) => c.client_id === me() && c.driver_id === d.id).hidden_by_client = false;
      return d.id;
    },
    async listMyDrivers() { return wait(db.contacts.filter((c) => c.client_id === me() && !c.hidden_by_client).map((c) => ({ ...clone(c), driver: drv(c.driver_id) }))); },
    async getDriver(id) { if (!linked(me(), id) && id !== me()) throw new Error('Chauffeur introuvable'); return wait(drv(id)); },
    async listMyClients() { return wait(db.contacts.filter((c) => c.driver_id === me()).map((c) => ({ ...clone(c), client: prof(c.client_id) }))); },
    async updateContact(c, d, p) { const x = db.contacts.find((y) => y.client_id === c && y.driver_id === d); Object.assign(x, p); return clone(x); },
    async listAvailability(driverId, from, to) { return clone(db.availability.filter((a) => a.driver_id === driverId && new Date(a.starts_at) < to && new Date(a.ends_at) > from)); },
    async addAvailability(row) { const a = { id: uuid(), ...row, driver_id: me() }; db.availability.push(a); return clone(a); },
    async removeAvailability(id) { db.availability = db.availability.filter((a) => a.id !== id); },
    async listBookings({ from, to, status } = {}) {
      return wait(db.bookings.filter((b) => (b.client_id === me() || b.driver_id === me()) && (!from || new Date(b.pickup_at) >= from)
        && (!to || new Date(b.pickup_at) < to) && (!status || status.includes(b.status))).sort((a, b) => new Date(a.pickup_at) - new Date(b.pickup_at)).map(withRefs));
    },
    async listCompletedBookings(from, to) { return clone(db.bookings.filter((b) => b.driver_id === me() && b.status === 'completed' && new Date(b.completed_at) >= from && new Date(b.completed_at) < to)); },
    async getBooking(id) { const b = db.bookings.find((x) => x.id === id && (x.client_id === me() || x.driver_id === me())); if (!b) throw new Error('Course introuvable'); return wait(withRefs(b)); },
    async createBooking(b) {
      if (!linked(me(), b.driver_id)) throw new Error('Ce chauffeur ne fait pas partie de vos contacts');
      const pr = prof(me()); const phone = (b.client_phone || pr.phone || '').trim();
      if (!phone) throw new Error('Indiquez votre numéro de téléphone : il figure obligatoirement sur le bon de réservation');
      const row = { id: uuid(), ...b, client_id: me(), client_name: `${pr.first_name} ${pr.last_name}`, client_phone: phone, status: 'pending', price: b.price ?? null, created_at: iso(Date.now()) }; db.bookings.push(row); emit('bookings', 'INSERT', row); return clone(row);
    },
    async updateBooking(id, p) {
      const b = db.bookings.find((x) => x.id === id); const old = clone(b);
      if (p.status === 'in_progress') p.started_at = iso(Date.now());
      if (p.status === 'completed') { p.completed_at = iso(Date.now()); p.started_at = b.started_at || iso(Date.now() - 1800e3); }
      if (p.status === 'cancelled') p.cancelled_by = me();
      Object.assign(b, p); emit('bookings', 'UPDATE', b, old); return clone(b);
    },
    async listMessages(c, d) { return clone(db.messages.filter((m) => m.client_id === c && m.driver_id === d).sort((a, b) => new Date(a.created_at) - new Date(b.created_at))); },
    async listRecentMessages() { return clone(db.messages.filter((m) => m.client_id === me() || m.driver_id === me()).sort((a, b) => new Date(b.created_at) - new Date(a.created_at))); },
    async sendMessage({ id = uuid(), client_id, driver_id, body, booking_id = null }) {
      if (!navigator.onLine) throw new Error('Failed to fetch');
      if (!linked(client_id, driver_id) || ![client_id, driver_id].includes(me())) throw new Error('Conversation non autorisée');
      if (db.messages.some((x) => x.id === id)) return clone(db.messages.find((x) => x.id === id));
      const m = { id, client_id, driver_id, sender_id: me(), body, booking_id, created_at: iso(Date.now()), read_at: null };
      db.messages.push(m); emit('messages', 'INSERT', m); return wait(clone(m));
    },
    async markRead(c, d) { let n = 0; db.messages.forEach((m) => { if (m.client_id === c && m.driver_id === d && m.sender_id !== me() && !m.read_at) { m.read_at = iso(Date.now()); n++; } }); return n; },
    async listExpenses(from, to) { return clone(db.expenses.filter((e) => e.driver_id === me() && e.spent_on >= from && e.spent_on <= to)); },
    async addExpense(r) { const e = { id: uuid(), ...r, driver_id: me() }; db.expenses.push(e); return clone(e); },
    async removeExpense(id) { db.expenses = db.expenses.filter((e) => e.id !== id); },
    async listRevenues(from, to) { return clone(db.revenues.filter((e) => e.driver_id === me() && e.earned_on >= from && e.earned_on <= to)); },
    async addRevenue(r) { const e = { id: uuid(), ...r, driver_id: me() }; db.revenues.push(e); return clone(e); },
    async removeRevenue(id) { db.revenues = db.revenues.filter((e) => e.id !== id); },
    async listInvoices() { return clone(db.invoices.filter((i) => i.driver_id === me() || (i.client_profile_id === me() && i.status === 'issued')).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))); },
    async getInvoice(id) {
      const inv = db.invoices.find((i) => i.id === id && (i.driver_id === me() || (i.client_profile_id === me() && i.status === 'issued')));
      if (!inv) throw new Error('Facture introuvable');
      return wait({ inv: clone(inv), lines: clone(db.invoice_lines.filter((l) => l.invoice_id === id).sort((a, b) => a.position - b.position)),
        events: inv.driver_id === me() ? clone(db.invoice_events.filter((e) => e.invoice_id === id)) : [] });
    },
    async createInvoice(row) {
      const inv = { id: uuid(), kind: 'invoice', status: 'draft', number: null, client_name: '', client_is_business: false, vat_regime: 'franchise', total_ht: 0, total_vat: 0, total_ttc: 0, created_at: iso(Date.now()), ...row, driver_id: me() };
      db.invoices.push(inv); db.invoice_events.push({ invoice_id: inv.id, event: 'created', at: iso(Date.now()) }); return clone(inv);
    },
    async updateInvoice(id, p) {
      const inv = db.invoices.find((i) => i.id === id && i.driver_id === me());
      if (inv.status === 'issued' && Object.keys(p).some((k) => !['paid_at', 'payment_method', 'sent_at'].includes(k))) throw new Error('Une facture émise est définitive');
      if (inv.status === 'issued' && 'paid_at' in p && p.paid_at !== inv.paid_at) db.invoice_events.push({ invoice_id: id, event: p.paid_at ? 'paid' : 'unpaid', at: iso(Date.now()) });
      if (inv.status === 'issued' && p.sent_at && p.sent_at !== inv.sent_at) db.invoice_events.push({ invoice_id: id, event: 'sent', at: iso(Date.now()) });
      Object.assign(inv, p); return clone(inv);
    },
    async replaceLines(invoiceId, lines) {
      if (db.invoices.find((i) => i.id === invoiceId).status === 'issued') throw new Error('Facture émise');
      db.invoice_lines = db.invoice_lines.filter((l) => l.invoice_id !== invoiceId);
      const rows = lines.map((l, i) => ({ id: uuid(), invoice_id: invoiceId, position: i, description: l.description, quantity: l.quantity, unit_price_ht: l.unit_price_ht, vat_rate: l.vat_rate }));
      db.invoice_lines.push(...rows); return clone(rows);
    },
    async deleteDraft(id) { db.invoices = db.invoices.filter((i) => !(i.id === id && i.status === 'draft')); },
    async issueInvoice(id) {
      const inv = db.invoices.find((i) => i.id === id && i.driver_id === me());
      const lines = db.invoice_lines.filter((l) => l.invoice_id === id);
      const y = new Date().getFullYear(), k = `${inv.kind}-${y}`;
      db.counters[k] = (db.counters[k] || 0) + 1;
      let ht = 0, vat = 0;
      lines.forEach((l) => { const lh = r2(l.quantity * l.unit_price_ht); ht += lh; vat += inv.vat_regime === 'franchise' ? 0 : r2(lh * l.vat_rate / 100); });
      const priv = db.driver_private.find((x) => x.id === me()); const p = prof(me());
      Object.assign(inv, { status: 'issued', number: `${inv.kind === 'credit_note' ? 'AV' : 'F'}-${y}-${String(db.counters[k]).padStart(4, '0')}`,
        issue_date: day(Date.now()), issued_at: iso(Date.now()), total_ht: r2(ht), total_vat: r2(vat), total_ttc: r2(ht + vat),
        seller: { ...priv, first_name: p.first_name, last_name: p.last_name, phone: p.phone, email: p.email } });
      db.invoice_events.push({ invoice_id: id, event: 'issued', at: iso(Date.now()) });
      return clone(inv);
    },
    async createCreditNote(id) {
      const src = db.invoices.find((i) => i.id === id);
      const cn = await this.createInvoice({ kind: 'credit_note', original_invoice_id: id, client_profile_id: src.client_profile_id, client_name: src.client_name,
        client_address: src.client_address, client_email: src.client_email, service_date: src.service_date, vat_regime: src.vat_regime });
      await this.replaceLines(cn.id, db.invoice_lines.filter((l) => l.invoice_id === id).map((l) => ({ ...l, quantity: -l.quantity })));
      db.invoice_events.push({ invoice_id: id, event: 'credit_note_created', at: iso(Date.now()) });
      return cn.id;
    },
    subscribe(name, table, filter, cb) { const s = { table, cb }; subs.push(s); return () => subs.splice(subs.indexOf(s), 1); },
    // ---- documents
    async listMyDocuments() { return clone(db.documents.filter((d) => d.driver_id === me()).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))); },
    async uploadDocument(file, kind, expiresOn) {
      const d = { id: uuid(), driver_id: me(), kind, file_path: `${me()}/${kind}-${Date.now()}.pdf`, file_name: file.name, expires_on: expiresOn, status: 'pending', created_at: iso(Date.now()) };
      db.documents.push(d); return clone(d);
    },
    async removeDocument(doc) { db.documents = db.documents.filter((d) => !(d.id === doc.id && d.status !== 'approved')); },
    async documentUrl() { return 'data:text/plain,document'; },
    // ---- administration
    async bookingConflicts() { return []; },
    async serviceAccess() { return { available: true, reason: 'gratuit' }; },
    async publicPlans() { return [{ key: 'pro', name: 'PRO', kind: 'subscription', month: 990, year: 9900, once: null, services: ['Grille tarifaire', 'Devis'] },
      { key: 'activation', name: 'Activation', kind: 'one_time', month: null, year: null, once: 2990, services: [] }]; },
    async myEntitlements() { return clone(db.ents || []); },
    async payment(action, extra = {}) { db.lastPayment = { action, ...extra }; window.__lastPayment = db.lastPayment;
      if (extra.code === 'FAUX') throw new Error('Code promotionnel invalide ou expiré');
      if (action === 'portal' && !(db.ents || []).some((e) => e.stripe_subscription_id)) throw new Error('Aucun abonnement payé pour ce compte.');
      return '#/chauffeur/abonnement?paiement=ok'; },
    async getPricing() { return clone(db.pricing); },
    async savePricing(g) { db.pricing = { ...g, driver_id: uid }; return clone(db.pricing); },
    async listFlatRates() { return clone(db.flats.filter((f) => f.driver_id === uid)); },
    async addFlatRate(label, price) { const f = { id: uuid(), driver_id: uid, label, price }; db.flats.push(f); return clone(f); },
    async deleteFlatRate(id) { db.flats = db.flats.filter((f) => f.id !== id); },
    async listQuotes() { return clone(db.quotes.filter((q) => q.driver_id === uid || (q.client_id === uid && q.status !== 'draft'))); },
    async getQuote(id) { return clone(db.quotes.find((q) => q.id === id)); },
    async saveQuote(q) { if (q.id) { Object.assign(db.quotes.find((x) => x.id === q.id), q); return clone(db.quotes.find((x) => x.id === q.id)); }
      const n = { ...q, id: uuid(), driver_id: uid, status: 'draft', created_at: iso(Date.now()) }; db.quotes.push(n); return clone(n); },
    async deleteQuote(id) { db.quotes = db.quotes.filter((q) => q.id !== id); },
    async sendQuote(id) { const q = db.quotes.find((x) => x.id === id); if (!q.client_id) throw new Error('Choisissez le client destinataire');
      q.status = 'sent'; q.number = 'D-2026-' + String(db.quotes.filter((x) => x.number).length + 1).padStart(4, '0'); q.sent_at = iso(Date.now());
      const p = prof(q.client_id); q.client_name = `${p.first_name} ${p.last_name}`; return q.number; },
    async answerQuote(id, accept, phone, reason) { const q = db.quotes.find((x) => x.id === id); q.status = accept ? 'accepted' : 'refused'; q.refusal_reason = reason || null;
      if (!accept) return null;
      const b = await this.createBooking({ driver_id: q.driver_id, pickup_address: q.pickup_address, dropoff_address: q.dropoff_address, pickup_at: q.pickup_at, passengers: q.passengers, luggage: q.luggage, price: q.amount_ttc, notes: `Devis ${q.number} accepté`, client_phone: phone });
      q.booking_id = b.id; return b.id; },
    async cancelQuote(id) { db.quotes.find((x) => x.id === id).status = 'cancelled'; },
    async getLoyaltyProgram() { return clone(db.loyalty); },
    async saveLoyaltyProgram(p) { db.loyalty = { ...p, driver_id: uid }; return clone(db.loyalty); },
    async loyaltyStatus(d, c) { const lp = db.loyalty; if (!lp?.enabled || lp.driver_id !== d) return { enabled: false };
      const done = db.bookings.filter((b) => b.driver_id === d && b.client_id === c && b.status === 'completed').length;
      const used = db.redemptions.filter((r) => r.client_id === c).length; const progress = Math.max(0, done - used * lp.rides_required);
      return { enabled: true, rides_required: lp.rides_required, reward_type: lp.reward_type, reward_value: lp.reward_value, progress: Math.min(progress, lp.rides_required), reward_available: progress >= lp.rides_required }; },
    async redeemLoyalty(bid) { const b = db.bookings.find((x) => x.id === bid); const disc = Math.round(b.price * db.loyalty.reward_value) / 100; b.price -= disc; db.redemptions.push({ client_id: b.client_id, booking_id: bid }); b.driver_message = 'Récompense fidélité'; return disc; },
    async getDriverProPage(code) { const d = db.drivers.find((x) => x.public_code === code); if (!d?.pro_page_enabled) return { enabled: false };
      return { enabled: true, zone: d.pro_zone, prices: d.pro_show_prices ? { grid: db.pricing, flat: db.flats.map((f) => ({ label: f.label, price: f.price })) } : null }; },
    async triggerSos(booking, lat, lng, acc) { const a = { id: uuid(), user_id: uid, booking_id: booking, lat, lng, accuracy_m: acc, location_shared: lat != null, status: 'open', created_at: iso(Date.now()) }; db.alerts.push(a); return a.id; },
    async listTrustedContacts() { return clone(db.trusted.filter((t) => t.user_id === uid)); },
    async addTrustedContact(name, phone) { if (db.trusted.filter((t) => t.user_id === uid).length >= 3) throw new Error('Au maximum 3 contacts de confiance'); const t = { id: uuid(), user_id: uid, name, phone }; db.trusted.push(t); return clone(t); },
    async deleteTrustedContact(id) { db.trusted = db.trusted.filter((t) => t.id !== id); },
    async listMyReports() { return clone(db.reports.filter((r) => r.reporter_id === uid)); },
    async createReport(reported, category, description, booking) { const r = { id: uuid(), reporter_id: uid, reported_user_id: reported, booking_id: booking, category, description, status: 'open', created_at: iso(Date.now()) }; db.reports.push(r); return r.id; },
    async setBlocked(c, d, as, v) { const ct = db.contacts.find((x) => x.client_id === c && x.driver_id === d); ct[as === 'driver' ? 'blocked_by_driver' : 'blocked_by_client'] = v; },
    async adminListIncidents() {
      const who = (id) => { const p = db.profiles.find((x) => x.id === id); return p ? { id, name: `${p.first_name} ${p.last_name}`, role: p.role } : null; };
      return { alerts: db.alerts.filter((a) => a.status !== 'resolved').map((a) => ({ ...a, kind: 'sos', user: who(a.user_id) })),
        reports: db.reports.filter((r) => r.status !== 'closed').map((r) => ({ ...r, kind: 'report', reporter: who(r.reporter_id), reported: who(r.reported_user_id) })) };
    },
    async adminGetAlert(id, withLoc) { const a = clone(db.alerts.find((x) => x.id === id)); if (withLoc) db.locationViews++; else { a.lat = null; a.lng = null; } const p = db.profiles.find((x) => x.id === a.user_id); return { ...a, user: { id: p.id, name: p.first_name + ' ' + p.last_name, role: p.role, phone: p.phone }, trusted: db.trusted.filter((t) => t.user_id === a.user_id) }; },
    async adminGetReport(id) { const r = db.reports.find((x) => x.id === id); return { ...clone(r), previous: 0 }; },
    async adminHandleIncident(kind, id, status) { const x = (kind === 'sos' ? db.alerts : db.reports).find((y) => y.id === id); x.status = status; },
    async adminLocationLog() { return Array.from({ length: db.locationViews }, () => ({ at: iso(Date.now()), viewer: 'Karim Benali', purpose: 'traitement alerte SOS' })); },
    async accountDeletionPreview() {
      return { upcoming: db.bookings.filter((b) => (b.client_id === uid || b.driver_id === uid) && ['pending', 'accepted'].includes(b.status)).length,
        in_progress: db.bookings.filter((b) => (b.client_id === uid || b.driver_id === uid) && b.status === 'in_progress').length,
        invoices_kept: db.invoices.filter((i) => (i.driver_id === uid || i.client_profile_id === uid) && i.status === 'issued').length,
        is_owner: !!db.admins.find((a) => a.user_id === uid && a.is_owner) };
    },
    async deleteMyAccount(word) {
      if (word !== 'SUPPRIMER') throw new Error('Confirmation incorrecte');
      db.bookings.filter((b) => b.client_id === uid && ['pending', 'accepted'].includes(b.status)).forEach((b) => { b.status = 'cancelled'; });
      db.bookings.filter((b) => b.client_id === uid).forEach((b) => { b.client_id = null; b.client_name = 'Compte supprimé'; b.client_phone = null; });
      db.messages = db.messages.filter((m) => m.client_id !== uid && m.driver_id !== uid);
      db.contacts = db.contacts.filter((c) => c.client_id !== uid);
      db.users = db.users.filter((u) => u.id !== uid); db.profiles = db.profiles.filter((p) => p.id !== uid);
      db.deleted = (db.deleted || 0) + 1;
      uid = null; localStorage.removeItem('mockUid'); authCbs.forEach((cb) => cb('SIGNED_OUT', null));
    },
    async pushPublicKey() { return db.push.config?.public_key || null; },
    async pushRegister(endpoint, p256dh, auth) { db.push.subs = db.push.subs.filter((x) => x.endpoint !== endpoint).concat({ endpoint, p256dh, auth, user_id: uid }); },
    async adminInitPush(pub, jwk, url) {
      if (!db.admins.find((x) => x.user_id === uid && x.is_owner)) throw new Error('Permission refusée');
      db.push.config ||= { public_key: pub, private_jwk: jwk, function_url: url };
    },
    async myAdmin() { const a = db.admins.find((x) => x.user_id === uid); return a ? { is_owner: a.is_owner, permissions: a.is_owner ? ['accounts', 'documents', 'incidents', 'services', 'pricing', 'admins', 'stats', 'settings', 'audit'] : a.permissions } : null; },
    async adminStats() {
      return { chauffeurs: db.profiles.filter((p) => p.role === 'driver').length, clients: db.profiles.filter((p) => p.role === 'client').length,
        comptes_suspendus: db.profiles.filter((p) => p.suspended_at).length, nouveaux_7j: 1, chauffeurs_en_ligne: db.drivers.filter((d) => d.status !== 'offline').length,
        reservations_total: db.bookings.length, reservations_30j: db.bookings.length, courses_terminees_30j: db.bookings.filter((b) => b.status === 'completed').length,
        liens_client_chauffeur: db.contacts.length, documents_a_verifier: db.documents.filter((d) => d.status === 'pending').length };
    },
    async adminListProfiles({ search = '', role = '', suspended = false } = {}) {
      return clone(db.profiles.filter((p) => (!role || p.role === role) && (!suspended || p.suspended_at)
        && (!search || `${p.first_name} ${p.last_name} ${p.email}`.toLowerCase().includes(search.toLowerCase()))));
    },
    async adminGetAccount(id) {
      const profile = prof(id);
      return { profile, driver: clone(db.drivers.find((d) => d.id === id) || null), legal: clone(db.driver_private.find((d) => d.id === id) || null),
        documents: clone(db.documents.filter((d) => d.driver_id === id)), entitlements: clone(db.entitlements.filter((e) => e.user_id === id)),
        overrides: clone(db.overrides.filter((o) => o.user_id === id)), bookings: db.bookings.filter((b) => b.client_id === id || b.driver_id === id).length };
    },
    async adminSetSuspended(userId, suspend, reason) {
      if (userId === uid) throw new Error('Vous ne pouvez pas suspendre votre propre compte');
      const p = db.profiles.find((x) => x.id === userId);
      p.suspended_at = suspend ? iso(Date.now()) : null; p.suspended_reason = suspend ? reason : null;
      db.audit.push({ id: db.audit.length + 1, at: iso(Date.now()), actor_id: uid, action: suspend ? 'compte_suspendu' : 'compte_reactive', target_type: 'profile', target_id: userId, details: { motif: reason } });
    },
    async adminListDocuments(status) { return clone(db.documents.filter((d) => !status || d.status === status).map((d) => ({ ...d, driver: { id: d.driver_id, profile: prof(d.driver_id) } }))); },
    async adminReviewDocument(id, approve, reason) {
      const d = db.documents.find((x) => x.id === id); d.status = approve ? 'approved' : 'rejected'; d.reject_reason = approve ? null : reason;
      db.audit.push({ id: db.audit.length + 1, at: iso(Date.now()), actor_id: uid, action: approve ? 'document_valide' : 'document_refuse', target_type: 'driver_document', target_id: id, details: {} });
    },
    async adminListAdmins() { return clone(db.admins.map((a) => ({ ...a, profile: prof(a.user_id) }))); },
    async adminUpsert(email, permissions) {
      const p = db.profiles.find((x) => x.email === email); if (!p) throw new Error('Aucun compte avec cet e-mail');
      const a = db.admins.find((x) => x.user_id === p.id); if (a) a.permissions = permissions; else db.admins.push({ user_id: p.id, is_owner: false, permissions, created_at: iso(Date.now()) });
      return p.id;
    },
    async adminRemove(userId) { db.admins = db.admins.filter((a) => a.user_id !== userId || a.is_owner); },
    async adminAudit({ before = null, type = '' } = {}) { return clone(db.audit.filter((r) => (!before || r.id < before) && (!type || r.target_type === type)).sort((a, b) => b.id - a.id)); },
    async listServices() { return clone(db.services); },
    async updateService(key, patch) {
      const sv = db.services.find((x) => x.key === key);
      if (sv.is_safety && patch.billing_enabled) throw new Error('Les services de sécurité restent gratuits');
      db.audit.push({ id: db.audit.length + 1, at: iso(Date.now()), actor_id: uid, action: 'update', target_type: 'platform_services', target_id: key, details: { avant: clone(sv), apres: { ...sv, ...patch } } });
      Object.assign(sv, patch); return clone(sv);
    },
    async listPlans() { return clone(db.plans); },
    async updatePlan(key, patch) {
      const pl = db.plans.find((x) => x.key === key);
      db.audit.push({ id: db.audit.length + 1, at: iso(Date.now()), actor_id: uid, action: 'update', target_type: 'plans', target_id: key, details: { avant: clone(pl), apres: { ...pl, ...patch } } });
      Object.assign(pl, patch); return clone(pl);
    },
    async listPlanServices() { return clone(db.plan_services); },
    async setPlanService(plan, service, on) { db.plan_services = db.plan_services.filter((x) => !(x.plan_key === plan && x.service_key === service)); if (on) db.plan_services.push({ plan_key: plan, service_key: service }); },
    async listPromotions() { return clone(db.promotions); },
    async savePromotion(row) { const { id, ...rest } = row; if (id) Object.assign(db.promotions.find((p) => p.id === id), rest); else db.promotions.push({ id: uuid(), uses: 0, created_at: iso(Date.now()), ...rest }); },
    async adminGrant(userIds, plan, days, source, note) {
      userIds.forEach((u) => db.entitlements.push({ id: uuid(), user_id: u, plan_key: plan, source, starts_at: iso(Date.now()), ends_at: days ? iso(Date.now() + days * 864e5) : null, note, revoked_at: null, created_at: iso(Date.now()) }));
      return userIds.length;
    },
    async adminRevokeEntitlement(id) { db.entitlements.find((e) => e.id === id).revoked_at = iso(Date.now()); },
    async adminListEntitlements() { return clone(db.entitlements.map((e) => ({ ...e, profile: prof(e.user_id) }))); },
    async setBillingOverride(userId, service, billing) {
      db.overrides = db.overrides.filter((o) => !(o.user_id === userId && o.service_key === service));
      if (billing !== null) db.overrides.push({ user_id: userId, service_key: service, billing_enabled: billing });
    },
    async listSettings() { return clone(db.settings); },
    async saveSetting(key, value) { const x = db.settings.find((s) => s.key === key); if (x) x.value = value; else db.settings.push({ key, value }); },
    async exportAll() { return { exported_at: iso(Date.now()), user_id: me(), tables: clone(db) }; },
  });
})();
