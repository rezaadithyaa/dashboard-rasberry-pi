/**
 * SmokeGuard Pi - Modul Database (Node.js)
 * =============================================================================
 * TEMPAT UNTUK MENGISI & MENGHUBUNGKAN DATABASE RASPBERRY PI.
 *
 * Secara bawaan menggunakan SQLite (smokeguard.db) lewat modul bawaan
 * `node:sqlite` (Node.js 22.5+ / 24) sehingga langsung jalan tanpa instalasi
 * server database maupun compile addon C++.
 * Jika memakai Node 20, otomatis fallback ke `better-sqlite3` bila terpasang.
 *
 * Untuk MySQL / MariaDB:
 *   1. Jalankan: npm install mysql2
 *   2. Di .env atur DB_TYPE=mysql, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
 *
 * Untuk PostgreSQL:
 *   1. Jalankan: npm install pg
 *   2. Di .env atur DB_TYPE=postgres, DB_HOST, DB_PORT=5432, DB_USER, DB_PASSWORD, DB_NAME
 * =============================================================================
 */
'use strict';

const config = require('./config');

let sqliteDb = null;
let mysqlPool = null;
let pgPool = null;

function nowMs() {
  return Date.now();
}

function normalizeDbType() {
  const t = config.DB_TYPE;
  if (t === 'mariadb') return 'mysql';
  if (t === 'postgresql') return 'postgres';
  return t;
}

function openSqlite() {
  if (sqliteDb) return sqliteDb;

  try {
    const { DatabaseSync } = require('node:sqlite');
    sqliteDb = new DatabaseSync(config.DB_PATH);
    return sqliteDb;
  } catch (err) {
    try {
      const BetterSqlite3 = require('better-sqlite3');
      sqliteDb = new BetterSqlite3(config.DB_PATH);
      return sqliteDb;
    } catch {
      throw new Error(
        `SQLite tidak tersedia di versi Node.js ini (${process.version}). ` +
        `Gunakan Node.js 22.5+/24 (bawaan node:sqlite) atau jalankan: npm install better-sqlite3. (${err.message})`
      );
    }
  }
}

function getMysqlPool() {
  if (mysqlPool) return mysqlPool;
  let mysql;
  try {
    mysql = require('mysql2/promise');
  } catch {
    throw new Error('Driver mysql2 belum terpasang. Jalankan: npm install mysql2');
  }
  mysqlPool = mysql.createPool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
  });
  return mysqlPool;
}

function getPgPool() {
  if (pgPool) return pgPool;
  let Pool;
  try {
    ({ Pool } = require('pg'));
  } catch {
    throw new Error('Driver pg belum terpasang. Jalankan: npm install pg');
  }
  pgPool = new Pool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
    max: 5,
  });
  return pgPool;
}

// =============================================================================
// INISIALISASI STRUKTUR TABEL
// =============================================================================
async function initDb() {
  const dbType = normalizeDbType();

  if (dbType === 'sqlite') {
    const db = openSqlite();
    db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        status TEXT NOT NULL,
        note TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        mq_raw INTEGER NOT NULL,
        flame_raw INTEGER NOT NULL,
        status TEXT NOT NULL
      );
    `);
    console.log(`[DB] Database SQLite siap digunakan: ${config.DB_PATH}`);
    return;
  }

  if (dbType === 'mysql') {
    const pool = getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS events (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ts BIGINT NOT NULL,
        status VARCHAR(32) NOT NULL,
        note TEXT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS telemetry (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ts BIGINT NOT NULL,
        mq_raw TINYINT(1) NOT NULL,
        flame_raw TINYINT(1) NOT NULL,
        status VARCHAR(32) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.log(`[DB] Database MySQL terhubung: ${config.DB_HOST}:${config.DB_PORT}/${config.DB_NAME}`);
    return;
  }

  if (dbType === 'postgres') {
    const pool = getPgPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS events (
        id SERIAL PRIMARY KEY,
        ts BIGINT NOT NULL,
        status VARCHAR(32) NOT NULL,
        note TEXT NOT NULL
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS telemetry (
        id SERIAL PRIMARY KEY,
        ts BIGINT NOT NULL,
        mq_raw SMALLINT NOT NULL,
        flame_raw SMALLINT NOT NULL,
        status VARCHAR(32) NOT NULL
      )
    `);
    console.log(`[DB] Database PostgreSQL terhubung: ${config.DB_HOST}:${config.DB_PORT}/${config.DB_NAME}`);
    return;
  }

  console.warn(`[DB] DB_TYPE "${config.DB_TYPE}" tidak dikenal, beralih ke SQLite bawaan.`);
  config.DB_TYPE = 'sqlite';
  return initDb();
}

// =============================================================================
// FUNGSI CRUD RIWAYAT PERISTIWA
// =============================================================================
async function catatPeristiwa(status, note) {
  const dbType = normalizeDbType();
  const ts = nowMs();

  try {
    if (dbType === 'sqlite') {
      const db = openSqlite();
      const stmt = db.prepare('INSERT INTO events (ts, status, note) VALUES (?, ?, ?)');
      const info = stmt.run(ts, status, note);
      return Number(info.lastInsertRowid || 0);
    }

    if (dbType === 'mysql') {
      const pool = getMysqlPool();
      const [res] = await pool.query(
        'INSERT INTO events (ts, status, note) VALUES (?, ?, ?)',
        [ts, status, note]
      );
      return Number(res.insertId || 0);
    }

    if (dbType === 'postgres') {
      const pool = getPgPool();
      const res = await pool.query(
        'INSERT INTO events (ts, status, note) VALUES ($1, $2, $3) RETURNING id',
        [ts, status, note]
      );
      return res.rows[0] ? Number(res.rows[0].id) : 0;
    }
  } catch (err) {
    console.error(`[DB] Gagal catatPeristiwa (${dbType}):`, err.message);
  }
  return 0;
}

async function tambahCatatan(eventId, extra) {
  if (!eventId) return;
  const dbType = normalizeDbType();

  try {
    if (dbType === 'sqlite') {
      const db = openSqlite();
      db.prepare('UPDATE events SET note = note || ? WHERE id = ?').run(extra, eventId);
      return;
    }

    if (dbType === 'mysql') {
      const pool = getMysqlPool();
      await pool.query('UPDATE events SET note = CONCAT(note, ?) WHERE id = ?', [extra, eventId]);
      return;
    }

    if (dbType === 'postgres') {
      const pool = getPgPool();
      await pool.query('UPDATE events SET note = note || $1 WHERE id = $2', [extra, eventId]);
    }
  } catch (err) {
    console.error(`[DB] Gagal tambahCatatan (${dbType}):`, err.message);
  }
}

async function ambilPeristiwa(limit = 100) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
  const dbType = normalizeDbType();

  try {
    if (dbType === 'sqlite') {
      const db = openSqlite();
      const rows = db
        .prepare('SELECT ts, status, note FROM events ORDER BY id DESC LIMIT ?')
        .all(safeLimit);
      return rows.map((r) => ({ t: Number(r.ts), status: r.status, note: r.note }));
    }

    if (dbType === 'mysql') {
      const pool = getMysqlPool();
      const [rows] = await pool.query(
        'SELECT ts, status, note FROM events ORDER BY id DESC LIMIT ?',
        [safeLimit]
      );
      return rows.map((r) => ({ t: Number(r.ts), status: r.status, note: r.note }));
    }

    if (dbType === 'postgres') {
      const pool = getPgPool();
      const res = await pool.query(
        'SELECT ts, status, note FROM events ORDER BY id DESC LIMIT $1',
        [safeLimit]
      );
      return res.rows.map((r) => ({ t: Number(r.ts), status: r.status, note: r.note }));
    }
  } catch (err) {
    console.error(`[DB] Gagal ambilPeristiwa (${dbType}):`, err.message);
  }
  return [];
}

/**
 * (Opsional) Mencatat sampel sensor mentah secara periodik untuk analisis grafik.
 */
async function simpanTelemetri(mqRaw, flameRaw, status) {
  const dbType = normalizeDbType();
  const ts = nowMs();
  const mq = mqRaw ? 1 : 0;
  const fl = flameRaw ? 1 : 0;

  try {
    if (dbType === 'sqlite') {
      const db = openSqlite();
      db.prepare(
        'INSERT INTO telemetry (ts, mq_raw, flame_raw, status) VALUES (?, ?, ?, ?)'
      ).run(ts, mq, fl, status);
    } else if (dbType === 'mysql') {
      await getMysqlPool().query(
        'INSERT INTO telemetry (ts, mq_raw, flame_raw, status) VALUES (?, ?, ?, ?)',
        [ts, mq, fl, status]
      );
    } else if (dbType === 'postgres') {
      await getPgPool().query(
        'INSERT INTO telemetry (ts, mq_raw, flame_raw, status) VALUES ($1, $2, $3, $4)',
        [ts, mq, fl, status]
      );
    }
  } catch (err) {
    // Jangan ganggu loop sensor jika telemetri gagal
    console.debug(`[DB] Gagal simpanTelemetri: ${err.message}`);
  }
}

async function testDbConnection() {
  const dbType = normalizeDbType();
  try {
    if (dbType === 'sqlite') {
      const db = openSqlite();
      db.prepare('SELECT 1 AS ok').get();
      return { ok: true, message: 'Koneksi SQLITE berhasil' };
    }
    if (dbType === 'mysql') {
      await getMysqlPool().query('SELECT 1');
      return { ok: true, message: 'Koneksi MYSQL berhasil' };
    }
    if (dbType === 'postgres') {
      await getPgPool().query('SELECT 1');
      return { ok: true, message: 'Koneksi POSTGRES berhasil' };
    }
    return { ok: false, message: `Tipe database tidak dikenal: ${dbType}` };
  } catch (err) {
    return { ok: false, message: `Gagal koneksi ke database (${dbType}): ${err.message}` };
  }
}

async function closeDb() {
  try {
    if (sqliteDb && typeof sqliteDb.close === 'function') {
      sqliteDb.close();
      sqliteDb = null;
    }
    if (mysqlPool) {
      await mysqlPool.end();
      mysqlPool = null;
    }
    if (pgPool) {
      await pgPool.end();
      pgPool = null;
    }
  } catch (err) {
    console.error('[DB] Error saat menutup koneksi:', err.message);
  }
}

module.exports = {
  nowMs,
  initDb,
  catatPeristiwa,
  tambahCatatan,
  ambilPeristiwa,
  simpanTelemetri,
  testDbConnection,
  closeDb,
};
