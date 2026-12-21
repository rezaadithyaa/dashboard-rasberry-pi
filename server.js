#!/usr/bin/env node
/**
 * SmokeGuard Pi - Server Backend Node.js (Express)
 * =============================================================================
 * Mengintegrasikan:
 *   - Pembacaan sensor MQ-2 & Flame Sensor via GPIO (hardware.js)
 *   - Algoritma filter derau & histeresis pemulihan (engine.js)
 *   - Penyimpanan riwayat kejadian ke Database (database.js)
 *   - Pengiriman notifikasi Telegram / Webhook / WA (apiService.js)
 *   - Server dasbor web & REST API (kompatibel 100% dengan static/index.html)
 * =============================================================================
 */
'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const path = require('node:path');
const express = require('express');

const config = require('./config');
const database = require('./database');
const apiService = require('./apiService');
const { Hardware, LABEL } = require('./hardware');
const { Engine, SEV } = require('./engine');

const hw = new Hardware();
const engine = new Engine(hw);

// =============================================================================
// LOGIKA TRANSISI STATUS & NOTIFIKASI
// =============================================================================
async function saatBerubah(prev, next) {
  // 1. Alarm lokal aktif terlebih dahulu (tidak menunggu internet)
  hw.aturAlarm(next);

  const { validasi: n, pulih } = engine.cfg;
  const mqAktif = engine.run.mq >= n;

  let note;
  if (next === 'bahaya') {
    note = 'Flame sensor tervalidasi' + (mqAktif ? ' · MQ-2 juga melewati ambang' : '');
  } else if (next === 'waspada') {
    note =
      prev === 'bahaya'
        ? 'Flame normal stabil · MQ-2 masih melewati ambang'
        : 'Ambang MQ-2 tervalidasi';
  } else {
    note = `Sensor normal stabil selama ${pulih} sampel, alarm berhenti`;
  }

  // 2. Catat peristiwa ke Database
  const eventId = await database.catatPeristiwa(next, note);
  console.log(`[STATUS] ${prev.toUpperCase()} -> ${next.toUpperCase()} (ID: ${eventId}) | ${note}`);

  // 3. Kirim notifikasi API eksternal bila tingkat bahaya meningkat
  if (SEV[next] > SEV[prev]) {
    const now = Date.now();
    const online = engine.online;
    const tertahan = now - engine.lastTgMs < engine.cfg.jeda_telegram * 1000;

    if (!online) {
      engine.tg = { state: 'gagal', t: now, msg: 'jaringan terputus' };
      await database.tambahCatatan(eventId, ' · Notifikasi gagal (jaringan terputus)');
    } else if (tertahan) {
      engine.tg = { state: 'ditahan', t: now, msg: 'ditahan' };
      await database.tambahCatatan(eventId, ' · Notifikasi ditahan (batas pesan berulang)');
    } else {
      engine.lastTgMs = now;
      apiService.dispatchNotifikasi(
        eventId,
        next,
        LABEL[next],
        note,
        (ok, msg) => engine.updateTgStatus(ok, msg)
      );
    }
  }
}

// =============================================================================
// LOOP PEMBACAAN SENSOR & WATCHDOG JARINGAN
// =============================================================================
let sensorTimer = null;
let netTimer = null;

function startSensorLoop() {
  const mulaiMs = Date.now();
  const intervalMs = Math.max(200, Math.round(config.INTERVAL_S * 1000));
  console.log(`[SENSOR] Loop pembacaan sensor dimulai (interval ${config.INTERVAL_S}d).`);

  sensorTimer = setInterval(async () => {
    const elapsedS = (Date.now() - mulaiMs) / 1000;
    const sisa = Math.max(0, Math.floor(config.MQ2_WARMUP_S - elapsedS));
    let { mq, flame } = hw.bacaSensor();
    if (sisa > 0) {
      mq = false; // Abaikan MQ-2 selama pemanasan heater awal
    }
    engine.warmup = sisa;

    const change = engine.tentukanStatus(mq, flame);
    if (change) {
      await saatBerubah(change.prev, change.next);
    }
  }, intervalMs);
}

function cekKoneksiInternet() {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(3000);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(53, '1.1.1.1');
  });
}

function startNetworkWatchdog() {
  const check = async () => {
    const online = await cekKoneksiInternet();
    const berubah = online !== engine.online;
    engine.online = online;

    if (berubah) {
      engine.tg = {
        state: online ? 'siap' : 'offline',
        t: engine.tg.t,
        msg: '',
      };
      const pesan = online
        ? 'Koneksi internet pulih · Notifikasi API siap kembali'
        : 'Koneksi internet terputus · sensor dan alarm lokal tetap bekerja';
      await database.catatPeristiwa('sistem', pesan);
      console.log(`[NET] ${pesan}`);
    }
  };

  check();
  netTimer = setInterval(check, Math.max(5000, config.NET_CHECK_S * 1000));
}

// =============================================================================
// EXPRESS WEB SERVER & REST API
// =============================================================================
const app = express();
app.use(express.json());

const staticDir = path.join(__dirname, 'static');
app.use('/css', express.static(path.join(staticDir, 'css')));
app.use('/static', express.static(staticDir));
app.use(express.static(staticDir));

// Halaman utama dasbor
app.get('/', (req, res) => {
  res.sendFile(path.join(staticDir, 'index.html'));
});

// Status real-time
app.get('/api/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(engine.snapshot());
});

// Riwayat kejadian (JSON)
app.get('/api/log', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const limit = req.query.limit ? Number.parseInt(req.query.limit, 10) : 100;
  const rows = await database.ambilPeristiwa(Number.isNaN(limit) ? 100 : limit);
  res.json(rows);
});

// Ekspor riwayat kejadian (CSV)
function csvEscape(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function formatCsvDate(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

app.get('/api/log.csv', async (req, res) => {
  const rows = await database.ambilPeristiwa(500);
  const lines = ['waktu,status,catatan'];
  for (const e of rows.reverse()) {
    lines.push(
      [
        csvEscape(formatCsvDate(e.t)),
        csvEscape(LABEL[e.status] || 'Sistem'),
        csvEscape(e.note),
      ].join(',')
    );
  }
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename=smokeguard-log.csv');
  res.send(lines.join('\n') + '\n');
});

// Verifikasi token admin secara timing-safe
function isAdminValid(req) {
  if (!config.ADMIN_TOKEN) return false;
  const sent = req.get('X-Admin-Token') || '';
  const a = Buffer.from(sent, 'utf8');
  const b = Buffer.from(config.ADMIN_TOKEN, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Ubah ambang filter derau (dilindungi ADMIN_TOKEN)
app.post('/api/config', async (req, res) => {
  if (!isAdminValid(req)) {
    return res.status(403).json({ error: 'Token admin tidak valid atau belum diatur di .env' });
  }

  const data = req.body && typeof req.body === 'object' ? req.body : {};
  const updated = {};

  for (const [key, [lo, hi]] of Object.entries(config.LIMITS)) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      const val = Number(data[key]);
      if (!Number.isInteger(val) || val < lo || val > hi) {
        return res.status(400).json({ error: `Nilai ${key} harus bilangan bulat antara ${lo} dan ${hi}` });
      }
      updated[key] = val;
    }
  }

  Object.assign(engine.cfg, updated);
  const summary = Object.entries(updated)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  if (summary) {
    await database.catatPeristiwa('sistem', `Pengaturan diubah admin: ${summary}`);
  }
  return res.json(engine.snapshot().config);
});

// Simulasi sensor (hanya aktif di mode simulasi)
app.post('/api/sim', (req, res) => {
  if (!hw.simulated) {
    return res.status(404).json({ error: 'Endpoint simulasi hanya tersedia pada mode simulasi' });
  }
  const data = req.body && typeof req.body === 'object' ? req.body : {};
  for (const key of ['mq', 'flame']) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      hw.sim[key] = Boolean(data[key]);
    }
  }
  return res.json({ ...hw.sim });
});

// Uji kirim notifikasi API eksternal
app.post('/api/test-alert', async (req, res) => {
  if (config.ADMIN_TOKEN && !isAdminValid(req)) {
    return res.status(403).json({ error: 'Token admin tidak valid' });
  }
  const results = await apiService.testApiConnection();
  return res.json({
    status: 'ok',
    message: 'Uji coba pengiriman API dijalankan',
    results,
  });
});

// Diagnostik perangkat keras, database, dan API
app.get('/api/diagnostics', async (req, res) => {
  const db = await database.testDbConnection();
  res.json({
    runtime: `Node.js ${process.version}`,
    hardware: {
      mode: hw.mode,
      gpio_available: !hw.simulated,
      simulated: hw.simulated,
      mq2_pin: config.MQ2_PIN,
      flame_pin: config.FLAME_PIN,
      led_pin: config.LED_PIN,
      buzzer_pin: config.BUZZER_PIN,
    },
    database: {
      type: config.DB_TYPE,
      status: db.ok ? 'connected' : 'error',
      message: db.message,
    },
    api_services: {
      telegram: Boolean(config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_CHAT_ID),
      webhook: Boolean(config.EXTERNAL_API_URL),
      whatsapp: Boolean(config.WHATSAPP_API_URL && config.WHATSAPP_TOKEN),
    },
    system: {
      location: config.LOCATION_NAME,
      internet_online: engine.online,
    },
  });
});

// =============================================================================
// ENTRY POINT & GRACEFUL SHUTDOWN
// =============================================================================
let server = null;

async function shutdown(signal) {
  console.log(`\n[SYS] Menerima ${signal}, mematikan SmokeGuard Pi dengan aman...`);
  if (sensorTimer) clearInterval(sensorTimer);
  if (netTimer) clearInterval(netTimer);
  hw.cleanup();
  await database.closeDb();
  if (server) {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  } else {
    process.exit(0);
  }
}

async function main() {
  await database.initDb();

  const pesanMulai = hw.simulated
    ? 'Sistem dimulai (Node.js · Mode Simulasi - GPIO tidak aktif)'
    : `Sistem SmokeGuard Pi dimulai (Node.js · ${hw.mode}) · MQ-2 pemanasan (${config.MQ2_WARMUP_S}d)`;
  await database.catatPeristiwa('sistem', pesanMulai);

  startSensorLoop();
  startNetworkWatchdog();

  server = app.listen(config.PORT, config.HOST, () => {
    console.log('==============================================================');
    console.log(`SmokeGuard Pi (Node.js ${process.version})`);
    console.log(`Dasbor Web       : http://${config.HOST === '0.0.0.0' ? 'localhost' : config.HOST}:${config.PORT}`);
    console.log(`Lokasi           : ${config.LOCATION_NAME}`);
    console.log(`Tipe Database    : ${config.DB_TYPE.toUpperCase()}`);
    console.log(`Mode Perangkat   : ${hw.simulated ? 'SIMULASI' : `GPIO (${hw.mode})`}`);
    console.log('==============================================================');
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// Export untuk pengujian otomatis
module.exports = { app, engine, hw, main, startSensorLoop, shutdown };

if (require.main === module) {
  main().catch((err) => {
    console.error('[FATAL] Gagal memulai SmokeGuard Pi:', err);
    process.exit(1);
  });
}
