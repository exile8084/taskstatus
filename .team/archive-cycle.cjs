// Put the finished work cycle away before a new /plan, with ONE fixed command line.
//
//   node .team/archive-cycle.cjs
//
// Moves 01_PLAN.md, 02_ASSESSMENT.md, 02_TASKS.md, 03_REVIEW.md, reports/, logs/,
// prompts/, heavy-teams.txt and progress*.md into .team/archive/<YYYYMMDD-HHMMSS>/ (git-ignored), so
// the plan, grades, review verdicts and reasons stay on this PC instead of being deleted.
// Missing items are skipped. Prints the archive folder, or "nothing to archive".
const fs = require('fs');
const path = require('path');

const ITEMS = ['01_PLAN.md', '02_ASSESSMENT.md', '02_TASKS.md', '03_REVIEW.md',
  'reports', 'logs', 'prompts', 'heavy-teams.txt'];
ITEMS.push(...fs.readdirSync(__dirname).filter((f) => /^progress.*\.md$/.test(f)));
const present = ITEMS.filter((n) => fs.existsSync(path.join(__dirname, n)));
if (present.length === 0) {
  console.log('nothing to archive');
  process.exit(0);
}
const n = new Date();
const p2 = (x) => String(x).padStart(2, '0');
const stamp = `${n.getFullYear()}${p2(n.getMonth() + 1)}${p2(n.getDate())}-${p2(n.getHours())}${p2(n.getMinutes())}${p2(n.getSeconds())}`;
const dest = path.join(__dirname, 'archive', stamp);
fs.mkdirSync(dest, { recursive: true });
for (const name of present) fs.renameSync(path.join(__dirname, name), path.join(dest, name));
console.log(`archived: .team/archive/${stamp}/ (${present.join(', ')})`);
