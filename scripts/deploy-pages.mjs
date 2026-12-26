// Publish the site to GitHub Pages from this machine: check, build, commit out/ to the gh-pages branch, push,
// then wait until the live site serves this commit. The checkout and its index are not touched.
// Usage: npm run deploy   (clean tree, HEAD already on origin/main, .env.local filled in)
// First time only, after the first push: GitHub repo Settings > Pages > Deploy from a branch > gh-pages, / (root).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = path.join(ROOT, 'out');
const BASE_PATH = '/nice-crochet';
const SITE = `https://vit129.github.io${BASE_PATH}`;
const REQUIRED = ['NEXT_PUBLIC_CLICK_TRACKING_URL', 'NEXT_PUBLIC_CLICK_TRACKING_TOKEN'];
const git = (args, env = {}) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } }).trim();

async function liveCommit() {
  const response = await fetch(`${SITE}/deploy-info.json?nocache=${Date.now()}`);
  return response.ok ? (await response.json()).commit : `HTTP ${response.status}`;
}

async function main() {
  const envFile = path.join(ROOT, '.env.local');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  // Without them the build passes but click tracking and the Sheet-driven product flags are silently off.
  const missing = REQUIRED.filter((name) => !process.env[name]);
  if (missing.length) throw new Error(`Set ${missing.join(' and ')} in .env.local (see .env.local.example).`);

  if (git(['status', '--porcelain'])) throw new Error('Deploy needs a clean working tree.');
  git(['fetch', 'origin']);
  const commit = git(['rev-parse', 'HEAD']);
  if (commit !== git(['rev-parse', 'origin/main'])) throw new Error('Deploy needs HEAD to match origin/main.');

  execFileSync('npm', ['run', 'release:check'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, NEXT_PUBLIC_BASE_PATH: BASE_PATH },
  });
  fs.writeFileSync(path.join(OUT, '.nojekyll'), ''); // Pages would otherwise skip _next/
  fs.writeFileSync(path.join(OUT, 'deploy-info.json'), `${JSON.stringify({ commit })}\n`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-'));
  try {
    const index = { GIT_INDEX_FILE: path.join(tmp, 'index') };
    git(['--work-tree', OUT, 'add', '--all', '--force', '.'], index);
    const tree = git(['write-tree'], index);
    const parent = git(['ls-remote', 'origin', 'refs/heads/gh-pages']).split('\t')[0];
    if (parent) git(['fetch', 'origin', 'refs/heads/gh-pages']);
    const site = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', `deploy: ${commit}`]);
    git(['push', 'origin', `${site}:refs/heads/gh-pages`]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  for (let attempt = 0; attempt < 30; attempt += 1) {
    if ((await liveCommit()) === commit) {
      console.log(`Live at ${SITE}/ (${commit.slice(0, 7)})`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  throw new Error(
    `gh-pages is pushed, but ${SITE} serves ${await liveCommit()} instead of ${commit}. ` +
      'First deploy? Set Settings > Pages to the gh-pages branch.',
  );
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
