import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keyFile = process.env.TIMECHIME_KEY_PROPERTIES;

if (!keyFile || !path.isAbsolute(keyFile) || !fs.existsSync(keyFile)) {
  console.error('Set TIMECHIME_KEY_PROPERTIES to the absolute path of your key.properties file.');
  process.exit(1);
}

function run(command, args, cwd) {
  const { status, error } = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, NODE_ENV: 'production' },
  });
  if (error) console.error(error.message);
  if (status !== 0) process.exit(status ?? 1);
}

const packageJson = path.join(root, 'package.json');
const original = fs.readFileSync(packageJson);
// Prebuild rewrites the "android" and "ios" scripts; keep the committed ones.
process.on('exit', () => fs.writeFileSync(packageJson, original));
run('npx', ['expo', 'prebuild', '--platform', 'android', '--clean'], root);

const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
run(gradlew, [':app:bundleRelease'], path.join(root, 'android'));
console.log('\nBundle: android/app/build/outputs/bundle/release/app-release.aab');
