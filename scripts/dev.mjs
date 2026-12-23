import { spawn } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';

const rawArgs = process.argv.slice(2);
let port = process.env.PORT || '3000';
let hostname = '0.0.0.0';
const passThrough = [];

for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i];
  if (arg === '--port' || arg === '-p') {
    if (rawArgs[i + 1]) port = rawArgs[++i];
  } else if (arg.startsWith('--port=')) {
    port = arg.slice('--port='.length);
  } else if (arg === '--host' || arg === '--hostname' || arg === '-H') {
    const next = rawArgs[i + 1];
    if (next && !next.startsWith('-')) {
      hostname = next === 'true' ? '0.0.0.0' : next;
      i++;
    } else {
      hostname = '0.0.0.0';
    }
  } else if (arg.startsWith('--host=')) {
    const val = arg.slice('--host='.length);
    hostname = val === 'true' || val === '' ? '0.0.0.0' : val;
  } else if (arg.startsWith('--hostname=')) {
    hostname = arg.slice('--hostname='.length) || '0.0.0.0';
  } else if (
    arg === '--turbo' ||
    arg === '--turbopack' ||
    arg === '--webpack' ||
    arg === '--disable-source-maps' ||
    arg === '--experimental-https'
  ) {
    passThrough.push(arg);
  }
}

const lockPath = path.join(process.cwd(), '.next', 'dev', 'lock');
if (existsSync(lockPath)) {
  try {
    unlinkSync(lockPath);
  } catch {
    // Ignore if lock is actively held or already removed
  }
}

const nextBin = path.join(process.cwd(), 'node_modules', '.bin', 'next');
const child = spawn(
  nextBin,
  ['dev', '-p', String(port), '-H', hostname, ...passThrough],
  { stdio: 'inherit', env: process.env }
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
