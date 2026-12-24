import { spawn } from 'node:child_process';

function run(cmd, args, name) {
  const proc = spawn(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, RUSHPOINT_MODE: 'lan' },
  });
  proc.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  return proc;
}

const serverBuild = spawn('npm', ['run', 'build:server'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

serverBuild.on('exit', (code) => {
  if (code !== 0) {
    process.exit(code ?? 1);
  }
  const serverProc = run('node', ['dist/server/server/index.js', '--lan'], 'server');
  const viteProc = run('npx', ['vite'], 'vite');

  const cleanup = () => {
    serverProc.kill();
    viteProc.kill();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
});
