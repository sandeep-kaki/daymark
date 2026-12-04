const { watch } = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const web = path.resolve(__dirname, '../web');
function build() {
  const result = spawnSync(process.execPath, ['scripts/build.mjs', '--expo-preview'], {
    cwd: web,
    stdio: 'inherit',
    env: { ...process.env, DAYMARK_FIREBASE_CONFIG: '{}', REQUIRE_CLOUD: '0',
      DAYMARK_PIP_ENDPOINT: '', DAYMARK_APP_CHECK_SITE_KEY: '' },
  });
  return result.status === 0;
}
if (!build()) process.exit(1);
let debounce;
const watchers = ['', 'src', 'cloud', 'fonts', 'scripts'].map(dir =>
  watch(path.join(web, dir), (_, file) => {
    if (!file || !/\.(?:html|css|js|mjs|ttf|svg|png|webmanifest)$/i.test(file)) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      if (!build()) console.error('Preview build failed. Fix the web source and save again.');
    }, 250);
  })
);
const metro = spawn(process.execPath, [require.resolve('expo/bin/cli'), 'start', '--go', '--lan', ...process.argv.slice(2)], {
  cwd: __dirname, stdio: 'inherit',
});
metro.on('exit', code => {
  clearTimeout(debounce);
  for (const watcher of watchers) watcher.close();
  process.exitCode = code ?? 0;
});
