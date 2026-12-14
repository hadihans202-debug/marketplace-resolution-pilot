import { wrapDatabase } from './sqlite.mjs';
import { createPilot } from './engine/pilot-core.mjs';
import { demoFixture } from './engine/fixtures.mjs';
import { evaluatePilot, projectImpact } from './engine/evaluation.mjs';

let Sqlite;
let pilot;
const evaluation = evaluatePilot();

async function freshPilot() {
  Sqlite ??= globalThis.initSqlJs({
    locateFile: name => new URL('./vendor/' + name, import.meta.url).href,
  }).catch(error => {
    Sqlite = undefined;
    throw error;
  });
  const { Database } = await Sqlite;
  const database = wrapDatabase(new Database());
  try {
    const instance = createPilot(database, () => crypto.randomUUID());
    instance.seed(demoFixture);
    return instance;
  } catch (error) {
    database.close();
    throw error;
  }
}

async function getPilot() {
  if (!pilot) {
    pilot = freshPilot().catch(() => {
      pilot = undefined;
      throw new Error('The browser simulator could not start. Refresh or try a current browser.');
    });
  }
  return pilot;
}

export async function api(path, data) {
  if (path === 'evaluation') return evaluation;
  if (path === 'impact') return projectImpact(evaluation, data);
  const current = await getPilot();
  if (path === 'tickets?view=summary') return { items: current.summaries() };
  if (path === 'tickets') return data === undefined ? { items: current.list() } : current.intake(data);
  if (path === 'metrics') return current.metrics();
  const detail = /^tickets\/([A-Za-z0-9_-]{1,100})$/.exec(path);
  if (detail) return current.detail(detail[1]);
  const match = /^tickets\/([A-Za-z0-9_-]{1,100})\/(process|review)$/.exec(path);
  if (match) return current[match[2]](match[1], data);
  throw new Error('Unknown demo operation.');
}

export const browserDemo = {
  async reset() {
    const previous = await pilot?.catch(() => undefined);
    const fresh = await freshPilot();
    pilot = Promise.resolve(fresh);
    previous?.close();
  },

  async downloadEvidence(id) {
    const ticket = (await getPilot()).detail(id);
    const file = new Blob([JSON.stringify(ticket, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pilot-ticket-evidence.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
