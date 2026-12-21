# Panduan Lengkap Setup SmokeGuard Pi (Node.js) ke Raspberry Pi

Dokumen ini memandu Anda menghubungkan perangkat keras (sensor & alarm), mengonfigurasi Database, dan mengisi API Eksternal (Telegram/Webhook/WhatsApp) sehingga sistem **Node.js** langsung berjalan 24/7 di Raspberry Pi.

---

## 1. Struktur Proyek Node.js

- **`static/index.html`**: File HTML bersih tanpa inline `<style>`.
- **`static/css/style.css`**: CSS terpisah dengan font elegan (**Plus Jakarta Sans** & **JetBrains Mono**).
- **`config.js`**: Pusat konfigurasi pin GPIO, timing, database, dan API dari `.env`.
- **`database.js`**: Modul database modular (**SQLite** bawaan via `node:sqlite`, siap ganti ke **MySQL** / **PostgreSQL**).
- **`apiService.js`**: Modul notifikasi non-blocking (**Telegram Bot**, **Webhook Cloud**, **WhatsApp Gateway**) menggunakan `fetch` bawaan Node.js.
- **`hardware.js`**: Driver GPIO Raspberry Pi (mendukung `onoff` dan `libgpiod` CLI untuk Pi 3/4/5 OS Bookworm/Trixie) + otomatis fallback ke **Mode Simulasi** di laptop.
- **`engine.js`**: Algoritma validasi sampel berulang & histeresis pemulihan anti-derau.
- **`server.js`**: Server utama **Express** & REST API.
- **`testConnection.js`**: Script diagnostik cepat untuk menguji GPIO, DB, dan API.
- **`setup.sh` / `run.sh` / `smokeguard.service`**: Otomatisasi instalasi dan *autostart* systemd di Raspberry Pi.

---

## 2. Koneksi Pin Perangkat Keras ke Raspberry Pi

Raspberry Pi bekerja pada level logika **3,3 V**. Pastikan MQ-2 dan Flame Sensor memakai pin digital (**D0**).

| Komponen | Pin Modul | GPIO (BCM) | Pin Fisik | Keterangan Rangkaian |
|---|---|---|---|---|
| **MQ-2 Sensor Asap** | VCC | 5V | Pin 2 / 4 | Heater MQ-2 butuh 5V |
| | GND | GND | Pin 6 | Ground bersama |
| | D0 | **BCM 17** | **Pin 11** | Pakai voltage divider / level shifter bila D0 5V |
| **Flame Sensor Api** | VCC | 3.3V | Pin 1 | Disarankan 3.3V agar output logika 3.3V |
| | GND | GND | Pin 9 | Ground |
| | D0 | **BCM 27** | **Pin 13** | Logika maksimum 3.3V |
| **LED Indikator** | Anoda (+) | **BCM 22** | **Pin 15** | Wajib seri resistor 220–330 Ω |
| | Katoda (-) | GND | Pin 20 | Ground |
| **Buzzer Aktif** | VCC | 5V | Pin 2 | Lewat transistor NPN (mis. 2N2222) |
| | Basis | **BCM 23** | **Pin 16** | Lewat resistor basis 1k Ω |
| | GND | GND | Pin 14 | Emitter transistor ke GND |

> [!WARNING]
> Jangan pernah menghubungkan pin **A0 (Analog)** MQ-2 langsung ke GPIO Raspberry Pi. Gunakan selalu pin **D0 (Digital)** dan pastikan tegangannya aman di 3,3 V.

---

## 3. Cara Mengisi Database (`.env` + `database.js`)

### Opsi A: SQLite Bawaan (Paling Mudah — Tanpa Install Server DB)
Biarkan di `.env`:
```env
DB_TYPE=sqlite
DB_PATH=smokeguard.db
```
Pada Node.js 22.5+ / 24, `database.js` memakai modul bawaan **`node:sqlite`** tanpa compile native addon. (Jika memakai Node.js 20, jalankan `npm install better-sqlite3`.)

### Opsi B: MySQL / MariaDB
1. Jalankan di terminal folder proyek:
   ```bash
   npm install mysql2
   ```
2. Ubah `.env`:
   ```env
   DB_TYPE=mysql
   DB_HOST=192.168.1.100
   DB_PORT=3306
   DB_USER=smokeguard_user
   DB_PASSWORD=password_rahasia
   DB_NAME=smokeguard_db
   ```
Tabel `events` dan `telemetry` dibuat otomatis saat `npm start`.

### Opsi C: PostgreSQL
1. Jalankan di terminal folder proyek:
   ```bash
   npm install pg
   ```
2. Ubah `.env`:
   ```env
   DB_TYPE=postgres
   DB_HOST=localhost
   DB_PORT=5432
   DB_USER=postgres
   DB_PASSWORD=password_anda
   DB_NAME=smokeguard
   ```

---

## 4. Cara Mengisi API Eksternal (`.env` + `apiService.js`)

### A. Telegram Bot
1. Buat bot lewat **@BotFather** (`/newbot`) → salin **Bot Token**.
2. Ambil **Chat ID** lewat **@userinfobot**.
3. Isi di `.env`:
   ```env
   TELEGRAM_BOT_TOKEN=1234567890:ABCdef...
   TELEGRAM_CHAT_ID=987654321
   ```

### B. Webhook / REST API Cloud
```env
EXTERNAL_API_URL=https://api.domainanda.com/v1/iot-alerts
EXTERNAL_API_KEY=rahasia-api-key-anda
```
Payload JSON yang dikirim:
```json
{
  "source": "smokeguard-pi",
  "location": "Area Uji ITENAS",
  "status": "bahaya",
  "status_label": "Bahaya Api",
  "note": "Flame sensor tervalidasi",
  "timestamp": 1774263450000,
  "date": "2026-12-21 12:30:00"
}
```

### C. WhatsApp Gateway (Opsional — Fonnte/Wablas/dll.)
```env
WHATSAPP_API_URL=https://api.fonnte.com/send
WHATSAPP_TOKEN=token-anda
WHATSAPP_TARGET_PHONE=081234567890
```

---

## 5. Instalasi & Menjalankan di Raspberry Pi

1. Salin folder ke Raspberry Pi:
   ```bash
   scp -r "smokeguard-pi" pi@<ip-raspberry-pi>:/home/pi/
   ```
2. Jalankan instalasi otomatis:
   ```bash
   cd /home/pi/smokeguard-pi
   chmod +x setup.sh run.sh
   ./setup.sh
   ```
   Script ini otomatis memasang **`gpiod`**, memastikan **Node.js 22 LTS** terpasang, menjalankan **`npm install --omit=dev`**, membuat `.env`, dan menjalankan uji diagnostik.
   *(Opsional: jika Anda menggunakan Pi 3/4 dengan sysfs lama dan ingin pakai library Node `onoff`, jalankan `npm install onoff` — `hardware.js` akan otomatis memakainya bila tersedia.)*
3. Jalankan server:
   ```bash
   ./run.sh
   ```
4. Buka di browser (HP/laptop di WiFi yang sama):
   ```
   http://<ip-raspberry-pi>:5000
   ```

> **Catatan Raspberry Pi 5:** Secara bawaan `hardware.js` otomatis mendeteksi `/dev/gpiochip4` (Pi 5) atau `/dev/gpiochip0` (Pi 3/4). Bila perlu mengatur manual, tambahkan `GPIO_CHIP=gpiochip0` atau `GPIO_CHIP=gpiochip4` di `.env`.

---

## 6. Autostart 24/7 Saat Raspberry Pi Menyala (Systemd)

```bash
sudo cp smokeguard.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now smokeguard
sudo systemctl status smokeguard
```
Lihat log live:
```bash
journalctl -u smokeguard -f
```
*(Periksa path Node.js di Pi dengan `which node`. Jika bukan `/usr/bin/node`, sesuaikan baris `ExecStart` di `smokeguard.service`.)*

---

## 7. Menjalankan di Laptop / PC (Tanpa Raspberry Pi)

```bash
npm install
npm run test:conn   # uji koneksi database & API
npm start           # jalankan server di http://localhost:5000
```
Atau mode auto-reload saat ngoding:
```bash
npm run dev
```
