import { describe, expect, it } from 'vitest';
import { evaluateFormula, formulaRefs, formulaText, parseFormula, renameRef } from './formula';

const run = (src: string, fields: Record<string, unknown> = {}) =>
  evaluateFormula(parseFormula(src), (n) => (fields[n] ?? null) as never);

describe('Formeln', () => {
  it('rechnet mit Dezimalkomma und Vorrang', () => {
    expect(run('1,5 + 2 * 3')).toBe(7.5);
    expect(run('=(1 + 2) * 3 ^ 2')).toBe(27);
    expect(run('-[a] + 10', { a: 4 })).toBe(6);
  });

  it('kennt WENN, UND, ODER und Vergleiche', () => {
    const f = { Status: 'Fertig', Honorar: 1000 };
    expect(run('WENN([Status] = "fertig"; [Honorar] * 0,8; 0)', f)).toBe(800);
    expect(run('WENN(UND([Honorar] > 500; ODER(FALSCH; WAHR)); "ja"; "nein")', f)).toBe('ja');
    expect(run('[Status] <> "Offen"', f)).toBe(true);
  });

  it('verbindet Texte und formatiert deutsch', () => {
    expect(run('"Summe: " & 1234,5')).toBe('Summe: 1.234,5');
    expect(formulaText(new Date(Date.UTC(2026, 11, 24)))).toBe('24.12.2026');
  });

  it('rechnet mit Daten', () => {
    const f = { Start: new Date(Date.UTC(2026, 0, 5)), Ende: new Date(Date.UTC(2026, 0, 16)) };
    expect(run('[Ende] - [Start]', f)).toBe(11);
    expect(run('NETTOARBEITSTAGE([Start]; [Ende])', f)).toBe(10);
    expect(run('KALENDERWOCHE([Start])', f)).toBe(2);
    expect(formulaText(run('[Start] + 7', f))).toBe('12.01.2026');
    expect(formulaText(run('EDATUM(DATUM(2026; 1; 31); 1)'))).toBe('03.03.2026');
  });

  it('summiert Listen (Relationen, Rollups)', () => {
    expect(run('SUMME([Stunden])', { Stunden: [2, 3.5, null] })).toBe(5.5);
    expect(run('ANZAHL([Aufgaben])', { Aufgaben: ['a', 'b'] })).toBe(2);
    expect(run('RUNDEN(MITTELWERT(1; 2; 2); 2)')).toBe(1.67);
  });

  it('meldet Fehler verständlich', () => {
    expect(() => parseFormula('WENN([a] > 1; 2')).toThrow('„)“ erwartet.');
    expect(() => parseFormula('FOO(1)')).toThrow('Unbekannte Funktion FOO.');
    expect(() => parseFormula('Honorar * 2')).toThrow('eckigen Klammern');
    expect(() => run('1 / 0')).toThrow('Teilen durch 0.');
  });

  it('findet und benennt Feldverweise um', () => {
    expect(formulaRefs('[A] + SUMME([B]; [A])')).toEqual(['A', 'B']);
    expect(renameRef('[A] + [ A ] + [AB]', 'A', 'Neu')).toBe('[Neu] + [Neu] + [AB]');
  });
});
