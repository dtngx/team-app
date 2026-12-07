import { describe, expect, it } from 'vitest';
import {
  addWeeks,
  currentWeek,
  formatWeek,
  formatWeekRange,
  isWeek,
  weekOf,
  weekOfTime,
  weeksBetween,
  weekStart,
} from './weeks';

describe('Kalenderwochen', () => {
  it('rechnet ISO-Wochen', () => {
    expect(weekOf('2026-12-07')).toBe('2026-W50');
    expect(weekOf('2026-12-06')).toBe('2026-W49');
    expect(weekOf('2027-01-01')).toBe('2026-W53');
    expect(weekOf('2027-01-04')).toBe('2027-W01');
    expect(weekOf('2024-12-30')).toBe('2025-W01');
  });
  it('Montag, Abstand und Verschieben', () => {
    expect(weekStart('2026-W50')).toBe('2026-12-07');
    expect(weekStart('2025-W01')).toBe('2024-12-30');
    expect(addWeeks('2026-W53', 1)).toBe('2027-W01');
    expect(addWeeks('2027-W01', -1)).toBe('2026-W53');
    expect(weeksBetween('2026-W48', '2027-W02')).toBe(7);
  });
  it('prüft Werte', () => {
    expect(isWeek('2026-W53')).toBe(true);
    expect(isWeek('2025-W53')).toBe(false);
    expect(isWeek('2026-W00')).toBe(false);
    expect(isWeek('KW 50')).toBe(false);
  });
  it('Berliner Zeit', () => {
    // Sonntag 23:30 UTC = Montag 00:30 in Berlin
    expect(currentWeek(new Date('2026-12-06T23:30:00Z'))).toBe('2026-W50');
    expect(weekOfTime('2026-12-06T23:30:00.000Z')).toBe('2026-W50');
    expect(weekOfTime('2026-12-06T23:30')).toBe('2026-W49');
  });
  it('Anzeige', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    expect(formatWeek('2026-W50', now)).toBe('KW 50');
    expect(formatWeek('2027-W02', now)).toBe('KW 2 / 2027');
    expect(formatWeekRange('2026-W50')).toBe('07.12.–13.12.2026');
    expect(formatWeekRange('2026-W53')).toBe('28.12.2026–03.01.2027');
  });
});
