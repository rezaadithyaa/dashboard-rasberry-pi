#!/usr/bin/env bash
# ==============================================================================
# SmokeGuard Pi - Script Instalasi Otomatis Raspberry Pi (Node.js)
# ==============================================================================
set -e

echo "=== [1/5] Memperbarui Paket Sistem & Memasang gpiod ==="
sudo apt update
sudo apt install -y curl gpiod libgpiod-dev

echo ""
echo "=== [2/5] Memeriksa Node.js (Minimal v22 LTS direkomendasikan) ==="
NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
    NEED_NODE=1
else
    NODE_MAJOR="$(node -v | sed 's/v//' | cut -d'.' -f1)"
    if [ "$NODE_MAJOR" -lt 22 ]; then
        echo "Versi Node.js saat ini ($(node -v)) < v22. Memperbarui ke Node.js 22 LTS..."
        NEED_NODE=1
    else
        echo "Node.js $(node -v) sudah siap digunakan."
    fi
fi

if [ "$NEED_NODE" -eq 1 ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt install -y nodejs
    echo "Node.js $(node -v) & npm $(npm -v) berhasil dipasang."
fi

echo ""
echo "=== [3/5] Memasang Dependensi Node.js (npm install) ==="
npm install --omit=dev

echo ""
echo "=== [4/5] Memeriksa Berkas Konfigurasi (.env) ==="
if [ ! -f ".env" ]; then
    cp .env.example .env
    echo "Berkas .env dibuat dari .env.example."
    echo "Silakan edit .env untuk mengisi token Telegram, DB, atau API eksternal."
else
    echo "Berkas .env sudah ada."
fi

echo ""
echo "=== [5/5] Uji Koneksi Database & Perangkat ==="
node testConnection.js

echo ""
echo "=============================================================================="
echo " INSTALASI SELESAI!"
echo " Jalankan server dengan:"
echo "   ./run.sh   (atau: npm start)"
echo ""
echo " Akses Dasbor Web di peramban:"
echo "   http://$(hostname -I | awk '{print $1}'):5000"
echo "=============================================================================="
