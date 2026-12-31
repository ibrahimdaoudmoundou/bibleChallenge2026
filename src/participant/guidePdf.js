// Guide du participant personnel (PDF généré sur le téléphone) : il reprend SA session (dates, rythme, jours de
// rattrapage, date limite des comptes rendus), SON point de départ, SON identifiant et ses premières lectures.
import { buildSchedule, loadFonts, loadLogo, dayDate, fmtLong, MOIS_LONG, NAVY, NAVYD, GOLD, GOLDL } from './planPdf.js';

const INK = [20, 31, 74], MUTED = [74, 85, 120], RULE = [220, 214, 200], PAPER = [245, 243, 238], SOFT = [234, 238, 247];
const JOURS_LONG = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const fmtDay = (dt) => `${JOURS_LONG[dt.getDay()]} ${dt.getDate()} ${MOIS_LONG[dt.getMonth()]}`;
const fmtDayYear = (dt) => `${fmtDay(dt)} ${dt.getFullYear()}`;
const isoDate = (iso) => { if (!iso) return null; const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const list = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} et ${a[a.length - 1]}`);

export async function downloadGuide(info, p) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const F = await loadFonts(doc); const logo = await loadLogo();
  const W = 210, H = 297, M = 18, TW = W - 2 * M;
  const fill = (c) => doc.setFillColor(...c), txt = (c) => doc.setTextColor(...c), draw = (c) => doc.setDrawColor(...c);

  // ---------------------------------------------------------------- les faits de SA session
  const { days, totalChapters, readingDays } = buildSchedule(info, p);
  const total = info.total_days || days.length;
  const start = dayDate(info.start_date, 1), end = dayDate(info.start_date, total);
  const catchups = (info.catchup_days || []).filter((d) => d <= total);
  const catchDates = catchups.map((d) => `${fmtDay(dayDate(info.start_date, d))} (jour ${d})`);
  const sizes = days.filter((x) => x.segs.length).map((x) => x.segs.reduce((a, s) => a + s.cap, 0));
  const avg = Math.round(totalChapters / Math.max(1, readingDays));
  const hours = avg <= 15 ? 'environ 1 h 30' : avg <= 25 ? 'environ 1 h 30 à 2 h' : 'environ 2 h à 2 h 30';
  const writeUntil = isoDate(info.session?.write_until);
  const dep = p.depart || null;
  const first = days.filter((x) => x.segs.length).slice(0, 3);
  const org = String(info.signature || '').replace(/^Challenge organisé par\s*/i, '') || 'l’organisatrice';
  const host = window.location.host;
  const sessionUrl = `${host}/${info.slug || ''}`.replace(/\/$/, '');

  // ---------------------------------------------------------------- mise en page
  let y = 0, page = 1;
  const header = (firstPage) => {
    fill(PAPER); doc.rect(0, 0, W, H, 'F');
    const hh = firstPage ? 54 : 22;
    fill(NAVYD); doc.rect(0, 0, W, hh, 'F');
    for (let i = 0; i < 5; i++) { fill(i % 2 ? GOLDL : GOLD); doc.rect(0, hh + i * 0.55, W, 0.55, 'F'); }
    if (logo) doc.addImage(logo, 'PNG', M, firstPage ? 11 : 6, firstPage ? 56 : 40, firstPage ? 12.6 : 9);
    txt([255, 255, 255]); doc.setFont(F.serif, 'normal'); doc.setFontSize(firstPage ? 26 : 15);
    doc.text(firstPage ? 'Mon guide du participant' : 'Mon guide (suite)', W - M, firstPage ? 20 : 12.5, { align: 'right' });
    if (firstPage) {
      doc.setFont(F.sans, 'normal'); doc.setFontSize(10.5); txt(GOLDL); doc.text(String(p.name || ''), W - M, 28, { align: 'right' });
      txt([201, 209, 234]); doc.setFontSize(9.5);
      doc.text(String(info.name || ''), W - M, 35, { align: 'right' });
      doc.text(`Du ${fmtDayYear(start)} au ${fmtDayYear(end)}`, W - M, 41, { align: 'right' });
      if (p.code) doc.text(`Mon identifiant : ${p.code}`, W - M, 47, { align: 'right' });
    }
    y = hh + 10;
  };
  const footer = (n, all) => {
    draw(RULE); doc.setLineWidth(0.3); doc.line(M, H - 14, W - M, H - 14);
    txt(MUTED); doc.setFont(F.sans, 'normal'); doc.setFontSize(8);
    doc.text(`${sessionUrl} · ${info.signature || ''}`, M, H - 9.5);
    doc.text(`${n} / ${all}`, W - M, H - 9.5, { align: 'right' });
  };
  const ensure = (h) => { if (y + h > H - 20) { doc.addPage(); page++; header(false); } };
  const heading = (t) => {
    ensure(16); y += 2;
    doc.setFont(F.serif, 'normal'); doc.setFontSize(16); txt(NAVY); doc.text(t, M, y);
    fill(GOLD); doc.rect(M, y + 2, 18, 0.8, 'F'); y += 9;
  };
  const para = (t, opt = {}) => {
    doc.setFont(opt.bold ? F.bold : F.sans, opt.bold ? 'normal' : 'normal'); doc.setFontSize(opt.size || 10); txt(opt.color || INK);
    const lines = doc.splitTextToSize(t, opt.width || TW);
    ensure(lines.length * 4.9 + 1);
    doc.text(lines, opt.x || M, y); y += lines.length * 4.9 + (opt.after ?? 2.5);
  };
  const bullets = (items, numbered = false) => {
    items.forEach((t, i) => {
      doc.setFont(F.sans, 'normal'); doc.setFontSize(10);
      const lines = doc.splitTextToSize(t, TW - 9); ensure(lines.length * 4.9 + 1.5);
      if (numbered) { doc.setFont(F.serif, 'normal'); doc.setFontSize(13); txt(GOLD); doc.text(String(i + 1), M + 1, y + 0.6); }
      else { fill(GOLD); doc.rect(M + 1.2, y - 2.2, 1.6, 1.6, 'F'); }
      doc.setFont(F.sans, 'normal'); doc.setFontSize(10); txt(INK); doc.text(lines, M + 8, y); y += lines.length * 4.9 + 1.8;
    });
    y += 1;
  };
  const box = (title, lines) => {
    doc.setFont(F.sans, 'normal'); doc.setFontSize(9.8);
    const wrapped = lines.map((l) => doc.splitTextToSize(l, TW - 12));
    const h = 10 + wrapped.reduce((a, w) => a + w.length * 4.7 + 1.2, 0);
    ensure(h + 4);
    fill(SOFT); doc.rect(M, y - 4, TW, h, 'F'); fill(GOLD); doc.rect(M, y - 4, 1.2, h, 'F');
    doc.setFont(F.bold, 'normal'); doc.setFontSize(10.5); txt(NAVY); doc.text(title, M + 6, y + 1.5);
    let yy = y + 7.5; doc.setFont(F.sans, 'normal'); doc.setFontSize(9.8); txt(INK);
    wrapped.forEach((w) => { doc.text(w, M + 6, yy); yy += w.length * 4.7 + 1.2; });
    y += h + 3;
  };

  // ---------------------------------------------------------------- contenu
  header(true);
  heading('1. Ma session');
  para(`Du ${fmtDayYear(start)} au ${fmtDayYear(end)}, nous lisons ensemble toute la Bible : ${totalChapters.toLocaleString('fr-FR')} chapitres en ${total} jours. Chacun lit chez soi, à son heure, et rend compte chaque soir sur la plateforme.`);
  bullets([
    `${readingDays} jours de lecture, environ ${avg} chapitres par jour${sizes.length ? ` (de ${Math.min(...sizes)} à ${Math.max(...sizes)})` : ''}, soit ${hours} de lecture.`,
    catchups.length ? `${catchups.length} jour${catchups.length > 1 ? 's' : ''} de rattrapage, sans nouvelle lecture : ${list(catchDates)}.` : 'Pas de jour de rattrapage prévu dans cette session.',
    writeUntil ? `Tu peux encore envoyer tes comptes rendus en retard jusqu’au ${fmtDayYear(writeUntil)}.` : 'Tu peux envoyer tes comptes rendus en retard après la fin de la session.',
  ]);

  heading('2. Mon point de départ');
  if (dep && dep.label) {
    para(`Ma lecture commence à ${dep.label}, puis suit l’ordre de la Bible jusqu’au bout, avant de revenir au début pour finir la boucle.${dep.offset > 0 && dep.tail_label ? ` Comme je commence au milieu d’une portion, la fin de cette portion (${dep.tail_label}) est prévue le dernier jour de lecture.` : ''}`);
  }
  if (first.length) {
    box('Mes premières lectures', first.map((d) => `Jour ${d.d}, ${fmtDay(d.date)} : ${d.segs.map((s) => s.label).join(' ; ')} (${d.segs.reduce((a, s) => a + s.cap, 0)} chapitres)`));
  }
  para('Mon plan complet, jour par jour, se télécharge dans l’application : « Mon parcours », puis « Mon plan de lecture (PDF) ». Pour changer de point de départ, je m’adresse à un administrateur.', { color: MUTED, size: 9.5 });

  heading('3. Chaque jour');
  bullets([
    `J’ouvre l’application (${sessionUrl}) : la lecture du jour s’affiche en haut de mon espace.`,
    'Je lis ma portion dans ma Bible (ou en audio).',
    'Je touche « Envoyer mon rapport » et j’indique le nombre de chapitres lus : l’application les range toute seule dans mes portions, dans l’ordre.',
    'Si je veux, j’ajoute le verset qui m’a marqué, ce que j’ai appris et une question.',
    'Je touche « Envoyer mon rapport » : ma progression se met à jour tout de suite.',
  ], true);
  box('Bon à savoir', [
    'Je n’ai lu qu’une partie ? J’envoie quand même le nombre de chapitres lus : je reprendrai au chapitre suivant.',
    'Pas de connexion ? Le rapport est gardé sur le téléphone et part tout seul dès le retour d’Internet.',
    'Un oubli ? Je peux rendre compte d’un jour passé en choisissant ce jour dans le rapport.',
  ]);

  heading('4. Si je prends du retard');
  bullets([
    catchups.length ? `J’utilise les jours de rattrapage : ${list(catchups.map((d) => fmtDay(dayDate(info.start_date, d))))}.` : 'J’avance un peu plus certains jours pour rattraper.',
    'Mon espace « Aujourd’hui » indique si je suis à jour ou en retard, et ce qu’il me reste à lire.',
    'Un message d’encouragement peut m’être envoyé par l’administration : c’est un soutien, pas un reproche.',
  ]);

  heading('5. Mon compte');
  bullets([
    `Mon identifiant : ${p.code || '—'}${p.phone ? `, mon numéro : +${p.phone}` : ''}.`,
    'Changé de téléphone ou déconnecté ? « J’ai déjà un compte », puis mon numéro (et mon code secret si j’en ai choisi un).',
    'Code secret oublié : l’administration peut l’effacer, puis je me reconnecte avec mon numéro seul.',
    'Pour installer l’application : bouton « Installer » dans l’application. Sinon, sur Android, menu du navigateur (les trois points) puis « Installer l’application » ; sur iPhone, dans Safari, Partager puis « Sur l’écran d’accueil ».',
  ]);

  heading('6. Le groupe WhatsApp');
  bullets([
    'Le groupe sert aux orientations et aux encouragements : je lis les messages épinglés.',
    'Mes comptes rendus se font uniquement sur la plateforme, jamais dans le groupe : sinon ils ne sont pas comptés.',
    'Je reste sur le sujet du challenge, avec bienveillance, sans messages en chaîne.',
  ]);

  heading('7. À la fin');
  para(`Quand j’ai lu les ${totalChapters.toLocaleString('fr-FR')} chapitres, mon attestation de lecture complète est établie à mon nom${writeUntil ? `, même si je termine pendant le temps de rattrapage (jusqu’au ${fmtDayYear(writeUntil)})` : ''}.`);
  para(`Questions : écris à un administrateur du groupe ou à ${org}.`, { color: MUTED, size: 9.5 });

  const pages = page;
  for (let i = 1; i <= pages; i++) { doc.setPage(i); footer(i, pages); }
  const safe = String(p.name || 'participant').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  doc.save(`Guide_du_participant_${safe || 'participant'}.pdf`);
}
