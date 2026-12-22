import { describe, it, expect } from 'vitest';
import { computeFormation, formatLabel } from '../src/lib/formation.js';

const p = (position: 'GK' | 'DEF' | 'MID' | 'FWD', starter = true) => ({ position, starter });

describe('formacija iz pozicija igrača', () => {
  it('10+1 s 4 obrane, 3 vezna i 3 napadača daje 4-3-3', () => {
    const f = computeFormation([
      p('GK'), ...Array(4).fill(p('DEF')), ...Array(3).fill(p('MID')), ...Array(3).fill(p('FWD')),
    ], { outfieldPlayers: 10, hasGoalkeeper: true });
    expect(f.label).toBe('4-3-3');
    expect(f.format).toBe('10+1');
    expect(f.outfield).toBe(10);
    expect(f.goalkeepers).toBe(1);
    expect(f.valid).toBe(true);
    expect(f.problems).toEqual([]);
  });

  it('5+1 s 2 obrane, 1 veznim i 2 napadača daje 2-1-2', () => {
    const f = computeFormation([
      p('GK'), p('DEF'), p('DEF'), p('MID'), p('FWD'), p('FWD'),
    ], { outfieldPlayers: 5, hasGoalkeeper: true });
    expect(f.label).toBe('2-1-2');
    expect(f.format).toBe('5+1');
    expect(f.valid).toBe(true);
  });

  it('igrači izvan prve postave ne ulaze u formaciju', () => {
    const f = computeFormation([
      p('GK'), p('DEF'), p('DEF'), p('MID'), p('FWD'), p('FWD'),
      p('FWD', false), p('DEF', false), p('GK', false),
    ], { outfieldPlayers: 5, hasGoalkeeper: true });
    expect(f.label).toBe('2-1-2');
    expect(f.valid).toBe(true);
  });

  it('nepotpuna postava javlja što nedostaje', () => {
    const f = computeFormation([p('DEF'), p('DEF'), p('MID')], { outfieldPlayers: 5, hasGoalkeeper: true });
    expect(f.label).toBe('2-1-0');
    expect(f.valid).toBe(false);
    expect(f.problems).toHaveLength(2);     // fali 2 igrača u polju + nema vratara
    expect(f.problems.join(' ')).toContain('nedostaje 2');
    expect(f.problems.join(' ')).toContain('vratar');
  });

  it('previše igrača i dva vratara su greška', () => {
    const f = computeFormation([
      p('GK'), p('GK'), p('DEF'), p('DEF'), p('DEF'), p('MID'), p('FWD'), p('FWD'),
    ], { outfieldPlayers: 5, hasGoalkeeper: true });
    expect(f.label).toBe('3-1-2');
    expect(f.valid).toBe(false);
    expect(f.problems.join(' ')).toContain('viška');
    expect(f.problems.join(' ')).toContain('samo jedan');
  });

  it('format bez vratara (npr. 5+0) ne traži vratara', () => {
    const rules = { outfieldPlayers: 5, hasGoalkeeper: false };
    expect(formatLabel(rules)).toBe('5+0');
    const ok = computeFormation([p('DEF'), p('DEF'), p('MID'), p('FWD'), p('FWD')], rules);
    expect(ok.valid).toBe(true);
    const withGk = computeFormation([p('GK'), p('DEF'), p('DEF'), p('MID'), p('FWD'), p('FWD')], rules);
    expect(withGk.valid).toBe(false);
    expect(withGk.problems.join(' ')).toContain('bez vratara');
  });

  it('prazna ekipa nema formaciju', () => {
    const f = computeFormation([], { outfieldPlayers: 10, hasGoalkeeper: true });
    expect(f.label).toBe('');
    expect(f.valid).toBe(false);
  });
});
