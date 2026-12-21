/**
 * SmokeGuard Pi - Modul Layanan API Eksternal & Notifikasi (Node.js)
 * =============================================================================
 * Menggunakan `fetch` bawaan Node.js (tanpa perlu axios/node-fetch).
 * TEMPAT MENGISI & MENGHUBUNGKAN API PIHAK KETIGA:
 *   1. Telegram Bot API (notifikasi darurat ke HP)
 *   2. Webhook / REST API Cloud (kirim event ke backend/IoT cloud Anda)
 *   3. WhatsApp Gateway API (Fonnte, Wablas, dll.)
 *
 * Semua panggilan berjalan async di latar belakang sehingga kegagalan jaringan
 * TIDAK mengganggu pembacaan sensor GPIO maupun alarm lokal di Raspberry Pi.
 * =============================================================================
 */
'use strict';

const config = require('./config');
const database = require('./database');

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatWaktu(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

// =============================================================================
// 1. TELEGRAM BOT API
// =============================================================================
async function kirimTelegram(teks) {
  const token = config.TELEGRAM_BOT_TOKEN;
  const chatId = config.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    return { ok: false, message: 'belum dikonfigurasi' };
  }

  try {
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: teks,
        parse_mode: 'HTML',
      }),
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) {
      console.warn(`[API] Telegram gagal: HTTP ${res.status}`);
      return { ok: false, message: `gagal (HTTP ${res.status})` };
    }
    return { ok: true, message: 'terkirim' };
  } catch (err) {
    const isTimeout = err.name === 'TimeoutError' || err.name === 'AbortError';
    console.warn(`[API] Telegram ${isTimeout ? 'timeout' : 'gagal'}:`, err.message);
    return { ok: false, message: isTimeout ? 'timeout' : 'gagal' };
  }
}

// =============================================================================
// 2. WEBHOOK / REST API CLOUD
// =============================================================================
async function kirimWebhook(data) {
  const endpoint = config.EXTERNAL_API_URL;
  const apiKey = config.EXTERNAL_API_KEY;

  if (!endpoint) {
    return { ok: false, message: 'belum dikonfigurasi' };
  }

  try {
    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'SmokeGuard-Pi-Node/1.0',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
      headers['X-API-Key'] = apiKey;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      return { ok: true, message: `HTTP ${res.status}` };
    }
    return { ok: false, message: `HTTP ${res.status}` };
  } catch (err) {
    console.warn('[API] Webhook gagal:', err.message);
    return { ok: false, message: 'koneksi gagal' };
  }
}

// =============================================================================
// 3. WHATSAPP GATEWAY API (OPSIONAL)
// =============================================================================
async function kirimWhatsapp(pesan) {
  const apiUrl = config.WHATSAPP_API_URL;
  const token = config.WHATSAPP_TOKEN;
  const target = config.WHATSAPP_TARGET_PHONE;

  if (!apiUrl || !token) {
    return { ok: false, message: 'belum dikonfigurasi' };
  }

  try {
    const body = new URLSearchParams({ target, message: pesan });
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: { Authorization: token },
      body,
      signal: AbortSignal.timeout(6000),
    });

    if (res.ok) {
      return { ok: true, message: 'terkirim' };
    }
    return { ok: false, message: `HTTP ${res.status}` };
  } catch (err) {
    console.warn('[API] WhatsApp API gagal:', err.message);
    return { ok: false, message: 'gagal' };
  }
}

// =============================================================================
// 4. ORKESTRASI NOTIFIKASI TAHAN KEGAGALAN (NON-BLOCKING)
// =============================================================================
function buatPesanDarurat(statusLabel, lokasi, extraInfo = '') {
  const waktuStr = formatWaktu();
  return (
    `<b>[SmokeGuard Pi - PERINGATAN]</b>\n` +
    `<b>Status:</b> ${escapeHtml(statusLabel)}\n` +
    `<b>Lokasi:</b> ${escapeHtml(lokasi)}\n` +
    `<b>Waktu:</b> ${waktuStr}\n` +
    `<b>Keterangan:</b> ${escapeHtml(extraInfo)}\n\n` +
    `<i>Tindakan: Segera periksa lokasi dengan aman dan hubungi pemadam bila perlu.</i>\n` +
    `Purwarupa Pembelajaran IoT ITENAS 2026`
  );
}

async function jalankanNotifikasi(eventId, status, statusLabel, note, callbackEngine) {
  const pesan = buatPesanDarurat(statusLabel, config.LOCATION_NAME, note);
  const catatanTambahan = [];

  // 1. Telegram
  const tg = await kirimTelegram(pesan);
  if (tg.ok) {
    catatanTambahan.push('Telegram terkirim');
  } else if (tg.message !== 'belum dikonfigurasi') {
    catatanTambahan.push(`Telegram ${tg.message}`);
  }
  if (typeof callbackEngine === 'function') {
    callbackEngine(tg.ok, tg.message);
  }

  // 2. Webhook Cloud (jika diisi)
  if (config.EXTERNAL_API_URL) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const dateIso =
      `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
      `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    const wh = await kirimWebhook({
      source: 'smokeguard-pi',
      location: config.LOCATION_NAME,
      status,
      status_label: statusLabel,
      note,
      timestamp: now.getTime(),
      date: dateIso,
    });
    catatanTambahan.push(wh.ok ? `Webhook ${wh.message}` : `Webhook gagal (${wh.message})`);
  }

  // 3. WhatsApp Gateway (jika diisi)
  if (config.WHATSAPP_API_URL) {
    const waTeks =
      `[SmokeGuard Pi] ${statusLabel}\n` +
      `Lokasi: ${config.LOCATION_NAME}\n` +
      `Waktu: ${formatWaktu()}\n` +
      `${note}`;
    const wa = await kirimWhatsapp(waTeks);
    catatanTambahan.push(wa.ok ? 'WA terkirim' : `WA gagal (${wa.message})`);
  }

  if (catatanTambahan.length > 0 && eventId) {
    await database.tambahCatatan(eventId, ' · ' + catatanTambahan.join(' · '));
  }
}

/**
 * Menjalankan pengiriman notifikasi di background (fire-and-forget)
 * agar tidak memblokir loop sensor GPIO.
 */
function dispatchNotifikasi(eventId, status, statusLabel, note, callbackEngine) {
  jalankanNotifikasi(eventId, status, statusLabel, note, callbackEngine).catch((err) => {
    console.error('[API] Kesalahan tidak terduga saat mengirim notifikasi:', err.message);
  });
}

async function testApiConnection() {
  const results = {};

  if (config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_CHAT_ID) {
    const tg = await kirimTelegram('<b>[SmokeGuard Pi]</b> Uji coba koneksi API (Node.js) berhasil!');
    results.telegram = { configured: true, success: tg.ok, message: tg.message };
  } else {
    results.telegram = { configured: false, message: 'Belum dikonfigurasi di .env' };
  }

  if (config.EXTERNAL_API_URL) {
    const wh = await kirimWebhook({ event: 'ping', test: true, ts: Date.now() });
    results.webhook = { configured: true, success: wh.ok, message: wh.message };
  } else {
    results.webhook = { configured: false, message: 'Belum dikonfigurasi di .env' };
  }

  if (config.WHATSAPP_API_URL && config.WHATSAPP_TOKEN) {
    results.whatsapp = { configured: true, message: 'Dikonfigurasi (tidak dikirim otomatis saat diagnostik)' };
  } else {
    results.whatsapp = { configured: false, message: 'Belum dikonfigurasi di .env' };
  }

  return results;
}

module.exports = {
  kirimTelegram,
  kirimWebhook,
  kirimWhatsapp,
  dispatchNotifikasi,
  testApiConnection,
};
