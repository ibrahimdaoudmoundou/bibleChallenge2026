// Compte participant commun à toutes les sessions : jetons enregistrés sur le téléphone
import { safeGet, safeSet } from '../supabase.js';
import { addDays, longDate } from '../ui/kit.jsx';

const keys = () => { try { return Object.keys(localStorage); } catch { return []; } };

// Tous les jetons connus sur ce téléphone (une session = un jeton)
export function allTokens() {
  const out = [];
  for (const k of keys()) if (k.startsWith('cb_token_')) { const v = safeGet(k); if (v) out.push(v); }
  const acc = safeGet('cb_account_token');
  if (acc && !out.includes(acc)) out.push(acc);
  return out;
}

// Enregistre le jeton de chaque session du compte (pour passer d'une session à l'autre sans se reconnecter)
export function saveJoined(joined = []) {
  for (const s of joined) if (s.slug && s.token) safeSet(`cb_token_${s.slug}`, s.token);
  if (joined[0]?.token) safeSet('cb_account_token', joined[0].token);
}

// Déconnexion complète : on oublie tous les jetons et profils enregistrés sur ce téléphone
export function clearAccount() {
  for (const k of keys()) if (k.startsWith('cb_token_') || k.startsWith('cb_profile_')) safeSet(k, null);
  safeSet('cb_account_token', null);
  safeSet('cb_account', null);
}

export const endDate = (s) => addDays(s.start_date, (s.total_days || 1) - 1);
const shortDate = (d) => `${longDate(d)} ${d.getFullYear()}`;

// Libellé d'état d'une session, pour un participant
export function statusText(s) {
  switch (s.status) {
    case 'a_venir': return `Commence le ${shortDate(addDays(s.start_date, 0))}`;
    case 'en_cours': return `En cours · jour ${s.jour} sur ${s.total_days}`;
    case 'prolongation': return `Terminée le ${shortDate(endDate(s))} · rapports possibles jusqu'au ${shortDate(addDays(s.write_until, 0))}`;
    default: return `Archivée · consultation seulement`;
  }
}
export const STATUS_CHIP = { a_venir: 'chip info', en_cours: 'chip ok', prolongation: 'chip warn', archivee: 'chip mute' };
export const STATUS_WORD = { a_venir: 'À venir', en_cours: 'En cours', prolongation: 'Rattrapage', archivee: 'Archivée' };
