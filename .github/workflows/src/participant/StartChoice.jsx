// Choix du point de départ de la lecture (inscription, ou pour rejoindre une nouvelle session)
import { Field } from '../ui/kit.jsx';

const CHOICES = [
  ['at', 'Au début de l\'Ancien Testament', 'Genèse'],
  ['nt', 'Au début du Nouveau Testament', 'Matthieu'],
  ['ici', 'Là où j\'en suis dans ma lecture', 'Je précise mon livre et mon chapitre'],
];

export default function StartChoice({ books = [], f, set }) {
  return (
    <>
      <fieldset className="choices">
        <legend>Par où voulez-vous commencer ?</legend>
        {CHOICES.map(([v, t, s]) => (
          <label key={v} className={`choice ${f.dep === v ? 'on' : ''}`}>
            <input type="radio" name="dep" value={v} checked={f.dep === v} onChange={set('dep')} />
            <span className="choice-text"><b>{t}</b><small>{s}</small></span>
            <span className="choice-dot" />
          </label>
        ))}
      </fieldset>
      {f.dep === 'ici' ? (
        <div className="two">
          <Field label="Livre actuel"><select value={f.livre} onChange={set('livre')}>{books.map((b) => <option key={b}>{b}</option>)}</select></Field>
          <Field label="Chapitre"><input type="number" inputMode="numeric" min="1" max="150" value={f.chap} onChange={set('chap')} /></Field>
        </div>
      ) : null}
      {f.dep === 'ici' ? <p className="small muted">Votre lecture commencera exactement à ce chapitre. Le début de la portion que vous sautez sera prévu à la fin de votre parcours : rien n'est perdu.</p> : null}
    </>
  );
}

export const startArgs = (f) => ({ p_start: f.dep, p_book: f.dep === 'ici' ? f.livre : null, p_chap: Number(f.chap) || 1 });
