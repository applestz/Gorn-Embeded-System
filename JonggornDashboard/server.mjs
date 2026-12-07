import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {applicationDefault, initializeApp} from 'firebase-admin/app';
import {getDatabase} from 'firebase-admin/database';
import {openTelemetryQueue} from './telemetry-queue.mjs';

const port = Number(process.env.PORT || 8765);
const host = '127.0.0.1';
const root = `http://${host}:${port}`;
const carUrl = new URL(process.env.ESP32_URL || 'http://192.168.4.1');
const sensorUrl = process.env.ESP32_SENSOR_URL ? new URL(process.env.ESP32_SENSOR_URL) : new URL('/sensors', carUrl);
const pendingSampleUrl = new URL('telemetry/pending', sensorUrl);
const sampleAckUrl = new URL('telemetry/ack', sensorUrl);
const queuePath = process.env.ESP32_TELEMETRY_QUEUE || fileURLToPath(new URL('./telemetry-queue.jsonl', import.meta.url));
const motorUrl = process.env.ESP32_MOTOR_URL ? new URL(process.env.ESP32_MOTOR_URL) : carUrl;
const motorDirections = new Set(['forward', 'backward', 'left', 'right', 'turn-left', 'turn-right']);
const fields = ['water_raw', 'temperature_c', 'humidity_percent', 'distance_cm'];
const firebaseDatabaseUrl = process.env.FIREBASE_DATABASE_URL ||
  'https://embed-proj-f6514-default-rtdb.asia-southeast1.firebasedatabase.app';
const sensorPollMs = 2000;
const normalSnapshotMs = 15000;
const connectionLossAfter = 3;
const maxHistoryRecords = 1000;
const maxSampleRecords = 2048;
const thresholds = {
  water_raw: {min: 0, max: 50},
  humidity_percent: {min: 40, max: 60},
  temperature_c: {min: 20, max: 35}
};
const binFullDistanceCm = 3;
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']]
]);

function send(response, status, type, content) {
  response.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  response.end(content);
}

function sendJson(response, status, data) {
  return send(response, status, 'application/json', JSON.stringify(data));
}

function isLocalRequest(request) {
  const portSuffix = request.socket.localPort === 80 ? '' : `:${request.socket.localPort}`;
  const authority = request.headers.host;
  const origin = request.headers.origin;
  return [`${host}${portSuffix}`, `localhost${portSuffix}`].includes(authority) &&
    (!origin || origin === `http://${authority}`);
}

const localServiceAccountKey = fileURLToPath(
  new URL('../config/firebase/serviceAccountKey.json', import.meta.url)
);
if (!process.env.GOOGLE_APPLICATION_CREDENTIALS && existsSync(localServiceAccountKey)) {
  process.env.GOOGLE_APPLICATION_CREDENTIALS = localServiceAccountKey;
}
const localDiscordWebhookFile = fileURLToPath(
  new URL('../config/discord/webhook-url.txt', import.meta.url)
);
let discordWebhookUrl = process.env.DISCORD_WEBHOOK_URL?.trim() || '';
if (!discordWebhookUrl && existsSync(localDiscordWebhookFile)) {
  try {
    discordWebhookUrl = (await readFile(localDiscordWebhookFile, 'utf8')).trim();
  } catch (error) {
    console.error('Could not read the local Discord webhook file:', error.message);
  }
}
if (discordWebhookUrl) {
  try {
    const webhook = new URL(discordWebhookUrl);
    if (!['discord.com', 'discordapp.com'].includes(webhook.hostname) ||
        webhook.protocol !== 'https:' || !webhook.pathname.startsWith('/api/webhooks/')) {
      throw new Error('Unexpected webhook URL');
    }
  } catch {
    console.warn('Discord notifications disabled: the webhook URL is invalid.');
    discordWebhookUrl = '';
  }
}

let firebaseDb = null;
if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  try {
    initializeApp({credential: applicationDefault(), databaseURL: firebaseDatabaseUrl});
    firebaseDb = getDatabase();
  } catch (error) {
    console.error('Firebase Admin SDK initialization failed:', error.message);
  }
} else {
  console.warn('Firebase upload is disabled. Telemetry will stay in the local queue until Firebase is configured.');
}

const telemetryQueue = await openTelemetryQueue(queuePath).catch(error => {
  console.error('Telemetry queue could not be opened:', error.message);
  return null;
});

async function trimFirebaseHistory(path, limit) {
  const history = firebaseDb.ref(path);
  while (true) {
    const oldest = await history.orderByKey().limitToFirst(limit + 100).once('value');
    const toRemove = oldest.numChildren() - limit;
    if (toRemove <= 0) return;
    const removals = {};
    let count = 0;
    oldest.forEach(child => {
      removals[child.key] = null;
      return ++count === toRemove;
    });
    await history.update(removals);
  }
}

let uploadInFlight = false;
let historyNeedsTrim = false;

async function flushTelemetry() {
  if (uploadInFlight) return;
  uploadInFlight = true;
  try {
    for (let sent = 0; sent < 20 && telemetryQueue.first; sent += 1) {
      const {id, sample, records} = telemetryQueue.first;
      const updates = {};
      if (sample) updates[`telemetry/samples/${id}`] = sample;
      for (const [index, record] of records.entries()) {
        updates['telemetry/latest'] = record;
        if (record.event !== 'status_update') updates[`telemetry/history/${id}-${index}`] = record;
      }
      // Retrying this entry writes the same paths even if Firebase already received it.
      await firebaseDb.ref().update(updates);
      await telemetryQueue.removeFirst(id);
      for (const record of records) void sendDiscordNotification(record);
      historyNeedsTrim = true;
    }
    if (historyNeedsTrim) {
      await trimFirebaseHistory('telemetry/history', maxHistoryRecords);
      await trimFirebaseHistory('telemetry/samples', maxSampleRecords);
      historyNeedsTrim = false;
    }
  } catch (error) {
    console.error('Firebase upload will retry:', error.message);
  } finally {
    uploadInFlight = false;
  }
}

const discordEventDetails = {
  bin_full: {
    title: '🗑️ ถังขยะเต็ม',
    description: record => 'วัดระยะได้ ' + record.distance_cm + ' cm (เกณฑ์ถังเต็ม ≤ ' + binFullDistanceCm + ' cm)',
    color: 0xe67e22
  },
  sensor_abnormal: {
    title: '⚠️ เซนเซอร์ผิดปกติ',
    description: record => 'ตรวจพบ: ' + ((record.abnormal_sensors || []).join(', ') || 'ค่าหลุดเกณฑ์'),
    color: 0xe74c3c
  },
  sensor_normal: {
    title: '✅ เซนเซอร์กลับมาปกติ',
    description: () => 'ค่าของเซนเซอร์กลับเข้าสู่เกณฑ์ปกติแล้ว',
    color: 0x2ecc71
  },
  connection_lost: {
    title: '🔴 ขาดการเชื่อมต่อกับรถ',
    description: () => 'Gateway ติดต่อ ESP32 ไม่ได้ ' + connectionLossAfter + ' ครั้งติดต่อกัน',
    color: 0xe74c3c
  },
  connection_restored: {
    title: '🟢 เชื่อมต่อกับรถอีกครั้ง',
    description: () => 'Gateway ติดต่อ ESP32 ได้อีกครั้ง',
    color: 0x2ecc71
  }
};
const sensorNameLabels = {
  water_adc_low: 'ระดับน้ำต่ำ',
  water_adc_high: 'ระดับน้ำสูง',
  humidity_percent_low: 'ความชื้นต่ำ',
  humidity_percent_high: 'ความชื้นสูง',
  temperature_c_low: 'อุณหภูมิต่ำ',
  temperature_c_high: 'อุณหภูมิสูง'
};
const statusNameLabels = {
  ready: 'พร้อมรับขยะ',
  abnormal: 'ผิดปกติ',
  bin_full: 'ขยะเต็มถัง',
  connection_lost: 'ขาดการเชื่อมต่อ'
};

async function sendDiscordNotification(record) {
  const eventDetails = discordEventDetails[record.event];
  if (!discordWebhookUrl || !eventDetails) return;

  const fieldsForDiscord = [];
  if (record.distance_cm !== null) fieldsForDiscord.push({name: 'ระยะ', value: String(record.distance_cm) + ' cm', inline: true});
  if (record.water_adc !== null) fieldsForDiscord.push({name: 'ระดับน้ำ', value: String(record.water_adc) + ' ADC', inline: true});
  if (record.humidity_percent !== null) fieldsForDiscord.push({name: 'ความชื้น', value: String(record.humidity_percent) + '%', inline: true});
  if (record.temperature_c !== null) fieldsForDiscord.push({name: 'อุณหภูมิ', value: String(record.temperature_c) + ' °C', inline: true});
  if (record.status) {
    fieldsForDiscord.push({name: 'สถานะถัง', value: statusNameLabels[record.status] || record.status, inline: true});
  }
  const abnormalNames = (record.abnormal_sensors || []).map(name => sensorNameLabels[name] || name);

  const embed = {
    title: eventDetails.title,
    description: eventDetails.description(record),
    color: eventDetails.color,
    timestamp: record.timestamp,
    footer: {text: 'Gorn Embedded System'}
  };
  if (abnormalNames.length) {
    embed.fields = [{name: 'เซนเซอร์ที่ผิดเกณฑ์', value: abnormalNames.join(', '), inline: false}, ...fieldsForDiscord];
  } else if (fieldsForDiscord.length) {
    embed.fields = fieldsForDiscord;
  }

  try {
    const response = await fetch(discordWebhookUrl, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({embeds: [embed], allowed_mentions: {parse: []}}),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      console.error('Discord notification failed with HTTP ' + response.status + '.');
    }
  } catch (error) {
    console.error('Discord notification could not be sent:', error.message);
  }
}

function sensorRecord(data, event, status, abnormalSensors = []) {
  return {
    timestamp: new Date().toISOString(),
    event,
    status,
    distance_cm: data?.distance_cm ?? null,
    water_adc: data?.water_raw ?? null,
    humidity_percent: data?.humidity_percent ?? null,
    temperature_c: data?.temperature_c ?? null,
    abnormal_sensors: abnormalSensors
  };
}

function classifySensors(data) {
  const abnormalSensors = [];
  for (const [field, range] of Object.entries(thresholds)) {
    const value = data[field];
    if (Number.isFinite(value) && (value < range.min || value > range.max)) {
      const direction = value < range.min ? 'low' : 'high';
      const label = field === 'water_raw' ? 'water_adc' : field;
      abnormalSensors.push(`${label}_${direction}`);
    }
  }
  const binFull = Number.isFinite(data.distance_cm) && data.distance_cm <= binFullDistanceCm;
  return {abnormalSensors, binFull, status: abnormalSensors.length ? 'abnormal' : binFull ? 'bin_full' : 'ready'};
}

let sensorPollTimer = null;
let uploadTimer = null;
let sensorPollInFlight = false;
let consecutiveSensorFailures = 0;
let connectionLostLogged = false;
let sensorStatus = {
  status: null,
  abnormalSensors: [],
  binFull: false,
  lastNormalSnapshotAt: Date.now()
};

function validReadings(data) {
  return data && fields.every(field => Object.hasOwn(data, field) &&
    (data[field] === null || Number.isFinite(data[field])));
}

async function readTelemetry() {
  const options = {signal: AbortSignal.timeout(1600), redirect: 'error'};
  let response = await fetch(pendingSampleUrl, options);
  if (response.status === 404 || response.status === 405) {
    // Older firmware can still provide best-effort telemetry through /sensors.
    response = await fetch(sensorUrl, options);
    if (!response.ok) throw new Error(`Sensor endpoint HTTP ${response.status}`);
    const readings = await response.json();
    if (!validReadings(readings)) throw new Error('Invalid sensor readings');
    return {sampleId: null, readings};
  }

  if (!response.ok) throw new Error(`Telemetry endpoint HTTP ${response.status}`);
  const payload = await response.json();
  if (typeof payload?.sample_id !== 'string' || !/^[0-9a-f]{16}-[0-9a-f]{8}$/.test(payload.sample_id) ||
      !validReadings(payload.readings)) {
    throw new Error('Invalid telemetry sample');
  }
  return {sampleId: payload.sample_id, readings: payload.readings};
}

function deriveRecords(current, now) {
  if (!fields.every(field => Number.isFinite(current[field]))) {
    return {records: [], nextStatus: sensorStatus, restored: false};
  }

  const {abnormalSensors, binFull, status} = classifySensors(current);
  const events = [];
  if (connectionLostLogged) events.push('connection_restored');
  if (binFull && !sensorStatus.binFull) events.push('bin_full');

  if (abnormalSensors.join('|') !== sensorStatus.abnormalSensors.join('|')) {
    events.push(abnormalSensors.length ? 'sensor_abnormal' : 'sensor_normal');
  }

  let lastNormalSnapshotAt = sensorStatus.lastNormalSnapshotAt;
  const becameReady = sensorStatus.status !== null && sensorStatus.status !== 'ready' && status === 'ready';
  if (becameReady || events.includes('sensor_normal') || connectionLostLogged) lastNormalSnapshotAt = now;
  if (status === 'ready' && now - lastNormalSnapshotAt >= normalSnapshotMs) {
    events.push('normal_snapshot');
    lastNormalSnapshotAt = now;
  }
  if (!events.length && status !== sensorStatus.status) {
    events.push('status_update');
    if (status === 'ready') lastNormalSnapshotAt = now;
  }

  return {
    records: events.map(event => sensorRecord(current, event, status, abnormalSensors)),
    nextStatus: {status, abnormalSensors, binFull, lastNormalSnapshotAt},
    restored: connectionLostLogged
  };
}

async function pollAndLogSensors() {
  if (sensorPollInFlight) return;
  sensorPollInFlight = true;
  try {
    let result;
    try {
      result = await readTelemetry();
      consecutiveSensorFailures = 0;
    } catch (error) {
      consecutiveSensorFailures += 1;
      if (consecutiveSensorFailures >= connectionLossAfter && !connectionLostLogged) {
        await telemetryQueue.append({
          id: `s${Date.now()}-${randomUUID()}`,
          records: [sensorRecord(null, 'connection_lost', 'connection_lost')]
        });
        connectionLostLogged = true;
        console.warn('ESP32 sensor connection lost:', error.message);
      }
      return;
    }

    const {sampleId, readings} = result;
    if (sampleId === null || sampleId !== telemetryQueue.lastSampleId) {
      const current = Object.fromEntries(fields.map(field => [field, readings[field]]));
      const now = Date.now();
      const {records, nextStatus, restored} = deriveRecords(current, now);
      if (sampleId || records.length) {
        const sample = sampleId && {...current, sample_id: sampleId, timestamp: new Date(now).toISOString()};
        await telemetryQueue.append({
          id: `s${now}-${sampleId || randomUUID()}`,
          sample,
          records
        });
      }
      sensorStatus = nextStatus;
      if (restored) connectionLostLogged = false;
    } else {
      console.log(`ESP32 retransmitted sample ${sampleId}; already queued`);
    }

    if (sampleId) {
      const ackUrl = new URL(sampleAckUrl);
      ackUrl.searchParams.set('id', sampleId);
      const response = await fetch(ackUrl, {
        method: 'POST', signal: AbortSignal.timeout(1600), redirect: 'error'
      });
      if (response.status !== 204) throw new Error(`ESP32 ACK HTTP ${response.status}`);
      console.log(`Gateway acknowledged sample ${sampleId}`);
    }
  } catch (error) {
    console.warn('Telemetry collection will retry:', error.message);
  } finally {
    sensorPollInFlight = false;
  }
}

const trackerDir = process.env.HAND_TRACKER_DIR ? resolve(process.env.HAND_TRACKER_DIR) :
  fileURLToPath(new URL('../Gorn-Embeded-System/hand-tracker/', import.meta.url));
const trackerVenv = process.platform === 'win32' ? join('.venv', 'Scripts', 'python.exe') : join('.venv', 'bin', 'python');
const trackerPython = join(trackerDir, trackerVenv);
const python = process.env.HAND_TRACKER_PYTHON || (existsSync(trackerPython) ? trackerPython : 'python');
const usbScript = fileURLToPath(new URL('./usb-camera.py', import.meta.url));
let usbCameraWorker = null;

function streamUsbCamera(request, response, query) {
  if (request.method !== 'POST') return send(response, 405, 'text/plain', 'Method not allowed');
  const fetchSite = request.headers['sec-fetch-site'];
  if (!isLocalRequest(request) || (fetchSite && fetchSite !== 'same-origin')) {
    return sendJson(response, 403, {error: 'origin'});
  }
  const indexes = query.getAll('index');
  if (indexes.length !== 1 || !/^\d{1,2}$/.test(indexes[0])) {
    return sendJson(response, 400, {error: 'index'});
  }
  if (usbCameraWorker) return sendJson(response, 409, {error: 'busy'});

  const worker = spawn(python, ['-B', '-u', usbScript, trackerDir, indexes[0]], {
    stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true
  });
  usbCameraWorker = worker;
  response.writeHead(200, {'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  let timer;
  function fail(error) {
    if (!response.destroyed && !response.writableEnded) response.end(`${JSON.stringify({error})}\n`);
    worker.kill();
  }
  function armTimeout(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => fail('timeout'), ms);
  }
  armTimeout(30000);
  worker.stdout.on('data', () => armTimeout(15000));
  worker.stdout.pipe(response, {end: false});
  worker.once('error', () => fail('python'));
  worker.once('close', () => {
    clearTimeout(timer);
    usbCameraWorker = null;
    if (!response.destroyed && !response.writableEnded) response.end();
  });
  response.once('close', () => {
    clearTimeout(timer);
    worker.kill();
  });
}

let motorSession = null;
let motorStopRequest = null;
let motorDriveRequest = null;

async function forwardMotor(url) {
  const upstream = await fetch(url, {method: 'POST', signal: AbortSignal.timeout(250), redirect: 'error'});
  await upstream.arrayBuffer();
  if (!upstream.ok) throw new Error('ESP32 motor request failed');
}

async function stopMotor() {
  try {
    // Finish any already forwarded drive before sending the stop to the ESP32.
    await motorDriveRequest?.catch(() => {});
    await forwardMotor(new URL('/stop', motorUrl));
  } finally {
    motorStopRequest = null;
  }
}

async function handleMotor(request, response, path, query) {
  if (request.method !== 'POST') return send(response, 405, 'text/plain', 'Method not allowed');
  if (!isLocalRequest(request)) {
    return sendJson(response, 403, {error: 'Motor commands require the local dashboard origin'});
  }

  try {
    if (path === '/api/motor/stop') {
      // Invalidate older drive requests as soon as the stop reaches the server.
      const session = {id: randomUUID(), ready: false};
      motorSession = session;
      motorStopRequest ??= stopMotor();
      await motorStopRequest;
      session.ready = true;
      return sendJson(response, 200, {session: session.id});
    }

    const directions = query.getAll('direction');
    const speeds = query.getAll('s');
    const [direction] = directions;
    const [pwm] = speeds;
    if (directions.length !== 1 || speeds.length !== 1 || !motorDirections.has(direction) ||
        !/^[1-9]\d{0,2}$/.test(pwm) || Number(pwm) > 255) {
      return sendJson(response, 400, {error: 'Invalid motor direction or PWM'});
    }
    const session = motorSession;
    if (!session?.ready || request.headers['x-motor-session'] !== session.id || motorDriveRequest) {
      return sendJson(response, 409, {error: 'Motor command requires an available session from /api/motor/stop'});
    }

    const target = new URL('/drive', motorUrl);
    target.search = new URLSearchParams({direction, s: pwm});
    motorDriveRequest = forwardMotor(target);
    try {
      await motorDriveRequest;
    } catch (error) {
      if (motorSession === session) motorSession = null;
      throw error;
    } finally {
      motorDriveRequest = null;
    }
    return send(response, 204, 'text/plain', '');
  } catch (error) {
    const timedOut = ['TimeoutError', 'AbortError'].includes(error.name);
    return sendJson(response, timedOut ? 504 : 502, {error: timedOut ? 'ESP32 motor request timed out' : 'ESP32 motor API is unavailable'});
  }
}

const server = createServer(async (request, response) => {
  const [path] = request.url.split('?', 1);
  if (path === '/api/camera/usb') {
    return streamUsbCamera(request, response, new URLSearchParams(request.url.slice(path.length + 1)));
  }
  if (path === '/api/motor/stop' || path === '/api/motor/drive') {
    return handleMotor(request, response, path, new URLSearchParams(request.url.slice(path.length + 1)));
  }
  if (request.method !== 'GET') return send(response, 405, 'text/plain', 'Method not allowed');
  if (path === '/api/sensors') {
    try {
      const upstream = await fetch(sensorUrl, {signal: AbortSignal.timeout(1600), redirect: 'error'});
      if (!upstream.ok) throw new Error('Sensor request failed');
      const data = await upstream.json();
      if (!data || !fields.every(field => Object.hasOwn(data, field) && (data[field] === null || Number.isFinite(data[field])))) {
        throw new Error('Unexpected sensor response');
      }
      const payload = Object.fromEntries(fields.map(field => [field, data[field]]));
      const {status, abnormalSensors} = classifySensors(payload);
      payload.status = status;
      payload.abnormal_sensors = abnormalSensors;
      return send(response, 200, 'application/json', JSON.stringify(payload));
    } catch {
      return send(response, 503, 'application/json', JSON.stringify({error: 'ESP32 sensor feed is unavailable'}));
    }
  }
  const asset = assets.get(path);
  if (!asset) return send(response, 404, 'text/plain', 'Not found');
  const [filename, type] = asset;
  try {
    return send(response, 200, type, await readFile(new URL(`./dist/${filename}`, import.meta.url)));
  } catch { return send(response, 500, 'text/plain', 'Dashboard asset unavailable'); }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use.` : error.message);
  process.exitCode = 1;
});
server.on('close', () => {
  clearInterval(sensorPollTimer);
  clearInterval(uploadTimer);
});
server.listen(port, host, () => {
  console.log(`Dashboard: ${root}`);
  console.log(`Reading sensors from ${sensorUrl.href}`);
  if (telemetryQueue) {
    console.log(`Storing telemetry in ${queuePath}`);
    void pollAndLogSensors();
    sensorPollTimer = setInterval(() => void pollAndLogSensors(), sensorPollMs);
    if (firebaseDb) {
      console.log(`Uploading telemetry to Firebase: ${firebaseDatabaseUrl}`);
      console.log(discordWebhookUrl ? 'Discord event notifications are enabled.' :
        'Discord notifications are disabled; add config/discord/webhook-url.txt to enable them.');
      void flushTelemetry();
      uploadTimer = setInterval(() => void flushTelemetry(), sensorPollMs);
    }
  }
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', root], {detached: true, stdio: 'ignore'});
    browser.on('error', () => console.log(`Open ${root} in your browser.`));
    browser.unref();
  }
});
