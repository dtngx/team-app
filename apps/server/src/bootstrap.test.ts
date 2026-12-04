import { describe, expect, it } from 'vitest';
import { parseSeedWorkspaces } from './bootstrap.js';

describe('parseSeedWorkspaces', () => {
  it('liest Name, Art und Admin-Kennzeichen', () => {
    expect(parseSeedWorkspaces('KEKS ARCHITEKTEN:partei:admin; Büro E2:gemeinsam')).toEqual([
      { name: 'KEKS ARCHITEKTEN', kind: 'partei', admin: true },
      { name: 'Büro E2', kind: 'gemeinsam', admin: false },
    ]);
  });

  it('ist bei leerem Wert leer', () => {
    expect(parseSeedWorkspaces('')).toEqual([]);
  });

  it('lehnt unbekannte Arten ab', () => {
    expect(() => parseSeedWorkspaces('X:firma')).toThrow(/unbekannt/);
  });
});
