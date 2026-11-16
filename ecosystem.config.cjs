// PM2 untuk dev lokal (alternatif scripts/jalan.ps1). Sama dengan jalan.ps1:
// Rust & DB selalu ke DB UJI (backend/.env.uji) kecuali PM2_PROD=1 (Supabase produksi).
const fs = require('fs');
const path = require('path');
const root = __dirname;
const prod = process.env.PM2_PROD === '1';

function urlUji() {
  const f = path.join(root, 'backend', '.env.uji');
  const m = fs.readFileSync(f, 'utf8').match(/^TEST_DATABASE_URL=(.+)$/m);
  if (!m) throw new Error('TEST_DATABASE_URL tidak ada di backend/.env.uji');
  const url = m[1].trim().replace(/^"|"$/g, '');
  const host = new URL(url).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('DB uji harus lokal, bukan ' + host);
  return url;
}

const dbEnv = prod ? {} : { DATABASE_URL: urlUji() };

module.exports = {
  apps: [
    {
      name: 'puhh-5001',
      cwd: path.join(root, 'backend'), // cwd backend/ supaya .env terbaca
      script: path.join(root, 'backend-rs', 'target', 'release', 'sipuhh-backend-rs.exe'),
      interpreter: 'none',
      env: { ...dbEnv, RS_PORT: '5001', JWT_COOKIE_SECURE: 'false' },
    },
    {
      name: 'puhh-5173',
      cwd: path.join(root, 'frontend'),
      script: path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'),
      args: '--host localhost --port 5173 --strictPort',
      interpreter: 'C:/Program Files/nodejs/node.exe',
      env: { VITE_API_TARGET: 'http://127.0.0.1:5001' },
    },
  ],
};
