/**
 * SmokeGuard Pi - Mesin Status & Filter Derau (Histeresis)
 * =============================================================================
 * - Status naik setelah N sampel berturut-turut terdeteksi (`validasi`).
 * - Flame sensor (Bahaya Api) selalu diprioritaskan di atas MQ-2 (Waspada Asap).
 * - Status turun hanya setelah sensor normal stabil selama M sampel (`pulih`).
 * =============================================================================
 */
'use strict';

const config = require('./config');

const SEV = { aman: 0, waspada: 1, bahaya: 2 };
const SAMPLES_COUNT = 30;

class Engine {
  constructor(hardware) {
    this.hw = hardware;
    this.cfg = {
      validasi: 3,
      pulih: 5,
      jeda_telegram: 30,
    };
    this.status = 'aman';
    this.since = Date.now();
    this.updated = Date.now();
    this.run = { mq: 0, flame: 0 };
    this.down = 0;
    this.warmup = 0;
    this.samples = {
      mq: Array(SAMPLES_COUNT).fill(0),
      flame: Array(SAMPLES_COUNT).fill(0),
    };
    this.online = true;
    this.tg = { state: 'siap', t: 0, msg: 'Siap' };
    this.lastTgMs = 0;
  }

  /**
   * Memproses satu pembacaan sensor dan mengembalikan { prev, next }
   * bila terjadi transisi status, atau null jika status tetap.
   */
  tentukanStatus(mq, flame) {
    const pairs = [
      ['mq', Boolean(mq)],
      ['flame', Boolean(flame)],
    ];

    for (const [key, val] of pairs) {
      this.samples[key].push(val ? 1 : 0);
      if (this.samples[key].length > SAMPLES_COUNT) {
        this.samples[key].shift();
      }
      this.run[key] = val ? this.run[key] + 1 : 0;
    }

    const n = this.cfg.validasi;
    let target = 'aman';
    if (this.run.flame >= n) {
      target = 'bahaya'; // Bahaya Api diprioritaskan
    } else if (this.run.mq >= n) {
      target = 'waspada';
    }

    const cur = this.status;
    let change = null;

    if (SEV[target] > SEV[cur]) {
      change = { prev: cur, next: target };
      this.down = 0;
    } else if (SEV[target] < SEV[cur]) {
      const calm = cur === 'bahaya' ? !flame : !mq && !flame;
      this.down = calm ? this.down + 1 : 0;
      if (this.down >= this.cfg.pulih) {
        change = { prev: cur, next: target };
        this.down = 0;
      }
    } else {
      this.down = 0;
    }

    const now = Date.now();
    if (change) {
      this.status = change.next;
      this.since = now;
    }
    this.updated = now;

    return change;
  }

  updateTgStatus(ok, msg) {
    this.tg = {
      state: ok ? 'ok' : 'gagal',
      t: Date.now(),
      msg,
    };
  }

  snapshot() {
    const validasi = Math.max(1, this.cfg.validasi);
    const pulih = Math.max(1, this.cfg.pulih);
    const mqPct = Math.round((Math.min(this.run.mq, validasi) / validasi) * 100);
    const flamePct = Math.round((Math.min(this.run.flame, validasi) / validasi) * 100);
    const pulihPct = Math.round((Math.min(this.down, pulih) / pulih) * 100);
    const mqSamplePct = Math.round(
      (this.samples.mq.reduce((sum, v) => sum + v, 0) / SAMPLES_COUNT) * 100
    );
    const flameSamplePct = Math.round(
      (this.samples.flame.reduce((sum, v) => sum + v, 0) / SAMPLES_COUNT) * 100
    );

    return {
      status: this.status,
      since: this.since,
      updated: this.updated,
      online: this.online,
      run: { ...this.run },
      down: this.down,
      warmup: this.warmup,
      percent: {
        mq: mqPct,
        flame: flamePct,
        pulih: pulihPct,
      },
      sample_percent: {
        mq: mqSamplePct,
        flame: flameSamplePct,
      },
      samples: {
        mq: [...this.samples.mq],
        flame: [...this.samples.flame],
      },
      telegram: { ...this.tg },
      config: {
        ...this.cfg,
        interval: config.INTERVAL_S,
      },
      location: config.LOCATION_NAME,
      simulated: this.hw.simulated,
    };
  }
}

module.exports = { Engine, SEV, SAMPLES_COUNT };
