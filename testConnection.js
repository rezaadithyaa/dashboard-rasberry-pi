#!/usr/bin/env node
/**
 * SmokeGuard Pi - Alat Uji Diagnostik Koneksi (Node.js)
 * =============================================================================
 * Memeriksa 3 pilar sistem:
 *   1. Perangkat Keras GPIO (Raspberry Pi vs Mode Simulasi)
 *   2. Database (SQLite / MySQL / PostgreSQL)
 *   3. API Eksternal (Telegram, Webhook, WhatsApp)
 * =============================================================================
 */
'use strict';

const config = require('./config');
const database = require('./database');
const apiService = require('./apiService');
const { Hardware } = require('./hardware');

async function run() {
  console.log('============================================================');
  console.log('  SmokeGuard Pi - Pemeriksaan Diagnostik Sistem (Node.js)');
  console.log('============================================================');
  console.log(`  - Runtime Node.js : ${process.version}`);

  console.log('\n[1] PENGATURAN UMUM:');
  console.log(`  - Lokasi          : ${config.LOCATION_NAME}`);
  console.log(`  - Host & Port     : ${config.HOST}:${config.PORT}`);
  console.log(`  - Mode Simulasi   : ${config.FORCE_SIMULATE ? 'Aktif (Paksa)' : 'Otomatis'}`);

  console.log('\n[2] PERANGKAT KERAS & GPIO:');
  const hw = new Hardware();
  if (hw.simulated) {
    console.log('  - Status GPIO     : Tidak terdeteksi -> MODE SIMULASI (aman di laptop)');
  } else {
    console.log(`  - Status GPIO     : SIAP (${hw.mode})`);
    console.log(`  - Pin MQ-2        : BCM ${config.MQ2_PIN} (Fisik 11)`);
    console.log(`  - Pin Flame       : BCM ${config.FLAME_PIN} (Fisik 13)`);
    console.log(`  - Pin LED         : BCM ${config.LED_PIN} (Fisik 15)`);
    console.log(`  - Pin Buzzer      : BCM ${config.BUZZER_PIN} (Fisik 16)`);
  }
  hw.cleanup();

  console.log('\n[3] DATABASE:');
  console.log(`  - Tipe Database   : ${config.DB_TYPE.toUpperCase()}`);
  if (config.DB_TYPE === 'sqlite') {
    console.log(`  - Lokasi Berkas   : ${config.DB_PATH}`);
  } else {
    console.log(`  - Host Server     : ${config.DB_HOST}:${config.DB_PORT}`);
    console.log(`  - Nama Database   : ${config.DB_NAME}`);
    console.log(`  - Pengguna        : ${config.DB_USER}`);
  }

  try {
    await database.initDb();
    const res = await database.testDbConnection();
    if (res.ok) {
      const testId = await database.catatPeristiwa('sistem', 'Uji koneksi diagnostik (Node.js)');
      console.log(`  - Status Koneksi  : BERHASIL (Tabel siap, Uji Tulis ID: ${testId})`);
    } else {
      console.log(`  - Status Koneksi  : GAGAL (${res.message})`);
    }
  } catch (err) {
    console.log(`  - Status Koneksi  : ERROR (${err.message})`);
  }

  console.log('\n[4] API EKSTERNAL & NOTIFIKASI:');
  const apiRes = await apiService.testApiConnection();

  if (apiRes.telegram.configured) {
    console.log(
      `  - Telegram        : ${apiRes.telegram.success ? 'TERKIRIM' : `GAGAL (${apiRes.telegram.message})`}`
    );
  } else {
    console.log('  - Telegram        : Belum dikonfigurasi (Isi TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID di .env)');
  }

  if (apiRes.webhook.configured) {
    console.log(
      `  - Webhook URL     : ${apiRes.webhook.success ? `BERHASIL (${apiRes.webhook.message})` : `GAGAL (${apiRes.webhook.message})`}`
    );
  } else {
    console.log('  - Webhook URL     : Belum dikonfigurasi (Opsional)');
  }

  if (apiRes.whatsapp.configured) {
    console.log(`  - WhatsApp        : ${apiRes.whatsapp.message}`);
  } else {
    console.log('  - WhatsApp        : Belum dikonfigurasi (Opsional)');
  }

  await database.closeDb();
  console.log('\n============================================================');
  console.log("  Diagnostik Selesai! Jalankan 'npm start' untuk memulai.");
  console.log('============================================================');
}

run().catch((err) => {
  console.error('Diagnostik gagal:', err);
  process.exit(1);
});
