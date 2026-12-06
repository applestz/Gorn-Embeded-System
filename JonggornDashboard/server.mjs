import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const port = Number(process.env.PORT || 8765);
const host = '127.0.0.1';
const root = `http://${host}:${port}`;
const sensorUrl = new URL(process.env.ESP32_SENSOR_URL || 'http://192.168.4.1/sensors');
const motorUrl = new URL(process.env.ESP32_MOTOR_URL || 'http://192.168.4.1');
const motorDirections = new Set(['forward', 'backward', 'left', 'right', 'turn-left', 'turn-right']);
const fields = ['water_raw', 'temperature_c', 'humidity_percent', 'distance_cm'];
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
server.listen(port, host, () => {
  console.log(`Dashboard: ${root}`);
  console.log(`Reading sensors from ${sensorUrl.href}`);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', root], {detached: true, stdio: 'ignore'});
    browser.on('error', () => console.log(`Open ${root} in your browser.`));
    browser.unref();
  }
});
