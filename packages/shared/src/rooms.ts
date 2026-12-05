import { z } from 'zod';

/* Räume und Geräte buchen. */

export const resourceKinds = ['raum', 'geraet'] as const;
export type ResourceKind = (typeof resourceKinds)[number];

export const resourceInput = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(resourceKinds),
  location: z.string().max(120).optional(),
});
export const resourcePatch = resourceInput.partial().extend({
  active: z.boolean().optional(),
  position: z.number().finite().optional(),
});

export const bookingInput = z
  .object({
    start: z.string().datetime({ offset: true }),
    end: z.string().datetime({ offset: true }),
    purpose: z.string().max(200).optional(),
    /** Büro, für das gebucht wird (eigene Mitgliedschaft). */
    partyId: z.string().max(64).nullable().optional(),
  })
  .refine((b) => new Date(b.end) > new Date(b.start), {
    message: 'Das Ende muss nach dem Beginn liegen.',
    path: ['end'],
  });
export type BookingInput = z.infer<typeof bookingInput>;

export type ResourceDto = {
  id: string;
  workspaceId: string;
  workspaceName: string;
  name: string;
  kind: ResourceKind;
  location: string;
  active: boolean;
  position: number;
  /** Admin des Workspaces der Ressource. */
  canManage: boolean;
};

export type BookingDto = {
  id: string;
  resourceId: string;
  start: string;
  end: string;
  purpose: string;
  user: { id: string; name: string };
  party: { id: string; name: string } | null;
  canEdit: boolean;
};
