// « Mon abonnement » : le chauffeur choisit une formule et paie par carte sur la page sécurisée de Stripe.
// Les prix affichés viennent de la base (formules ouvertes au paiement) ; le centre de tarification reste réservé à l'administration.
// Le droit n'est accordé que par la base, après confirmation signée de Stripe : rien ne se décide dans le téléphone.
import { h, mount, busy, toast, topbar, empty } from '../ui.js';
import { eur, dateShort } from '../lib/format.js';

const PERIOD = { month: 'par mois', year: 'par an', once: 'une fois' };

export async function subscription(ctx) {
  const { api, root, query } = ctx;
  if (query?.paiement === 'ok') toast('Paiement reçu, merci ! Votre formule s\'active dans quelques secondes.');
  else if (query?.paiement === 'annule') toast('Paiement annulé : aucun montant n\'a été prélevé.', true);
  let [plans, ents] = await Promise.all([api.publicPlans().catch(() => []), api.myEntitlements().catch(() => [])]);
  let period = 'month';
  const now = Date.now();
  const active = ents.filter((e) => !e.revoked_at && new Date(e.starts_at).getTime() <= now && (!e.ends_at || new Date(e.ends_at).getTime() > now));
  const name = (k) => plans.find((p) => p.key === k)?.name || String(k).toUpperCase();
  const paid = ents.some((e) => e.stripe_subscription_id);

  const draw = () => {
    const recurring = plans.filter((p) => p.kind !== 'one_time');
    const once = plans.filter((p) => p.kind === 'one_time' && p.once);
    const hasYear = recurring.some((p) => p.year);
    const offer = (p, per) => {
      const price = p[per];
      if (!price) return '';
      const mine = active.some((e) => e.plan_key === p.key);
      return h`<div class="card" data-plan="${p.key}">
        <div class="row"><div class="grow"><h3 style="margin:0">${p.name}</h3></div>
          <div style="text-align:right"><b style="font-size:20px">${eur(price / 100)}</b><div class="tiny muted">${PERIOD[per]}</div></div></div>
        ${p.services?.length ? h`<ul class="small" style="margin:10px 0 12px;padding-left:18px">${p.services.map((s) => h`<li>${s}</li>`)}</ul>` : ''}
        ${mine ? h`<p class="small" style="color:var(--green);margin:0"><b>✓ Formule active</b></p>`
          : h`<button class="btn" data-buy="${p.key}" data-per="${per}">Choisir ${p.name}</button>`}</div>`;
    };
    mount(root, h`<div class="screen no-tabs">${topbar('Mon abonnement')}
      <div class="card flat"><b>Ma formule</b>
        ${active.length ? h`<div class="list" style="margin-top:8px">${active.map((e) => h`<div class="item"><div class="grow"><b>${name(e.plan_key)}</b>
            <div class="small muted">${e.ends_at ? (e.stripe_subscription_id ? `Renouvelée automatiquement · prochaine échéance vers le ${dateShort(e.ends_at)}` : `Jusqu'au ${dateShort(e.ends_at)}`) : 'Sans limite de durée'}</div></div></div>`)}</div>`
          : h`<p class="small muted" style="margin:6px 0 0">Formule gratuite : l'essentiel de l'application reste gratuit.</p>`}
        ${paid ? h`<button class="btn ghost small" id="portal" style="margin-top:12px;width:100%">Gérer mon abonnement (carte, factures, résiliation)</button>` : ''}</div>
      ${plans.length ? h`
        ${hasYear ? h`<div class="seg" style="margin:4px 0 12px"><button class="${period === 'month' ? 'on' : ''}" data-period="month">Mensuel</button>
          <button class="${period === 'year' ? 'on' : ''}" data-period="year">Annuel</button></div>` : ''}
        ${recurring.map((p) => offer(p, p[period] ? period : 'month'))}
        ${once.map((p) => offer(p, 'once'))}
        <label class="field"><span>Code promotionnel (facultatif)</span><input class="input" id="code" autocapitalize="characters" autocomplete="off" maxlength="40" placeholder="Ex. BIENVENUE"></label>
        <p class="hint">Paiement par carte sur la page sécurisée de Stripe : vos numéros de carte ne passent jamais par Mon Chauffeur.
          Abonnement sans engagement, résiliable à tout moment depuis « Gérer mon abonnement ». Voir les <a href="#/cgu">conditions</a>.</p>`
        : empty('💳', 'Aucune formule payante pour le moment', 'Toutes les fonctions disponibles sont gratuites.')}
    </div>`);
    root.querySelectorAll('[data-period]').forEach((b) => (b.onclick = () => { period = b.dataset.period; draw(); }));
    root.querySelectorAll('[data-buy]').forEach((b) => (b.onclick = () => busy(b, async () => {
      const code = root.querySelector('#code')?.value.trim() || undefined;
      const url = await api.payment('checkout', { plan: b.dataset.buy, period: b.dataset.per, code });
      location.href = url;
    })));
    const portal = root.querySelector('#portal');
    if (portal) portal.onclick = () => busy(portal, async () => { location.href = await api.payment('portal'); });
  };
  draw();
}
