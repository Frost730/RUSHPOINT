import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerMode } from '../shared/types.js';
import { discoverLanInterfaces, promptSelectLanIp } from './networkUtils.js';
import { createRushpointServer } from './server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// dist/server/server/index.js -> repo root is ../../..
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const clientDistDir = path.join(repoRoot, 'dist', 'client');

function parseArgs(argv: string[]) {
  let lanFlag = false;
  let ipArg: string | null = null;
  let portArg: number | null = null;
  for (const a of argv) {
    if (a === '--lan') lanFlag = true;
    else if (a.startsWith('--ip=')) ipArg = a.slice(5).trim();
    else if (a.startsWith('--port=')) {
      const n = Number.parseInt(a.slice(7), 10);
      if (Number.isInteger(n) && n >= 0 && n <= 65535) portArg = n;
    }
  }
  return { lanFlag, ipArg, portArg };
}

async function main() {
  const { lanFlag, ipArg, portArg } = parseArgs(process.argv.slice(2));
  const mode: ServerMode =
    lanFlag || process.env.RUSHPOINT_MODE?.toLowerCase() === 'lan' ? 'lan' : 'online';
  const port = portArg ?? Number(process.env.PORT || 3000);
  const envMaxRooms = process.env.MAX_ACTIVE_ROOMS ? Number.parseInt(process.env.MAX_ACTIVE_ROOMS, 10) : NaN;
  const maxRooms = Number.isInteger(envMaxRooms) && envMaxRooms >= 1 ? envMaxRooms : mode === 'online' ? 1 : 4;
  const publicOrigin = process.env.PUBLIC_ORIGIN ? process.env.PUBLIC_ORIGIN.replace(/\/+$/, '') : null;

  if (!fs.existsSync(path.join(clientDistDir, 'index.html'))) {
    console.error('\n[RUSHPOINT] Production client build is missing!');
    console.error(`Expected: ${path.join(clientDistDir, 'index.html')}`);
    console.error('\nFirst-time setup (run from the RUSHPOINT folder):');
    console.error('  1. npm ci');
    console.error('  2. npm run build');
    console.error('  3. npm run lan   (or double-click Start-LAN.cmd)\n');
    process.exit(1);
  }

  let selectedLanIp: string | null = null;
  let lanInterfaces: Array<{ name: string; address: string; preferred: boolean }> = [];

  if (mode === 'lan') {
    lanInterfaces = discoverLanInterfaces();
    const requestedIp = ipArg || process.env.LAN_IP || null;
    if (requestedIp && lanInterfaces.some((i) => i.address === requestedIp)) {
      selectedLanIp = requestedIp;
    } else if (lanInterfaces.length > 1) {
      selectedLanIp = await promptSelectLanIp(lanInterfaces, port);
    } else {
      selectedLanIp = lanInterfaces[0]?.address ?? null;
    }
  }

  const server = createRushpointServer({
    mode,
    port,
    host: '0.0.0.0',
    maxRooms,
    clientDistDir,
    selectedLanIp,
    publicOrigin,
  });

  const info = await server.start();

  console.log('\n================================================');
  console.log(`  RUSHPOINT Server (${mode.toUpperCase()} mode)`);
  console.log('================================================');
  console.log(`  Listening on : 0.0.0.0:${info.port}`);
  console.log(`  Max rooms    : ${maxRooms}`);
  console.log(`  Health check : http://localhost:${info.port}/healthz`);

  if (mode === 'lan') {
    console.log('\n  LAN Play (offline, no internet required):');
    console.log(`  Host browser : http://localhost:${info.port}`);
    if (lanInterfaces.length > 0) {
      console.log('  Detected IPv4 addresses:');
      for (const iface of lanInterfaces) {
        const mark = iface.address === selectedLanIp ? '  <-- SELECTED FOR INVITES/QR' : '';
        console.log(`    http://${iface.address}:${info.port}  (${iface.name})${mark}`);
      }
      console.log('\n  Share the SELECTED URL (or QR code in the lobby) with friends');
      console.log('  on the same Wi-Fi or Ethernet network. You can also switch the');
      console.log('  active LAN address inside the lobby Settings panel.');
    } else {
      console.log('  WARNING: No non-loopback IPv4 interface detected.');
      console.log('  Connect to Wi-Fi or Ethernet and restart npm run lan.');
    }
    console.log('\n  Press Ctrl+C to stop the server and end all LAN rooms.');
  } else {
    if (publicOrigin) {
      console.log(`  Public URL   : ${publicOrigin}`);
    } else {
      console.log('  Public URL   : Derived dynamically from visitor origin (HTTP/HTTPS)');
    }
  }
  console.log('================================================\n');

  const shutdown = async () => {
    console.log('\n[RUSHPOINT] Shutting down...');
    await server.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[RUSHPOINT] Failed to start server:', err);
  process.exit(1);
});
