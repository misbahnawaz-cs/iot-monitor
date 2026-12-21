/* ==========================================================
   SmartHome IoT Monitor
   Author: Misbah Nawaz

   A real IoT system has three parts:
     1. A DEVICE with sensors that sends readings (telemetry)
     2. A CLOUD HUB that receives the messages
     3. An APP that shows the data and sends commands back
   Here all three run in the browser: a simulated device sends
   one JSON message per second, and the dashboard checks it
   against limits, runs automation rules and looks for anomalies.
   ========================================================== */

const DEVICE_ID = "living-room-01";
const TICK_MS = 1000;            // one message per second
const HISTORY = 60;              // points kept for the chart (1 minute)
const ANOMALY_WINDOW = 30;       // readings used for the rolling average
const Z_LIMIT = 3;               // how many standard deviations count as unusual

/* Each sensor: unit, warning/alert limits and a short label */
const SENSORS = {
  temperature: { label: "Temperature", unit: "°C",  decimals: 1, warn: 30,   alert: 33,   min: 15,  max: 40 },
  humidity:    { label: "Humidity",    unit: "%",   decimals: 0, warn: 70,   alert: 80,   min: 0,   max: 100 },
  co2:         { label: "CO₂",         unit: "ppm", decimals: 0, warn: 1000, alert: 1500, min: 300, max: 2000 },
  light:       { label: "Light",       unit: "lux", decimals: 0, warn: null, alert: null, min: 0,   max: 600 },
};

/* ---------- 1. The simulated device ---------- */

const device = {
  state: { temperature: 27, humidity: 55, co2: 650, light: 80 },
  actuators: { fan: false, windowOpen: false, lights: false },
  fault: 0,                      // seconds left of a simulated sensor fault
};

const noise = size => (Math.random() - 0.5) * size;
// move a value a small step towards a target, so readings change smoothly
const drift = (value, target, rate) => value + (target - value) * rate;

function readSensors() {
  const s = device.state, a = device.actuators;

  // The room warms up slowly; the fan and open window cool it down
  const tempTarget = a.fan ? 25 : a.windowOpen ? 27 : 32;
  s.temperature = drift(s.temperature, tempTarget, 0.04) + noise(0.3);

  // People breathing raise CO₂; fresh air from the window lowers it
  const co2Target = a.windowOpen ? 450 : a.fan ? 900 : 1400;
  s.co2 = drift(s.co2, co2Target, 0.05) + noise(20);

  // Humidity moves towards outdoor air when the window is open
  s.humidity = drift(s.humidity, a.windowOpen ? 60 : 50, 0.03) + noise(1.5);

  // Light jumps when the lights are switched
  s.light = drift(s.light, a.lights ? 380 : 70, 0.4) + noise(8);

  const reading = { ...s };
  // A faulty sensor sends wild temperature values for a few seconds
  if (device.fault > 0) { reading.temperature += 9 + noise(4); device.fault--; }

  for (const key in SENSORS) {
    const { min, max } = SENSORS[key];
    reading[key] = Math.min(max, Math.max(min, reading[key]));
  }
  return reading;
}

// Builds the JSON message a device would send to a cloud IoT hub
function makeTelemetryMessage(reading) {
  const r = k => Number(reading[k].toFixed(SENSORS[k].decimals));
  return {
    deviceId: DEVICE_ID,
    messageId: ++messageCount,
    timestamp: new Date().toISOString(),
    telemetry: { temperature: r("temperature"), humidity: r("humidity"), co2: r("co2"), light: r("light") },
    actuators: { ...device.actuators },
  };
}

/* ---------- 2. The dashboard (cloud side) ---------- */

let messageCount = 0;
let paused = false;
// After a command, the sensors it affects change fast on purpose,
// so anomaly checks for those sensors wait a few seconds.
const AFFECTS = { fan: ["co2"], windowOpen: ["co2", "humidity"], lights: ["light"] };
const settle = { temperature: 0, humidity: 0, co2: 0, light: 0 };
let selected = "temperature";
const history = { temperature: [], humidity: [], co2: [], light: [] };  // {value, anomaly}
const lastLevel = {};            // last status of each sensor, so alerts are not repeated
const messages = [];             // latest JSON messages

function levelOf(key, value) {
  const { warn, alert } = SENSORS[key];
  if (alert !== null && value >= alert) return "alert";
  if (warn !== null && value >= warn) return "warning";
  return "normal";
}

/* Anomaly detection with a z-score:
   z = (value - average) / standard deviation
   It says how far a reading is from the recent normal. Values
   more than 3 standard deviations away are very unlikely, so we
   flag them as anomalies (for example, a broken sensor).        */
function isAnomaly(key, value) {
  const recent = history[key].filter(p => !p.anomaly).slice(-ANOMALY_WINDOW).map(p => p.value);
  if (recent.length < 15) return false;                 // not enough data yet
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  const variance = recent.reduce((a, b) => a + (b - mean) ** 2, 0) / recent.length;
  const std = Math.max(Math.sqrt(variance), SENSORS[key].max * 0.01);  // avoid dividing by ~0
  return Math.abs(value - mean) / std > Z_LIMIT;
}

function addAlert(type, text) {
  const list = document.getElementById("alerts");
  if (list.firstElementChild && list.firstElementChild.classList.contains("muted")) list.innerHTML = "";
  const li = document.createElement("li");
  li.className = type;
  li.innerHTML = `<time>${new Date().toLocaleTimeString()}</time>${text}`;
  list.prepend(li);
  while (list.children.length > 40) list.lastElementChild.remove();
}

/* Automation rules: the "if this, then that" logic of smart homes */
// Rules ignore readings flagged as anomalies, so a broken sensor
// cannot switch devices on and off.
function runAutomation(t, suspect) {
  if (!document.getElementById("autoMode").checked) return;
  if (suspect.temperature || suspect.co2) return;
  if (t.temperature > 30 && !device.actuators.fan) sendCommand("fan", true, "Rule: temperature above 30 °C, fan turned on");
  if (t.temperature < 26 && device.actuators.fan) sendCommand("fan", false, "Rule: temperature back to normal, fan turned off");
  if (t.co2 > 1000 && !device.actuators.windowOpen) sendCommand("windowOpen", true, "Rule: CO₂ above 1000 ppm, window opened");
  if (t.co2 < 600 && device.actuators.windowOpen) sendCommand("windowOpen", false, "Rule: air is fresh again, window closed");
}

// A cloud-to-device command: changes the device and updates the switch
function sendCommand(actuator, on, reason) {
  device.actuators[actuator] = on;
  for (const key of AFFECTS[actuator]) settle[key] = 6;
  document.getElementById(actuator).checked = on;
  if (reason) addAlert("info", reason);
}

function handleMessage(msg) {
  const t = msg.telemetry;
  const suspect = {};            // readings that look like sensor faults
  for (const key in SENSORS) {
    const value = t[key];
    const anomaly = settle[key] === 0 && isAnomaly(key, value);
    if (settle[key] > 0) settle[key]--;
    if (anomaly) suspect[key] = true;
    history[key].push({ value, anomaly });
    if (history[key].length > HISTORY) history[key].shift();

    if (anomaly) addAlert("anomaly", `Anomaly: unusual ${SENSORS[key].label} reading of ${value} ${SENSORS[key].unit}. Possible sensor fault.`);

    const level = levelOf(key, value);
    // a reading flagged as an anomaly is not trusted, so it raises no limit alert
    if (!anomaly && level !== lastLevel[key] && level !== "normal" && lastLevel[key] !== undefined) {
      addAlert(level, `${level === "alert" ? "Alert" : "Warning"}: ${SENSORS[key].label} is ${value} ${SENSORS[key].unit}`);
    }
    if (!anomaly) lastLevel[key] = level;

    document.getElementById("v-" + key).textContent = value;
    const badge = document.getElementById("b-" + key);
    badge.textContent = anomaly ? "Anomaly" : level[0].toUpperCase() + level.slice(1);
    badge.className = "badge " + (anomaly ? "alert" : level);
  }

  runAutomation(t, suspect);

  messages.unshift(msg);
  if (messages.length > 5) messages.pop();
  // newest message in full (easy to read), older ones as one short line each
  const older = messages.slice(1).map(m =>
    `#${m.messageId}  ${m.timestamp.slice(11, 19)}  ` +
    Object.entries(m.telemetry).map(([k, v]) => `${k}: ${v}`).join(", "));
  document.getElementById("log").textContent =
    JSON.stringify(messages[0], null, 2) + (older.length ? "\n\nEarlier messages:\n" + older.join("\n") : "");
  document.getElementById("msgCount").textContent = messageCount;
  drawChart();
}

/* ---------- 3. The live chart (drawn on a canvas) ---------- */

const canvas = document.getElementById("chart");
const ctx = canvas.getContext("2d");

function drawChart() {
  const W = canvas.width, H = canvas.height, pad = { l: 50, r: 14, t: 14, b: 24 };
  const cfg = SENSORS[selected], points = history[selected];
  const values = points.map(p => p.value);
  let lo = Math.min(...values, cfg.warn ?? Infinity), hi = Math.max(...values, cfg.alert ?? -Infinity);
  if (!isFinite(lo)) { lo = cfg.min; hi = cfg.max; }
  const span = (hi - lo) || 1;
  lo -= span * 0.1; hi += span * 0.1;

  const x = i => pad.l + (i / (HISTORY - 1)) * (W - pad.l - pad.r);
  const y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);

  ctx.clearRect(0, 0, W, H);
  ctx.font = "12px Segoe UI, Arial";

  // grid and axis labels
  ctx.fillStyle = "#64748b"; ctx.strokeStyle = "#1e293b"; ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const v = lo + ((hi - lo) * g) / 4, gy = y(v);
    ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(W - pad.r, gy); ctx.stroke();
    ctx.fillText(v.toFixed(cfg.decimals), 6, gy + 4);
  }
  ctx.fillText("60 s ago", pad.l, H - 6);
  ctx.fillText("now", W - pad.r - 24, H - 6);

  // warning and alert limits
  const limit = (v, colour) => {
    if (v === null || v < lo || v > hi) return;
    ctx.setLineDash([6, 5]); ctx.strokeStyle = colour;
    ctx.beginPath(); ctx.moveTo(pad.l, y(v)); ctx.lineTo(W - pad.r, y(v)); ctx.stroke();
    ctx.setLineDash([]);
  };
  limit(cfg.warn, "#fbbf24"); limit(cfg.alert, "#f87171");

  // readings (newest on the right)
  const offset = HISTORY - points.length;
  ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2; ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, x(i + offset), y(p.value)));
  ctx.stroke();

  // circle the anomalies
  ctx.strokeStyle = "#f87171"; ctx.lineWidth = 2;
  points.forEach((p, i) => {
    if (!p.anomaly) return;
    ctx.beginPath(); ctx.arc(x(i + offset), y(p.value), 7, 0, Math.PI * 2); ctx.stroke();
  });
}

/* ---------- Buttons and switches ---------- */

document.querySelectorAll(".sensor").forEach(card => card.addEventListener("click", () => {
  document.querySelectorAll(".sensor").forEach(c => c.classList.remove("selected"));
  card.classList.add("selected");
  selected = card.dataset.metric;
  document.getElementById("chartTitle").textContent = SENSORS[selected].label;
  drawChart();
}));
document.querySelector('.sensor[data-metric="temperature"]').classList.add("selected");

for (const id of ["fan", "windowOpen", "lights"]) {
  document.getElementById(id).addEventListener("change", e => {
    const names = { fan: "Fan", windowOpen: "Window", lights: "Lights" };
    const state = id === "windowOpen" ? (e.target.checked ? "opened" : "closed") : (e.target.checked ? "on" : "off");
    sendCommand(id, e.target.checked, `Command sent: ${names[id]} ${state}`);
  });
}

document.getElementById("pauseBtn").addEventListener("click", e => {
  paused = !paused;
  e.target.textContent = paused ? "Resume stream" : "Pause stream";
  document.getElementById("connDot").classList.toggle("on", !paused);
  document.getElementById("connText").innerHTML = `Device <b>${DEVICE_ID}</b> ${paused ? "paused" : "streaming"}`;
});

document.getElementById("spikeBtn").addEventListener("click", () => {
  device.fault = 3;
  addAlert("info", "Test: a temperature sensor fault was simulated for 3 seconds");
});

document.getElementById("clearAlerts").addEventListener("click", () => {
  document.getElementById("alerts").innerHTML = '<li class="muted">No alerts yet.</li>';
});

// Export the chart history as a CSV file (opens in Excel)
document.getElementById("csvBtn").addEventListener("click", () => {
  const rows = ["second,temperature_c,humidity_pct,co2_ppm,light_lux"];
  const n = history.temperature.length;
  for (let i = 0; i < n; i++) {
    rows.push([i - n + 1, ...Object.keys(SENSORS).map(k => history[k][i].value)].join(","));
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" }));
  link.download = "iot-sensor-data.csv";
  link.click();
});

/* ---------- Start: pre-fill a few seconds, then stream ---------- */

for (let i = 0; i < 20; i++) handleMessage(makeTelemetryMessage(readSensors()));
setInterval(() => { if (!paused) handleMessage(makeTelemetryMessage(readSensors())); }, TICK_MS);
