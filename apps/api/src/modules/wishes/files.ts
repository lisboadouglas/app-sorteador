import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { rm, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

const memoryUploadsDirs = new WeakMap<object, string>();

/** Root dir for uploaded photos. dataDir ':memory:' (tests) uses a private temp dir per app. */
export function uploadsDir(app: FastifyInstance): string {
  if (app.config.dataDir !== ':memory:') return path.resolve(app.config.dataDir, 'uploads');
  let dir = memoryUploadsDirs.get(app.config);
  if (!dir) {
    dir = mkdtempSync(path.join(os.tmpdir(), `amigo-${randomBytes(4).toString('hex')}-`));
    memoryUploadsDirs.set(app.config, dir);
  }
  return dir;
}

/** Resolves a stored relative path, refusing anything that escapes the uploads dir. */
export function resolvePhotoPath(app: FastifyInstance, relPath: string): string | null {
  const root = uploadsDir(app);
  const full = path.resolve(root, relPath);
  return full.startsWith(root + path.sep) ? full : null;
}

export function newPhotoRelPath(app: FastifyInstance, eventId: number, wishId: number): string {
  const rel = path.join(String(eventId), `${wishId}-${randomBytes(12).toString('hex')}.webp`);
  mkdirSync(path.dirname(path.join(uploadsDir(app), rel)), { recursive: true });
  return rel;
}

export async function deletePhotoFile(app: FastifyInstance, relPath: string | null | undefined): Promise<void> {
  if (!relPath) return;
  const full = resolvePhotoPath(app, relPath);
  if (!full) return;
  await unlink(full).catch(() => undefined);
}

/** Removes the whole uploads folder of an event (call before/after deleting the event row). */
export async function deleteEventFiles(app: FastifyInstance, eventId: number): Promise<void> {
  if (!Number.isInteger(eventId)) return;
  await rm(path.join(uploadsDir(app), String(eventId)), { recursive: true, force: true });
}

/** Removes the photo files of every wish of a participant (call before deleting the participant row). */
export async function deleteParticipantFiles(app: FastifyInstance, participantId: number): Promise<void> {
  const rows = app.db
    .prepare('SELECT photo_path FROM wishes WHERE participant_id = ? AND photo_path IS NOT NULL')
    .all(participantId) as { photo_path: string }[];
  await Promise.all(rows.map((r) => deletePhotoFile(app, r.photo_path)));
}
