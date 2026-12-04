import type { MembershipDto } from '@team-app/shared';

const KEY = 'workspace';

/** Zuletzt gewählter Workspace (pro Gerät). */
export function pickWorkspace(list: MembershipDto[]): MembershipDto | undefined {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    /* ohne Speicher: erster Workspace */
  }
  return list.find((w) => w.id === saved) ?? list[0];
}

export function rememberWorkspace(id: string) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* ignorieren */
  }
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

const COLORS = ['#5b6b8c', '#8c6a5b', '#5b8c74', '#7a5b8c', '#8c5b6f', '#5b848c'];
export const avatarColor = (id: string) =>
  COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length]!;
