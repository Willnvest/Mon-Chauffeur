// Configuration publique (ces valeurs sont faites pour être visibles dans l'application :
// la sécurité repose sur les règles RLS de la base, jamais sur le secret de cette clé).
export const SUPABASE_URL = 'https://afzhwaezrxfiyqbevzqz.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_pHc8Mo0XIoOtBQwhHhnsyg_Da1EKnYM';
export const APP_NAME = 'Mon Chauffeur';
export const APP_VERSION = '1.10.1';
// Adresse publique de l'application (utilisée dans les QR codes)
export const PUBLIC_URL = location.origin + location.pathname.replace(/index\.html$/, '');

// Adresse de contact affichée dans les mentions légales (vide = contact par courrier)
export const CONTACT_EMAIL = 'willnvest.mars@gmail.com';
