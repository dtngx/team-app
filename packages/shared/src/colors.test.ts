import { describe, expect, it } from 'vitest';
import {
  accentSuggestions,
  accentVariants,
  contrast,
  luminance,
  personColor,
  personColorSuggestions,
} from './colors';

describe('Personenfarbe', () => {
  it('Vorschläge bleiben unverändert und sind lesbar', () => {
    for (const c of personColorSuggestions) {
      expect(personColor(c)).toBe(c);
      expect(contrast(c, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('zu helle und zu dunkle Farben werden angepasst', () => {
    for (const c of ['#ffff00', '#ffffff', '#000000', '#00ffcc', '#0a0a40', '#ff8fd0']) {
      const p = personColor(c);
      expect(contrast(p, '#ffffff')).toBeGreaterThanOrEqual(4.5);
      expect(luminance(p)).toBeGreaterThanOrEqual(0.079);
    }
  });
  it('Farbton bleibt erhalten', () => {
    const p = personColor('#ffd400'); // Gelb → dunkles Senf/Oliv, nicht Grau
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(p.slice(i, i + 2), 16));
    expect(r!).toBeGreaterThan(b! + 30);
    expect(g!).toBeGreaterThan(b! + 30);
  });
});

describe('Leitfarbe', () => {
  it('hell und dunkel mindestens 4,5 : 1 gegen die Fläche', () => {
    for (const c of [...accentSuggestions, '#ffff00', '#000000', '#ffffff', '#00ffff', '#1a0dab']) {
      const { light, dark } = accentVariants(c);
      expect(contrast(light, '#fcfcfc')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light, '#ffffff')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark, '#121212')).toBeGreaterThanOrEqual(4.5);
    }
  });
});
