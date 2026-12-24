import os from 'node:os';
import readline from 'node:readline';

export interface LanInterfaceInfo {
  name: string;
  address: string;
  preferred: boolean;
  score: number;
}

function isVirtualAdapter(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.includes('wsl') ||
    lower.includes('hyper-v') ||
    lower.includes('vethernet') ||
    lower.includes('docker') ||
    lower.includes('vmware') ||
    lower.includes('vmnet') ||
    lower.includes('virtualbox') ||
    lower.includes('vbox') ||
    lower.includes('loopback') ||
    lower.includes('tunnel') ||
    lower.includes('tailscale') ||
    lower.includes('zerotier') ||
    lower.includes('hamachi') ||
    lower.includes('radmin') ||
    lower.includes('nord') ||
    lower.includes('wireguard') ||
    lower.includes('vpn')
  );
}

function isPrivateIPv4(ip: string): boolean {
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('10.')) return true;
  const m = ip.match(/^172\.(\d+)\./);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function scoreInterface(name: string, address: string): number {
  let score = 0;
  const lower = name.toLowerCase();
  if (isPrivateIPv4(address)) score += 40;
  if (address.startsWith('192.168.')) score += 20;
  else if (address.startsWith('10.')) score += 10;
  if (lower.includes('wi-fi') || lower.includes('wifi') || lower.includes('wlan')) score += 30;
  if (lower.includes('ethernet') || lower.includes('eth') || lower.includes('en0')) score += 25;
  if (isVirtualAdapter(name)) score -= 80;
  // Common virtual box host-only / WSL subnets
  if (address.startsWith('192.168.56.')) score -= 40;
  if (address.startsWith('172.17.') || address.startsWith('172.18.')) score -= 25;
  return score;
}

export function discoverLanInterfaces(): Array<{ name: string; address: string; preferred: boolean }> {
  const ifaces = os.networkInterfaces();
  const candidates: LanInterfaceInfo[] = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal) continue;
      if (entry.family !== 'IPv4') continue;
      if (entry.address === '127.0.0.1' || entry.address === '0.0.0.0') continue;
      if (entry.address.startsWith('169.254.')) continue; // link-local APIPA
      candidates.push({
        name,
        address: entry.address,
        preferred: false,
        score: scoreInterface(name, entry.address),
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.map((c, idx) => ({
    name: c.name,
    address: c.address,
    preferred: idx === 0 && c.score > -20,
  }));
}

export async function promptSelectLanIp(
  interfaces: Array<{ name: string; address: string; preferred: boolean }>,
  port: number
): Promise<string | null> {
  if (interfaces.length === 0) return null;
  if (interfaces.length === 1) return interfaces[0].address;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return interfaces[0].address;
  }

  console.log('\nMultiple network interfaces detected:');
  interfaces.forEach((iface, i) => {
    const tag = iface.preferred ? ' [recommended]' : '';
    console.log(`  [${i + 1}] http://${iface.address}:${port}  (${iface.name})${tag}`);
  });

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        rl.close();
        resolve('');
      }, 15000);
      rl.question(`Select interface [1-${interfaces.length}] (Enter for 1): `, (ans) => {
        clearTimeout(timer);
        resolve(ans.trim());
      });
    });
    const idx = Number.parseInt(answer, 10);
    if (!Number.isNaN(idx) && idx >= 1 && idx <= interfaces.length) {
      return interfaces[idx - 1].address;
    }
    return interfaces[0].address;
  } finally {
    rl.close();
  }
}

export function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}
