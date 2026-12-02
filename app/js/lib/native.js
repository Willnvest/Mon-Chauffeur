// Application Android native (Trusted Web Activity) : bulle flottante, téléchargement de l'APK.
const KEY = 'nativeApp';
export const APK_URL = 'https://github.com/Willnvest/Mon-Chauffeur/releases/latest/download/MonChauffeur.apk';

/** L'application Android ouvre la page avec ?app=android : on le mémorise puis on nettoie l'adresse. */
export function detectNative() {
  try {
    const u = new URL(location.href);
    if (u.searchParams.get('app') === 'android' || document.referrer.startsWith('android-app://io.github.willnvest.monchauffeur')) {
      localStorage.setItem(KEY, 'android');
      if (u.searchParams.has('app')) { u.searchParams.delete('app'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
    }
  } catch {}
}
export const isNativeAndroid = () => { try { return localStorage.getItem(KEY) === 'android'; } catch { return false; } };
export const isAndroidBrowser = () => /Android/i.test(navigator.userAgent) && !isNativeAndroid();
