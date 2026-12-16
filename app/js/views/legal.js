// Pages légales : mentions légales, conditions d'utilisation, politique de confidentialité (RGPD).
import { h, mount, icon, reglageErreurs } from '../ui.js';
import { CONTACT_EMAIL } from '../config.js';

export const EDITOR = { name: 'Will\'nvest', siret: '833 990 500 00013', address: '50 rue Condorcet, 13016 Marseille' };
const contact = () => (CONTACT_EMAIL ? h`<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>` : 'par courrier à l\'adresse ci-dessus');
const page = (root, title, body) => mount(root, h`<div class="screen no-tabs legal">
  <div class="topbar"><button class="icon-btn" data-back aria-label="Retour">${icon('back')}</button><h2>${title}</h2></div>
  <div class="card small">${body}</div>
  <p class="center tiny faint"><a href="#/mentions-legales">Mentions légales</a> · <a href="#/cgu">Conditions d'utilisation</a> · <a href="#/confidentialite">Confidentialité</a></p></div>`);

export function mentions({ root }) {
  page(root, 'Mentions légales', h`
    <h3>Éditeur</h3><p>${EDITOR.name} — SIRET ${EDITOR.siret}<br>${EDITOR.address}<br>Contact : ${contact()}<br>Directeur de la publication : le représentant légal de ${EDITOR.name}.</p>
    <h3>Hébergement de l'application</h3><p>GitHub Pages — GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, États-Unis.</p>
    <h3>Hébergement des données</h3><p>Supabase, Inc. — base de données, authentification et fichiers, dans la région choisie pour le projet.</p>
    <h3>Nature du service</h3><p>Mon Chauffeur est un outil de mise en relation directe entre des clients et des chauffeurs VTC indépendants. ${EDITOR.name} n'est pas exploitant de VTC et n'effectue aucun transport. Application indépendante, sans lien avec les plateformes de VTC.</p>`);
}

export function cgu({ root }) {
  page(root, 'Conditions d\'utilisation', h`
    <p class="muted">En vigueur au 2 décembre 2026.</p>
    <h3>1. Objet</h3><p>Ces conditions encadrent l'utilisation de l'application Mon Chauffeur, éditée par ${EDITOR.name}, qui permet à un client de retrouver ses chauffeurs VTC habituels, de les réserver, d'échanger avec eux et, pour le chauffeur, de gérer ses réservations, ses clients et sa facturation.</p>
    <h3>2. Rôle de Mon Chauffeur</h3><p>L'application est un outil technique de mise en relation. Le transport est réalisé par le chauffeur, exploitant VTC indépendant inscrit au registre des exploitants de VTC, seul responsable de la prestation, de son prix, de son assurance et du respect de la réglementation (réservation préalable, bon de réservation, facturation). Le contrat de transport est conclu directement entre le client et le chauffeur, et la course est payée directement au chauffeur.</p>
    <h3>3. Compte</h3><p>L'inscription est réservée aux personnes majeures. Les informations fournies doivent être exactes. Chacun est responsable de la confidentialité de son mot de passe. Un compte peut être supprimé à tout moment depuis « Mes données ».</p>
    <h3>4. Engagements</h3><p>Chaque utilisateur s'engage à un comportement respectueux, à ne pas publier de contenu illicite et à ne pas utiliser le service à des fins frauduleuses. Le chauffeur s'engage à détenir et maintenir valides les autorisations exigées (carte professionnelle VTC, inscription au registre, assurance).</p>
    <h3>5. Sécurité</h3><p>Les fonctions de sécurité (SOS, contacts de confiance, signalement, blocage) sont gratuites et ne remplacent pas les services d'urgence : en cas de danger, appelez le 112 ou le 17. Après examen d'un signalement, un compte peut être suspendu.</p>
    <h3>6. Services pour les chauffeurs</h3><p>L'usage de base est gratuit. Certains outils professionnels peuvent faire partie de formules payantes : leur prix et leurs conditions sont présentés avant toute souscription et aucun prélèvement n'a lieu sans accord exprès.</p>
    <p><b>Formules payantes (abonnements).</b> Elles s'adressent aux chauffeurs agissant pour leur activité professionnelle. Le prix affiché dans « Mon abonnement » est celui facturé, en euros. Le paiement se fait par carte sur la page sécurisée de Stripe (Stripe Payments Europe Ltd) : ${EDITOR.name} ne reçoit ni ne conserve les numéros de carte. Un abonnement mensuel ou annuel est renouvelé automatiquement à chaque échéance jusqu'à sa résiliation, possible à tout moment depuis « Mon abonnement » › « Gérer mon abonnement » ; il prend fin à l'échéance déjà payée, sans remboursement de la période en cours. Une période d'essai ou un code promotionnel s'appliquent selon les conditions affichées avant le paiement. En cas d'échec de paiement, l'accès aux outils de la formule peut être suspendu ; l'usage de base et la sécurité restent gratuits. Les factures sont disponibles dans « Gérer mon abonnement ».</p>
    <h3>7. Responsabilité</h3><p>${EDITOR.name} s'efforce d'assurer la disponibilité du service sans pouvoir la garantir en permanence. L'exécution d'une course relève du chauffeur.</p>
    <h3>8. Données personnelles</h3><p>Voir la <a href="#/confidentialite">politique de confidentialité</a>.</p>
    <h3>9. Droit applicable</h3><p>Ces conditions sont soumises au droit français. En cas de litige, une solution amiable est recherchée en premier lieu ; le consommateur peut saisir le tribunal compétent selon les règles de droit commun.</p>`);
}

export function privacy({ root }) {
  page(root, 'Confidentialité', h`
    <p><b>Responsable du traitement :</b> ${EDITOR.name}, ${EDITOR.address} — contact : ${contact()}.</p>
    <h3>Données traitées et pourquoi</h3>
    <p><b>Compte :</b> nom, prénom, e-mail, téléphone, photo facultative — pour la mise en relation (exécution du service).</p>
    <p><b>Réservations, messages, bon de réservation :</b> pour organiser les courses. Le nom et le téléphone du client figurent sur le bon de réservation, obligatoire pour le chauffeur (arrêté du 6 août 2025).</p>
    <p><b>Chauffeurs :</b> informations professionnelles, documents et données de facturation — obligations légales et fiscales.</p>
    <p><b>Sécurité :</b> signalements et alertes SOS (intérêt légitime : sécurité des personnes). La position n'est jamais suivie : elle n'est lue qu'au moment d'un SOS, si vous laissez la case cochée (consentement), n'est visible que par l'équipe habilitée, chaque consultation est enregistrée, et elle est effacée au bout de 30 jours.</p>
    <p><b>Notifications :</b> l'adresse technique de votre appareil, si vous les activez (consentement).</p>
    <p><b>Suivi technique des erreurs :</b> quand l'application plante, un rapport est envoyé à notre outil de suivi pour corriger le défaut (intérêt légitime : fiabilité du service). Il contient le type d'erreur, l'endroit du code, le type d'écran, la version de l'application, le navigateur et le système. Il ne contient ni nom, ni e-mail, ni téléphone, ni message, ni contenu d'écran, ni position. Vous pouvez le refuser à tout moment ci-dessous ou dans « Mes données ».</p>
    ${reglageErreurs()}
    <h3>Qui voit quoi</h3><p>Un client ne voit que les chauffeurs qu'il a ajoutés ; un chauffeur ne voit que ses propres clients. Un signalement n'est jamais montré à la personne signalée. L'équipe de ${EDITOR.name} n'accède aux données que pour l'administration et la sécurité, avec des droits limités et un journal de ses actions. Aucune donnée n'est vendue ni utilisée pour de la publicité.</p>
    <h3>Durées de conservation</h3><p>Tant que le compte est actif ; factures émises : 10 ans (obligation légale) ; position SOS : 30 jours ; appareils inactifs pour les notifications : 90 jours ; rapports d'erreur : 30 jours.</p>
    <h3>Vos droits</h3><p>Copie de vos données : « Mes données » › copie de sauvegarde. Rectification : votre profil. Effacement : « Mes données » › supprimer mon compte. Opposition, limitation, questions : ${contact()}. Vous pouvez saisir la CNIL (cnil.fr).</p>
    <h3>Sous-traitants</h3><p>Supabase (base de données et authentification), GitHub Pages (hébergement de l'application), Brevo (envoi des e-mails de confirmation), Stripe (paiement des formules, pour les chauffeurs qui en souscrivent une), Sentry (suivi technique des erreurs, serveurs dans l'Union européenne), services de notification de Google, Apple ou Mozilla (contenu chiffré). Des transferts hors Union européenne peuvent avoir lieu, encadrés par les clauses contractuelles types de la Commission européenne.</p>`);
}
