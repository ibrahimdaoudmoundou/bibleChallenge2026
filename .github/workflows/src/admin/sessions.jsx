// Administration v3 : sessions (historique, création), attestations, administrateurs, mon compte
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, rpc, formatDate } from '../supabase.js';
import { Icon } from '../ui/icons.jsx';
import { Field, Loading, Sheet } from '../ui/kit.jsx';
import { exportTable } from './exports.js';
import { ExportButtons } from './participants.jsx';
import {
  countryLabel, nameLabel, frDate, downloadImage, downloadPdf, downloadAllPdf, downloadZip, previewUrl,
} from './certificate.js';

const STATUS = {
  a_venir: ['À venir', 'chip info'], en_cours: ['En cours', 'chip ok'],
  prolongation: ['Rattrapage (30 j)', 'chip warn'], archivee: ['Archivée', 'chip mute'],
};
const StatusChip = ({ s }) => <span className={STATUS[s]?.[1] || 'chip mute'}><i />{STATUS[s]?.[0] || s}</span>;
const d0 = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
const fr = (iso) => (iso ? frDate(d0(iso)) : '—');

/* ================================================================== SESSIONS */
export function SessionsPage({ challenges, current, reload, setCid, toast, isSuper }) {
  const [hist, setHist] = useState(null);
  const loadHist = useCallback(() => rpc('admin_sessions').then((r) => setHist(r.list || [])).catch(() => setHist([])), []);
  useEffect(() => { loadHist(); }, [loadHist, challenges.length]);

  const doExport = (format) => exportTable({
    format, title: 'Historique des sessions', subtitle: `${(hist || []).length} session(s)`,
    columns: [
      { header: 'Session', get: (s) => s.name, width: 32 }, { header: 'Début', get: (s) => formatDate(s.start_date), width: 12 },
      { header: 'Fin', get: (s) => formatDate(s.end_date), width: 12 }, { header: 'État', get: (s) => STATUS[s.status]?.[0], width: 16 },
      { header: 'Inscrits', get: (s) => s.participants, width: 10 }, { header: 'Actifs', get: (s) => s.actifs, width: 10 },
      { header: 'Pays', get: (s) => s.pays, width: 8 }, { header: 'Bible lue', get: (s) => s.termines, width: 10 },
      { header: 'Rapports', get: (s) => s.rapports, width: 10 }, { header: 'Chapitres lus', get: (s) => s.chapitres, width: 12 },
    ],
    rows: hist || [], filename: 'historique-sessions',
  });

  return (
    <>
      <header className="head head-row">
        <div><h1>Sessions</h1><p className="muted">Historique, création et réglages des sessions du challenge.</p></div>
        {hist?.length ? <ExportButtons onExport={doExport} /> : null}
      </header>

      <section className="panel">
        <div className="panel-head"><h2>Historique des sessions</h2><span className="muted">{hist ? hist.length : '…'}</span></div>
        {hist === null ? <Loading /> : (
          <div className="tablewrap">
            <table className="stable">
              <thead><tr><th>Session</th><th>Dates</th><th>État</th><th>Inscrits</th><th>Pays</th><th>Bible lue</th><th>Rapports</th><th /></tr></thead>
              <tbody>
                {hist.map((s) => (
                  <tr key={s.id} className={current?.id === s.id ? 'sel' : ''}>
                    <td><b>{s.name}</b><small className="muted">/{s.slug}{s.is_active ? '' : ' · masquée'}</small></td>
                    <td>{formatDate(s.start_date)} → {formatDate(s.end_date)}</td>
                    <td><StatusChip s={s.status} /></td>
                    <td>{s.participants}<small className="muted"> ({s.actifs} actifs)</small></td>
                    <td>{s.pays}</td>
                    <td><b>{s.termines}</b></td>
                    <td>{s.rapports}</td>
                    <td><button className="mini" onClick={() => setCid(s.id)} disabled={current?.id === s.id}>{current?.id === s.id ? 'Affichée' : 'Ouvrir'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">Une session reste ouverte aux rapports de rattrapage pendant 30 jours après sa fin, puis passe en consultation seulement pour les participants.</p>
      </section>

      {isSuper ? <NewSession challenges={challenges} current={current} toast={toast} done={async (id) => { await reload(id); setCid(id); loadHist(); }} /> : (
        <div className="notice" role="status"><Icon name="lock" /> <p>La création d'une session est réservée au super administrateur.</p></div>
      )}

      {current ? <SessionSettings current={current} reload={reload} toast={toast} isSuper={isSuper} /> : null}
    </>
  );
}

// Une session de 40 jours commençant à `start` : adresse courte suggérée
const suggestSlug = (start) => (start ? `bible-${String(start).slice(0, 7)}` : '');

function NewSession({ challenges, current, toast, done }) {
  const src = current || challenges[0];
  const [f, setF] = useState(() => ({ from_id: src?.id || '', name: '', slug: '', start_date: '', total_days: src?.total_days || 40, catchup: (src?.catchup_days || []).join(', ') }));
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => {
    const v = e.target.value;
    setF((x) => {
      const n = { ...x, [k]: v };
      if (k === 'start_date' && (!x.slug || x.slug === suggestSlug(x.start_date))) n.slug = suggestSlug(v);
      if (k === 'from_id') { const c = challenges.find((y) => y.id === v); if (c) { n.total_days = c.total_days; n.catchup = (c.catchup_days || []).join(', '); } }
      return n;
    });
  };
  const submit = async (e) => {
    e.preventDefault(); setMsg('');
    if (!f.name.trim() || !f.slug.trim() || !f.start_date) return setMsg('Indiquez le nom, l\'adresse courte et la date de début.');
    const catchup = f.catchup.split(/[,\s;]+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    setBusy(true);
    try {
      const r = await rpc('admin_create_session', { p: { from_id: f.from_id, name: f.name.trim(), slug: f.slug.trim().toLowerCase(), start_date: f.start_date, total_days: Number(f.total_days), catchup_days: catchup } });
      if (r.error) setMsg(r.error);
      else { toast('Nouvelle session créée. Les participants peuvent la rejoindre depuis l\'accueil.'); setF({ ...f, name: '', slug: '', start_date: '' }); await done(r.id); }
    } catch { setMsg('Connexion difficile. Réessayez.'); }
    setBusy(false);
  };
  return (
    <form className="panel" onSubmit={submit}>
      <div className="panel-head"><h2>Créer une nouvelle session</h2><span className="chip role-super"><i />Super administrateur</span></div>
      <p className="muted small">La nouvelle session reprend le plan de lecture (37 portions), les réglages et l'histoire de la session copiée. Les participants la rejoignent avec leur compte habituel, en un clic.</p>
      <div className="grid3">
        <Field label="Copier la session"><select value={f.from_id} onChange={set('from_id')}>{challenges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Nom de la session"><input value={f.name} onChange={set('name')} placeholder="Ex. Bible Challenge janvier 2027" /></Field>
        <Field label="Date de début (jour 1)"><input type="date" value={f.start_date} onChange={set('start_date')} /></Field>
        <Field label="Adresse courte" hint="Lettres minuscules, chiffres et tirets."><input value={f.slug} onChange={set('slug')} placeholder="bible-2027-01" /></Field>
        <Field label="Nombre de jours"><input type="number" min="1" max="400" value={f.total_days} onChange={set('total_days')} /></Field>
        <Field label="Jours de rattrapage" hint="Numéros de jours, séparés par des virgules."><input value={f.catchup} onChange={set('catchup')} /></Field>
      </div>
      {f.start_date ? <p className="small muted">Du {fr(f.start_date)} au {fr(new Date(d0(f.start_date).getTime() + (Number(f.total_days || 1) - 1) * 864e5).toISOString())} · adresse : {window.location.origin}/{f.slug || '…'}</p> : null}
      {msg ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{msg}</p></div> : null}
      <button className="btn primary fit" disabled={busy}><Icon name="plus" /> {busy ? 'Création…' : 'Créer la session'}</button>
    </form>
  );
}

function SessionSettings({ current, reload, toast, isSuper }) {
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { setForm({ ...current, catchup: (current.catchup_days || []).join(', ') }); setMsg(''); }, [current]);
  if (!form) return <Loading />;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async (e) => {
    e.preventDefault(); setMsg('');
    const catchup = form.catchup.split(/[,\s;]+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const r = await rpc('admin_save_challenge', { p: {
      id: form.id, slug: form.slug, name: form.name, slogan: form.slogan, signature: form.signature,
      start_date: form.start_date, total_days: Number(form.total_days), catchup_days: catchup,
      country_code: form.country_code, timezone: form.timezone, platform_url: form.platform_url,
      plan_url: form.plan_url, admin_emails: form.admin_emails, is_active: form.is_active,
    } });
    if (r.error) setMsg(r.error); else { toast('Réglages enregistrés.'); reload(r.id); }
  };
  return (
    <form className="panel" onSubmit={save}>
      <div className="panel-head"><h2>Réglages de « {current.name} »</h2><StatusChip s={current.status} /></div>
      <p className="muted small">Adresse publique : {window.location.origin}/{form.slug} · du {fr(form.start_date)} au {fr(current.end_date)}</p>
      <fieldset className="group">
        <legend>Identité</legend>
        <div className="grid2">
          <Field label="Nom"><input value={form.name} onChange={set('name')} /></Field>
          <Field label="Adresse courte" hint="Lettres minuscules, chiffres et tirets."><input value={form.slug} onChange={set('slug')} /></Field>
          <Field label="Slogan"><input value={form.slogan} onChange={set('slogan')} /></Field>
          <Field label="Signature des messages"><input value={form.signature} onChange={set('signature')} /></Field>
        </div>
      </fieldset>
      <fieldset className="group">
        <legend>Calendrier</legend>
        <div className="grid2">
          <Field label="Date de début (jour 1)"><input type="date" value={form.start_date} onChange={set('start_date')} /></Field>
          <Field label="Nombre de jours"><input type="number" value={form.total_days} onChange={set('total_days')} /></Field>
          <Field label="Jours de rattrapage" hint="Numéros de jours, séparés par des virgules."><input value={form.catchup} onChange={set('catchup')} /></Field>
          <Field label="Fuseau horaire"><input value={form.timezone} onChange={set('timezone')} /></Field>
          <Field label="Indicatif pays"><input value={form.country_code} onChange={set('country_code')} /></Field>
        </div>
      </fieldset>
      <fieldset className="group">
        <legend>Liens et e-mails</legend>
        <div className="grid2">
          <Field label="Lien de la plateforme" hint="Utilisé dans les messages WhatsApp."><input value={form.platform_url} onChange={set('platform_url')} placeholder={`${window.location.origin}/${form.slug}`} /></Field>
          <Field label="Lien du plan de lecture (facultatif)"><input value={form.plan_url} onChange={set('plan_url')} /></Field>
        </div>
        <Field label="E-mails des administrateurs" hint="Ils reçoivent les annonces, bilans et relances. Séparez les adresses par des virgules.">
          <textarea className="short" value={form.admin_emails} onChange={set('admin_emails')} />
        </Field>
      </fieldset>
      <label className="switch"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} disabled={!isSuper} />
        <span>Session visible : page d'accueil et e-mails automatiques{isSuper ? '' : ' (modifiable par le super administrateur)'}</span></label>
      {msg ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{msg}</p></div> : null}
      <button className="btn primary fit">Enregistrer</button>
    </form>
  );
}

/* ================================================================== ATTESTATIONS */
export function Certificates({ cid, toast, isSuper }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState(null);
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    if (!cid) return;
    const r = await rpc('admin_certificates', { p_cid: cid });
    setData(r.ok ? r : { error: r.error || 'Chargement impossible.' });
  }, [cid]);
  useEffect(() => { setData(null); load().catch(() => setData({ error: 'Connexion difficile. Réessayez.' })); }, [load]);

  const rows = useMemo(() => (data?.ok ? [...data.list, ...data.manual] : []), [data]);
  const shown = rows.filter((r) => !q || `${r.name} ${r.code} ${r.country}`.toLowerCase().includes(q.toLowerCase()));
  if (!data) return <Loading />;
  if (data.error) return <div className="notice bad" role="alert"><Icon name="help" /> <p>{data.error}</p></div>;
  const ses = data.session;
  const log = (n, label) => rpc('admin_log_certificates', { p_cid: cid, p_count: n, p_label: label }).catch(() => {});

  const run = async (id, fn, n, label) => {
    setBusy(id);
    try { await fn(); log(n, label); } catch { toast('Génération impossible pour le moment. Réessayez.'); }
    setBusy('');
  };
  const progress = (i, n) => setBusy(`all:${i}/${n}`);
  const delManual = async (m) => {
    if (!window.confirm(`Retirer l'attestation de ${m.name} (${m.code}) ?`)) return;
    const r = await rpc('admin_delete_certificate', { p_id: m.id });
    if (r.error) toast(r.error); else { toast('Attestation retirée.'); load(); }
  };

  return (
    <>
      <header className="head head-row">
        <div><h1>Attestations</h1><p className="muted">{ses.name} · du {fr(ses.start_date)} au {fr(ses.end_date)}</p></div>
      </header>

      <section className="panel">
        <div className="panel-head"><h2>Ont lu toute la Bible</h2><span className="muted">{rows.length}</span></div>
        <p className="muted small">La liste se met à jour toute seule : chaque participant qui termine la lecture y apparaît, y compris pendant les 30 jours de rattrapage (son attestation indique alors la date réelle de fin). Les attestations portent le logo, le pays et la signature de Sœur Mary Epie Fomum.</p>
        <div className="fiche-actions">
          <button className="btn primary fit" disabled={!rows.length || Boolean(busy)} onClick={() => run('allpdf', () => downloadAllPdf(rows, ses, ses.slug, progress), rows.length, 'PDF de toutes les attestations')}>
            <Icon name="download" /> Toutes en un PDF
          </button>
          <button className="btn quiet fit" disabled={!rows.length || Boolean(busy)} onClick={() => run('allzip', () => downloadZip(rows, ses, ses.slug, progress), rows.length, 'Dossier .zip (PDF + images)')}>
            <Icon name="download" /> Dossier .zip (PDF + images WhatsApp)
          </button>
          <button className="btn quiet fit" onClick={() => setAdding(true)}><Icon name="plus" /> Ajouter une personne hors plateforme</button>
        </div>
        {busy.startsWith('all:') ? <p className="small muted" role="status">Préparation : {busy.slice(4)}…</p> : null}
        {rows.length > 6 ? <Field label="Rechercher"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, code ou pays" /></Field> : null}
        {rows.length === 0 ? <p className="muted empty-line">Personne n'a encore lu toute la Bible dans cette session.</p> : (
          <div className="tablewrap">
            <table className="stable">
              <thead><tr><th>Code</th><th>Nom</th><th>Pays</th><th>Fin de lecture</th><th>Attestation</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={`${r.kind}-${r.id}`}>
                    <td>{r.code}</td>
                    <td><b>{nameLabel(r.name)}</b>{r.kind === 'manual' ? <small className="muted"> · hors plateforme</small> : null}</td>
                    <td>{countryLabel(r.country) || '—'}</td>
                    <td>{r.completed_on ? fr(r.completed_on) : '—'}{r.late ? <span className="late-tag">après la fin</span> : null}</td>
                    <td>
                      <span className="cert-actions">
                        <button className="mini" disabled={Boolean(busy)} onClick={() => run(`v-${r.code}`, async () => setPreview({ r, url: await previewUrl(r, ses) }), 0, '')}><Icon name="eye" size={15} /> Voir</button>
                        <button className="mini" disabled={Boolean(busy)} onClick={() => run(`p-${r.code}`, () => downloadPdf(r, ses), 1, `${r.name} (PDF)`)}><Icon name="download" size={15} /> PDF</button>
                        <button className="mini" disabled={Boolean(busy)} onClick={() => run(`i-${r.code}`, () => downloadImage(r, ses), 1, `${r.name} (image)`)}><Icon name="image" size={15} /> Image</button>
                        {r.kind === 'manual' && isSuper ? <button className="icon-btn danger tiny" onClick={() => delManual(r)} title="Retirer" aria-label={`Retirer ${r.name}`}><Icon name="trash" size={15} /></button> : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Sheet open={Boolean(preview)} onClose={() => setPreview(null)} title={preview ? nameLabel(preview.r.name) : ''} wide>
        {preview ? <img className="cert-preview" src={preview.url} alt={`Attestation de ${nameLabel(preview.r.name)}`} /> : null}
      </Sheet>
      <AddManual open={adding} cid={cid} close={() => setAdding(false)} done={() => { setAdding(false); toast('Personne ajoutée. Son attestation est prête.'); load(); }} />
    </>
  );
}

function AddManual({ open, cid, close, done }) {
  const [f, setF] = useState({ name: '', country: '', completed_on: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await rpc('admin_add_certificate', { p_cid: cid, p: f });
      if (r.error) setErr(r.error); else { setF({ name: '', country: '', completed_on: '' }); done(); }
    } catch { setErr('Connexion difficile. Réessayez.'); }
    setBusy(false);
  };
  return (
    <Sheet open={open} onClose={close} title="Ajouter une personne hors plateforme">
      <form onSubmit={save} noValidate>
        <p className="small muted">Pour une personne qui a lu toute la Bible sans être inscrite sur la plateforme. Elle reçoit un code « HP ».</p>
        <Field label="Nom et prénom"><input value={f.name} onChange={set('name')} /></Field>
        <Field label="Pays"><input value={f.country} onChange={set('country')} placeholder="Cameroun" /></Field>
        <Field label="Date de fin de lecture (facultatif)" hint="Si elle est après la fin du challenge, l'attestation le mentionne."><input type="date" value={f.completed_on} onChange={set('completed_on')} /></Field>
        {err ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{err}</p></div> : null}
        <button className="btn primary" disabled={busy}>{busy ? 'Ajout…' : 'Ajouter'}</button>
      </form>
    </Sheet>
  );
}

/* ================================================================== ADMINISTRATEURS */
async function callAdminsApi(body) {
  const { data } = await supabase.auth.getSession();
  const res = await fetch('/api/admins', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token || ''}` },
    body: JSON.stringify(body),
  });
  let j = {};
  try { j = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok && !j.error) j.error = 'Service indisponible pour le moment. Réessayez.';
  return j;
}

export function Admins({ isSuper, toast }) {
  const [list, setList] = useState(null);
  const [me, setMe] = useState('');
  const [f, setF] = useState({ email: '', password: '', role: 'admin' });
  const [pw, setPw] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => rpc('admin_list_admins').then((r) => { setList(r.list || []); setMe(r.me || ''); }).catch(() => setList([])), []);
  useEffect(() => { load(); }, [load]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const add = async (e) => {
    e.preventDefault(); setErr('');
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return setErr('Adresse e-mail invalide.');
    if (f.password.length < 8) return setErr('Le mot de passe de départ doit contenir au moins 8 caractères.');
    setBusy(true);
    const r = await callAdminsApi({ action: 'create', email: f.email.trim(), password: f.password, role: f.role }).catch(() => ({ error: 'Connexion difficile. Réessayez.' }));
    setBusy(false);
    if (r.error) return setErr(r.error);
    toast(r.existing ? 'Ce compte existait déjà : il a maintenant l\'accès administrateur.' : 'Administrateur ajouté. Transmettez-lui son e-mail et son mot de passe de départ.');
    setF({ email: '', password: '', role: 'admin' }); load();
  };
  const setRole = async (a, role) => {
    const r = await rpc('admin_set_role', { p_user: a.user_id, p_role: role });
    if (r.error) toast(r.error); else { toast('Rôle modifié.'); load(); }
  };
  const remove = async (a) => {
    if (!window.confirm(`Retirer l'accès administrateur de ${a.email} ? Son compte n'est pas supprimé.`)) return;
    const r = await rpc('admin_remove_admin', { p_user: a.user_id });
    if (r.error) toast(r.error); else { toast('Accès retiré.'); load(); }
  };
  const setPassword = async (e) => {
    e.preventDefault(); setErr('');
    if (pw.password.length < 8) return setErr('Au moins 8 caractères.');
    const r = await callAdminsApi({ action: 'set_password', user_id: pw.a.user_id, password: pw.password }).catch(() => ({ error: 'Connexion difficile. Réessayez.' }));
    if (r.error) return setErr(r.error);
    toast(`Nouveau mot de passe enregistré pour ${pw.a.email}.`); setPw(null);
  };

  if (list === null) return <Loading />;
  return (
    <>
      <header className="head"><h1>Administrateurs</h1><p className="muted">Qui peut gérer le challenge. Le super administrateur réalise les actions délicates.</p></header>
      <section className="panel">
        <div className="panel-head"><h2>Comptes</h2><span className="muted">{list.length}</span></div>
        <ul className="admins-list">
          {list.map((a) => (
            <li key={a.user_id}>
              <span className="who-admin"><b>{a.email}</b>
                <small className="muted">{a.last_sign_in_at ? `Dernière connexion le ${new Date(a.last_sign_in_at).toLocaleDateString('fr-FR')}` : 'Jamais connecté'}{a.created_by ? ` · ajouté par ${a.created_by}` : ''}</small>
              </span>
              <span className="cert-actions">
                <span className={a.role === 'super' ? 'chip role-super' : 'chip mute'}><i />{a.role === 'super' ? 'Super administrateur' : 'Administrateur'}</span>
                {isSuper && a.user_id !== me ? (
                  <>
                    <button className="mini" onClick={() => setRole(a, a.role === 'super' ? 'admin' : 'super')}>{a.role === 'super' ? 'Rendre administrateur' : 'Rendre super admin'}</button>
                    <button className="mini" onClick={() => { setErr(''); setPw({ a, password: '' }); }}><Icon name="key" size={15} /> Mot de passe</button>
                    <button className="icon-btn danger tiny" onClick={() => remove(a)} title="Retirer l'accès" aria-label={`Retirer ${a.email}`}><Icon name="trash" size={15} /></button>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {isSuper ? (
        <form className="panel" onSubmit={add} noValidate>
          <div className="panel-head"><h2>Ajouter un administrateur</h2></div>
          <p className="muted small">Saisissez son e-mail et un mot de passe de départ. Transmettez-les-lui : il pourra changer son mot de passe lui-même dans « Mon compte ».</p>
          <div className="grid3">
            <Field label="E-mail"><input type="email" value={f.email} onChange={set('email')} autoComplete="off" /></Field>
            <Field label="Mot de passe de départ" hint="8 caractères au moins."><input type="text" value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
            <Field label="Rôle"><select value={f.role} onChange={set('role')}><option value="admin">Administrateur</option><option value="super">Super administrateur</option></select></Field>
          </div>
          {err && !pw ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{err}</p></div> : null}
          <button className="btn primary fit" disabled={busy}><Icon name="plus" /> {busy ? 'Ajout…' : 'Ajouter'}</button>
        </form>
      ) : <div className="notice" role="status"><Icon name="lock" /> <p>Seul le super administrateur peut ajouter ou retirer des administrateurs.</p></div>}

      <Sheet open={Boolean(pw)} onClose={() => setPw(null)} title="Nouveau mot de passe">
        {pw ? (
          <form onSubmit={setPassword} noValidate>
            <p className="small muted">Pour <b>{pw.a.email}</b>, s'il a oublié son mot de passe. Transmettez-le-lui ensuite.</p>
            <Field label="Nouveau mot de passe" hint="8 caractères au moins."><input type="text" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} autoComplete="new-password" /></Field>
            {err ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{err}</p></div> : null}
            <button className="btn primary">Enregistrer</button>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}

/* ================================================================== MON COMPTE */
export function MyAccount({ open, close, email, isSuper, toast }) {
  const [f, setF] = useState({ a: '', b: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault(); setErr('');
    if (f.a.length < 8) return setErr('Le mot de passe doit contenir au moins 8 caractères.');
    if (f.a !== f.b) return setErr('Les deux mots de passe ne sont pas identiques.');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: f.a });
    setBusy(false);
    if (error) return setErr(/same|different/i.test(error.message) ? 'Choisissez un mot de passe différent de l\'actuel.' : 'Changement impossible pour le moment. Reconnectez-vous puis réessayez.');
    setF({ a: '', b: '' }); close(); toast('Mot de passe modifié.');
  };
  return (
    <Sheet open={open} onClose={close} title="Mon compte">
      <form onSubmit={save} noValidate>
        <p><b>{email}</b><br /><span className="muted small">{isSuper ? 'Super administrateur' : 'Administrateur'}</span></p>
        <Field label="Nouveau mot de passe" hint="8 caractères au moins."><input type="password" value={f.a} onChange={(e) => setF({ ...f, a: e.target.value })} autoComplete="new-password" /></Field>
        <Field label="Confirmez le mot de passe"><input type="password" value={f.b} onChange={(e) => setF({ ...f, b: e.target.value })} autoComplete="new-password" /></Field>
        {err ? <div className="notice bad" role="alert"><Icon name="help" /> <p>{err}</p></div> : null}
        <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Changer mon mot de passe'}</button>
      </form>
    </Sheet>
  );
}
