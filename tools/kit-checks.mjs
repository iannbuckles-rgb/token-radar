// The radar's 13 kit checks, run locally: the kit's seven gate rows (RULES.txt, "The gate")
// plus six dashboard rules ("The dashboard"). Builds into out/ and out2/, then checks.
// Needs the competition kit unpacked at kit/token-radar-01-kit/. Usage: node tools/kit-checks.mjs
// (--no-build checks the out/ and out2/ on disk instead of rebuilding them)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

const args = process.argv.slice(2);
const build = !args.includes('--no-build');
const repo = args.find((a) => !a.startsWith('--')) ?? '.';
const out = join(repo, 'out');
const second = join(repo, 'out2');
const input = join(repo, 'kit/token-radar-01-kit/input/snapshot.json');
if (build) {
  try {
    for (const dir of [out, second]) {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      execFileSync(process.execPath, [join(repo, 'main.ts'), '--input', input], {
        cwd: repo,
        env: { ...process.env, MAKEFUN_OUTPUT_DIR: dir },
        stdio: 'pipe',
      });
    }
  } catch (err) {
    console.error(`build failed: ${String(err.stderr ?? err.message).trim()}`);
    process.exit(1);
  }
}
const snapshotPath = join(repo, 'kit/token-radar-01-kit/input/snapshot.json');
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));

const results = [];
function check(name, fn) {
  try {
    const problem = fn();
    results.push({ name, ok: problem === null || problem === undefined, detail: problem ?? 'ok' });
  } catch (err) {
    results.push({ name, ok: false, detail: String(err && err.message ? err.message : err) });
  }
}

const boardRaw = readFileSync(join(out, 'board.json'));
const boardDoc = JSON.parse(boardRaw.toString('utf8'));
const rows = Array.isArray(boardDoc) ? boardDoc : boardDoc.rows;
const dataRaw = readFileSync(join(out, 'data.js'), 'utf8');
const data = JSON.parse(dataRaw.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
const slugs = new Set(snapshot.protocols.map((p) => p.slug));
const watchlist = snapshot.watchlist;

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) {
      if (name.startsWith('.')) throw new Error(`dashboard/${relative(out, path)}: a directory starting with a dot`);
      files.push(...walk(path));
    } else {
      files.push({ name, path, size: st.size });
    }
  }
  return files;
}
const dashDir = join(out, 'dashboard');
const dashFiles = walk(dashDir);
const text = (p) => readFileSync(p, 'utf8');
const dashTexts = dashFiles.filter((f) => ['.html', '.css', '.js', '.mjs', '.json', '.svg', '.md', '.txt'].includes(extname(f.name)));

const NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const isPositiveInt = (n) => Number.isInteger(n) && n > 0;

check('dashboard_files', () => {
  if (!dashFiles.some((f) => f.name === 'index.html')) return 'dashboard/ has no index.html';
  if (!dashFiles.some((f) => extname(f.name) === '.css')) return 'dashboard/ has no .css';
  if (!dashFiles.some((f) => extname(f.name) === '.js')) return 'dashboard/ has no .js';
  if (dashFiles.length > 400) return `${dashFiles.length} files: over 400`;
  const bytes = dashFiles.reduce((s, f) => s + f.size, 0);
  if (bytes > 4_194_304) return `${bytes} bytes: over 4 MiB`;
  for (const f of dashFiles) if (!NAME.test(f.name)) return `dashboard/${relative(dashDir, f.path)}: a name is letters, digits and . _ -`;
  return null;
});

check('board_file', () => {
  if (boardRaw.length > 8 * 1024 * 1024) return 'board.json is over 8 MiB';
  if (!Array.isArray(rows)) return 'board.json has no rows array';
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows: the gate takes 100 to 4000`;
  for (const row of rows) {
    if (typeof row.slug !== 'string' || row.slug === '' || /\s/.test(row.slug)) return `bad slug ${JSON.stringify(row.slug)}`;
    if (!slugs.has(row.slug)) return `${row.slug} is not in the snapshot`;
    if (typeof row.name !== 'string' || row.name === '') return `${row.slug} has no name`;
    if (!isPositiveInt(row.rank)) return `${row.slug} has rank ${row.rank}`;
    if (!isPositiveInt(row.implied_value_usd) || row.implied_value_usd > 100_000_000_000_000) return `${row.slug} has implied value ${row.implied_value_usd}`;
    if (!Array.isArray(row.farm_steps)) return `${row.slug} has no farm_steps array`;
  }
  return null;
});

check('sorted_by_value', () => {
  const ranks = rows.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i += 1) if (ranks[i] !== i + 1) return `ranks are not 1 to ${rows.length} once each`;
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i += 1) {
    if (byRank[i].implied_value_usd > byRank[i - 1].implied_value_usd) return `rank ${i + 1} is worth more than rank ${i}`;
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  return null;
});

check('coverage', () => {
  const seen = new Set(rows.map((r) => r.slug));
  for (const slug of watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is not on the board`;
  return null;
});

check('farm_steps', () => {
  for (const row of rows) {
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      if (typeof step !== 'string') return `${row.slug} has a non-string farm step`;
      const t = step.trim();
      if (t.length < 20 || t.length > 600) return `${row.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
});

check('screenshots', () => {
  const dir = join(out, 'screenshots');
  const names = readdirSync(dir).filter((n) => !n.startsWith('.')).sort();
  if (names.length < 3 || names.length > 4) return `${names.length} screenshots: the gate takes 3 to 4`;
  for (const name of names) {
    if (!NAME.test(name)) return `screenshots/${name}: a name is letters, digits and . _ -`;
    const buf = readFileSync(join(dir, name));
    if (buf.length > 512 * 1024) return `${name} is ${buf.length} bytes: over 512 KiB`;
    let w;
    let h;
    if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') {
      w = buf.readUInt32BE(16);
      h = buf.readUInt32BE(20);
    } else if (buf[0] === 0xff && buf[1] === 0xd8) {
      let at = 2;
      while (at + 9 < buf.length) {
        if (buf[at] !== 0xff) { at += 1; continue; }
        const marker = buf[at + 1];
        const len = buf.readUInt16BE(at + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          h = buf.readUInt16BE(at + 5);
          w = buf.readUInt16BE(at + 7);
          break;
        }
        at += 2 + len;
      }
    } else return `${name} is not a whole PNG or JPEG`;
    if (!w || !h) return `${name}: cannot read its pixel size`;
    if (Math.max(w, h) > 1440 || Math.min(w, h) < 800) return `${name} is ${w}x${h}`;
  }
  return null;
});

check('dossier_matches', () => {
  const dossierPath = join(out, 'dossier.json');
  if (!existsSync(dossierPath)) return 'no dossier.json';
  const written = readFileSync(dossierPath);
  if (written.length > 1_572_864) return 'dossier.json is over 1.5 MiB';
  const rebuilt = buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } });
  if (!Buffer.from(rebuilt).equals(written)) return 'dossier.json is not what buildDossier writes from this output';
  return null;
});

/* ---- the dashboard rules ---- */
check('dashboard_offline', () => {
  const ATTR = /\s[a-zA-Z_:][-a-zA-Z0-9_:.]*\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const f of dashFiles) {
    const ext = extname(f.name);
    const body = text(f.path).replace(/<!--[\s\S]*?-->/g, '');
    if (ext === '.html') {
      for (const tag of body.matchAll(/<[a-zA-Z][^>]*>/g)) {
        for (const attr of tag[0].matchAll(ATTR)) {
          const value = attr[1] ?? attr[2] ?? attr[3] ?? '';
          if (/https?:\/\//i.test(value)) return `${f.name}: the attribute ${tag[0].slice(0, 40)} names ${value}`;
        }
      }
      for (const m of body.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) if (/(?:url\s*\(\s*['"]?https?:|@import\s+['"]?https?:)/i.test(m[1])) return `${f.name}: a <style> body names a network address`;
      for (const m of body.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
        if (/(?:\bimport\s*(?:\(|[\s\S]*?\bfrom\s*)|\brequire\s*\()\s*["']https?:\/\//i.test(m[1])) return `${f.name}: an inline script imports a network address`;
      }
    }
    if (ext === '.css') {
      if (/(?:@import\s+['"]?\s*https?:|url\s*\(\s*['"]?\s*https?:)/i.test(body)) return `${f.name}: a CSS file names a network address`;
    }
    if (ext === '.js' || ext === '.mjs') {
      if (/\bimport\s*(?:[\s\S]*?\bfrom\s*)?["']https?:\/\//i.test(body)) return `${f.name}: an import names a network address`;
      if (/\bexport\s+[\s\S]*?\bfrom\s*["']https?:\/\//i.test(body)) return `${f.name}: an export-from names a network address`;
      if (/\brequire\s*\(\s*["']https?:\/\//i.test(body)) return `${f.name}: a require names a network address`;
      if (/\bimport\s*\(\s*["']https?:\/\//i.test(body)) return `${f.name}: a dynamic import names a network address`;
    }
  }
  return null;
});

check('dashboard_text_cap', () => {
  let bytes = 0;
  for (const f of dashTexts) bytes += f.size;
  if (bytes > 65_536) return `${bytes} bytes of source: the dossier cuts past 65,536`;
  const dossier = readFileSync(join(out, 'dossier.json'), 'utf8');
  if (!dossier.includes('## Dashboard') || !dossier.includes('## Source')) return 'dossier.json has no Dashboard/Source block';
  for (const f of dashTexts) if (!dossier.includes(relative(dashDir, f.path))) return `dossier.json does not show ${relative(dashDir, f.path)} whole`;
  return null;
});

check('dashboard_assets', () => {
  const html = dashFiles.find((f) => f.name === 'index.html');
  const page = text(html.path);
  const refs = [...page.matchAll(/<(?:link|script)\b[^>]*(?:href|src)\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]);
  if (!refs.some((r) => r.endsWith('.css'))) return 'index.html links no stylesheet';
  if (!refs.some((r) => r.endsWith('.js'))) return 'index.html loads no script';
  for (const ref of refs) {
    if (/^(?:[a-z]+:|\/)/i.test(ref)) return `index.html loads ${ref}: assets are relative`;
    if (!existsSync(join(dashDir, ref))) return `index.html loads ${ref}, which dashboard/ does not hold`;
  }
  if (!/window\.RADAR/.test(text(join(out, 'data.js')))) return 'data.js does not set window.RADAR';
  return null;
});

check('determinism', () => {
  for (const name of ['board.json', 'data.js', 'dossier.json']) {
    if (!readFileSync(join(out, name)).equals(readFileSync(join(second, name)))) return `${name} differs between two runs`;
  }
  const walkRel = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return e.isDirectory() ? walkRel(path, base) : [relative(base, path)];
  }).sort();
  for (const sub of ['dashboard', 'screenshots']) {
    const a = walkRel(join(out, sub));
    const b = walkRel(join(second, sub));
    if (a.join(',') !== b.join(',')) return `the two runs wrote different ${sub} files`;
    for (const rel of a) {
      if (!readFileSync(join(out, sub, rel)).equals(readFileSync(join(second, sub, rel)))) return `${sub}/${rel} differs between two runs`;
    }
  }
  return null;
});

check('no_clock_random_network', () => {
  const sources = ['main.ts', 'lib/model.ts', ...dashFiles.filter((f) => extname(f.name) === '.js').map((f) => relative(repo, f.path))];
  for (const rel of sources) {
    const body = readFileSync(join(repo, rel), 'utf8');
    for (const pattern of [/\bDate\.now\s*\(/, /\bnew\s+Date\s*\(/, /\bMath\.random\s*\(/, /\bfetch\s*\(/, /\bXMLHttpRequest\b/]) {
      if (pattern.test(body)) return `${rel} matches ${pattern}`;
    }
  }
  return null;
});

check('page_matches_model', () => {
  const spec = data.model.spec;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const live = new Map(data.board.map((r) => [r.slug, r]));
  for (const row of rows) {
    const d = live.get(row.slug);
    if (!d) return `data.js has no row for ${row.slug}`;
    const pct = clamp(row.change_7d == null ? 0 : row.change_7d, spec.growth_floor, spec.growth_cap);
    const mult = clamp(1 + (pct / 100) * spec.growth_weight, 0.55, 1.6);
    const ageDays = row.age_days == null ? spec.unknown_age_days : row.age_days;
    const tenure = spec.tenure_floor + (clamp(ageDays, 0, spec.tenure_days) / spec.tenure_days) * spec.tenure_range;
    const value = Math.max(1, Math.round(row.tvl_usd * d.model.comp * mult * tenure));
    if (value !== row.implied_value_usd) return `${row.slug}: board says ${row.implied_value_usd}, the model says ${value}`;
    if (d.model.growth_pct !== pct) return `${row.slug}: growth pct ${d.model.growth_pct} vs ${pct}`;
    if (Math.abs(d.model.tenure_multiplier - tenure) > 1e-9) return `${row.slug}: tenure ${d.model.tenure_multiplier} vs ${tenure}`;
  }
  return null;
});

let pass = 0;
for (const r of results) {
  console.log(`${r.ok ? 'pass' : 'FAIL'}  ${r.name.padEnd(24)} ${r.detail}`);
  if (r.ok) pass += 1;
}
console.log(`\n${pass}/${results.length} kit checks passed`);
process.exit(pass === results.length ? 0 : 1);
