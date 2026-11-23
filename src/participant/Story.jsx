// L'histoire / la vision du challenge (texte de la « Page publique » saisi par l'administration)
import { useEffect, useState } from 'react';
import { rpc, safeGet, safeSet } from '../supabase.js';

const readJSON = (k) => { try { return JSON.parse(safeGet(k) || 'null'); } catch { return null; } };
const writeJSON = (k, v) => { try { safeSet(k, v ? JSON.stringify(v) : null); } catch { /* stockage plein */ } };

export default function Story({ slug, bare = false }) {
  const k = `cb_story_${slug}`;
  const [st, setSt] = useState(() => readJSON(k));
  useEffect(() => {
    if (!slug) return;
    setSt(readJSON(k));
    rpc('api_story', { p_slug: slug })
      .then((r) => { if (r.ok) { setSt(r); writeJSON(k, r); } })
      .catch(() => { /* hors connexion : on garde la version enregistrée */ });
  }, [slug, k]);
  if (!st || !String(st.body || '').trim()) return bare ? <p className="muted">Bientôt disponible.</p> : null;
  const paragraphs = String(st.body).split(/\n\s*\n/).filter((x) => x.trim());
  return (
    <section className={`story ${bare ? 'bare' : ''}`} aria-label={st.title || 'Histoire du challenge'}>
      {st.photo ? <img className="story-photo" src={st.photo} alt="Photo illustrant l'histoire du challenge" loading="lazy" /> : null}
      {st.title && !bare ? <h2>{st.title}</h2> : null}
      {paragraphs.map((x, i) => <p key={i}>{x}</p>)}
    </section>
  );
}
