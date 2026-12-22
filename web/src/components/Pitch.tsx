import type { Formation, Player } from '../api';
import { POSITION_SHORT } from '../util';

/** Kratko ime za dres: "Marko Marić" -> "M. Marić". */
const shortName = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name;
};

function Jersey({ p }: { p: Player }) {
  return (
    <div className="jersey" title={`${p.name} · ${POSITION_SHORT[p.position]}`}>
      <span className="num">{p.shirtNumber ?? '–'}</span>
      <span className="nm">{shortName(p.name)}</span>
    </div>
  );
}

/**
 * Formacija na terenu: napad je gore, vratar dolje – kao na TV prijenosu.
 * Crta se iz pozicija igrača prve postave, pa se mijenja čim kapetan premjesti igrača.
 */
export default function Pitch({ players, formation }: { players: Player[]; formation: Formation }) {
  const starters = players.filter((p) => p.starter);
  const line = (pos: Player['position']) => starters.filter((p) => p.position === pos);
  // odozgo prema dolje: napad, vezni red, obrana, vratar
  const rows: [Player['position'], Player[]][] = [
    ['FWD', line('FWD')], ['MID', line('MID')], ['DEF', line('DEF')], ['GK', line('GK')],
  ];
  return (
    <div className="pitch" aria-label={`Formacija ${formation.label || 'nije složena'}`}>
      {rows.map(([pos, ps]) => (
        <div key={pos} className={`pitch-line${ps.length ? '' : ' empty-line'}`}>
          <span className="line-tag">{POSITION_SHORT[pos]}</span>
          {ps.map((p) => <Jersey key={p.id} p={p} />)}
        </div>
      ))}
    </div>
  );
}
