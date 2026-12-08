const firebaseConfig = {
  apiKey: 'AIzaSyCbmEvTXbppXzRBMuve9JnX200ntq465so',
  authDomain: 'embed-proj-f6514.firebaseapp.com',
  databaseURL: 'https://embed-proj-f6514-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'embed-proj-f6514',
  storageBucket: 'embed-proj-f6514.firebasestorage.app',
  messagingSenderId: '786651445791',
  appId: '1:786651445791:web:9937524efaa596b79a732a',
  measurementId: 'G-L4TSF3Q8C0'
};
let firebaseSdk = null;
let firebaseDb = null;

const $ = id => document.getElementById(id);
const sample = {water_raw: 28, temperature_c: 27.4, humidity_percent: 55.8, distance_cm: 42.3};
const fields = [
  ['distance', 'distance_cm', 1], ['water', 'water_raw', 0],
  ['humidity', 'humidity_percent', 1], ['temperature', 'temperature_c', 1]
];
const sampleUpdatedAt = new Date(2026, 11, 1, 16, 42, 8).getTime();
const sampleHistory = [
  {kind: 'normal_snapshot', event: 'normal_snapshot', at: sampleUpdatedAt, data: sample},
  {
    kind: 'sensor_normal', event: 'sensor_normal', at: new Date(2026, 11, 1, 16, 29, 52).getTime(),
    data: {water_raw: 34, temperature_c: 27.0, humidity_percent: 58.5, distance_cm: 18.2}
  },
  {
    kind: 'sensor_abnormal', event: 'sensor_abnormal', abnormalSensors: ['humidity_percent_high'],
    at: new Date(2026, 11, 1, 16, 15, 30).getTime(),
    data: {water_raw: 37, temperature_c: 28.1, humidity_percent: 64.8, distance_cm: 17.6}
  },
  {
    kind: 'bin_full', event: 'bin_full', at: new Date(2026, 11, 1, 15, 48, 12).getTime(),
    data: {water_raw: 31, temperature_c: 27.6, humidity_percent: 57.2, distance_cm: 2.6}
  },
  {
    kind: 'connection_restored', event: 'connection_restored', at: new Date(2026, 11, 1, 15, 32, 40).getTime(),
    data: {water_raw: 29, temperature_c: 26.8, humidity_percent: 54.7, distance_cm: 24.5}
  }
];
const historyKey = 'jonggorn-sensor-history-v1';
const cameraKey = 'jonggorn-camera-url-v1';
const labels = {reading: 'บันทึกค่าเซ็นเซอร์', connected: 'เชื่อมต่อ ESP32', disconnected: 'ขาดการเชื่อมต่อ'};
const eventLabels = {
  normal_snapshot: 'บันทึกค่าปกติ', sensor_abnormal: 'เซนเซอร์ผิดปกติ', sensor_normal: 'เซนเซอร์กลับปกติ',
  bin_full: 'ขยะเต็มถัง', connection_lost: 'ขาดการเชื่อมต่อ', connection_restored: 'กลับมาเชื่อมต่อ',
  status_update: 'อัปเดตสถานะ'
};
const anomalyLabels = {
  water_adc_low: 'ระดับน้ำต่ำ', water_adc_high: 'ระดับน้ำสูง',
  humidity_percent_low: 'ความชื้นต่ำ', humidity_percent_high: 'ความชื้นสูง',
  temperature_c_low: 'อุณหภูมิต่ำ', temperature_c_high: 'อุณหภูมิสูง'
};
const deviceStatusLabels = {ready: 'พร้อมรับขยะ', abnormal: 'ผิดปกติ', bin_full: 'ขยะเต็มถัง', connection_lost: 'ขาดการเชื่อมต่อ'};
const number = (value, decimals) => Number.isFinite(value) ? value.toFixed(decimals) : '–';
const clock = new Intl.DateTimeFormat('th-TH', {hour: '2-digit', minute: '2-digit', second: '2-digit'});
const fullDate = new Intl.DateTimeFormat('th-TH', {dateStyle: 'medium', timeStyle: 'medium'});
const isFilePreview = window.location.protocol === 'file:';
let records = readHistory();
let firebaseRecords = [];
let lastReading = null;
let lastFirebaseReading = null;
let lastFirebaseStatus = null;
let stopFirebaseLatest = null;
let stopFirebaseSamples = null;
let stopFirebaseHistory = null;
let cameraUrl = stored(cameraKey) || '';
let mode = isFilePreview ? 'sample' : 'live';
let connectionState = 'waiting';

function stored(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Keep the session usable when storage is unavailable. */ }
}

function readHistory() {
  try {
    const data = JSON.parse(stored(historyKey) || '[]');
    return Array.isArray(data) ? data.filter(record => record && Number.isFinite(record.at) && Object.hasOwn(labels, record.kind)) : [];
  } catch { return []; }
}

function paint(data, at, state, deviceStatus = null, abnormalSensors = []) {
  const states = {
    waiting: ['กำลังเชื่อมต่อ', 'กำลังอ่านข้อมูลจาก ESP32'],
    live: [deviceStatusLabels[deviceStatus] || 'เชื่อมต่อแล้ว', 'สถานะจากข้อมูลเซ็นเซอร์ของ ESP32'],
    sample: ['ข้อมูลตัวอย่าง', 'ตัวอย่างจาก JSON ที่ให้มา'],
    fallback: ['ขาดการเชื่อมต่อ', 'เชื่อมต่อ ESP32 ไม่ได้'],
    offline: ['ขาดการเชื่อมต่อ', 'แสดงค่าล่าสุดที่อ่านได้จาก ESP32'],
    'cloud-waiting': ['กำลังเชื่อมต่อ Cloud', 'กำลังอ่านข้อมูลจาก Firebase'],
    cloud: [deviceStatusLabels[deviceStatus] || 'รอข้อมูลสถานะ', 'สถานะจาก Gateway ผ่าน Firebase Realtime Database'],
    'cloud-empty': ['รอข้อมูลจาก Gateway', 'ยังไม่มีข้อมูลที่ telemetry/latest'],
    'cloud-offline': ['อ่าน Firebase ไม่ได้', 'ตรวจการเชื่อมต่ออินเทอร์เน็ตและ Firebase Security Rules']
  };
  const [status, note] = states[state];
  $('bin-status').textContent = state === 'offline' || state === 'fallback' ? deviceStatusLabels.connection_lost : status;
  $('connection-dot').dataset.state = ['fallback', 'offline', 'cloud-offline'].includes(state) ? 'offline' :
    ['cloud-empty', 'cloud-waiting', 'sample'].includes(state) ? 'sample' : state === 'cloud' ? 'live' : state;
  $('bin-status-detail').textContent = abnormalSensors.length ?
    `ตรวจพบ: ${abnormalSensors.map(name => anomalyLabels[name] || name).join(', ')}` :
    note;
  for (const [id, key, decimals] of fields) $(id).textContent = number(data?.[key], decimals);
  $('last-update').textContent = at ? clock.format(at) : '–';
  $('update-detail').textContent = at ? fullDate.format(at) : (data ? 'ข้อมูลตัวอย่างไม่มีเวลาอ่านค่า' : 'รอข้อมูลจากอุปกรณ์');
}

function remember(kind, at, data = null) {
  records.unshift({kind, at, data});
  records = records.slice(0, 240);
  save(historyKey, JSON.stringify(records));
  renderHistory();
}

function dateKey(at) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-');
}

function renderHistory() {
  const query = $('history-query').value.trim().toLocaleLowerCase('th');
  const type = $('history-type').value;
  const from = $('history-from').value;
  const to = $('history-to').value;
  const visibleRecords = mode === 'firebase' ? firebaseRecords : mode === 'sample' ? sampleHistory : records;
  const rows = visibleRecords.flatMap(record => {
    const date = dateKey(record.at);
    if ((type && record.kind !== type) || (from && date < from) || (to && date > to)) return [];
    const event = historyEventText(record);
    const cells = [fullDate.format(record.at), event, ...fields.map(([, key, decimals]) => number(record.data?.[key], decimals))];
    if (query && !cells.join(' ').toLocaleLowerCase('th').includes(query)) return [];
    const row = document.createElement('tr');
    row.append(...cells.map(value => Object.assign(document.createElement('td'), {textContent: value})));
    return [row];
  });
  $('history-rows').replaceChildren(...rows);
  $('history-empty').hidden = rows.length > 0;
  $('history-empty').textContent = visibleRecords.length ? 'ไม่พบบันทึกที่ตรงกับตัวกรอง' :
    mode === 'firebase' ? 'ยังไม่มีประวัติใน Firebase' : 'ยังไม่มีบันทึกจาก ESP32';
  const recent = visibleRecords.slice(0, 5).map(record => {
    const row = document.createElement('div');
    const name = Object.assign(document.createElement('span'), {textContent: historyEventText(record)});
    const time = Object.assign(document.createElement('time'), {textContent: clock.format(record.at), dateTime: new Date(record.at).toISOString()});
    row.append(name, time);
    return row;
  });
  $('recent-events').replaceChildren(...(recent.length ? recent : [Object.assign(document.createElement('p'), {
    className: 'empty', textContent: mode === 'firebase' ? 'ยังไม่มีประวัติใน Firebase' : 'ยังไม่มีบันทึกจาก ESP32'
  })]));
}

function historyEventText(record) {
  const name = eventLabels[record.event] || labels[record.kind] || record.event || 'บันทึกข้อมูล';
  const details = Array.isArray(record.abnormalSensors) ? record.abnormalSensors.map(value => anomalyLabels[value] || value) : [];
  return details.length ? `${name}: ${details.join(', ')}` : name;
}

function timestampMillis(value) {
  if (Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function normalizeFirebaseRecord(value) {
  return {
    water_raw: value?.water_adc ?? value?.water_raw ?? null,
    temperature_c: value?.temperature_c ?? null,
    humidity_percent: value?.humidity_percent ?? null,
    distance_cm: value?.distance_cm ?? null
  };
}

function paintFirebaseOverview(state = 'cloud') {
  const hasSample = Boolean(lastFirebaseReading);
  const data = lastFirebaseReading?.data || null;
  const at = lastFirebaseReading?.at || null;
  const status = lastFirebaseStatus?.status || null;
  const abnormalSensors = lastFirebaseStatus?.abnormalSensors || [];
  paint(data, at, hasSample ? state : state === 'cloud-offline' ? state : 'cloud-empty', status, abnormalSensors);
}

function stopFirebase() {
  stopFirebaseLatest?.();
  stopFirebaseSamples?.();
  stopFirebaseHistory?.();
  stopFirebaseLatest = stopFirebaseSamples = stopFirebaseHistory = null;
}

async function startFirebase() {
  stopFirebase();
  paint(null, null, 'cloud-waiting');
  try {
    if (!firebaseSdk) {
      const [appSdk, databaseSdk] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js')
      ]);
      firebaseSdk = {...appSdk, ...databaseSdk};
    }
    if (mode !== 'firebase') return;
    firebaseDb ??= firebaseSdk.getDatabase(firebaseSdk.initializeApp(firebaseConfig));
  } catch (error) {
    console.error('Firebase SDK could not be loaded:', error);
    if (mode === 'firebase') paint(null, null, 'cloud-offline');
    return;
  }

  lastFirebaseReading = null;
  lastFirebaseStatus = null;
  const {limitToLast, onValue, orderByChild, orderByKey, query, ref} = firebaseSdk;
  stopFirebaseLatest = onValue(ref(firebaseDb, 'telemetry/latest'), snapshot => {
    if (mode !== 'firebase') return;
    const value = snapshot.val();
    lastFirebaseStatus = value ? {
      status: value.status,
      abnormalSensors: Array.isArray(value.abnormal_sensors) ? value.abnormal_sensors : []
    } : null;
    paintFirebaseOverview();
  }, error => {
    if (mode === 'firebase') {
      console.error('Firebase latest listener failed:', error);
      paintFirebaseOverview('cloud-offline');
    }
  });

  // Stat boxes use the most recently timestamped sensor sample. The latest
  // event record remains the source for device status and abnormal sensors.
  const samplesQuery = query(ref(firebaseDb, 'telemetry/samples'), orderByChild('timestamp'), limitToLast(1));
  stopFirebaseSamples = onValue(samplesQuery, snapshot => {
    if (mode !== 'firebase') return;
    const samples = Object.values(snapshot.val() || {});
    const value = samples[0];
    lastFirebaseReading = value ? {
      data: normalizeFirebaseRecord(value),
      at: timestampMillis(value.timestamp)
    } : null;
    paintFirebaseOverview();
  }, error => {
    if (mode === 'firebase') {
      console.error('Firebase samples listener failed:', error);
      paintFirebaseOverview('cloud-offline');
    }
  });

  const historyQuery = query(ref(firebaseDb, 'telemetry/history'), orderByKey(), limitToLast(1000));
  stopFirebaseHistory = onValue(historyQuery, snapshot => {
    if (mode !== 'firebase') return;
    const value = snapshot.val() || {};
    firebaseRecords = Object.values(value)
      .filter(record => record && typeof record === 'object')
      .map(record => ({
        kind: typeof record.event === 'string' ? record.event : 'reading',
        event: typeof record.event === 'string' && record.event.trim() ? record.event : 'บันทึกค่าเซ็นเซอร์',
        abnormalSensors: Array.isArray(record.abnormal_sensors) ? record.abnormal_sensors : [],
        at: timestampMillis(record.timestamp),
        data: normalizeFirebaseRecord(record)
      }))
      .sort((a, b) => b.at - a.at)
      .slice(0, 1000);
    renderHistory();
  }, error => {
    if (mode === 'firebase') {
      console.error('Firebase history listener failed:', error);
      firebaseRecords = [];
      renderHistory();
    }
  });
}

async function poll() {
  if (mode === 'live' && !isFilePreview && !document.hidden) {
    try {
      const response = await fetch('./api/sensors', {cache: 'no-store', signal: AbortSignal.timeout(3200)});
      if (!response.ok) throw new Error('Sensor feed unavailable');
      const data = await response.json();
      if (mode === 'live') {
        const at = Date.now();
        const previous = records.find(record => record.kind === 'reading');
        if (connectionState !== 'live') remember('connected', at);
        if (!previous || at - previous.at >= 15000) remember('reading', at, data);
        connectionState = 'live';
        lastReading = {data, at};
        paint(data, at, 'live', data.status, data.abnormal_sensors || []);
      }
    } catch {
      if (mode === 'live') {
        if (connectionState === 'live') remember('disconnected', Date.now());
        connectionState = 'offline';
        if (lastReading) paint(lastReading.data, lastReading.at, 'offline');
        else paint(null, null, 'fallback');
      }
    }
  }
  setTimeout(poll, 2000);
}

function renderCamera(container, enabled, message) {
  if (!enabled || !cameraUrl) {
    container.replaceChildren(Object.assign(document.createElement('span'), {textContent: message}));
    return;
  }
  if (container.querySelector('img')?.src === cameraUrl) return;
  const image = new Image();
  image.alt = 'ภาพจากกล้องในเครือข่ายท้องถิ่น';
  image.addEventListener('load', () => { $('camera-status').textContent = 'เปิดภาพจากกล้องแล้ว'; });
  image.addEventListener('error', () => {
    if (container.contains(image)) {
      container.replaceChildren(Object.assign(document.createElement('span'), {textContent: 'เปิดภาพไม่ได้ กรุณาตรวจ URL และเครือข่ายกล้อง'}));
      $('camera-status').textContent = 'เปิดภาพจาก URL นี้ไม่ได้';
    }
  });
  container.replaceChildren(image);
  image.src = cameraUrl;
}

let usbCamera = null;
let alignmentSample = null;
let alignmentDepthSamples = [];
let releaseCalibration = null;
let alignmentExpiry;
let alignmentGuidance = null;
let pendingCalibration = null;
let pendingAlignment = null;
const alignmentMaxAgeMs = 500;
const alignmentBinFrameMaxAgeMs = 850;
const alignmentGapMs = 400;
// Leave margin for the ESP32's 350 ms drive watchdog.
const alignmentRearmMs = 250;
const usbErrors = new Map([
  ['busy', 'กล้อง USB กำลังใช้งานอยู่ รอสักครู่แล้วลองเปิดอีกครั้ง'],
  ['python', 'เปิด Python ไม่ได้ กรุณาตรวจการตั้งค่า hand-tracker'],
  ['tracker', 'ไม่พบ hand_tracker.py ในโฟลเดอร์ hand-tracker'],
  ['dependencies', 'Python ยังขาดไลบรารีของ hand-tracker กรุณาติดตั้งจาก requirements.txt'],
  ['hand-model', 'ไม่พบไฟล์ hand_landmarker.task ในโฟลเดอร์ hand-tracker'],
  ['camera', 'เปิดกล้อง USB ไม่ได้ กรุณาตรวจสาย หมายเลขกล้อง หรือปิดแอปอื่นที่ใช้กล้องอยู่'],
  ['read', 'กล้อง USB หยุดส่งภาพ กรุณาเปิดกล้องใหม่อีกครั้ง'],
  ['detector', 'เริ่มการตรวจจับไม่ได้ กรุณาตรวจโมเดลและไลบรารีของ hand-tracker'],
  ['timeout', 'รอภาพจากกล้อง USB เกินเวลา กรุณาลองเปิดใหม่อีกครั้ง']
]);
const usbHandLabels = new Map([
  ['No hand', 'ไม่พบมือ'], ['Hand detected', 'ตรวจพบมือ'], ['Grip detected', 'ตรวจพบการกำมือ']
]);

function setUsbCameraStatus(message, error = false) {
  const status = $('usb-camera-status');
  if (status.textContent !== message) status.textContent = message;
  status.toggleAttribute('data-error', error);
}

function showUsbCameraCenters(gripCenter, carCenter) {
  $('usb-grip-center').textContent = gripCenter ? `(${gripCenter.join(', ')}) px` : '–';
  $('usb-car-center').textContent = carCenter ? `(${carCenter.join(', ')}) px` : '–';
}

function alignmentBinExpiresAt(frame) {
  if (!Number.isFinite(frame.binAgeMs) || !Number.isFinite(frame.binResultAgeMs)) return NaN;
  return frame.capturedAtMs + Math.min(alignmentMaxAgeMs - frame.binResultAgeMs,
    alignmentBinFrameMaxAgeMs - frame.binAgeMs);
}

function recordAlignmentFrame(frame) {
  alignmentSample = frame;
  if (!frame.gripCenter || !frame.carCenter || !frame.frameSize || !(alignmentBinExpiresAt(frame) > Date.now())) return;
  const [width, height] = frame.frameSize;
  alignmentDepthSamples = alignmentDepthSamples.filter(sample =>
    sample.width === width && sample.height === height && frame.capturedAtMs - sample.at <= 250).slice(-4);
  alignmentDepthSamples.push({width, height, at: frame.capturedAtMs, y: frame.carCenter[1] - frame.gripCenter[1]});
}

function alignmentDepth(frame, rawY) {
  const [width, height] = frame.frameSize;
  const values = alignmentDepthSamples.filter(sample => sample.width === width && sample.height === height &&
    Date.now() - sample.at <= 250).map(sample => sample.y).sort((a, b) => a - b);
  if (!values.length) return rawY;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : Math.round((values[middle - 1] + values[middle]) / 2);
}

function cameraAlignmentState() {
  if (!usbCamera) return {message: 'เปิดกล้อง USB เพื่อเริ่มคาลิเบรต'};
  const frame = alignmentSample;
  const frameAge = Date.now() - frame?.capturedAtMs;
  if (!frame?.frameSize || !Number.isFinite(frameAge) || frameAge >= alignmentMaxAgeMs) return {message: 'รอภาพล่าสุดจากกล้อง USB'};
  if (!frame.gripCenter || !frame.carCenter) {
    const missing = !frame.gripCenter && !frame.carCenter ? 'มือและถัง' : !frame.gripCenter ? 'มือ' : 'ถัง';
    return {message: `รอตรวจจับ${missing}`, trackingGap: true};
  }
  if (!(alignmentBinExpiresAt(frame) > Date.now())) return {message: 'รอผลตรวจจับถังรอบถัดไป', trackingGap: true};

  const [width, height] = frame.frameSize;
  const rawY = frame.carCenter[1] - frame.gripCenter[1];
  const sample = {
    x: frame.carCenter[0] - frame.gripCenter[0],
    y: alignmentDepth(frame, rawY),
    width, height, xTolerance: Math.max(6, Math.round(width * .02)), yTolerance: Math.max(6, Math.round(height * .10))
  };
  if (!releaseCalibration || width !== releaseCalibration.width || height !== releaseCalibration.height) {
    return {sample, message: 'จัดถังให้ตรงจุดปล่อย แล้วกดบันทึกจุดปล่อย'};
  }
  const rawDepthError = rawY - releaseCalibration.y;
  const depthError = Math.abs(rawDepthError) > releaseCalibration.yTolerance * 1.5 ? rawDepthError : sample.y - releaseCalibration.y;
  if (Math.abs(depthError) > releaseCalibration.yTolerance) {
    return {sample, depthError, message: 'ความสูงของจุด Grip อยู่นอกช่วงที่บันทึกไว้'};
  }
  const xError = sample.x - releaseCalibration.x;
  if (Math.abs(xError) <= releaseCalibration.xTolerance) {
    return {sample, depthError, message: 'ถังอยู่ในแนวปล่อยแล้ว'};
  }
  return xError > 0 ? {sample, depthError, direction: 'backward', message: 'ถังอยู่ทางขวาของจุดปล่อย · ถอยหลัง'} :
    {sample, depthError, direction: 'forward', message: 'ถังอยู่ทางซ้ายของจุดปล่อย · เดินหน้า'};
}

function syncCameraAlignmentButtons() {
  $('camera-calibrate').disabled = !usbCamera;
  $('camera-align').disabled = !usbCamera || !releaseCalibration;
}

function cancelPendingAlignment() {
  if (!pendingAlignment) return;
  clearTimeout(pendingAlignment.timeout);
  pendingAlignment = null;
}

function saveReleaseCalibration(sample) {
  clearTimeout(pendingCalibration);
  pendingCalibration = null;
  releaseCalibration = sample;
  $('camera-calibration-value').textContent = `แนวลึกที่บันทึก Δy ${sample.y} px ± ${sample.yTolerance} px`;
  setMotorStatus('', false, true);
  syncCameraAlignmentButtons();
}

function showAlignmentGuidance(message, immediate) {
  const guidance = $('camera-alignment-guidance');
  if (guidance.textContent === message || immediate) {
    clearTimeout(alignmentGuidance?.timer);
    alignmentGuidance = null;
    if (guidance.textContent !== message) guidance.textContent = message;
  } else if (alignmentGuidance?.message !== message) {
    clearTimeout(alignmentGuidance?.timer);
    alignmentGuidance = {message, timer: setTimeout(() => {
      guidance.textContent = message;
      alignmentGuidance = null;
    }, 200)};
  }
}

function updateCameraAlignment() {
  let state = cameraAlignmentState();
  if (pendingCalibration && state.sample && !motorHold) {
    saveReleaseCalibration(state.sample);
    state = cameraAlignmentState();
  }
  if (pendingAlignment && state.sample) {
    const {input} = pendingAlignment;
    cancelPendingAlignment();
    if (state.direction) void startMotor(cameraAlign, {...input, direction: state.direction, alignment: true});
  }
  if (motorHold?.alignment) {
    checkCameraHold(motorHold, state);
  }
  const depth = $('camera-depth-value');
  const readout = !releaseCalibration ? '' : state.depthError == null ? 'ความคลาดแนวตั้ง · รอค่าล่าสุด' :
    `ความคลาดแนวตั้ง ${state.depthError > 0 ? '+' : ''}${state.depthError} px · ยอมรับ ±${releaseCalibration.yTolerance} px`;
  if (depth.textContent !== readout) depth.textContent = readout;
  const message = pendingCalibration ? 'กำลังรอภาพที่เห็นทั้งมือและถังเพื่อบันทึกจุดปล่อย…' :
    pendingAlignment ? 'กดค้างไว้ ระบบกำลังรอภาพล่าสุด…' : state.message;
  showAlignmentGuidance(message, !usbCamera || Boolean(pendingCalibration || pendingAlignment));
}

function stopUsbCamera() {
  if (!usbCamera) return;
  usbCamera.abort();
  usbCamera = null;
  const image = $('usb-camera-image');
  image.hidden = true;
  image.removeAttribute('src');
  $('usb-camera-placeholder').hidden = false;
  $('usb-camera-start').disabled = false;
  $('usb-camera-index').disabled = false;
  $('usb-camera-stop').disabled = true;
  showUsbCameraCenters(null, null);
  clearTimeout(alignmentExpiry);
  clearTimeout(pendingCalibration);
  pendingCalibration = null;
  cancelPendingAlignment();
  alignmentSample = releaseCalibration = null;
  alignmentDepthSamples = [];
  $('camera-calibration-value').textContent = '';
  syncCameraAlignmentButtons();
  updateCameraAlignment();
  setUsbCameraStatus('ปิดกล้อง USB แล้ว');
}

async function startUsbCamera(event) {
  event.preventDefault();
  if (usbCamera) return;
  if (isFilePreview) {
    setUsbCameraStatus('เปิดแดชบอร์ดผ่าน Start Dashboard.cmd เพื่อใช้กล้อง USB', true);
    return;
  }

  const stream = new AbortController();
  const index = $('usb-camera-index');
  const image = $('usb-camera-image');
  usbCamera = stream;
  index.disabled = true;
  $('usb-camera-start').disabled = true;
  $('usb-camera-stop').disabled = false;
  $('camera-alignment-motor-status').textContent = '';
  syncCameraAlignmentButtons();
  updateCameraAlignment();
  setUsbCameraStatus('กำลังเปิดกล้องและโหลดโมเดลตรวจจับ…');

  try {
    const response = await fetch(`./api/camera/usb?index=${index.valueAsNumber}`, {
      method: 'POST', signal: stream.signal
    });
    if (!response.ok) throw new Error((await response.json()).error);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    while (usbCamera === stream) {
      const {value, done} = await reader.read();
      if (usbCamera !== stream) return;
      if (done) throw new Error('read');
      const lines = (pending + value).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const data = JSON.parse(line);
        if (data.error) throw new Error(data.error);
        image.src = `data:image/jpeg;base64,${data.frame}`;
        image.hidden = false;
        $('usb-camera-placeholder').hidden = true;
        const bin = data.bin === null ? 'ยังไม่มีโมเดลตรวจจับถังขยะ' : data.bin ? 'ตรวจพบถังขยะ' : 'ไม่พบถังขยะ';
        setUsbCameraStatus(`${usbHandLabels.get(data.hand)} · ${bin}`);
        showUsbCameraCenters(data.gripCenter, data.carCenter);
        recordAlignmentFrame(data);
        updateCameraAlignment();
        clearTimeout(alignmentExpiry);
        const expiresAt = data.carCenter ? alignmentBinExpiresAt(data) : data.capturedAtMs + alignmentMaxAgeMs;
        if (expiresAt > Date.now()) alignmentExpiry = setTimeout(updateCameraAlignment, expiresAt - Date.now());
      }
    }
  } catch (error) {
    if (usbCamera === stream) {
      stopUsbCamera();
      setUsbCameraStatus(usbErrors.get(error.message) || 'เปิดภาพจากกล้อง USB ไม่สำเร็จ กรุณาลองใหม่', true);
    }
  }
}

const motorView = $('motor-control');
const motorSpeed = $('motor-speed');
const motorStatus = $('motor-status');
const motorStop = $('motor-stop');
const motorStopError = $('motor-stop-error');
const motorButtons = new Map([...motorView.querySelectorAll('[data-direction]')].map(button => [button.dataset.direction, button]));
const motorKeys = new Map([
  ['ArrowUp', 'forward'], ['ArrowDown', 'backward'],
  ['ArrowLeft', 'turn-left'], ['ArrowRight', 'turn-right'],
  ['KeyQ', 'turn-left'], ['KeyE', 'turn-right']
]);
// Keep the controls labeled by the resulting motion while remapping the ESP32 commands.
const motorDirectionCommands = new Map([
  ['backward', 'turn-left'], ['turn-left', 'backward'],
  ['forward', 'turn-right'], ['turn-right', 'forward']
]);
let motorHold = null;
let motorStopRequest = null;

function motorPwm() {
  const percent = motorSpeed.valueAsNumber;
  return 1 + Math.ceil((percent - 1) * 254 / 99);
}

function showMotorSpeed() {
  const speed = `${motorSpeed.value}%`;
  $('motor-speed-value').value = speed;
  $('motor-pwm').textContent = `PWM ${motorPwm()}`;
  motorSpeed.setAttribute('aria-valuetext', speed);
}

function setMotorStatus(message, error = false, alignment = false) {
  const target = alignment ? $('camera-alignment-motor-status') : motorStatus;
  target.textContent = message;
  target.toggleAttribute('data-error', error);
  motorStopError.hidden = true;
  motorStopError.textContent = '';
}

async function sendMotor(command, hold) {
  let path = command;
  if (hold) {
    const control = hold.direction ?? hold.button.dataset.direction;
    const direction = motorDirectionCommands.get(control) ?? control;
    path += `?${new URLSearchParams({direction, s: motorPwm()})}`;
  }
  const response = await fetch(`./api/motor/${path}`, {
    method: 'POST',
    headers: hold ? {'X-Motor-Session': hold.session} : undefined,
    keepalive: command === 'stop',
    signal: AbortSignal.timeout(700)
  });
  if (!response.ok) throw new Error('Motor command failed');
  return response;
}

async function openMotorSession() {
  const response = await sendMotor('stop');
  const {session} = await response.json();
  if (typeof session !== 'string' || !session) throw new Error('Missing motor session');
  return session;
}

function clearMotorHold() {
  clearInterval(motorHold.timer);
  clearTimeout(motorHold.trackingTimeout);
  delete motorHold.button.dataset.active;
  motorHold = null;
}

async function stopMotor({force = false, error = '', alignment = motorHold?.alignment ?? false} = {}) {
  if (isFilePreview || (!motorHold && !force)) return;
  if (motorHold) clearMotorHold();
  setMotorStatus(error || 'กำลังส่งคำสั่งหยุด…', Boolean(error), alignment);

  const request = sendMotor('stop');
  motorStopRequest = request;
  try {
    await request;
    if (motorStopRequest === request && !motorHold && !error) setMotorStatus('หยุดแล้ว', false, alignment);
  } catch {
    if (motorStopRequest === request && !motorHold) {
      const message = 'ส่งคำสั่งหยุดไม่สำเร็จ กรุณาตรวจการเชื่อมต่อกับ ESP32 แล้วกดใหม่';
      setMotorStatus(message, true, alignment);
      motorStopError.textContent = message;
      motorStopError.dataset.view = alignment ? 'camera' : 'motor-control';
      motorStopError.hidden = alignment ? location.hash === '#camera' && $('camera-source').value === 'usb' : !motorView.hidden;
    }
  } finally {
    if (motorStopRequest === request) motorStopRequest = null;
  }
}

function canDriveMotor(alignment = false) {
  const inView = alignment ? location.hash === '#camera' && $('camera-source').value === 'usb' : location.hash === '#motor-control';
  return !isFilePreview && inView && !document.hidden && document.hasFocus();
}

function checkCameraHold(hold, state) {
  if (hold.trackingLostAt != null && performance.now() - hold.trackingLostAt >= alignmentGapMs) {
    void stopMotor();
    return false;
  }
  if (state.direction === hold.direction) {
    clearTimeout(hold.trackingTimeout);
    hold.trackingTimeout = null;
    hold.trackingLostAt = null;
    return true;
  }
  if (state.trackingGap) {
    hold.trackingLostAt ??= performance.now();
    hold.recovering = true;
    hold.trackingTimeout ??= setTimeout(() => {
      if (motorHold !== hold) return;
      void stopMotor();
      updateCameraAlignment();
    }, alignmentGapMs);
  } else {
    void stopMotor();
  }
  return false;
}

async function driveMotor(hold) {
  if (motorHold !== hold) return;
  if (!canDriveMotor(hold.alignment)) return stopMotor();
  if (hold.alignment && !checkCameraHold(hold, cameraAlignmentState())) return;
  if (hold.inFlight) return;
  hold.inFlight = true;
  try {
    if (hold.recovering && hold.lastDriveAt != null && performance.now() - hold.lastDriveAt >= alignmentRearmMs) {
      const session = await openMotorSession();
      if (motorHold !== hold) return;
      hold.session = session;
      hold.lastDriveAt = null;
      if (!canDriveMotor(hold.alignment)) return stopMotor();
      if (!checkCameraHold(hold, cameraAlignmentState())) return;
    }
    hold.recovering = false;
    hold.lastDriveAt = performance.now();
    await sendMotor('drive', hold);
    if (motorHold === hold && !hold.driving) {
      hold.driving = true;
      setMotorStatus('กำลังขับ', false, hold.alignment);
    }
  } catch {
    if (motorHold === hold) void stopMotor({error: 'ส่งคำสั่งขับไม่สำเร็จ กรุณาตรวจการเชื่อมต่อกับ ESP32 แล้วกดใหม่'});
  } finally {
    hold.inFlight = false;
  }
}

async function startMotor(button, input) {
  if (motorHold || !canDriveMotor(input.alignment)) return;
  const hold = {button, ...input};
  motorHold = hold;
  button.dataset.active = '';
  setMotorStatus('กำลังเตรียมคำสั่งขับ…', false, hold.alignment);
  try {
    await motorStopRequest?.catch(() => {});
    if (motorHold !== hold) return;
    const session = await openMotorSession();
    if (motorHold !== hold) return;
    hold.session = session;
    hold.timer = setInterval(() => driveMotor(hold), 90);
    void driveMotor(hold);
  } catch {
    if (motorHold !== hold) return;
    clearMotorHold();
    setMotorStatus('เริ่มขับไม่ได้ กรุณาตรวจการเชื่อมต่อกับ ESP32 แล้วกดใหม่', true, hold.alignment);
  }
}

motorSpeed.addEventListener('input', showMotorSpeed);
showMotorSpeed();
for (const button of motorButtons.values()) {
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || motorHold) return;
    button.setPointerCapture(event.pointerId);
    void startMotor(button, {pointerId: event.pointerId});
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, event => {
      if (motorHold?.pointerId === event.pointerId) void stopMotor();
    });
  }
  button.addEventListener('contextmenu', event => event.preventDefault());
}
motorStop.addEventListener('pointerdown', event => {
  if (event.button === 0) void stopMotor({force: true});
});
motorStop.addEventListener('click', event => {
  if (event.detail === 0) void stopMotor({force: true});
});

const cameraAlign = $('camera-align');

function startCameraAlignment(input) {
  if (!releaseCalibration || motorHold || pendingCalibration || pendingAlignment || !canDriveMotor(true)) return;
  const state = cameraAlignmentState();
  if (state.direction) {
    void startMotor(cameraAlign, {...input, direction: state.direction, alignment: true});
  } else if (!state.sample) {
    const timeout = setTimeout(() => {
      cancelPendingAlignment();
      updateCameraAlignment();
    }, 1000);
    pendingAlignment = {input, timeout};
    setMotorStatus('', false, true);
    updateCameraAlignment();
  }
}

$('camera-calibrate').addEventListener('click', () => {
  if (!usbCamera || motorHold) return;
  cancelPendingAlignment();
  clearTimeout(pendingCalibration);
  pendingCalibration = setTimeout(() => {
    pendingCalibration = null;
    setMotorStatus('ยังไม่เห็นทั้งมือและถังพร้อมกัน กรุณาจัดให้อยู่ในภาพแล้วกดบันทึกใหม่', true, true);
    updateCameraAlignment();
  }, 2000);
  setMotorStatus('', false, true);
  updateCameraAlignment();
});
cameraAlign.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || motorHold) return;
  cameraAlign.setPointerCapture(event.pointerId);
  startCameraAlignment({pointerId: event.pointerId});
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  cameraAlign.addEventListener(type, event => {
    if (pendingAlignment?.input.pointerId === event.pointerId) {
      cancelPendingAlignment();
      updateCameraAlignment();
    }
    if (motorHold?.alignment && motorHold.pointerId === event.pointerId) void stopMotor();
  });
}
cameraAlign.addEventListener('contextmenu', event => event.preventDefault());
function stopCameraAlignment() {
  cancelPendingAlignment();
  updateCameraAlignment();
  void stopMotor({force: true, alignment: true});
}
$('camera-align-stop').addEventListener('pointerdown', event => {
  if (event.button === 0) stopCameraAlignment();
});
$('camera-align-stop').addEventListener('click', event => {
  if (event.detail === 0) stopCameraAlignment();
});

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const activationKey = event.key === 'Enter' || event.key === ' ';
  if (canDriveMotor(true)) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) stopCameraAlignment();
    } else if (activationKey && event.target === cameraAlign) {
      event.preventDefault();
      if (!event.repeat) startCameraAlignment({key: event.code || event.key});
    }
    return;
  }
  if (!canDriveMotor()) return;
  if (event.key === 'Escape' || (activationKey && event.target === motorStop)) {
    event.preventDefault();
    if (!event.repeat) void stopMotor({force: true});
    return;
  }
  if (event.target === motorSpeed) return;
  const direction = activationKey ? event.target.dataset?.direction : motorKeys.get(event.code);
  const button = motorButtons.get(direction);
  if (!button) return;
  event.preventDefault();
  if (!event.repeat) void startMotor(button, {key: event.code || event.key});
});
window.addEventListener('keyup', event => {
  const key = event.code || event.key;
  if (pendingAlignment?.input.key === key) {
    cancelPendingAlignment();
    updateCameraAlignment();
  }
  if (motorHold?.key === key) void stopMotor();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) void stopMotor(); });
window.addEventListener('blur', () => {
  if (pendingAlignment) {
    cancelPendingAlignment();
    updateCameraAlignment();
  }
  void stopMotor();
});
window.addEventListener('pagehide', () => { void stopMotor(); });

if (isFilePreview) {
  for (const button of [...motorButtons.values(), motorStop]) button.disabled = true;
  setMotorStatus('เปิดแดชบอร์ดผ่าน Start Dashboard.cmd เพื่อควบคุมรถ', true);
}

function navigate() {
  const requested = location.hash.slice(1);
  const view = ['overview', 'history', 'camera', 'motor-control'].includes(requested) ? requested : 'overview';
  if (motorHold && view !== (motorHold.alignment ? 'camera' : 'motor-control')) void stopMotor();
  const useUsbCamera = $('camera-source').value === 'usb';
  if (view !== 'camera' || !useUsbCamera) stopUsbCamera();
  $('network-camera-panel').hidden = useUsbCamera;
  $('usb-camera-panel').hidden = !useUsbCamera;
  for (const section of document.querySelectorAll('[data-view]')) section.hidden = section.id !== view;
  const showsStopError = view === motorStopError.dataset.view && (view !== 'camera' || useUsbCamera);
  motorStopError.hidden = showsStopError || !motorStopError.textContent;
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  renderCamera($('camera-preview'), view === 'overview', 'ยังไม่ได้ตั้งค่ากล้อง');
  renderCamera($('camera-stream'), view === 'camera' && !useUsbCamera, 'ใส่ URL ของภาพ JPEG หรือสตรีม MJPEG');
}

$('source').value = mode;
$('source').addEventListener('change', () => {
  mode = $('source').value;
  if (mode === 'firebase') startFirebase();
  else stopFirebase();
  if (mode === 'sample') paint(sample, sampleUpdatedAt, 'sample');
  else if (mode === 'firebase') renderHistory();
  else if (isFilePreview) paint(sample, null, 'fallback');
  else paint(lastReading?.data, lastReading?.at, 'waiting');
  renderHistory();
});
$('history-filters').addEventListener('submit', event => event.preventDefault());
$('history-filters').addEventListener('input', renderHistory);
$('history-filters').addEventListener('reset', () => setTimeout(renderHistory, 0));
$('camera-url').value = cameraUrl;
$('camera-form').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const url = new URL($('camera-url').value.trim());
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid camera URL');
    cameraUrl = url.href;
    save(cameraKey, cameraUrl);
    $('camera-status').textContent = 'กำลังเปิดภาพจากกล้อง';
    navigate();
  } catch { $('camera-status').textContent = 'ใช้ URL ที่ขึ้นต้นด้วย http:// หรือ https://'; }
});
$('camera-clear').addEventListener('click', () => {
  cameraUrl = '';
  save(cameraKey, '');
  $('camera-url').value = '';
  $('camera-status').textContent = '';
  navigate();
});
$('camera-source').addEventListener('change', navigate);
$('usb-camera-form').addEventListener('submit', startUsbCamera);
$('usb-camera-stop').addEventListener('click', stopUsbCamera);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopUsbCamera(); });
window.addEventListener('pagehide', stopUsbCamera);
window.addEventListener('pagehide', stopFirebase);
window.addEventListener('hashchange', navigate);
paint(mode === 'sample' ? sample : null, mode === 'sample' ? sampleUpdatedAt : null, mode === 'sample' ? 'sample' : 'waiting');
renderHistory();
navigate();
poll();
