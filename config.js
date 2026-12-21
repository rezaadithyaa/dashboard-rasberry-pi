/**
 * SmokeGuard Pi - Berkas Konfigurasi Utama (Node.js)
 * Membaca konfigurasi dari berkas .env dengan nilai bawaan yang aman.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
} else {
  require('dotenv').config();
}

function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function envFloat(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function envBool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

const BASE_DIR = __dirname;
const rawDbPath = process.env.DB_PATH || 'smokeguard.db';
const DB_PATH = path.isAbsolute(rawDbPath) ? rawDbPath : path.join(BASE_DIR, rawDbPath);

module.exports = {
  // ==========================================================================
  // 1. PENGATURAN SERVER & LOKASI
  // ==========================================================================
  BASE_DIR,
  HOST: process.env.HOST || '0.0.0.0',
  PORT: envInt('PORT', 5000),
  LOCATION_NAME: process.env.LOCATION_NAME || 'Area Uji SmokeGuard',
  ADMIN_TOKEN: process.env.ADMIN_TOKEN || '', // Kosong = pengaturan ambang dikunci

  // ==========================================================================
  // 2. PENGATURAN PIN GPIO RASPBERRY PI (Penomoran BCM)
  // ==========================================================================
  // MQ2_PIN:    BCM 17 -> Pin Fisik 11
  // FLAME_PIN:  BCM 27 -> Pin Fisik 13
  // LED_PIN:    BCM 22 -> Pin Fisik 15
  // BUZZER_PIN: BCM 23 -> Pin Fisik 16
  MQ2_PIN: envInt('MQ2_PIN', 17),
  FLAME_PIN: envInt('FLAME_PIN', 27),
  LED_PIN: envInt('LED_PIN', 22),
  BUZZER_PIN: envInt('BUZZER_PIN', 23),

  // Polaritas modul D0: 1 = Active LOW (umum), 0 = Active HIGH
  MQ2_ACTIVE_LOW: envInt('MQ2_ACTIVE_LOW', 1) === 1,
  FLAME_ACTIVE_LOW: envInt('FLAME_ACTIVE_LOW', 1) === 1,

  // Opsional: nama chip GPIO untuk libgpiod (contoh: gpiochip0 atau gpiochip4 di Pi 5)
  GPIO_CHIP: (process.env.GPIO_CHIP || '').trim(),

  // Paksa mode simulasi (otomatis aktif jika tidak berjalan di Raspberry Pi)
  FORCE_SIMULATE: envBool('SIMULATE', false),

  // ==========================================================================
  // 3. PENGATURAN WAKTU & VALIDASI FILTER DERAU
  // ==========================================================================
  INTERVAL_S: envFloat('INTERVAL_S', 1.0),
  MQ2_WARMUP_S: envInt('MQ2_WARMUP_S', 60),
  NET_CHECK_S: envInt('NET_CHECK_S', 15),

  LIMITS: {
    validasi: [2, 8],          // N sampel berturut-turut untuk naik status
    pulih: [3, 15],            // M sampel tenang berturut-turut untuk turun status
    jeda_telegram: [10, 300],  // Jeda antar notifikasi berulang (detik)
  },

  // ==========================================================================
  // 4. TEMPAT MENGISI DATABASE (SQLITE / MYSQL / POSTGRES)
  // ==========================================================================
  DB_TYPE: (process.env.DB_TYPE || 'sqlite').trim().toLowerCase(),
  DB_PATH,
  DB_HOST: process.env.DB_HOST || 'localhost',
  DB_PORT: envInt('DB_PORT', 3306),
  DB_USER: process.env.DB_USER || 'root',
  DB_PASSWORD: process.env.DB_PASSWORD || '',
  DB_NAME: process.env.DB_NAME || 'smokeguard',

  // ==========================================================================
  // 5. TEMPAT MENGISI API EKSTERNAL & NOTIFIKASI
  // ==========================================================================
  // A. Telegram Bot API
  TELEGRAM_BOT_TOKEN: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  TELEGRAM_CHAT_ID: (process.env.TELEGRAM_CHAT_ID || '').trim(),

  // B. Webhook / REST API Cloud
  EXTERNAL_API_URL: (process.env.EXTERNAL_API_URL || '').trim(),
  EXTERNAL_API_KEY: (process.env.EXTERNAL_API_KEY || '').trim(),

  // C. WhatsApp Gateway API (contoh: Fonnte, Wablas, dll.)
  WHATSAPP_API_URL: (process.env.WHATSAPP_API_URL || '').trim(),
  WHATSAPP_TOKEN: (process.env.WHATSAPP_TOKEN || '').trim(),
  WHATSAPP_TARGET_PHONE: (process.env.WHATSAPP_TARGET_PHONE || '').trim(),
};
