// Installation comme une application classique (icône sur l'écran d'accueil, ouverture plein écran, sans Chrome).
import { h, sheet } from '../ui.js';

let deferred = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const SNOOZE = 'installBannerHidden';

export function initInstall() {
  if (isStandalone()) return;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; showBanner(); });
  window.addEventListener('appinstalled', () => { deferred = null; document.getElementById('install-banner')?.remove(); });
  // Sans proposition automatique (iPhone, Samsung Internet…) : la bannière explique la marche à suivre
  setTimeout(showBanner, 1500);
}

function showBanner() {
  if (isStandalone() || document.getElementById('install-banner')) return;
  try { if (Number(localStorage.getItem(SNOOZE) || 0) > Date.now()) return; } catch {}
  const b = document.createElement('div');
  b.id = 'install-banner'; b.className = 'install-banner';
  b.innerHTML = `<img src="icons/icon-192.png" alt="" width="40" height="40">
    <div class="grow"><b>Installer Mon Chauffeur</b><div class="small">Icône sur l'écran d'accueil, ouverture comme une vraie application</div></div>
    <button class="btn lime" data-install>Installer</button><button class="x" data-later aria-label="Plus tard">×</button>`;
  b.querySelector('[data-install]').onclick = installApp;
  b.querySelector('[data-later]').onclick = () => { try { localStorage.setItem(SNOOZE, String(Date.now() + 3 * 864e5)); } catch {} b.remove(); };
  document.body.appendChild(b);
}

export async function installApp() {
  if (deferred) {
    deferred.prompt();
    const { outcome } = await deferred.userChoice.catch(() => ({ outcome: 'dismissed' }));
    deferred = null;
    if (outcome === 'accepted') document.getElementById('install-banner')?.remove();
    return;
  }
  sheet(isIOS()
    ? h`<h2>Installer sur iPhone</h2><ol class="steps"><li>Ouvrez ce site dans <b>Safari</b>.</li><li>Touchez <b>Partager</b> (carré avec une flèche vers le haut).</li><li>Choisissez <b>Sur l'écran d'accueil</b>, puis <b>Ajouter</b>.</li></ol>
       <p class="hint">Ouvrez ensuite Mon Chauffeur depuis son icône : les notifications fonctionnent alors aussi.</p><button class="btn" data-close>Compris</button>`
    : h`<h2>Installer sur Android</h2><ol class="steps"><li>Touchez les <b>3 points ⋮</b> en haut à droite de Chrome.</li><li>Choisissez <b>Installer l'application</b> (ou <b>Ajouter à l'écran d'accueil</b>, puis <b>Installer</b>).</li><li>Ouvrez ensuite Mon Chauffeur depuis son <b>icône</b>, plus depuis Chrome.</li></ol>
       <button class="btn" data-close>Compris</button>`);
}
