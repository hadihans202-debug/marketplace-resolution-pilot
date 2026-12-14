import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { createPilot } from './pilot-core.mjs';

export function openPilot(filename = ':memory:') {
  const database = new DatabaseSync(filename);
  try {
    return createPilot(database, randomUUID);
  } catch (error) {
    database.close();
    throw error;
  }
}
