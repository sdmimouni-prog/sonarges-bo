import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const cloud = args.includes('--supabase');
const portIndex = args.indexOf('--port');
const port = portIndex < 0 ? '8780' : args[portIndex + 1];
if (!/^\d+$/.test(port || '') || Number(port) < 1024 || Number(port) > 65535) {
  console.error('Choisissez un port entre 1024 et 65535.');
  process.exit(1);
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Processus terminé (${code}).`)));
  });
}

try {
  // The cloud build validates public credentials before starting a preview.
  await run(process.execPath, ['scripts/build.mjs', ...(cloud ? [] : ['--vendor-only'])]);
  console.log(`SONARGES · ${cloud ? 'Supabase' : 'stockage local'} · http://localhost:${port}`);
  await run('python3', ['server.py', '--port', port, '--root', cloud ? resolve(root, 'dist') : root,
    '--data-dir', resolve(root, '.data')]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
