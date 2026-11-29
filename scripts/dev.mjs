// Lance l'API (port 4000, rechargement auto) et le frontend Vite (port 5173) ensemble.
import { spawn } from 'node:child_process';
const run = (name, args, color) => {
  const p = spawn('npm', args, { stdio: ['ignore', 'pipe', 'pipe'], shell: true });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => process.stdout.write(String(d).split('\n').filter(Boolean).map((l) => tag + l).join('\n') + '\n'));
  p.on('exit', (c) => { console.log(`${tag}arrêté (${c})`); process.exit(c ?? 0); });
  return p;
};
const procs = [run('api', ['run', 'dev', '-w', 'server'], 36), run('web', ['run', 'dev', '-w', 'web'], 35)];
console.log('\n  UniConnect — développement\n  ▸ Interface : http://localhost:5173\n  ▸ API       : http://localhost:4000\n');
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { procs.forEach((p) => p.kill()); process.exit(0); });
