// Drift check (PHA-5449): before a deploy, prove that what is live holds nothing the commit being deployed lacks.
// On 2026-11-23 the arcade container ran arcade:pha5389-647fb9c, a commit on no branch main had (the theater remote's relay):
// the next deploy from main would have deleted it. Run this first, against the commit you are about to build; it must pass.
//
// Usage: node tools/drift-check.mjs [--ref <git ref>] [--live <ssh target>:<container>] [--key <ssh key>]
//                                   [--allow <path or prefix/> ...] [--all]
//   --ref     the commit you are about to build (default HEAD); what deploy/Dockerfile copies from it lands in /app
//   --live    default root@100.96.151.36:phatt-picks (the running container on vps1); --key default /paperclip/.ssh/offbox_vps
//   --allow   a difference you mean to ship (the files your change touches), repeatable; never a file you did not touch
//   --all     list every file, not the first 60 of each kind
// Exit 0: every file live has is in the tree with the same content (ignoring ?v= cache tags), or is an older version
// of that file from the ref's own history (live is behind; nothing is lost). Exit 1: drift, listed. Exit 2: could not run.
//
// Not compared: node_modules (npm ci) and the runtime data dirs. Files only in the tree are new: listed, not failed.
// the same script lives in lodge, arcade, clubhouse-games, phatt-admin and phatt-picks (PHA-5747); CONFIG below is the only difference.
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const q = s => `'${s.replace(/'/g, `'\\''`)}'`;
const CONFIG = {
  name: 'phatt-picks container',
  // what the Dockerfile copies into /app, at the same paths
  treeDirs: ['public', 'prisma', 'package.json'], strip: '',
  live: 'root@100.96.151.36:phatt-picks', key: '/paperclip/.ssh/offbox_vps', // <ssh target>:<container name>
  wrap: container => cmd => `docker exec -i ${container} sh -c ${q('cd /app && ' + cmd)}`,
  findArgs: `! -path './node_modules/*' ! -path './.next/*' ! -name server.js ! -path './data/*'`, // npm ci output and runtime data
  skip: p => /^(node_modules|\.next|data)\//.test(p) || p === 'server.js',
};

const ROOT = path.resolve(import.meta.dirname, '..');
const TEXT = /\.(m?js|html|css|json|txt|md|svg|webmanifest)$/i;
const VTAG = /\?v=[\w.\-]+/g;
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const ref = opt('--ref', 'HEAD'), live = opt('--live', CONFIG.live), key = opt('--key', CONFIG.key);
const allow = args.flatMap((a, i) => a === '--allow' ? [args[i + 1]] : []);
const cap = args.includes('--all') ? Infinity : 60;
const allowed = p => allow.some(a => a.endsWith('/') ? p.startsWith(a) : p === a);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const blob = b => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex'); // git's own id for the content
const norm = b => Buffer.from(b.toString('utf8').replace(VTAG, ''));
const die = m => { console.error(`drift-check: ${m}`); process.exit(2); };
const run = (cmd, a, o = {}) => { const r = spawnSync(cmd, a, {maxBuffer: 1 << 30, ...o}); if (r.status !== 0) die(`${cmd} ${a.slice(-1)[0].toString().slice(0, 90)}: ${r.stderr}`); return r.stdout; };
const git = (...a) => run('git', ['-C', ROOT, ...a]).toString().trim();

// the tree: git archive <ref> <dirs>, exactly what a deploy from that commit ships
const sha1 = git('rev-parse', '--short', ref);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drift-')), treeDir = path.join(tmp, 'tree'), liveCopy = path.join(tmp, 'live');
fs.mkdirSync(treeDir); fs.mkdirSync(liveCopy);
run('tar', ['-C', treeDir, '-xf', '-'], {input: run('git', ['-C', ROOT, 'archive', ref, ...CONFIG.treeDirs])});
const walk = (d, pre = '') => fs.readdirSync(d, {withFileTypes: true}).flatMap(e =>
  e.isDirectory() ? walk(path.join(d, e.name), pre + e.name + '/') : e.isFile() ? [pre + e.name] : []);
const tree = new Map(walk(treeDir).filter(p => p.startsWith(CONFIG.strip)).map(p => [p.slice(CONFIG.strip.length), fs.readFileSync(path.join(treeDir, p))]));

// live: a hash of every file, then the files that differ themselves (to compare without ?v= tags, and against history)
const at = live.slice(0, live.lastIndexOf(':')), dir = live.slice(live.lastIndexOf(':') + 1);
const inLive = CONFIG.wrap(dir);
const sh = (cmd, input) => run('ssh', ['-i', key, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', at, inLive(cmd)], {input});
const liveHash = new Map(sh(`find . -type f ${CONFIG.findArgs} -print0 | xargs -0 sha256sum`).toString().split('\n')
  .map(l => l.match(/^([0-9a-f]{64})  \.\/(.*)$/)).filter(Boolean).map(m => [m[2], m[1]]));

const liveOnly = [], differs = [], behind = [], tagOnly = [], allowedDiff = []; let same = 0;
const look = [];
for (const [p, h] of liveHash) {
  if (CONFIG.skip(p)) continue;
  const t = tree.get(p);
  if (!t) (allowed(p) ? allowedDiff : liveOnly).push(p);
  else if (sha(t) === h) same++;
  else look.push(p);
}
if (look.length) {
  run('tar', ['-C', liveCopy, '-xf', '-'], {input: sh('tar -cf - -T -', Buffer.from(look.join('\n') + '\n'))});
  for (const p of look) {
    const L = fs.readFileSync(path.join(liveCopy, p)), T = tree.get(p);
    if (TEXT.test(p) && sha(norm(L)) === sha(norm(T))) { tagOnly.push(p); continue; }
    // --full-history -m: every parent at every merge; plain path-limited log follows one side of a merge and misses main's versions (PHA-5449 train)
    const past = new Set(git('log', '--raw', '--no-abbrev', '--format=', '--full-history', '-m', ref, '--', CONFIG.strip + p).split('\n').flatMap(l => l.split(' ').slice(2, 4)));
    if (past.has(blob(L))) behind.push(p); else (allowed(p) ? allowedDiff : differs).push(p);
  }
}
const treeOnly = [...tree.keys()].filter(p => !liveHash.has(p) && !CONFIG.skip(p));

const sketch = p => {
  if (!TEXT.test(p)) return '';
  const lines = b => b.toString('utf8').replace(VTAG, '').split('\n');
  const T = new Set(lines(tree.get(p))), miss = lines(fs.readFileSync(path.join(liveCopy, p))).filter(l => l.trim() && !T.has(l));
  return miss.length ? `  (${miss.length} live line(s) not in ${sha1}, first: ${miss[0].trim().slice(0, 130)})` : '';
};
const show = (title, list, detail) => {
  if (!list.length) return;
  console.log(`\n${title} (${list.length})`);
  for (const p of list.sort().slice(0, cap)) console.log(`  ${p}${detail ? detail(p) : ''}`);
  if (list.length > cap) console.log(`  … ${list.length - cap} more (--all)`);
};
console.log(`drift-check (${CONFIG.name}): ${ref} = ${sha1} vs ${live}`);
console.log(`  same: ${same}   same but for ?v= tags: ${tagOnly.length}   live is an older version from ${sha1}'s history: ${behind.length}`);
show('LIVE ONLY: live has these, the tree does not (a deploy would lose them)', liveOnly);
show('DIFFERENT: live content that is not in the tree or its history', differs, sketch);
show('ALLOWED (--allow)', allowedDiff);
show(`BEHIND: live is an older version; the tree's is newer (fine)`, behind);
show('NEW in the tree, not live yet (fine)', treeOnly);
fs.rmSync(tmp, {recursive: true, force: true});
const bad = liveOnly.length + differs.length;
console.log(bad ? `\nFAIL: ${bad} file(s) live that ${sha1} does not carry. Fold them into the branch first, or --allow what you mean to change.`
  : '\nPASS: nothing live is missing from the tree.');
process.exit(bad ? 1 : 0);
