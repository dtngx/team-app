import { randomBytes } from 'node:crypto';

export const newId = () => crypto.randomUUID();

/** Nicht erratbarer Token für Links (256 Bit). */
export const newToken = () => randomBytes(32).toString('base64url');
