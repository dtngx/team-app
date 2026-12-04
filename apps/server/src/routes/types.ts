import type { FastifyRequest } from 'fastify';
import { HttpError, type CurrentUser } from '../lib/access.js';

export type Guard = (request: FastifyRequest) => Promise<void>;

/** Angemeldete Person der Anfrage (vom Guard gesetzt). */
export function current(request: FastifyRequest): CurrentUser {
  if (!request.currentUser) throw new HttpError(401, 'unauthenticated', 'Bitte anmelden.');
  return request.currentUser;
}
