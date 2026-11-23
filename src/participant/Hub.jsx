// Page d'accueil : choix de la session, connexion au compte, rejoindre une nouvelle session
import { useEffect, useState } from 'react';
import { rpc, safeGet, safeSet, isOffline } from '../supabase.js';
import { Icon, Logo } from '../ui/icons.jsx';
import { Field, Loading, addDays, longDate } from '../ui/kit.jsx';
import Story from './Story.jsx';
import { InstallCard } from '../ui/install.jsx';
import { Credit } from '../ui/credit.jsx';
import StartChoice, { startArgs } from './StartChoice.jsx';
import { allTokens, saveJoined, clearAccount, statusText, STATUS_CHIP, STATUS_WORD } from './account.js';

const readJSON = (k) => { try { return JSON.parse(safeGet(k) || 'null'); } catch { return null; } };
const writeJSON = (k, v) => { try { safeSet(k, v ? JSON.stringify(v) : null); } catch { /* stockage plein */ } };
const pct = (s) => (s.total_chapters ? Math.min(100, Math.round((100 * (s.chap_lus || 0)) / s.total_chapters)) : 0);

export default function Hub({ navigate }) {
  const [account, setAccount] = useState(null);   // { name, joined: [...], open: [...] }
  const [open, setOpen] = useState(null);         // sessions ouvertes (sans compte)
  const [screen, setScreen] = useState('loading');
  const [join, setJoin] = useState(null);         // session à rejoindre
  const [err, setErr] = useState('');
  const [feat, setFeat] = useState(() => readJSON('cb_feat'));  // session présentée en vitrine

  useEffect(() => {
    // Vitrine : la prochaine session ouverte (ou, à défaut, la session active la plus récente)
    (async () => {
      try {
        if (isOffline()) return;
        const o = await rpc('api_sessions');
        const list = (o.open || []).slice().sort((a, b) => (a.status === 'en_cours' ? -1 : 0) - (b.status === 'en_cours' ? -1 : 0) || String(a.start_date).localeCompare(String(b.start_date)));
        const i = await rpc('api_info', list[0] ? { p_slug: list[0].slug } : {});
        if (i.ok) { const f = { ...i, books: undefined }; setFeat(f); writeJSON('cb_feat', f); }
      } catch { /* hors connexion : on garde la vitrine enregistrée */ }
    })();
  }, []);

  useEffect(() => {
    document.title = 'Bible Challenge';
    (async () => {
      const tokens = allTokens();
      try {
        if (isOffline()) throw new Error('offline');
        for (const t of tokens) {
          const r = await rpc('api_account', { p_token: t });
          if (r.ok) {
            saveJoined(r.joined); writeJSON('cb_account', r); setAccount(r);
            // Une seule session en cours et rien d'autre à rejoindre : on l'ouvre directement (une fois par visite)
            const active = r.joined.filter((s) => ['en_cours', 'prolongation'].includes(s.status));
            let seen = null; try { seen = sessionStorage.getItem('cb_hub_seen'); } catch { /* ignoré */ }
            const asked = new URLSearchParams(window.location.search).has('sessions');
            if (!seen && !asked && active.length === 1 && r.open.length === 0) {
              try { sessionStorage.setItem('cb_hub_seen', '1'); } catch { /* ignoré */ }
              navigate(`/${active[0].slug}`, true); return;
            }
            setScreen('account'); return;
          }
        }
        if (tokens.length) clearAccount();
        const o = await rpc('api_sessions');
        setOpen(o.open || []); writeJSON('cb_open', o.open || []);
        setScreen('public');
      } catch {
        const acc = readJSON('cb_account');
        if (acc && tokens.length) { setAccount(acc); setScreen('account'); return; }
        setOpen(readJSON('cb_open') || []); setScreen('public');
      }
    })();
  }, [navigate]);

  const logout = () => { clearAccount(); setAccount(null); setScreen('loading'); rpc('api_sessions').then((o) => { setOpen(o.open || []); setScreen('public'); }).catch(() => { setOpen([]); setScreen('public'); }); };
  const onLogged = (r) => { saveJoined(r.joined); writeJSON('cb_account', r); setAccount(r); setScreen('account'); };

  if (screen === 'loading') return <div className="solo"><Loading /></div>;

  return (
    <div className="shell">
      <main className="content hub">
        <div className="hub-head"><Logo /></div>
        {err ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{err}</p></div> : null}

        {screen === 'public' ? (
          <>
            <p className="lead center">Lire toute la Bible ensemble, en 40 jours.</p>
            {feat ? <Showcase s={feat} onSignup={() => navigate(`/${feat.slug}?inscription`)} onLogin={() => setScreen('login')} /> : (
              <div className="stack"><button className="btn primary" onClick={() => setScreen('login')}><Icon name="user" /> J'ai déjà un compte</button></div>
            )}
            {feat ? <Story slug={feat.slug} /> : null}
            {open && open.filter((s) => !feat || s.slug !== feat.slug).length ? (
              <section className="block">
                <div className="block-head"><h3>Autres sessions ouvertes</h3></div>
                <ul className="sessions">
                  {open.filter((s) => !feat || s.slug !== feat.slug).map((s) => (
                    <li key={s.slug} className="session-card">
                      <div className="session-top"><b>{s.name}</b><span className={STATUS_CHIP[s.status]}><i />{STATUS_WORD[s.status]}</span></div>
                      <p className="muted small">{statusText(s)}</p>
                      <button className="btn primary" onClick={() => navigate(`/${s.slug}?inscription`)}>Créer mon compte</button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {feat ? (
              <div className="stack showcase-again">
                {feat.can_signup ? <button className="btn primary" onClick={() => navigate(`/${feat.slug}?inscription`)}>Je m'inscris</button> : null}
                <button className="btn quiet" onClick={() => setScreen('login')}><Icon name="user" /> J'ai déjà un compte</button>
              </div>
            ) : null}
          </>
        ) : null}

        {screen === 'login' ? <AccountLogin back={() => setScreen('public')} onDone={onLogged} /> : null}

        {screen === 'account' && account ? (
          <>
            <div className="greet"><p>Bonjour {String(account.name || '').split(' ')[0]}</p></div>
            {account.open.length ? (
              <section className="block">
                <div className="block-head"><h3>Nouvelle session ouverte</h3></div>
                <ul className="sessions">
                  {account.open.map((s) => (
                    <li key={s.slug} className="session-card highlight">
                      <div className="session-top"><b>{s.name}</b><span className={STATUS_CHIP[s.status]}><i />{STATUS_WORD[s.status]}</span></div>
                      <p className="muted small">{statusText(s)}</p>
                      <button className="btn gold" onClick={() => { setErr(''); setJoin(s); setScreen('join'); }}><Icon name="plus" /> Rejoindre cette session</button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section className="block">
              <div className="block-head"><h3>Mes sessions</h3><span className="muted">{account.joined.length}</span></div>
              <ul className="sessions">
                {account.joined.map((s) => (
                  <li key={s.slug} className="session-card">
                    <div className="session-top"><b>{s.name}</b><span className={STATUS_CHIP[s.status]}><i />{STATUS_WORD[s.status]}</span></div>
                    <p className="muted small">{statusText(s)}</p>
                    <div className="meter small-meter"><div className="meter-fill" style={{ width: `${pct(s)}%` }} /></div>
                    <p className="small">{s.chap_lus} chapitres lus sur {s.total_chapters} ({pct(s)} %)</p>
                    <button className={`btn ${s.read_only ? 'quiet' : 'primary'}`} onClick={() => navigate(`/${s.slug}`)}>
                      <Icon name={s.read_only ? 'eye' : 'book'} /> {s.read_only ? 'Consulter' : 'Ouvrir'}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <button className="btn quiet" onClick={logout}><Icon name="logout" /> Me déconnecter</button>
          </>
        ) : null}

        {screen === 'join' && join ? (
          <JoinForm session={join} back={() => setScreen('account')}
            onDone={(tok) => { safeSet(`cb_token_${join.slug}`, tok); navigate(`/${join.slug}`); }} />
        ) : null}

        <InstallCard />
        <Credit />
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ vitrine de la session */
function Showcase({ s, onSignup, onLogin }) {
  const start = addDays(s.start_date, 0);
  const end = addDays(s.start_date, (s.total_days || 40) - 1);
  const st = s.status || (s.session && s.session.status);
  return (
    <section className="showcase">
      {st ? <span className={STATUS_CHIP[st]}><i />{st === 'a_venir' ? 'Prochaine session' : STATUS_WORD[st]}</span> : null}
      <h1>{s.name}</h1>
      {s.slogan ? <p className="lead">{s.slogan}</p> : null}
      <p className="dates">Du {longDate(start)} au {longDate(end)} {end.getFullYear()}</p>
      <ul className="facts">
        <li><Icon name="book" /> {(s.portions || []).length || 37} portions à lire dans l'ordre</li>
        <li><Icon name="clock" /> Environ 2 h de lecture par jour</li>
        <li><Icon name="repeat" /> {(s.catchup_days || []).length} jours de rattrapage prévus</li>
        <li><Icon name="globe" /> Des lecteurs de plusieurs pays, ensemble</li>
      </ul>
      {s.can_signup === false ? (
        <div className="notice" role="status"><Icon name="lock" /> <p>Les inscriptions à cette session sont closes. Les participants inscrits peuvent toujours se connecter.</p></div>
      ) : null}
      <div className="stack">
        {s.can_signup !== false ? <button className="btn primary" onClick={onSignup}>Créer mon compte</button> : null}
        <button className={`btn ${s.can_signup === false ? 'primary' : 'quiet'}`} onClick={onLogin}><Icon name="user" /> J'ai déjà un compte</button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ connexion au compte */
function AccountLogin({ back, onDone }) {
  const [tel, setTel] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (isOffline()) return setErr('Vous n\'êtes pas connecté à Internet. Réessayez dès que vous êtes connecté.');
    setBusy(true);
    try {
      const r = await rpc('api_account_login', { p_phone: tel, p_pin: pin });
      if (r.error) setErr(r.error); else onDone(r);
    } catch { setErr('La connexion est difficile. Réessayez dans un instant.'); }
    setBusy(false);
  };
  return (
    <form className="page" onSubmit={submit} noValidate>
      <div className="subhead">
        <button type="button" className="icon-btn" onClick={back} aria-label="Retour"><Icon name="back" /></button>
        <h1>Me connecter</h1>
      </div>
      <p className="muted">Un seul compte pour toutes les sessions : votre numéro WhatsApp et votre code secret.</p>
      <Field label="Numéro WhatsApp">
        <input type="tel" inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="+237 6 99 12 34 56" autoComplete="tel" />
      </Field>
      <Field label="Code secret" hint="Seulement si vous en avez choisi un. Code oublié ? Contactez l'administration.">
        <input className="pin" type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="current-password" />
      </Field>
      {err ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{err}</p></div> : null}
      <button className="btn primary" disabled={busy}>{busy ? 'Connexion…' : 'Me connecter'}</button>
    </form>
  );
}

/* ------------------------------------------------------------------ rejoindre une session */
export function JoinForm({ session, back, onDone, accountToken = null }) {
  const [books, setBooks] = useState([]);
  const [f, setF] = useState({ dep: 'at', livre: '', chap: 1 });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  useEffect(() => {
    rpc('api_info', { p_slug: session.slug }).then((i) => { if (i.books) { setBooks(i.books); setF((x) => ({ ...x, livre: x.livre || i.books[0] })); } }).catch(() => {});
  }, [session.slug]);
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (isOffline()) return setErr('Vous n\'êtes pas connecté à Internet. Réessayez dès que vous êtes connecté.');
    const tok = accountToken || allTokens()[0];
    if (!tok) return setErr('Reconnectez-vous d\'abord avec votre numéro.');
    setBusy(true);
    try {
      const r = await rpc('api_join', { p_token: tok, p_slug: session.slug, ...startArgs(f) });
      if (r.error) setErr(r.error);
      else if (r.logged_out) setErr('Votre connexion a expiré. Reconnectez-vous avec votre numéro.');
      else onDone(r.token, r.profile);
    } catch { setErr('La connexion est difficile. Réessayez dans un instant.'); }
    setBusy(false);
  };
  return (
    <form className="page" onSubmit={submit} noValidate>
      <div className="subhead">
        <button type="button" className="icon-btn" onClick={back} aria-label="Retour"><Icon name="back" /></button>
        <h1>Rejoindre</h1>
      </div>
      <p><b>{session.name}</b></p>
      <p className="muted">{statusText(session)}. Votre compte, votre nom, votre pays et votre ville sont repris : il vous reste à choisir votre point de départ.</p>
      <StartChoice books={books} f={f} set={set} />
      {err ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{err}</p></div> : null}
      <button className="btn primary" disabled={busy}>{busy ? 'Inscription…' : 'Rejoindre la session'}</button>
    </form>
  );
}
