import { z } from 'zod';

/* Begriffe, die Server und Web-Oberfläche teilen. */

export const workspaceKinds = ['partei', 'gemeinsam'] as const;
export type WorkspaceKind = (typeof workspaceKinds)[number];

export const workspaceRoles = ['admin', 'member'] as const;
export type WorkspaceRole = (typeof workspaceRoles)[number];

export const instanceRoles = ['admin', 'user'] as const;
export type InstanceRole = (typeof instanceRoles)[number];

export const roleLabel: Record<WorkspaceRole, string> = { admin: 'Admin', member: 'Mitglied' };
export const kindLabel: Record<WorkspaceKind, string> = {
  partei: 'Partei',
  gemeinsam: 'Gemeinsam',
};

/* Eingaben der API */

const name = z.string().trim().min(1, 'Bitte einen Namen eingeben.').max(80);

export const createWorkspaceInput = z.object({ name, kind: z.enum(workspaceKinds) });
export const updateWorkspaceInput = z.object({ name });
export const inviteInput = z.object({
  email: z.email('Bitte eine gültige E-Mail-Adresse eingeben.'),
  role: z.enum(workspaceRoles),
});
export const updateMemberInput = z.object({ role: z.enum(workspaceRoles) });
export const registerInput = z.object({
  name,
  password: z.string().min(10, 'Mindestens 10 Zeichen.').max(128),
});
export const updateUserInput = z.object({
  instanceRole: z.enum(instanceRoles).optional(),
  disabled: z.boolean().optional(),
});

/* Antworten der API */

export type WorkspaceDto = { id: string; name: string; kind: WorkspaceKind };
export type MembershipDto = WorkspaceDto & { role: WorkspaceRole };
export type MeDto = {
  user: { id: string; name: string; email: string; image: string | null };
  instanceRole: InstanceRole;
  /** Lokales Konto ohne 2FA: muss erst eingerichtet werden. */
  needsTwoFactorSetup: boolean;
  hasPassword: boolean;
  twoFactorEnabled: boolean;
  workspaces: MembershipDto[];
};
export type MemberDto = {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  since: string;
};
export type PendingInvitationDto = {
  id: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
};
export type InviteResultDto = { kind: 'member' } | { kind: 'invitation'; link: string };
export type InvitationInfoDto = { email: string; workspaces: string[]; expiresAt: string };
export type UserAdminDto = {
  id: string;
  name: string;
  email: string;
  instanceRole: InstanceRole;
  disabled: boolean;
  twoFactorEnabled: boolean;
  workspaces: string[];
};
export type AuditDto = {
  id: string;
  at: string;
  actor: string | null;
  action: string;
  workspace: string | null;
  details: Record<string, unknown> | null;
};
export type ConfigDto = { microsoft: boolean };
