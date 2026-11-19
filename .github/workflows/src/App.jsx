import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import Participant from './participant/Participant.jsx';
import Hub from './participant/Hub.jsx';
import { configured } from './supabase.js';
import { Loading } from './ui/kit.jsx';

// L'administration est chargée à part : les participants ne téléchargent pas son code
const Admin = lazy(() => import('./admin/Admin.jsx'));

export default function App() {
  const [path, setPath] = useState(() => window.location.pathname + window.location.search);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname + window.location.search);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Navigation sans recharger la page (accueil des sessions ↔ une session)
  const navigate = useCallback((to, replace = false) => {
    if (replace) window.history.replaceState({}, '', to); else window.history.pushState({}, '', to);
    setPath(to);
    window.scrollTo(0, 0);
  }, []);

  if (!configured) {
    return (
      <main className="page">
        <div className="carte">
          <h2>Configuration manquante</h2>
          <p>Les variables <b>VITE_SUPABASE_URL</b> et <b>VITE_SUPABASE_ANON_KEY</b> ne sont pas définies.
            Ajoutez-les dans Vercel (Settings &gt; Environment Variables), puis redéployez.</p>
        </div>
      </main>
    );
  }
  const seg = path.split('?')[0].split('/').filter(Boolean)[0] || '';
  if (seg === 'admin') return <Suspense fallback={<div className="solo"><Loading /></div>}><Admin /></Suspense>;
  if (!seg) return <Hub navigate={navigate} />;
  return <Participant key={seg} slug={seg.toLowerCase()} navigate={navigate} />;
}
