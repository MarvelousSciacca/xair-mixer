// Identità del computer per la licenza: la stessa anche reinstallando l'app o cancellandone i dati.
// macOS: IOPlatformUUID; Windows: MachineGuid; Linux: /etc/machine-id. Non esce mai così com'è:
// si usa solo la sua impronta SHA-256, che non permette di risalire all'originale.

import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const run = (cmd, args) => new Promise(resolve => {
  execFile(cmd, args, { timeout: 4000, windowsHide: true }, (err, out) => resolve(err ? '' : String(out)));
});

async function rawId() {
  if (process.platform === 'darwin') {
    return (await run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])).match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)?.[1];
  }
  if (process.platform === 'win32') {
    const out = await run('reg', ['query', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64']);
    return out.match(/MachineGuid\s+REG_SZ\s+(\S+)/i)?.[1];
  }
  for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    const id = (await readFile(file, 'utf8').catch(() => '')).trim();
    if (id) return id;
  }
  return null;
}

let cached = null;
/** Impronta esadecimale dell'identità del computer, o null se non si riesce a leggerla. */
export function machineId() {
  cached ??= rawId().then(id => (id ? createHash('sha256').update(`airdesk-machine|${id}`).digest('hex') : null));
  return cached;
}
