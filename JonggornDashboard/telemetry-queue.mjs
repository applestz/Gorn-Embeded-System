import {open, readFile, rename} from 'node:fs/promises';

const maxPending = 2048;

export async function openTelemetryQueue(path) {
  let lastSampleId = null;
  let pending = [];
  try {
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    const metadata = JSON.parse(lines.shift());
    if (!Object.hasOwn(metadata, 'lastSampleId') ||
        (metadata.lastSampleId !== null && typeof metadata.lastSampleId !== 'string')) {
      throw new Error('Invalid telemetry queue metadata');
    }
    lastSampleId = metadata.lastSampleId;
    pending = lines.map(line => JSON.parse(line));
    if (pending.some(entry => !entry?.id || !Array.isArray(entry.records))) {
      throw new Error('Invalid telemetry queue entry');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let writeInFlight = Promise.resolve();

  function serialize(change) {
    const result = writeInFlight.then(change);
    writeInFlight = result.catch(() => {});
    return result;
  }

  async function persist(nextPending, nextSampleId) {
    // Replace the queue and its last accepted sample ID together.
    const temporaryPath = `${path}.tmp`;
    const file = await open(temporaryPath, 'w');
    try {
      const lines = [{lastSampleId: nextSampleId}, ...nextPending];
      await file.writeFile(lines.map(entry => JSON.stringify(entry) + '\n').join(''), 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporaryPath, path);
    pending = nextPending;
    lastSampleId = nextSampleId;
  }

  return {
    get lastSampleId() { return lastSampleId; },
    get first() { return pending[0]; },
    append(entry) {
      return serialize(async () => {
        if (entry.sample?.sample_id === lastSampleId) return;
        if (pending.length >= maxPending) throw new Error('Telemetry queue is full');
        await persist([...pending, entry], entry.sample?.sample_id ?? lastSampleId);
      });
    },
    removeFirst(id) {
      return serialize(async () => {
        if (pending[0]?.id !== id) throw new Error('Telemetry queue changed during upload');
        await persist(pending.slice(1), lastSampleId);
      });
    }
  };
}
