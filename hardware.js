/**
 * SmokeGuard Pi - Modul Perangkat Keras GPIO Raspberry Pi (Node.js)
 * =============================================================================
 * Mendukung 3 mode otomatis:
 *   1. `onoff`   -> jika paket `onoff` terpasang dan kernel mendukung sysfs GPIO
 *   2. `gpiod`   -> via CLI libgpiod (`gpioget` / `gpioset`) untuk Raspberry Pi OS
 *                   Bookworm / Trixie (termasuk Raspberry Pi 5 & kernel 6.6+)
 *   3. `sim`     -> mode simulasi otomatis (laptop Windows/Mac/Linux tanpa GPIO)
 * =============================================================================
 */
'use strict';

const fs = require('node:fs');
const { execFileSync, spawn } = require('node:child_process');
const config = require('./config');

const LABEL = { aman: 'Aman', waspada: 'Waspada Asap', bahaya: 'Bahaya Api', sistem: 'Sistem' };

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function detectGpiodChip() {
  if (config.GPIO_CHIP) return config.GPIO_CHIP;
  // Raspberry Pi 5 memakai gpiochip4 (atau gpiochip0 pada Pi 3/4 & OS tertentu)
  if (fs.existsSync('/dev/gpiochip4')) return 'gpiochip4';
  if (fs.existsSync('/dev/gpiochip0')) return 'gpiochip0';
  return null;
}

function detectGpiodV2() {
  try {
    const out = execFileSync('gpioset', ['--version'], { encoding: 'utf8' });
    const match = out.match(/v?(\d+)\./i);
    if (match) return Number.parseInt(match[1], 10) >= 2;
  } catch {
    // Abaikan, asumsikan v1 jika gagal deteksi
  }
  return false;
}

class Hardware {
  constructor() {
    this.sim = { mq: false, flame: false };
    this.mode = 'sim'; // 'onoff' | 'gpiod' | 'sim'
    this.simulated = true;
    this.gpioChip = null;
    this.gpiodV2 = false;

    // Handle untuk `onoff`
    this.mqPin = null;
    this.flamePin = null;
    this.ledPin = null;
    this.buzzerPin = null;

    // Handle untuk `gpiod` output process
    this.ledProc = null;
    this.buzzerProc = null;

    // Timer kedip LED / bunyi buzzer putus-putus
    this.ledTimer = null;
    this.buzzerTimer = null;
    this.ledState = 0;
    this.buzzerState = 0;

    this._init();
  }

  _init() {
    if (config.FORCE_SIMULATE) {
      this._logSimMode('SIMULATE=1 di .env');
      return;
    }

    if (process.platform !== 'linux') {
      this._logSimMode(`OS bukan Linux (${process.platform})`);
      return;
    }

    // 1. Coba pustaka `onoff` (opsional, untuk Pi 3/4 dengan sysfs)
    try {
      const { Gpio } = require('onoff');
      if (Gpio.accessible) {
        this.mqPin = new Gpio(config.MQ2_PIN, 'in');
        this.flamePin = new Gpio(config.FLAME_PIN, 'in');
        this.ledPin = new Gpio(config.LED_PIN, 'out');
        this.buzzerPin = new Gpio(config.BUZZER_PIN, 'out');
        this.ledPin.writeSync(0);
        this.buzzerPin.writeSync(0);
        this.mode = 'onoff';
        this.simulated = false;
        console.log(
          `[GPIO] Siap via onoff: MQ2=BCM${config.MQ2_PIN}, Flame=BCM${config.FLAME_PIN}, ` +
          `LED=BCM${config.LED_PIN}, Buzzer=BCM${config.BUZZER_PIN}`
        );
        return;
      }
    } catch {
      // Lanjut coba libgpiod
    }

    // 2. Coba libgpiod CLI (`gpioget` & `gpioset`) — cocok untuk Pi 3/4/5 Bookworm+
    const chip = detectGpiodChip();
    if (chip && commandExists('gpioget') && commandExists('gpioset')) {
      this.gpioChip = chip;
      this.gpiodV2 = detectGpiodV2();
      this.mode = 'gpiod';
      this.simulated = false;
      this._writeGpiod('led', config.LED_PIN, 0);
      this._writeGpiod('buzzer', config.BUZZER_PIN, 0);
      console.log(
        `[GPIO] Siap via libgpiod (v${this.gpiodV2 ? 2 : 1}, ${chip}): ` +
        `MQ2=BCM${config.MQ2_PIN}, Flame=BCM${config.FLAME_PIN}, ` +
        `LED=BCM${config.LED_PIN}, Buzzer=BCM${config.BUZZER_PIN}`
      );
      return;
    }

    this._logSimMode('Perangkat GPIO / libgpiod tidak terdeteksi');
  }

  _logSimMode(reason) {
    this.mode = 'sim';
    this.simulated = true;
    console.warn('=========================================================');
    console.warn(`[GPIO] Mode simulasi aktif (${reason}).`);
    console.warn('[GPIO] Sensor dapat diuji lewat POST /api/sim.');
    console.warn('=========================================================');
  }

  _readGpiod(pin) {
    const args = this.gpiodV2
      ? ['-c', this.gpioChip, '--numeric', String(pin)]
      : [this.gpioChip, String(pin)];
    const out = execFileSync('gpioget', args, { encoding: 'utf8', timeout: 1000 }).trim();
    return out === '1' ? 1 : 0;
  }

  _writeGpiod(name, pin, value) {
    const procKey = name === 'led' ? 'ledProc' : 'buzzerProc';
    if (this[procKey]) {
      try {
        this[procKey].kill('SIGTERM');
      } catch {
        // Abaikan
      }
      this[procKey] = null;
    }

    const args = this.gpiodV2
      ? ['-c', this.gpioChip, `${pin}=${value ? 1 : 0}`]
      : ['--mode=signal', this.gpioChip, `${pin}=${value ? 1 : 0}`];

    try {
      const child = spawn('gpioset', args, { stdio: 'ignore' });
      child.on('error', (err) => {
        console.error(`[GPIO] gpioset error (${name}):`, err.message);
      });
      this[procKey] = child;
    } catch (err) {
      console.error(`[GPIO] Gagal menulis pin ${pin}:`, err.message);
    }
  }

  _setOutput(name, pin, value) {
    const v = value ? 1 : 0;
    if (this.mode === 'onoff') {
      const handle = name === 'led' ? this.ledPin : this.buzzerPin;
      if (handle) handle.writeSync(v);
    } else if (this.mode === 'gpiod') {
      this._writeGpiod(name, pin, v);
    }
  }

  _clearTimers() {
    if (this.ledTimer) {
      clearTimeout(this.ledTimer);
      this.ledTimer = null;
    }
    if (this.buzzerTimer) {
      clearTimeout(this.buzzerTimer);
      this.buzzerTimer = null;
    }
  }

  _startBlink(name, pin, onMs, offMs) {
    const timerKey = name === 'led' ? 'ledTimer' : 'buzzerTimer';
    const stateKey = name === 'led' ? 'ledState' : 'buzzerState';

    const tick = () => {
      this[stateKey] = this[stateKey] ? 0 : 1;
      this._setOutput(name, pin, this[stateKey]);
      const delay = this[stateKey] ? onMs : offMs;
      this[timerKey] = setTimeout(tick, delay);
    };
    this[stateKey] = 0;
    tick();
  }

  bacaSensor() {
    if (this.simulated) {
      return { mq: Boolean(this.sim.mq), flame: Boolean(this.sim.flame) };
    }

    try {
      let mqRaw = 0;
      let flameRaw = 0;

      if (this.mode === 'onoff') {
        mqRaw = this.mqPin.readSync();
        flameRaw = this.flamePin.readSync();
      } else if (this.mode === 'gpiod') {
        mqRaw = this._readGpiod(config.MQ2_PIN);
        flameRaw = this._readGpiod(config.FLAME_PIN);
      }

      const mq = config.MQ2_ACTIVE_LOW ? mqRaw === 0 : mqRaw === 1;
      const flame = config.FLAME_ACTIVE_LOW ? flameRaw === 0 : flameRaw === 1;
      return { mq, flame };
    } catch (err) {
      console.error('[GPIO] Error membaca sensor:', err.message);
      return { mq: false, flame: false };
    }
  }

  aturAlarm(status) {
    if (this.simulated) {
      console.log(`[Alarm Simulasi] Status: ${LABEL[status] || status}`);
      return;
    }

    this._clearTimers();

    try {
      if (status === 'bahaya') {
        this._setOutput('led', config.LED_PIN, 1);
        this._setOutput('buzzer', config.BUZZER_PIN, 1); // Kontinu
      } else if (status === 'waspada') {
        this._startBlink('led', config.LED_PIN, 500, 500);
        this._startBlink('buzzer', config.BUZZER_PIN, 200, 800); // Putus-putus
      } else {
        this._setOutput('led', config.LED_PIN, 0);
        this._setOutput('buzzer', config.BUZZER_PIN, 0);
      }
    } catch (err) {
      console.error('[GPIO] Gagal mengatur alarm:', err.message);
    }
  }

  cleanup() {
    this._clearTimers();
    if (this.mode === 'onoff') {
      try { this.ledPin?.writeSync(0); this.ledPin?.unexport(); } catch {}
      try { this.buzzerPin?.writeSync(0); this.buzzerPin?.unexport(); } catch {}
      try { this.mqPin?.unexport(); } catch {}
      try { this.flamePin?.unexport(); } catch {}
    } else if (this.mode === 'gpiod') {
      this._setOutput('led', config.LED_PIN, 0);
      this._setOutput('buzzer', config.BUZZER_PIN, 0);
      if (this.ledProc) { try { this.ledProc.kill('SIGTERM'); } catch {} this.ledProc = null; }
      if (this.buzzerProc) { try { this.buzzerProc.kill('SIGTERM'); } catch {} this.buzzerProc = null; }
    }
  }
}

module.exports = { Hardware, LABEL };
