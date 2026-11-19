// Attestations de fin de lecture : dessin (Canvas), export image (JPEG), PDF et dossier .zip.
// Tout est généré dans le navigateur de l'administrateur : aucune donnée n'est envoyée ailleurs.

const W = 2246, H = 1588;            // A4 paysage (≈ 192 ppp)
const PX = W / 297;                  // pixels par millimètre
const mm = (x) => x * PX;
const pt = (x) => x * 0.3528 * PX;   // taille de police en points → pixels

const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const C = { encre: '#17213f', indigo: '#2a3f8f', doux: '#5b6585', or: '#e2a62b', orFonce: '#b07a10', fond: '#fdf8f1', retard: '#85580a' };

const PAYS = {
  cameroun: 'Cameroun', cameroon: 'Cameroun', centrafrique: 'République centrafricaine', rca: 'République centrafricaine',
  'republique centrafricaine': 'République centrafricaine', 'cote d ivoire': 'Côte d\'Ivoire', senegal: 'Sénégal', guinee: 'Guinée',
  'guinee conakry': 'Guinée', gabon: 'Gabon', 'burkina faso': 'Burkina Faso', ouganda: 'Ouganda', uganda: 'Ouganda', benin: 'Bénin',
  bresil: 'Brésil', maroc: 'Maroc', tchad: 'Tchad', congo: 'Congo', rwanda: 'Rwanda', madagascar: 'Madagascar', maurice: 'Maurice',
  france: 'France', belgique: 'Belgique', allemagne: 'Allemagne', nigeria: 'Nigeria', togo: 'Togo', mali: 'Mali',
};
const key = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’'`-]/g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (s) => String(s || '').trim().replace(/\s+/g, ' ').split(' ')
  .map((w) => w.split('-').map((x) => (x ? x[0].toLocaleUpperCase('fr') + x.slice(1).toLocaleLowerCase('fr') : x)).join('-')).join(' ');
export const countryLabel = (s) => (String(s || '').trim() ? (PAYS[key(s)] || titleCase(s)) : '');
export const nameLabel = titleCase;

const MOIS = new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' });
const d0 = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
const addDays = (iso, n) => new Date(d0(iso).getTime() + n * 864e5);
const jour = (d) => (d.getUTCDate() === 1 ? '1er' : String(d.getUTCDate()));
export const frDate = (d) => `${jour(d)} ${MOIS.format(d)} ${d.getUTCFullYear()}`;
const frDateNoYear = (d) => `${jour(d)} ${MOIS.format(d)}`;
const nf = (n) => new Intl.NumberFormat('fr-FR').format(n).replace(/ | /g, ' ');

// Données d'affichage d'une attestation
export function certData(row, session) {
  const start = d0(session.start_date);
  const end = addDays(session.start_date, (session.total_days || 40) - 1);
  const done = row.completed_on ? d0(row.completed_on) : null;
  const late = Boolean(row.late && done);
  return {
    name: nameLabel(row.name), country: countryLabel(row.country), code: row.code, late,
    doneTxt: done ? frDate(done) : '',
    period: start.getUTCFullYear() === end.getUTCFullYear() ? `du ${frDateNoYear(start)} au ${frDate(end)}` : `du ${frDate(start)} au ${frDate(end)}`,
    signedOn: frDate(late ? done : end),
    year: end.getUTCFullYear(), chapters: session.total_chapters || 1189, days: session.total_days || 40,
  };
}

let assets = null;
function loadImg(src) {
  return new Promise((ok, ko) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ko; im.src = src; });
}
export async function loadAssets() {
  if (!assets) assets = Promise.all([loadImg('/cert/logo.webp'), loadImg('/cert/signature.png')]).then(([logo, sig]) => ({ logo, sig }));
  return assets;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
const font = (ctx, size, { family = SANS, weight = 400, italic = false } = {}) => { ctx.font = `${italic ? 'italic ' : ''}${weight} ${pt(size)}px ${family}`; };
const spacing = (ctx, v) => { if ('letterSpacing' in ctx) ctx.letterSpacing = v; };

// Ligne centrée composée de morceaux (texte normal / gras)
function richLine(ctx, parts, cx, y, size) {
  const widths = parts.map(([t, b]) => { font(ctx, size, { weight: b ? 700 : 400 }); return ctx.measureText(t).width; });
  let x = cx - widths.reduce((a, b) => a + b, 0) / 2;
  parts.forEach(([t, b], i) => { font(ctx, size, { weight: b ? 700 : 400 }); ctx.fillStyle = C.encre; ctx.textAlign = 'left'; ctx.fillText(t, x, y); x += widths[i]; });
}

// Dessine une attestation et renvoie le canvas
export async function drawCertificate(row, session) {
  const { logo, sig } = await loadAssets();
  const d = certData(row, session);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.textBaseline = 'alphabetic';
  const cx = W / 2;

  ctx.fillStyle = C.fond; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = C.encre; ctx.lineWidth = mm(2.2); roundRect(ctx, mm(10.1), mm(10.1), W - mm(20.2), H - mm(20.2), mm(4)); ctx.stroke();
  ctx.strokeStyle = C.or; ctx.lineWidth = mm(0.6); roundRect(ctx, mm(13.9), mm(13.9), W - mm(27.8), H - mm(27.8), mm(2)); ctx.stroke();

  // Logo
  const lh = mm(42), lw = lh * (logo.width / logo.height);
  ctx.drawImage(logo, cx - lw / 2, mm(16), lw, lh);

  let y = mm(70);
  ctx.textAlign = 'center'; ctx.fillStyle = C.encre; font(ctx, 31, { family: SERIF, weight: 700 }); ctx.fillText('Attestation de fin de lecture', cx, y);
  y += mm(9); ctx.fillStyle = C.doux; font(ctx, 13); ctx.fillText('Cette attestation est fièrement décernée à', cx, y);

  // Nom (réduit si très long)
  y += mm(13);
  let ns = 30; font(ctx, ns, { family: SERIF, italic: true });
  while (ctx.measureText(d.name).width > mm(220) && ns > 18) { ns -= 1; font(ctx, ns, { family: SERIF, italic: true }); }
  ctx.fillStyle = C.indigo; ctx.fillText(d.name, cx, y);
  const nw = Math.max(ctx.measureText(d.name).width + mm(28), mm(120));
  ctx.strokeStyle = C.or; ctx.lineWidth = mm(0.5); ctx.beginPath(); ctx.moveTo(cx - nw / 2, y + mm(4)); ctx.lineTo(cx + nw / 2, y + mm(4)); ctx.stroke();
  y += mm(4);

  if (d.country) {
    y += mm(7.5); font(ctx, 12.5, { weight: 700 }); spacing(ctx, `${mm(0.9)}px`);
    ctx.fillStyle = C.orFonce; ctx.fillText(d.country.toLocaleUpperCase('fr'), cx, y); spacing(ctx, '0px');
  }

  y += mm(10);
  const sz = 12.5, lhgt = mm(6.8);
  richLine(ctx, [['pour avoir lu ', false], [`toute la Bible — ${nf(d.chapters)} chapitres, de la Genèse à l'Apocalypse —`, true]], cx, y, sz);
  richLine(ctx, [['dans le cadre du ', false], [`Bible Challenge ${d.days} jours`, true], [`, ${d.period},`, false]], cx, y + lhgt, sz);
  richLine(ctx, [['avec fidélité, persévérance et un cœur ouvert à la Parole de Dieu.', false]], cx, y + 2 * lhgt, sz);
  y += 2 * lhgt;

  if (d.late) {
    y += mm(7); ctx.textAlign = 'center'; font(ctx, 11.5, { italic: true, weight: 600 }); ctx.fillStyle = C.retard;
    ctx.fillText(`Lecture achevée le ${d.doneTxt}, après la clôture officielle du challenge.`, cx, y);
  }

  y += mm(8);
  const verse = '« Je serre ta parole dans mon cœur, afin de ne pas pécher contre toi. »', ref = '  Psaume 119:11';
  font(ctx, 12, { family: SERIF, italic: true }); const vw = ctx.measureText(verse).width;
  font(ctx, 10, { family: SERIF }); const rw = ctx.measureText(ref).width;
  let x = cx - (vw + rw) / 2; ctx.textAlign = 'left';
  font(ctx, 12, { family: SERIF, italic: true }); ctx.fillStyle = C.indigo; ctx.fillText(verse, x, y);
  font(ctx, 10, { family: SERIF }); ctx.fillStyle = C.doux; ctx.fillText(ref, x + vw, y);

  // Bas de page : date, sceau, signature
  const lineY = mm(175.5), lx = mm(70), rx = mm(227), colW = mm(92);
  ctx.strokeStyle = C.encre; ctx.lineWidth = mm(0.4);
  ctx.beginPath(); ctx.moveTo(lx - colW / 2, lineY); ctx.lineTo(lx + colW / 2, lineY); ctx.moveTo(rx - colW / 2, lineY); ctx.lineTo(rx + colW / 2, lineY); ctx.stroke();
  ctx.textAlign = 'center';
  font(ctx, 12); ctx.fillStyle = C.encre; ctx.fillText(`Fait au Cameroun, le ${d.signedOn}`, lx, lineY - mm(2.5));
  font(ctx, 11.5, { weight: 700 }); ctx.fillText('Date', lx, lineY + mm(6));

  const sh = mm(21), sw = sh * (sig.width / sig.height);
  ctx.drawImage(sig, rx - sw / 2, lineY - mm(1.5) - sh, sw, sh);
  font(ctx, 11.5, { weight: 700 }); ctx.fillStyle = C.encre; ctx.fillText('Sœur Mary Epie Fomum', rx, lineY + mm(5.5));
  font(ctx, 10.5); ctx.fillStyle = C.doux; ctx.fillText('Organisatrice du Bible Challenge', rx, lineY + mm(10.5));

  const sy = mm(171), r = mm(14);
  ctx.beginPath(); ctx.arc(cx, sy, r + mm(2), 0, Math.PI * 2); ctx.fillStyle = C.or; ctx.fill();
  ctx.beginPath(); ctx.arc(cx, sy, r + mm(1.4), 0, Math.PI * 2); ctx.fillStyle = C.fond; ctx.fill();
  const g = ctx.createRadialGradient(cx - r * 0.3, sy - r * 0.4, r * 0.1, cx, sy, r);
  g.addColorStop(0, '#f3c65a'); g.addColorStop(0.55, '#e2a62b'); g.addColorStop(1, '#b9821b');
  ctx.beginPath(); ctx.arc(cx, sy, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
  ctx.fillStyle = C.encre; font(ctx, 17, { family: SERIF, weight: 700 }); ctx.fillText(nf(d.chapters).replace(' ', ''), cx, sy - mm(0.5));
  font(ctx, 8.5, { weight: 800 }); spacing(ctx, `${mm(0.4)}px`); ctx.fillText('CHAPITRES', cx, sy + mm(4.5)); ctx.fillText('LUS', cx, sy + mm(8.3)); spacing(ctx, '0px');

  font(ctx, 8); ctx.fillStyle = '#8a91ab';
  ctx.fillText(`Attestation n° ${d.code}-${d.year} · biblechallenge.ibtech.click · Plateforme produite par IbtecH`, cx, mm(193));
  return cv;
}

export const fileBase = (row) => `Attestation_${nameLabel(row.name).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '')}_${row.code}`;

const toBlob = (cv, type = 'image/jpeg', q = 0.9) => new Promise((ok) => cv.toBlob(ok, type, q));

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function newPdf() {
  const { jsPDF } = await import('jspdf');
  return new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
}
const addPage = (pdf, cv, first) => {
  if (!first) pdf.addPage('a4', 'landscape');
  pdf.addImage(cv.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 297, 210, undefined, 'FAST');
};

export async function downloadImage(row, session) {
  const cv = await drawCertificate(row, session);
  download(await toBlob(cv), `${fileBase(row)}.jpg`);
}

export async function downloadPdf(row, session) {
  const cv = await drawCertificate(row, session);
  const pdf = await newPdf(); addPage(pdf, cv, true);
  pdf.save(`${fileBase(row)}.pdf`);
}

// Toutes les attestations dans un seul PDF (une page chacune)
export async function downloadAllPdf(rows, session, slug, onProgress = () => {}) {
  const pdf = await newPdf();
  for (let i = 0; i < rows.length; i++) {
    onProgress(i + 1, rows.length);
    addPage(pdf, await drawCertificate(rows[i], session), i === 0);
  }
  pdf.save(`Attestations_${slug}_${rows.length}.pdf`);
}

// Dossier .zip : une image et un PDF par personne
export async function downloadZip(rows, session, slug, onProgress = () => {}) {
  const { zipSync } = await import('fflate');
  const files = {};
  for (let i = 0; i < rows.length; i++) {
    onProgress(i + 1, rows.length);
    const cv = await drawCertificate(rows[i], session);
    const base = fileBase(rows[i]);
    files[`Images_WhatsApp/${base}.jpg`] = [new Uint8Array(await (await toBlob(cv)).arrayBuffer()), { level: 0 }];
    const pdf = await newPdf(); addPage(pdf, cv, true);
    files[`PDF/${base}.pdf`] = [new Uint8Array(pdf.output('arraybuffer')), { level: 0 }];
  }
  const zip = zipSync(files);
  download(new Blob([zip], { type: 'application/zip' }), `Attestations_${slug}_${rows.length}.zip`);
}

// Aperçu (petite image) pour l'écran
export async function previewUrl(row, session) {
  const cv = await drawCertificate(row, session);
  return cv.toDataURL('image/jpeg', 0.8);
}
