// Commit with ONE fixed command line (see delegate.cjs for why).
//
//   node .team/commit.cjs          stage the listed files and commit
//   node .team/commit.cjs --push   the same, then `git push`
//
// .team/commit-msg.txt    commit message (first line = title, then a blank line and
//                         the "- ..." bullet lines; ceo-rules.md section 6)
// .team/commit-files.txt  files to stage, one path per line (optional: without it,
//                         only what is already staged is committed)
// Both files are deleted after a successful commit, so the next commit starts clean.
// For several commits (one per kind of change) write the two files again and run the
// same command again.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MSG = path.join(__dirname, 'commit-msg.txt');
const FILES = path.join(__dirname, 'commit-files.txt');

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status === null ? 1 : r.status);
}

if (!fs.existsSync(MSG) || !fs.readFileSync(MSG, 'utf8').trim()) {
  console.error('.team/commit-msg.txt가 없거나 비어 있습니다.');
  process.exit(1);
}
if (fs.existsSync(FILES)) {
  const files = fs.readFileSync(FILES, 'utf8').replace(/^﻿/, '')
    .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (files.length) git(['add', '--', ...files]);
}
git(['commit', '-F', MSG]);
fs.rmSync(MSG, { force: true });
fs.rmSync(FILES, { force: true });
if (process.argv.includes('--push')) git(['push']);
