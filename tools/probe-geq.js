// Diagnostica 8: EQ grafico di bus e Main LR. SOLA LETTURA: non cambia niente sul mixer.
// Domande: come si chiamano gli indirizzi delle 31 bande (/bus/1/geq/1k? /geq/01?) e in che ordine
// sono i tipi di EQ in /eq/mode (PEQ, GEQ, TEQ?). Chiede i valori e, con /node, i nomi dei modi.
// Uso: node tools/probe-geq.js [--ip=192.168.1.9] [--out=rapporto.txt]

import dgram from 'node:dgram';
import os from 'node:os';
import fs from 'node:fs';
import { encode, decode } from '../server/osc.js';

const PORT = Number(process.argv.find(a => a.startsWith('--port='))?.split('=')[1] ?? 10024);
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const outFile = arg('out');
let mixerIp = arg('ip') ?? null;
const lines = [];
const log = (...p) => { const l = p.join(' '); lines.push(l); console.log(l); };
const save = () => { if (outFile) { fs.writeFileSync(outFile, `${lines.join('\n')}\n`); console.log(`\nRapporto salvato in: ${outFile}`); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const sock = dgram.createSocket('udp4');
const replies = new Map();
const nodes = [];
const found = new Map();
sock.on('message', (buf, rinfo) => {
  let msgs;
  try { msgs = decode(buf); } catch { return; }
  for (const m of msgs) {
    if (m.address === '/xinfo') found.set(rinfo.address, m.args.map(a => a.value));
    if (m.address === 'node' || m.address === '/node') nodes.push(String(m.args[0]?.value ?? '').trim());
    replies.set(m.address, m.args.map(a => `${a.type}:${a.value}`));
  }
});
await new Promise(r => sock.bind(0, r));
sock.setBroadcast(true);
const send = (address, args = [], ip = mixerIp) => sock.send(encode(address, args), PORT, ip, () => {});
const finish = code => { save(); sock.close(); process.exit(code); };

async function read(address) {
  replies.delete(address);
  for (let i = 0; i < 4 && !replies.has(address); i++) {
    send(address);
    await sleep(200);
  }
  return replies.get(address);
}

log('== DIAGNOSTICA 8 (EQ grafico di bus e Main LR, sola lettura) ==', new Date().toISOString());
const targets = new Set(['255.255.255.255', '192.168.1.1']);
for (const ni of Object.values(os.networkInterfaces()).flat()) {
  if (ni?.family !== 'IPv4' || ni.internal) continue;
  const ip = ni.address.split('.').map(Number), mask = ni.netmask.split('.').map(Number);
  targets.add(ip.map((x, i) => x | (~mask[i] & 255)).join('.'));
}
if (mixerIp) targets.add(mixerIp);
for (let a = 0; a < 3 && !found.size; a++) {
  for (const t of targets) send('/xinfo', [], t);
  await sleep(1500);
}
mixerIp ??= [...found.keys()].find(ip => ip !== '127.0.0.1') ?? [...found.keys()][0];
if (!mixerIp) { log('Nessun mixer trovato.'); finish(1); }
log('Mixer:', mixerIp, (found.get(mixerIp) ?? []).join(' | '));

log('\nA. Tipo di EQ');
for (const a of ['/bus/1/eq/mode', '/bus/6/eq/mode', '/lr/eq/mode']) {
  const v = await read(a);
  log(`   ${a.padEnd(22)} ${v ? v.join(' ') : 'nessuna risposta'}`);
}

log('\nB. Bande: nomi possibili');
const names = ['20', '31.5', '1k', '1k25', '3k15', '20k', '01', '1', '18', '31', 'band/01', '01/g'];
for (const base of ['/bus/1/geq', '/lr/geq']) {
  for (const n of names) {
    const v = await read(`${base}/${n}`);
    log(`   ${`${base}/${n}`.padEnd(22)} ${v ? v.join(' ') : '--'}`);
  }
}

log('\nC. Nodi (testo, mostra i nomi dei modi)');
for (const n of ['bus/1/eq', 'lr/eq', 'bus/1/geq', 'lr/geq', 'bus/1/eq/mode', 'lr/eq/mode']) {
  nodes.length = 0;
  for (let i = 0; i < 3 && !nodes.length; i++) {
    send('/node', [{ type: 's', value: n }]);
    await sleep(300);
  }
  log(`   ${n.padEnd(16)} ${nodes.length ? nodes.join(' || ') : 'nessuna risposta'}`);
}
log('\nFine. Niente è stato cambiato sul mixer.');
finish(0);
