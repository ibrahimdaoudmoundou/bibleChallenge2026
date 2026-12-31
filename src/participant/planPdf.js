// Plan de lecture personnel (PDF généré sur le téléphone) : il suit le point de départ choisi par le participant,
// le calendrier de la session (date de début, nombre de jours, jours de rattrapage) et ce qu'il a déjà lu.
// Même règle que l'application : la k-ième portion est attendue le jour où « jours écoulés − rattrapages ≥ k ».
import { readingSegments } from '../ui/spread.js';

export const NAVY = [31, 47, 107], NAVYD = [14, 22, 56], GOLD = [201, 161, 74], GOLDL = [226, 200, 140];
const INK = [20, 31, 74], MUTED = [74, 85, 120], RULE = [220, 214, 200], ALT = [239, 235, 226], PAPER = [245, 243, 238];
export const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
export const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const MOIS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

export const dayDate = (startISO, d) => { const [y, m, dd] = String(startISO).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, dd + d - 1); };
export const fmtShort = (dt) => `${JOURS[dt.getDay()]} ${dt.getDate()} ${MOIS[dt.getMonth()]}`;
export const fmtLong = (dt) => `${dt.getDate()} ${MOIS_LONG[dt.getMonth()]} ${dt.getFullYear()}`;

/** Jour (1..total) où le segment d'indice k est attendu, ou null s'il n'y a pas assez de jours. */
function dueDay(total, catchups, n, k) {
  for (let d = 1; d <= total; d++) {
    const att = Math.min(n, d - catchups.filter((x) => x <= d).length);
    if (att >= k + 1) return d;
  }
  return null;
}

/** Calendrier jour par jour du participant. Exporté pour être vérifié sans générer de PDF. */
export function buildSchedule(info, p) {
  const byN = Object.fromEntries((info.portions || []).map((x) => [x.n, x]));
  const order = p.ordre && p.ordre.length ? p.ordre : (info.portions || []).map((x) => x.n);
  const segs = readingSegments({ order, byN, lect: p.lect || {}, depart: p.depart });
  const total = info.total_days || 1, catchups = info.catchup_days || [], n = order.length;
  const days = Array.from({ length: total }, (_, i) => ({ d: i + 1, date: dayDate(info.start_date, i + 1), catchup: catchups.includes(i + 1), segs: [] }));
  segs.forEach((s, i) => {
    // le reste d'une portion coupée (départ au milieu) se lit avec la dernière portion du parcours
    const k = s.part === 'tail' ? n - 1 : i;
    const d = dueDay(total, catchups, n, k) || total;
    days[d - 1].segs.push(s);
  });
  const all = segs.reduce((a, s) => a + s.cap, 0) || 1;
  let cum = 0;
  for (const day of days) { cum += day.segs.reduce((a, s) => a + s.cap, 0); day.cum = cum; day.pct = cum / all; }
  return { days, totalChapters: all, readingDays: days.filter((x) => x.segs.length).length };
}

export async function loadFonts(doc) {
  const files = [['caslon-display-400.ttf', 'CaslonD', 'normal'], ['rethink-sans-400.ttf', 'Rethink', 'normal'], ['rethink-sans-600.ttf', 'Rethink', 'bold'], ['rethink-sans-700.ttf', 'RethinkX', 'normal']];
  try {
    for (const [f, name, style] of files) {
      const buf = await (await fetch(`/fonts/${f}`)).arrayBuffer();
      let bin = ''; const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      doc.addFileToVFS(f, btoa(bin)); doc.addFont(f, name, style);
    }
    return { serif: 'CaslonD', sans: 'Rethink', bold: 'RethinkX' };
  } catch {
    return { serif: 'times', sans: 'helvetica', bold: 'helvetica' };   // sans connexion : polices de base
  }
}
export async function loadLogo() {
  try {
    const blob = await (await fetch('/brand/logo-horizontal-sombre.png')).blob();
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(blob); });
  } catch { return null; }
}

/** Génère et télécharge le plan personnel. */
export async function downloadPlan(info, p) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const F = await loadFonts(doc); const logo = await loadLogo();
  const W = 210, H = 297, M = 16;
  const { days, totalChapters, readingDays } = buildSchedule(info, p);
  const dep = p.depart || null;
  const catchups = (info.catchup_days || []).filter((d) => d <= (info.total_days || 0));
  const avg = Math.round(totalChapters / Math.max(1, readingDays));
  const start = dayDate(info.start_date, 1), end = dayDate(info.start_date, info.total_days || 1);
  const sizes = days.filter((x) => x.segs.length).map((x) => x.segs.reduce((a, s) => a + s.cap, 0));
  const fill = (c) => doc.setFillColor(...c), txt = (c) => doc.setTextColor(...c), draw = (c) => doc.setDrawColor(...c);

  const header = (first) => {
    fill(PAPER); doc.rect(0, 0, W, H, 'F');
    const hh = first ? 50 : 24;
    fill(NAVYD); doc.rect(0, 0, W, hh, 'F');
    for (let i = 0; i < 5; i++) { fill(i % 2 ? GOLDL : GOLD); doc.rect(0, hh + i * 0.55, W, 0.55, 'F'); }
    if (logo) doc.addImage(logo, 'PNG', M, first ? 12 : 6, first ? 56 : 44, first ? 12.6 : 9.9);
    txt([255, 255, 255]); doc.setFont(F.serif, 'normal'); doc.setFontSize(first ? 26 : 17);
    doc.text(first ? 'Mon plan de lecture' : 'Mon plan de lecture (suite)', W - M, first ? 20 : 12, { align: 'right' });
    doc.setFont(F.sans, 'normal'); doc.setFontSize(first ? 10.5 : 9); txt(GOLDL);
    doc.text(String(p.name || ''), W - M, first ? 28 : 18, { align: 'right' });
    if (first) {
      txt([201, 209, 234]); doc.setFontSize(9.5);
      doc.text(`${info.name || ''}`, W - M, 34.5, { align: 'right' });
      doc.text(`Du ${fmtLong(start)} au ${fmtLong(end)}`, W - M, 40, { align: 'right' });
    }
    return hh + 6;
  };
  const footer = (page, pages) => {
    draw(RULE); doc.setLineWidth(0.3); doc.line(M, H - 14, W - M, H - 14);
    txt(MUTED); doc.setFont(F.sans, 'normal'); doc.setFontSize(8);
    const now = new Date();
    doc.text(`${window.location.host} · plan établi le ${now.getDate()} ${MOIS_LONG[now.getMonth()]} ${now.getFullYear()} selon ton point de départ et ta lecture`, M, H - 9.5);
    doc.text(`${page} / ${pages}`, W - M, H - 9.5, { align: 'right' });
  };

  const C = { day: M, date: M + 13, read: M + 39, ch: W - M - 52, gauge: W - M - 46, pct: W - M - 9, ok: W - M - 4 };
  const RH = 6.25;
  const tableHead = (y) => {
    doc.setFont(F.sans, 'bold'); doc.setFontSize(7.5); txt(MUTED);
    doc.text('JOUR', C.day, y); doc.text('DATE', C.date, y); doc.text('À LIRE', C.read, y); doc.text('CHAP.', C.ch, y, { align: 'right' });
    doc.text('TRANCHE LUE', C.gauge, y); doc.text('LU', C.ok + 3.4, y, { align: 'right' });
    draw(NAVY); doc.setLineWidth(0.35); doc.line(M, y + 2, W - M, y + 2);
    return y + 2;
  };
  const row = (day, y, alt) => {
    const yt = y, mid = yt + RH / 2 + 1.2;
    const rest = !day.segs.length;
    if (rest) { fill(NAVY); doc.rect(M, yt, W - 2 * M, RH, 'F'); } else if (alt) { fill(ALT); doc.rect(M, yt, W - 2 * M, RH, 'F'); }
    doc.setFont(F.serif, 'normal'); doc.setFontSize(12.5); txt(rest ? GOLDL : NAVY); doc.text(String(day.d), C.day + 1, mid + 0.4);
    doc.setFont(F.sans, 'normal'); doc.setFontSize(8.4); txt(rest ? [201, 209, 234] : MUTED); doc.text(fmtShort(day.date), C.date, mid);
    if (rest) {
      doc.setFont(F.bold, 'normal'); doc.setFontSize(9); txt([255, 255, 255]);
      doc.text(day.catchup ? 'Jour de rattrapage' : 'Jour libre', C.read, mid);
      doc.setFont(F.sans, 'normal'); doc.setFontSize(8.2); txt(GOLDL);
      doc.text('termine les portions en retard, ou avance', C.read + 32, mid);
    } else {
      const label = day.segs.map((s) => s.label).join(' ; ');
      let fs = 9.1; doc.setFont(F.sans, 'bold');
      do { doc.setFontSize(fs); fs -= 0.2; } while (doc.getTextWidth(label) > C.ch - C.read - 10 && fs > 5.8);
      txt(INK); doc.text(label, C.read, mid);
      const ch = day.segs.reduce((a, s) => a + s.cap, 0);
      doc.setFont(F.bold, 'normal'); doc.setFontSize(9); doc.text(String(ch), C.ch, mid, { align: 'right' });
    }
    const gw = 26, gy = yt + RH / 2 - 1;
    fill(rest ? [42, 59, 128] : RULE); doc.rect(C.gauge, gy, gw, 2, 'F');
    fill(GOLD); doc.rect(C.gauge, gy, gw * Math.min(1, day.pct), 2, 'F');
    doc.setFont(F.sans, 'normal'); doc.setFontSize(7); txt(rest ? [201, 209, 234] : MUTED);
    doc.text(`${Math.round(100 * day.pct)} %`, C.pct, mid, { align: 'right' });
    // case « lu » : déjà cochée si toute la lecture prévue ce jour-là est faite
    const done = day.segs.length && day.segs.every((s) => s.lu >= s.cap);
    draw(rest ? GOLDL : NAVY); doc.setLineWidth(0.25); doc.rect(C.ok, gy - 0.7, 3.4, 3.4);
    if (done) { draw(GOLD); doc.setLineWidth(0.6); doc.line(C.ok + 0.6, gy + 1, C.ok + 1.4, gy + 2); doc.line(C.ok + 1.4, gy + 2, C.ok + 3, gy - 0.1); }
    return yt + RH;
  };

  // ---- pagination
  const pages = [];
  let y = header(true);
  doc.setFont(F.sans, 'normal'); doc.setFontSize(9.5); txt(INK);
  const lines = [];
  if (dep && dep.label) lines.push(`Ta lecture commence à ${dep.label}.${dep.offset > 0 && dep.tail_label ? ` La fin de cette portion (${dep.tail_label}) est prévue le dernier jour de lecture.` : ''}`);
  lines.push(`${readingDays} jours de lecture, environ ${avg} chapitres par jour${sizes.length ? ` (de ${Math.min(...sizes)} à ${Math.max(...sizes)})` : ''}${catchups.length ? `, et ${catchups.length} jour${catchups.length > 1 ? 's' : ''} de rattrapage (jour${catchups.length > 1 ? 's' : ''} ${catchups.join(', ').replace(/, (\d+)$/, ' et $1')})` : ''}.`);
  lines.push('Chaque soir, envoie ton compte rendu sur la plateforme : les cases se cochent sur ton plan quand tu le télécharges à nouveau.');
  for (const l of lines) for (const part of doc.splitTextToSize(l, W - 2 * M)) { doc.text(part, M, y); y += 4.6; }
  y = tableHead(y + 3);
  let page = 1, alt = false;
  for (const day of days) {
    if (y + RH > H - 18) { pages.push(page); doc.addPage(); page++; y = tableHead(header(false) + 2); alt = false; }
    y = row(day, y, alt); alt = !alt;
  }
  const total = page;
  for (let i = 1; i <= total; i++) { doc.setPage(i); footer(i, total); }
  const safe = String(p.name || 'participant').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  doc.save(`Plan_de_lecture_${safe || 'participant'}.pdf`);
}
