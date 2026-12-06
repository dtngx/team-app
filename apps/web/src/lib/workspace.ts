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

export { avatarColor } from './colors';
