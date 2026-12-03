import { parsePayslipText, validate, diagnose, shiftsOf, friendlyType, effectiveBase } from './parser.js';
import { analyse, blocks } from './analysis.js';
import { holidayMap, BUILTIN, SOURCE, THROUGH } from './holidays.js';

const DAY = 86400000;

const $ = (s) => document.querySelector(s);
const app = $('#app');
const KEY = 'friendly-payslips.v1';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const $$ = (n) => (n == null ? '–' : aud.format(n));
const hrs = (h) => (h == null ? '–' : (Math.round(h * 100) / 100).toString() + ' h');
const dt = (iso, o) => new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-AU', o);
const dShort = (iso) => dt(iso, { day: 'numeric', month: 'short', year: 'numeric' });
const dDay = (iso) => dt(iso, { weekday: 'long', day: 'numeric', month: 'short' });
const hm = (iso) => iso.slice(11, 16);

// ---------- storage ----------
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const save = (list) => localStorage.setItem(KEY, JSON.stringify(list));
const HKEY = 'friendly-payslips.holidays.v1';
const loadHol = () => { try { return JSON.parse(localStorage.getItem(HKEY)) || { added: [], removed: [] }; } catch { return { added: [], removed: [] }; } };
const saveHol = (h) => localStorage.setItem(HKEY, JSON.stringify(h));
const CKEY = 'friendly-payslips.checked.v1'; // { [payslipId]: [flag titles you have marked as checked] }
const loadChecked = () => { try { const c = JSON.parse(localStorage.getItem(CKEY)); return c && typeof c === 'object' && !Array.isArray(c) ? c : {}; } catch { return {}; } };
const saveChecked = (c) => localStorage.setItem(CKEY, JSON.stringify(c));
const isChecked = (id, title) => (loadChecked()[id] || []).includes(title);
function toggleChecked(id, title) {
  const c = loadChecked(), cur = new Set(c[id] || []);
  if (!cur.delete(title)) cur.add(title);
  if (cur.size) c[id] = [...cur]; else delete c[id];
  saveChecked(c);
}
const BKEY = 'friendly-payslips.backup.v1'; // { last: ISO time of the latest backup/restore, since: when the first payslip was saved, snooze: ISO time }
const loadB = () => { try { const b = JSON.parse(localStorage.getItem(BKEY)); return b && typeof b === 'object' ? b : {}; } catch { return {}; } };
const saveB = (b) => localStorage.setItem(BKEY, JSON.stringify(b));
function backupDue() {
  if (!load().length) return null;
  const b = loadB(), now = Date.now();
  if (!b.since && !b.last) { saveB({ ...b, since: new Date().toISOString() }); return null; }
  if (b.snooze && now < Date.parse(b.snooze)) return null;
  const ref = Date.parse(b.last || b.since);
  return now - ref > 30 * DAY ? { never: !b.last, days: Math.floor((now - ref) / DAY) } : null;
}
try { localStorage.removeItem('friendly-payslips.roster.v1'); } catch {} // clear any roster saved by an earlier version
const hols = () => holidayMap(loadHol());
const sorted = (list) => [...list].sort((a, b) => (b.periodEnd || '').localeCompare(a.periodEnd || ''));

function addPayslip(ps) {
  const list = load().filter((p) => p.id !== ps.id);
  list.push(ps);
  save(list);
}

// ---------- toast ----------
let tt;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 3500); }

// Save a file: on phones use the share sheet ("Save to Files"), elsewhere a normal download.
async function saveBlob(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e && e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  return true;
}

// ---------- PDF reading ----------
let pdfjs;
async function getPdfjs() {
  if (!pdfjs) {
    await import('./vendor/polyfills.mjs');
    pdfjs = await import('./vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/worker.mjs', import.meta.url).href;
  }
  return pdfjs;
}

export async function pdfToText(buf) {
  const lib = await getPdfjs();
  const pdf = await lib.getDocument({ data: buf }).promise;
  const out = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const { items } = await page.getTextContent();
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const y = it.transform[5], x = it.transform[4];
      let row = rows.find((r) => Math.abs(r.y - y) < 3);
      if (!row) rows.push((row = { y, items: [] }));
      row.items.push({ x, w: it.width, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      let line = '', end = null;
      for (const it of r.items) {
        line += (end != null && it.x - end < 1 ? '' : ' ') + it.s;
        end = it.x + it.w;
      }
      out.push(line.trim());
    }
  }
  return out.join('\n');
}

// The latest import failure, shown as a card with a report that can be copied (checks only, never payslip text).
let lastFail = null;
function fail(name, stage, summary, checks) {
  lastFail = { name, stage, summary, checks, report: `Friendly Payslips import report\nFile type: PDF payslip\nProblem: ${summary}\n${checks ? checks.map((c) => `${c.ok ? 'OK ' : 'MISSING'} ${c.label}`).join('\n') + '\n' : ''}Browser: ${navigator.userAgent}\nNo payslip text is included in this report.` };
  const e = new Error(`Couldn't read ${name}: ${summary}`); e.reported = true; return e;
}
async function importPdfBuffer(buf, name) {
  let text;
  try { text = await pdfToText(buf); }
  catch (e) { throw fail(name, 'open', "the PDF couldn't be opened. It may be damaged, password protected, or not a PDF.", null); }
  return importText(text, name);
}
function importText(text, name = 'payslip') {
  const ps = parsePayslipText(text);
  const problems = validate(ps);
  if (problems.length) {
    const d = diagnose(text, ps);
    const why = !d.checks[0].ok ? 'the PDF has no readable text. It may be a scan or photo; use the paste option instead.' : `not found: ${problems.join(', ')}. This doesn't look like an Employment Hero payslip, or the layout is new.`;
    throw fail(name, 'parse', why, d.checks);
  }
  lastFail = null;
  addPayslip(ps);
  return ps;
}

async function importFiles(files) {
  let last = null, ok = 0;
  for (const f of files) {
    try { last = await importPdfBuffer(await f.arrayBuffer(), f.name); ok++; }
    catch (e) { console.error(e); toast(e.message || 'Could not read that file'); }
  }
  if (!ok && lastFail && (location.hash || '#/') === '#/') render();
  if (ok) { toast(`Added ${ok} payslip${ok > 1 ? 's' : ''}`); location.hash = ok === 1 && last ? '#/p/' + encodeURIComponent(last.id) : '#/'; render(); }
}

function importSharedText(text) {
  // A link (or a message with a link) isn't the payslip itself.
  if (/https?:\/\//.test(text) && !/Period Starting/i.test(text)) {
    toast("That was a link, not the payslip. In Employment Hero open the payslip and share the PDF itself.");
    return;
  }
  try {
    const p = importText(text);
    toast('Added payslip');
    location.hash = '#/p/' + encodeURIComponent(p.id);
    render();
  } catch (e) { toast(e.message || 'Could not read what was shared'); }
}

let inbox = null;
function readSharedInbox() {
  inbox = inbox || doReadSharedInbox().finally(() => { inbox = null; });
  return inbox;
}
async function doReadSharedInbox() {
  if (!('caches' in window)) return;
  const cache = await caches.open('shared-inbox');
  const keys = await cache.keys();
  const files = [];
  for (const k of keys) {
    const r = await cache.match(k);
    await cache.delete(k);
    if (new URL(k.url).pathname.endsWith('.txt')) importSharedText(await r.text());
    else files.push({ name: 'shared payslip', arrayBuffer: () => r.arrayBuffer() });
  }
  if (files.length) await importFiles(files);
}

// ---------- helpers for display ----------
function badge(s) {
  const m = s.mult;
  let cls = 'mo', txt = s.type;
  if (/\d{2}:\d{2}-\d{2}:\d{2}/.test(s.type)) cls = 'mn';
  else if (m != null && Math.abs(m - 1) < 0.01) { cls = 'm1'; txt = 'Ordinary'; }
  else if (m != null && Math.abs(m - 1.5) < 0.01) cls = 'm15';
  else if (m != null && Math.abs(m - 2) < 0.01) cls = 'm2';
  return `<span class="badge ${cls}">${esc(txt)}${m != null && !/Ordinary/i.test(txt) && !/x\s*\d/i.test(txt) ? ' ×' + (Math.round(m * 100) / 100) : ''}</span>`;
}

// Short label that expands to the full explanation when tapped.
function whyBlock(s) {
  if (!s.why) return '';
  return `<details class="why"><summary>${esc(s.short || 'Why this rate')}</summary><div class="whyfull">${esc(s.why)}</div></details>`;
}

function shiftRow(s, showDate) {
  return `<div class="shift">
    <div class="t">${showDate ? esc(dShort(s.start)) + ' · ' : ''}${hm(s.start)} – ${hm(s.end)}${s.end.slice(0, 10) !== s.start.slice(0, 10) ? ' <span class="mute sm">(+1 day)</span>' : ''}${badge(s)}</div>
    <div class="pay num">${$$(s.pay)}</div>
    <div class="meta">${hrs(s.hours)} @ ${$$(s.rate)}/h · ${esc(s.code)}${s.role ? ' · ' + esc(s.role.split(' - ')[0]) : ''}</div>
    ${whyBlock(s)}
    ${(s.flags || []).map((f) => `<div class="why warn">⚠ ${esc(f.title)}</div>`).join('')}
  </div>`;
}

const wd = (iso) => dt(iso, { weekday: 'short' });
const nextDay = (iso) => new Date(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
// A block crosses midnight if it runs past 00:00 (ending exactly at 00:00 stays on its own day).
const crossesMidnight = (b) => b.end.slice(0, 10) > b.start.slice(0, 10) && !(b.end.slice(0, 10) === nextDay(b.start) && b.end.slice(11) === '00:00');

function overnightRow(b) {
  const pay = b.shifts.reduce((a, s) => a + (s.pay || 0), 0);
  const seg = (s) => `<div class="seg-row">
    <span>${s.start.slice(0, 10) !== b.start.slice(0, 10) ? `<b>${esc(wd(s.start))}</b> ` : ''}${hm(s.start)} – ${hm(s.end)}${badge(s)}</span>
    <span class="num mute">${hrs(s.hours)} @ ${$$(s.rate)} · ${$$(s.pay)}</span>
    ${whyBlock(s)}
    ${(s.flags || []).map((f) => `<div class="why warn">⚠ ${esc(f.title)}</div>`).join('')}
  </div>`;
  return `<div class="shift overnight">
    <div class="t">🌙 ${hm(b.start)} <span class="mute">${esc(wd(b.start))}</span> → ${hm(b.end)} <span class="mute">${esc(wd(b.end))}</span><span class="badge mn">Overnight</span></div>
    <div class="pay num">${$$(pay)}</div>
    <div class="meta">${hrs(b.hours)} worked through midnight · ${esc(b.shifts[0].code)}</div>
    <div class="segs">${b.shifts.map(seg).join('')}</div>
  </div>`;
}

function dayCards(shifts, showWeekday = true, newestFirst = false) {
  // Join pieces that run back-to-back (e.g. Sat 21:30-00:00 + Sun 00:00-02:00) so overnight work shows once, under the day it started.
  const days = new Map();
  for (const b of blocks(shifts, 0.5)) { const d = b.start.slice(0, 10); (days.get(d) || days.set(d, []).get(d)).push(b); }
  return '<div class="days">' + [...days].sort((x, y) => (newestFirst ? y[0].localeCompare(x[0]) : x[0].localeCompare(y[0]))).map(([d, bs]) => {
    const all = bs.flatMap((b) => b.shifts);
    const h = all.reduce((a, s) => a + s.hours, 0), p = all.reduce((a, s) => a + (s.pay || 0), 0);
    const rows = bs.map((b) => (crossesMidnight(b) ? overnightRow(b) : b.shifts.map((s) => shiftRow(s)).join(''))).join('');
    const ov = bs.some(crossesMidnight);
    return `<div class="card day"><div class="dayhead"><span>${esc(showWeekday ? dDay(d) : dShort(d))}${ov ? ' <small>· into ' + esc(wd(nextDay(d))) + '</small>' : ''}</span><span class="num"><small>${hrs(h)} · </small>${$$(p)}</span></div>${rows}</div>`;
  }).join('') + '</div>';
}

// ---------- views ----------
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installEvt = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function installCard() {
  if (!installEvt || standalone) return '';
  return `<div class="card row"><div><b>Install the app</b><div class="mute sm">Then you can Share payslips straight into it.</div></div><button class="btn" id="install">Install</button></div>`;
}
function setupCard(hasPayslips) {
  const ios = `<ol class="sm steps"><li><b>Add to Home Screen first:</b> in Safari tap Share, then Add to Home Screen, and open it from there. Your payslips are stored in that app, and Safari and the home screen app don't share data.</li>
    <li><b>Each payslip:</b> in Employment Hero tap Share, choose <b>Save to Files</b>, then open this app and tap <b>Choose payslip PDF</b>.</li>
    <li><b>Optional one-tap Shortcut (untested):</b> in the Shortcuts app make a shortcut that accepts PDFs from the Share Sheet, runs <i>Get Text from Input</i>, URL-encodes the text, and opens <code>${esc(location.origin + location.pathname)}#/import?text=</code> followed by the encoded text. The text goes in the part of the address after # and is never sent to a server.</li></ol>`;
  const android = `<ol class="sm steps"><li>In Chrome open the menu and choose <b>Install app</b>${standalone ? ' (already installed)' : ''}.</li><li>In Employment Hero tap <b>Share</b> and pick Friendly Payslips.</li></ol>`;
  return `<details class="card"${isIOS && !hasPayslips ? ' open' : ''}><summary>${isIOS ? 'Using an iPhone' : 'Share straight from Employment Hero'}</summary>${isIOS ? ios : android}${isIOS ? '' : '<p class="sm mute">On iPhone: save the PDF to Files and choose it here.</p>'}</details>`;
}

function failCard() {
  if (!lastFail) return '';
  const f = lastFail;
  return `<div class="card flag warn"><b>⚠ Couldn't read ${esc(f.name)}</b><div class="sm">${esc(f.summary)}</div>
    ${f.checks ? `<ul class="sm chk-list">${f.checks.map((c) => `<li>${c.ok ? '✓' : '✗'} ${esc(c.label)}</li>`).join('')}</ul>` : ''}
    <div class="sm mute">If it should have worked, copy the report and send it to whoever looks after this app. It lists what was found and contains no payslip text.</div>
    <button class="btn ghost" id="cpfail">Copy report</button> <button class="btn ghost" id="dismissfail">Dismiss</button></div>`;
}
function holidayWarn() {
  const left = Math.floor((Date.parse(THROUGH + 'T00:00:00') - Date.now()) / DAY);
  if (left > 90) return '';
  const y = Number(THROUGH.slice(0, 4)) + 1;
  return `<div class="card flag warn"><b>⚠ ${left < 0 ? 'The NSW public holiday list has run out' : `The NSW public holiday list ends in ${left} day${left === 1 ? '' : 's'}`}</b><div class="sm">${left < 0 ? 'Work on holidays after ' + esc(THROUGH.slice(8, 10) + '/' + THROUGH.slice(5, 7) + '/' + THROUGH.slice(0, 4)) + ' is not being checked for double time.' : 'After that date holiday pay is no longer checked.'} Add ${y} holidays under <a href="#/holidays">Holidays</a> until the app is updated.</div></div>`;
}
function backupWarn() {
  const d = backupDue();
  if (!d) return '';
  return `<div class="card flag info"><b>💾 Time to back up</b><div class="sm">${d.never ? `You haven't backed up since you started (${d.days} days ago).` : `Your last backup was ${d.days} days ago.`} Payslips live only on this device, so a backup file protects them if the browser data is cleared.</div>
    <button class="btn" id="bk2">Back up now</button> <button class="btn ghost" id="snz">Remind me in a week</button></div>`;
}

function viewList() {
  const stored = load();
  const list = sorted(stored);
  const items = list.map((p) => { const warnFlags = analyse(p, stored, hols()).flags.filter((f) => f.level === 'warn'); const w = warnFlags.filter((f) => !isChecked(p.id, f.title)).length, done = warnFlags.length - w; return `<a class="card" href="#/p/${encodeURIComponent(p.id)}">
    <div class="row"><b>${esc(dShort(p.periodStart))} – ${esc(dShort(p.periodEnd))}</b><span class="num"><b>${$$(p.net)}</b> <span class="mute sm">net</span></span></div>
    <div class="row mute sm"><span>${esc(p.employer)} · paid ${p.datePaid ? esc(dShort(p.datePaid)) : '–'}</span><span class="num">${hrs(p.hoursPaid)} · ${$$(p.gross)} gross</span></div>
    ${w ? `<div class="sm warnline">⚠ ${w} thing${w > 1 ? 's' : ''} to check</div>` : done ? '<div class="sm checkedline">✓ Checked</div>' : ''}
  </a>`; }).join('');
  app.innerHTML = `
    ${installCard()}${holidayWarn()}${backupWarn()}${failCard()}
    <div class="drop" id="drop"><p><b>Share a payslip PDF here</b><br><span class="mute sm">From Employment Hero tap <b>Share</b> and pick Friendly Payslips, or choose a file.</span></p>
      <button class="btn" id="pick">Choose payslip PDF</button>
      <details><summary>PDF not working? Paste the text instead</summary>
        <textarea id="paste" placeholder="Select all on the payslip preview, copy and paste here"></textarea>
        <button class="btn ghost" id="pastego">Read pasted text</button></details></div>
    ${setupCard(stored.length > 0)}
    ${items ? `<div class="plist">${items}</div>` : '<div class="empty">No payslips yet.</div>'}
    <div class="card"><div class="row backup"><div><b>Backup</b><div class="mute sm">Save all payslips to a file, or restore them on another device.</div></div>
      <span style="display:flex;gap:8px"><button class="btn ghost" id="bk">Back up</button><button class="btn ghost" id="rs">Restore</button></span></div></div>
    <p class="privacy"><a href="#" id="howto">How it works</a> · <a href="#/privacy">Privacy</a> · Everything stays on this device. Payslips are read in your browser and never uploaded.</p>`;
  $('#pick').onclick = () => $('#file').click();
  const inst = $('#install');
  if (inst) inst.onclick = async () => { installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; render(); };
  $('#pastego').onclick = () => { try { const p = importText($('#paste').value, 'the pasted text'); toast('Added payslip'); location.hash = '#/p/' + encodeURIComponent(p.id); } catch (e) { toast(e.message); render(); } };
  $('#howto').onclick = (e) => { e.preventDefault(); tour(); };
  $('#bk').onclick = backup;
  const b2 = $('#bk2'); if (b2) b2.onclick = backup;
  const sz = $('#snz'); if (sz) sz.onclick = () => { saveB({ ...loadB(), snooze: new Date(Date.now() + 7 * DAY).toISOString() }); render(); };
  const cf = $('#cpfail'); if (cf) cf.onclick = async () => { try { await navigator.clipboard.writeText(lastFail.report); toast('Report copied'); } catch { prompt('Copy this report:', lastFail.report); } };
  const df = $('#dismissfail'); if (df) df.onclick = () => { lastFail = null; render(); };
  $('#rs').onclick = () => $('#restore').click();
  const drop = $('#drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); importFiles([...e.dataTransfer.files]); };
}

async function backup() {
  const list = load();
  if (!list.length) return toast('Nothing to back up yet');
  const blob = new Blob([JSON.stringify({ app: 'friendly-payslips', version: 1, payslips: list, holidays: loadHol(), checked: loadChecked() }, null, 1)], { type: 'application/json' });
  if (await saveBlob(blob, `payslips-backup-${new Date().toISOString().slice(0, 10)}.json`)) { saveB({ ...loadB(), last: new Date().toISOString(), snooze: null }); render(); toast(`Backed up ${list.length} payslip${list.length > 1 ? 's' : ''}`); }
}

async function restore(file) {
  try {
    const data = JSON.parse(await file.text());
    const incoming = data && data.app === 'friendly-payslips' && Array.isArray(data.payslips) ? data.payslips : null;
    if (!incoming) throw new Error('not a backup');
    const good = incoming.filter((p) => p && p.id && p.periodStart && p.periodEnd && Array.isArray(p.earnings) && Array.isArray(p.taxes) && Array.isArray(p.supers));
    if (!good.length) throw new Error('no payslips');
    const ids = new Set(good.map((p) => p.id));
    save([...load().filter((p) => !ids.has(p.id)), ...good]);
    if (data.checked && typeof data.checked === 'object' && !Array.isArray(data.checked)) {
      const cur = loadChecked();
      for (const [id, titles] of Object.entries(data.checked)) if (Array.isArray(titles)) cur[id] = [...new Set([...(cur[id] || []), ...titles.filter((t) => typeof t === 'string')])];
      saveChecked(cur);
    }
    if (data.holidays && Array.isArray(data.holidays.added) && Array.isArray(data.holidays.removed)) {
      const cur = loadHol();
      saveHol({ added: [...cur.added.filter((a) => !data.holidays.added.some((b) => b.date === a.date)), ...data.holidays.added.filter((b) => b && b.date)], removed: [...new Set([...cur.removed, ...data.holidays.removed])] });
    }
    saveB({ ...loadB(), last: new Date().toISOString(), snooze: null });
    toast(`Restored ${good.length} payslip${good.length > 1 ? 's' : ''}`);
    render();
  } catch { toast("That file isn't a Friendly Payslips backup"); }
}

function basisBlock(rules, n) {
  if (!n || !rules.applies) return '';
  return `<p class="mute sm">Checked against the ${esc(rules.basis)}. Pay above these is fine. A flag means worth a look, not definitely wrong. Public holidays use the NSW list under Holidays.</p>
    <details class="card sm"><summary>Not checked automatically</summary><ul><li><b>Meal allowance for back-to-back performances ($21.20):</b> payable when you work two performances back to back, unless a meal is provided. The payslip doesn't say what the shifts were, so check this yourself.</li><li><b>Recording allowance ($158.21):</b> paid once per production when you work on a recording.</li><li><b>Expenses</b> (such as transport) must be authorised in advance and claimed with receipts (contract cl 6.1).</li></ul></details>`;
}

function checksCard(flags, n, rules, id) {
  if (!n) return '';
  if (!rules.applies) return `<div class="card sm mute">Overtime checks only cover casual staff under the Live Performance Award, so this payslip wasn't checked.</div>`;
  const checked = new Set(loadChecked()[id] || []);
  const warnFlags = flags.filter((f) => f.level === 'warn');
  const warns = warnFlags.filter((f) => !checked.has(f.title)).length;
  const card = (f) => {
    const c = checked.has(f.title), btn = `<button class="btn ghost chk" data-t="${esc(f.title)}">${c ? 'Undo checked' : 'Mark as checked'}</button>`;
    // Notes (info) collapse to a one-line title; tap to read the detail. Warnings stay open.
    if (f.level === 'info') return `<details class="card flag info note${c ? ' done' : ''}"><summary>${c ? '✓' : 'ℹ'} ${esc(f.title)}</summary><div class="sm">${esc(f.detail)}</div>${btn}</details>`;
    return `<div class="card flag ${f.level}${c ? ' done' : ''}"><b>${c ? '✓' : '⚠'} ${esc(f.title)}</b><div class="sm">${esc(f.detail)}</div>${btn}</div>`;
  };
  const ok = warns ? '' : warnFlags.length ? `<div class="card sm"><b>✓ Everything flagged is marked as checked.</b></div>` : `<div class="card sm"><b>✓ Nothing looks off.</b> Hours, overtime, Sunday and midnight-7am rates all meet the guidelines.</div>`;
  const head = warns ? `${warns} thing${warns > 1 ? 's' : ''} to check` : flags.length ? 'Notes' : '';
  return `${ok}${head ? `<h2>${head}</h2>` : ''}${flags.map(card).join('')}`;
}

// A ready-to-send message about the flagged items that haven't been marked as checked.
function payrollMessage(p, flags) {
  const items = flags.filter((f) => f.level === 'warn' && !isChecked(p.id, f.title));
  if (!items.length) return '';
  const first = (t) => { const s = t.match(/^.*?[.!?](?=\s|$)/); return (s ? s[0] : t).slice(0, 260); };
  const owed = items.reduce((t, f) => t + (f.owed || 0), 0);
  return `Hi, I'd like to query my pay for the period ${dShort(p.periodStart)} to ${dShort(p.periodEnd)}${p.datePaid ? ` (paid ${dShort(p.datePaid)})` : ''}. Could you please check the following?\n\n`
    + items.map((f, i) => `${i + 1}. ${f.title}${f.owed ? ` (about ${$$(f.owed)})` : ''}\n   ${first(f.detail)}`).join('\n')
    + (owed > 0 ? `\n\nMy rough estimate of the difference is about ${$$(owed)} before tax, though it may be more or less once you check the roster.` : '')
    + `\n\nThanks, I'm happy to send the payslip if that helps.`;
}
function payrollCard(p, flags, rules) {
  if (!rules.applies) return '';
  const msg = payrollMessage(p, flags);
  if (!msg) return '';
  return `<details class="card" id="pq"><summary><b>Query for payroll</b> <span class="mute sm">ready-to-send message</span></summary>
    <p class="mute sm">Covers the flagged items you haven't marked as checked. Read it before sending. Estimates are rough.</p>
    <textarea id="pqtext" readonly rows="10">${esc(msg)}</textarea>
    <button class="btn" id="pqcopy">Copy message</button> ${navigator.share ? '<button class="btn ghost" id="pqshare">Share…</button>' : ''}</details>`;
}

// ---------- summary ----------
const fyOf = (iso) => { const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)); return m >= 7 ? y + 1 : y; }; // Australian financial year, named by the year it ends
let fySel = null;
function viewSummary() {
  const list = load().filter((p) => (p.datePaid || p.periodEnd));
  const when = (p) => p.datePaid || p.periodEnd;
  const years = [...new Set(list.map((p) => fyOf(when(p))))].sort((a, b) => b - a);
  if (!years.length) { app.innerHTML = '<h1>Summary</h1><div class="empty">Add some payslips to see totals.</div>'; return; }
  if (!years.includes(fySel)) fySel = years[0];
  const ps = list.filter((p) => fyOf(when(p)) === fySel).sort((a, b) => when(a).localeCompare(when(b)));
  const sum = (f) => ps.reduce((t, p) => t + (f(p) || 0), 0);
  const tax = (p) => p.taxes.reduce((a, t) => a + t.amount, 0);
  const sup = (p) => p.supers.reduce((a, t) => a + t.amount, 0) || p.superPaid;
  const months = new Map();
  for (const p of ps) { const k = when(p).slice(0, 7); (months.get(k) || months.set(k, []).get(k)).push(p); }
  const mrow = ([k, a]) => `<tr><td>${esc(new Date(k + '-01T00:00:00').toLocaleDateString('en-AU', { month: 'short', year: 'numeric' }))} <span class="mute sm">(${a.length})</span></td><td class="r num">${hrs(a.reduce((t, p) => t + (p.hoursPaid || 0), 0))}</td><td class="r num">${$$(a.reduce((t, p) => t + (p.gross || 0), 0))}</td><td class="r num">${$$(a.reduce((t, p) => t + tax(p), 0))}</td><td class="r num">${$$(a.reduce((t, p) => t + (p.net || 0), 0))}</td></tr>`;
  app.innerHTML = `<h1>Summary</h1>
    <div class="seg">${years.map((y) => `<button data-y="${y}" class="${y === fySel ? 'on' : ''}">FY ${y - 1}–${String(y).slice(2)}</button>`).join('')}</div>
    <p class="mute sm">1 July ${fySel - 1} to 30 June ${fySel}, by the date each payslip was paid. Only payslips added to this app are counted (${ps.length} so far), so this may not be your full-year total.</p>
    <div class="stats">
      <div class="stat net"><b>${$$(sum((p) => p.net))}</b><span>Take-home</span></div>
      <div class="stat"><b>${$$(sum((p) => p.gross))}</b><span>Gross</span></div>
      <div class="stat"><b>${hrs(sum((p) => p.hoursPaid))}</b><span>Hours</span></div>
      <div class="stat"><b>${$$(sum(tax))}</b><span>Tax (PAYG)</span></div>
      <div class="stat"><b>${$$(sum(sup))}</b><span>Super</span></div>
    </div>
    <div class="card"><table><tr><th>Month</th><th class="r">Hours</th><th class="r">Gross</th><th class="r">Tax</th><th class="r">Net</th></tr>${[...months].map(mrow).join('')}
      <tr class="tot"><td>Total</td><td class="r num">${hrs(sum((p) => p.hoursPaid))}</td><td class="r num">${$$(sum((p) => p.gross))}</td><td class="r num">${$$(sum(tax))}</td><td class="r num">${$$(sum((p) => p.net))}</td></tr></table></div>
    <p class="mute sm">These are your payslip figures, not a tax return. Your end-of-year income statement from the ATO is the official total.</p>`;
  app.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { fySel = Number(b.dataset.y); viewSummary(); }));
}

function viewPrivacy() {
  const n = load().length;
  app.innerHTML = `<a class="back" href="#/">‹ Back</a>
    <h1>Privacy</h1>
    <p class="mute sm">Short version: your payslips are read and kept on this device, and are never sent anywhere.</p>
    <div class="card priv"><h3>What happens to a payslip</h3><ol>
      <li>The PDF is opened in your browser by a PDF reader that is bundled with this app.</li>
      <li>The text is turned into shifts, rates and checks by code running on your device.</li>
      <li>The result is saved in this browser's local storage, on this device only.</li></ol></div>
    <div class="card priv"><h3>What the app does not do</h3><ul>
      <li>No upload of payslips, shifts or pay figures, and no server that receives them.</li>
      <li>No account, login or email address.</li>
      <li>No analytics, ads, trackers, third-party fonts or scripts.</li></ul></div>
    <div class="card priv"><h3>What the site host can see</h3>
      <p>The app is a set of static files on GitHub Pages. Like any website, GitHub can see ordinary visit information such as your IP address and which files were loaded. It cannot see your payslips because they never leave this device.</p></div>
    <div class="card priv"><h3>What is stored on this device</h3><ul>
      <li>Your payslips (${n} now), which flagged items you marked as checked, any edits to the holiday list, and when you last backed up (for the monthly reminder).</li>
      <li>A shared PDF waits briefly in a temporary cache after you use Share on Android, and is deleted as soon as it is read.</li>
      <li>The app asks the browser to keep this data so it isn't cleared when storage runs low. Browsers may decline.</li>
      <li>Anyone who can unlock this device and open the app can read your payslips.</li></ul></div>
    <div class="card priv"><h3>Things to know</h3><ul>
      <li>Backup files are plain, unencrypted text containing your payslip details. Keep them somewhere private.</li>
      <li>Updates to the app come from GitHub Pages. The source code is public, so you can check what it does.</li>
      <li>The optional iPhone Shortcut briefly puts payslip text in the address bar. The app removes it from the address bar and history straight away.</li>
      <li>On a shared computer, clear the data below when you finish.</li></ul></div>
    <div class="card priv"><h3>Delete everything</h3>
      <p>Removes all payslips, checked marks, holiday edits, the backup reminder and the first-time walkthrough flag from this device. This can't be undone, so back up first if you want a copy.</p>
      <button class="btn ghost danger" id="wipe">Delete all data from this device</button></div>`;
  $('#wipe').onclick = async () => {
    if (!confirm('Delete all payslips and settings from this device? This cannot be undone.')) return;
    [KEY, HKEY, CKEY, TOUR_KEY, BKEY].forEach((k) => localStorage.removeItem(k));
    try { await caches.delete('shared-inbox'); } catch {}
    toast('All data deleted');
    location.hash = '#/';
    render();
  };
}

function viewHolidays() {
  const c = loadHol();
  const removed = new Set(c.removed);
  const rows = [...BUILTIN.map(([date, name]) => ({ date, name, builtin: true })), ...c.added.map((h) => ({ ...h, builtin: false }))]
    .sort((x, y) => x.date.localeCompare(y.date));
  const row = (h) => {
    const off = h.builtin && removed.has(h.date);
    return `<div class="card row hol${off ? ' off' : ''}"><div><b>${esc(h.name)}</b><div class="mute sm">${esc(dt(h.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}${h.builtin ? '' : ' · added by you'}${off ? ' · turned off' : ''}</div></div>
      <button class="btn ghost" data-d="${esc(h.date)}" data-b="${h.builtin ? 1 : 0}">${h.builtin ? (off ? 'Turn on' : 'Turn off') : 'Remove'}</button></div>`;
  };
  app.innerHTML = `${holidayWarn()}<h1>NSW public holidays</h1>
    <p class="mute sm">Work on a public holiday is checked for double time and a 4 hour minimum. Source: ${esc(SOURCE)}. The built-in list covers up to ${esc(THROUGH.slice(0, 4))}; later years need adding by hand.</p>
    <div class="card"><b>Add a holiday</b><div class="mute sm">For a local or one-off public holiday declared in your area.</div>
      <form id="hf" class="hform"><input type="date" id="hd" required><input type="text" id="hn" placeholder="Name (optional)"><button class="btn" type="submit">Add</button></form></div>
    ${rows.map(row).join('')}`;
  $('#hf').onsubmit = (e) => {
    e.preventDefault();
    const date = $('#hd').value; if (!date) return;
    const h = loadHol();
    h.removed = h.removed.filter((d) => d !== date);
    if (!BUILTIN.some(([d]) => d === date) && !h.added.some((x) => x.date === date)) h.added.push({ date, name: $('#hn').value.trim() });
    saveHol(h); toast('Holiday added'); viewHolidays();
  };
  app.querySelectorAll('button[data-d]').forEach((b) => (b.onclick = () => {
    const h = loadHol(), d = b.dataset.d;
    if (b.dataset.b === '1') h.removed = h.removed.includes(d) ? h.removed.filter((x) => x !== d) : [...h.removed, d];
    else h.added = h.added.filter((x) => x.date !== d);
    saveHol(h); viewHolidays();
  }));
}

let mode = 'day';
function viewDetail(id) {
  const p = load().find((x) => x.id === id);
  if (!p) { app.innerHTML = '<a class="back" href="#/">‹ Back</a><div class="empty">Payslip not found.</div>'; return; }
  const { shifts, flags, rules } = analyse(p, load(), hols());
  const tax = p.taxes.reduce((a, t) => a + t.amount, 0);
  const sup = p.supers.reduce((a, t) => a + t.amount, 0) || p.superPaid;
  const body = mode === 'day'
    ? (shifts.length ? dayCards(shifts) : '<div class="empty">No shift details on this payslip.</div>')
    : `<div class="card"><table><tr><th>Pay type</th><th class="r">Hours</th><th class="r">Rate</th><th class="r">Pay</th></tr>
      ${p.earnings.map((e) => `<tr><td>${esc(friendlyType(e.label))}${effectiveBase(p).rate && e.rate ? ` <span class="mute sm">×${Math.round(e.rate / effectiveBase(p).rate * 100) / 100}</span>` : ''}</td><td class="r num">${e.hours ?? ''}</td><td class="r num">${e.rate ? $$(e.rate) : ''}</td><td class="r num">${$$(e.amount)}</td></tr>`).join('')}
      <tr class="tot"><td>Gross</td><td class="r num">${p.hoursPaid ?? ''}</td><td></td><td class="r num">${$$(p.gross)}</td></tr></table></div>`;
  const order = sorted(load()), at = order.findIndex((x) => x.id === id);
  const nav = `<span class="pn"><a ${order[at + 1] ? `href="#/p/${encodeURIComponent(order[at + 1].id)}"` : 'class="off"'} title="Older payslip (←)">‹ Older</a><a ${order[at - 1] ? `href="#/p/${encodeURIComponent(order[at - 1].id)}"` : 'class="off"'} title="Newer payslip (→)">Newer ›</a><button class="btn ghost" id="prt">Print</button></span>`;
  app.innerHTML = `<div class="row"><a class="back" href="#/">‹ All payslips</a>${nav}</div>
    <h1>${esc(dShort(p.periodStart))} – ${esc(dShort(p.periodEnd))}</h1>
    <div class="mute sm">${esc(p.employer)}${p.jobTitle ? ' · ' + esc(p.jobTitle) : ''} · paid ${p.datePaid ? esc(dShort(p.datePaid)) : '–'}</div>
    <div class="stats">
      <div class="stat net"><b>${$$(p.net)}</b><span>Take-home</span></div>
      <div class="stat"><b>${$$(p.gross)}</b><span>Gross</span></div>
      <div class="stat"><b>${p.hoursPaid ?? '–'}</b><span>Hours</span></div>
      <div class="stat"><b>${$$(tax)}</b><span>Tax (PAYG)</span></div>
      <div class="stat"><b>${$$(sup)}</b><span>Super</span></div>
    </div>
    ${p.baseRate ? (() => { const b = effectiveBase(p); return `<div class="card sm">Base rate <b>${$$(b.rate)}/h</b>${b.loading ? ` (incl. ${$$(b.loading)} casual loading)` : ''}${b.level && Math.abs(b.rate - b.header) > 0.02 ? `, from the Level ${esc(b.level)} in your shift notes (the payslip header shows ${$$(b.header)}/h)` : b.raised ? `, the rate your ordinary hours were paid (the payslip header shows ${$$(b.header)}/h)` : ''}. Overtime and penalty rates are shown as multiples of this.</div>`; })() : ''}
    ${checksCard(flags, shifts.length, rules, p.id)}${payrollCard(p, flags, rules)}
    <div class="seg"><button data-m="day" class="${mode === 'day' ? 'on' : ''}">By day</button><button data-m="type" class="${mode === 'type' ? 'on' : ''}">By pay type</button></div>
    ${body}
    <p class="mute sm">Per-shift pay is hours × rate, so it may differ from the payslip by a few cents.</p>
    ${basisBlock(rules, shifts.length)}
    <button class="btn ghost danger" id="del">Remove this payslip</button>`;
  document.querySelectorAll('.chk').forEach((b) => (b.onclick = () => { toggleChecked(p.id, b.dataset.t); const y = window.scrollY; viewDetail(id); window.scrollTo(0, y); }));
  document.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { mode = b.dataset.m; viewDetail(id); }));
  const pc = $('#pqcopy');
  if (pc) pc.onclick = async () => { const t = $('#pqtext'); try { await navigator.clipboard.writeText(t.value); toast('Message copied'); } catch { t.select(); toast('Select and copy the message'); } };
  const ps2 = $('#pqshare'); if (ps2) ps2.onclick = () => navigator.share({ text: $('#pqtext').value }).catch(() => {});
  $('#prt').onclick = () => window.print();
  $('#del').onclick = () => { if (confirm('Remove this payslip from this device?')) { save(load().filter((x) => x.id !== id)); location.hash = '#/'; } };
}

function viewShifts() {
  const all = load().flatMap((p) => shiftsOf(p).map((s) => ({ ...s, _base: effectiveBase(p).rate }))).sort((a, b) => b.start.localeCompare(a.start));
  if (!all.length) { app.innerHTML = '<div class="empty">No shifts yet. Add a payslip first.</div>'; return; }
  const months = new Map();
  for (const s of all) { const k = s.start.slice(0, 7); (months.get(k) || months.set(k, []).get(k)).push(s); }
  app.innerHTML = `<div class="row"><h1>All shifts</h1><button class="btn ghost" id="csv">Export CSV</button></div>
    ${[...months].map(([k, ss]) => {
      const h = ss.reduce((a, s) => a + s.hours, 0), p = ss.reduce((a, s) => a + (s.pay || 0), 0);
      return `<div class="mon row"><span>${esc(dt(k + '-01', { month: 'long', year: 'numeric' }))}</span><span class="mute sm num">${hrs(h)} · ${$$(p)}</span></div>${dayCards(ss, true, true)}`;
    }).join('')}`;
  $('#csv').onclick = async () => {
    const rows = [['Date', 'Start', 'End', 'Hours', 'Pay type', 'Rate', 'Multiplier', 'Est pay', 'Project', 'Role']];
    for (const s of [...all].reverse()) rows.push([s.start.slice(0, 10), hm(s.start), hm(s.end), s.hours, s.type, s.rate, s.mult?.toFixed(2) ?? '', s.pay?.toFixed(2) ?? '', s.code, s.role]);
    const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    await saveBlob(new Blob([csv], { type: 'text/csv' }), 'shifts.csv');
  };
}

function importFromHash(h) {
  const text = new URLSearchParams(h.slice(h.indexOf('?') + 1)).get('text');
  history.replaceState(null, '', location.pathname); // drop the payslip text from the address bar and history
  try {
    const p = importText(text || '');
    toast('Added payslip');
    location.hash = '#/p/' + encodeURIComponent(p.id);
  } catch (e) { toast(e.message || 'Could not read that payslip'); location.hash = '#/'; }
}

// ---------- first-time walkthrough ----------
const TOUR_KEY = 'friendly-payslips.tour.v1';
function tourSteps() {
  const android = /Android/.test(navigator.userAgent);
  const how = isIOS
    ? '<ol><li>In Employment Hero open the payslip and save the PDF to <b>Files</b>.</li><li>Open this app, tap <b>Choose payslip PDF</b> and pick it.</li></ol><p class="mute sm">iPhone and iPad can\'t Share straight into web apps, so this takes one extra tap.</p>'
    : android
      ? '<ol><li>Install the app: Chrome menu, then <b>Install app</b>.</li><li>In Employment Hero open the payslip, tap <b>Share</b> and choose <b>Friendly Payslips</b>.</li></ol><p class="mute sm">If it isn\'t in the Share list, save the PDF and use <b>Choose payslip PDF</b>.</p>'
      : '<ol><li>Download the payslip PDF from Employment Hero.</li><li>Drag it onto this window, press <b>Ctrl/Cmd+V</b>, or use <b>Choose payslip PDF</b>.</li></ol>';
  return [
    { icon: '👋', title: 'Welcome', html: '<p>Friendly Payslips turns an Employment Hero payslip into a clear day-by-day view: what you worked, the rate for each shift, and why.</p><p><b>Private by design.</b> Payslips are read in your browser and stay on this device. Nothing is uploaded.</p>' },
    { icon: '📥', title: 'Add a payslip', html: how },
    { icon: '📅', title: 'Read it by day', html: '<p>Each day shows its shifts with start and end times, hours, rate and pay. Overnight shifts show once, under the day they started.</p><p>Overtime and penalty rates have a short label such as <b>Worked over 8 hrs</b>. <b>Tap it</b> for the full explanation.</p>' },
    { icon: '✅', title: 'Pay checks', html: '<p>Each payslip is checked against the Live Performance Award and Carriageworks\' casual guidelines: overtime, Sunday and midnight rates, public holidays, meal breaks and minimum hours.</p><p>A flag means <b>worth a look</b>, not definitely wrong. Anything you are unsure of, ask payroll.</p>' },
    { icon: '💾', title: 'Keep and back up', html: '<p>Past payslips stay here, and <b>All shifts</b> lists every shift with a CSV export.</p><p>Use <b>Back up</b> on the Payslips page now and then, so you can restore on a new phone. The <b>Holidays</b> tab holds the NSW public holiday list, which you can edit.</p>' },
  ];
}
function tour(start = 0) {
  if ($('#tour')) return;
  const steps = tourSteps();
  let i = start;
  const opener = document.activeElement;
  const el = document.createElement('div');
  el.id = 'tour';
  el.innerHTML = '<div class="tourbox" role="dialog" aria-modal="true" aria-labelledby="tourh"></div>';
  document.body.append(el);
  const box = el.firstChild;
  const close = () => { localStorage.setItem(TOUR_KEY, '1'); el.remove(); document.removeEventListener('keydown', key, true); opener?.focus?.(); };
  function draw() {
    const st = steps[i], last = i === steps.length - 1;
    box.innerHTML = `<div class="tourico" aria-hidden="true">${st.icon}</div><h2 id="tourh">${esc(st.title)}</h2><div class="tourbody">${st.html}</div>
      <div class="dots" aria-label="Step ${i + 1} of ${steps.length}">${steps.map((_, n) => `<span class="${n === i ? 'on' : ''}"></span>`).join('')}</div>
      <div class="tourbtns"><button class="btn ghost" id="tskip">${last ? 'Close' : 'Skip'}</button><span>${i ? '<button class="btn ghost" id="tback">Back</button> ' : ''}<button class="btn" id="tnext">${last ? 'Get started' : 'Next'}</button></span></div>`;
    $('#tskip').onclick = close;
    $('#tnext').onclick = () => (last ? close() : (i++, draw()));
    if (i) $('#tback').onclick = () => { i--; draw(); };
    $('#tnext').focus();
  }
  function key(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowRight' && i < steps.length - 1) { e.preventDefault(); e.stopPropagation(); i++; draw(); }
    else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); e.stopPropagation(); i--; draw(); }
  }
  document.addEventListener('keydown', key, true);
  draw();
}

function render() {
  if ((location.hash || '').startsWith('#/import')) return importFromHash(location.hash);
  const h = location.hash || '#/';
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (h.startsWith('#/shifts') ? 'shifts' : h.startsWith('#/privacy') ? 'privacy' : h.startsWith('#/summary') ? 'summary' : h.startsWith('#/holidays') ? 'holidays' : 'payslips')));
  window.scrollTo(0, 0);
  if (h.startsWith('#/p/')) viewDetail(decodeURIComponent(h.slice(4)));
  else if (h.startsWith('#/shifts')) viewShifts();
  else if (h.startsWith('#/summary')) viewSummary();
  else if (h.startsWith('#/holidays')) viewHolidays();
  else if (h.startsWith('#/privacy')) viewPrivacy();
  else {
    viewList();
    if (!localStorage.getItem(TOUR_KEY) && !load().length && !new URLSearchParams(location.search).has('shared')) tour();
  }
}

$('#file').onchange = (e) => { importFiles([...e.target.files]); e.target.value = ''; };
$('#restore').onchange = (e) => { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ''; };
window.addEventListener('hashchange', render);

// Burger menu
const menu = $('#tabs'), menuBtn = $('#menubtn');
const setMenu = (open) => { menu.hidden = !open; menuBtn.setAttribute('aria-expanded', String(open)); };
menuBtn.onclick = (e) => { e.stopPropagation(); setMenu(menu.hidden); };
menu.addEventListener('click', (e) => {
  const a = e.target.closest('a'); if (!a) return;
  setMenu(false);
  if (a.dataset.act === 'tour') { e.preventDefault(); tour(); }
});
document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) setMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { setMenu(false); menuBtn.focus(); } });

// Desktop: drop a PDF anywhere on the window, paste with Ctrl/Cmd+V, arrow keys between payslips.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; document.body.classList.add('dragging'); } });
window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  dragDepth = 0; document.body.classList.remove('dragging');
  if (!hasFiles(e)) return;
  e.preventDefault();
  importFiles([...e.dataTransfer.files].filter((f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)));
});
window.addEventListener('paste', (e) => {
  if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); importFiles(files); return; }
  const text = e.clipboardData?.getData('text/plain');
  if (text && /Period Starting/i.test(text)) { e.preventDefault(); importSharedText(text); }
});
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  const h = location.hash;
  if (e.key === 'Escape' && h.startsWith('#/p/')) location.hash = '#/';
  else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && h.startsWith('#/p/')) {
    const order = sorted(load()), at = order.findIndex((x) => x.id === decodeURIComponent(h.slice(4)));
    const to = order[at + (e.key === 'ArrowLeft' ? 1 : -1)];
    if (to) location.hash = '#/p/' + encodeURIComponent(to.id);
  }
});
// Touch: swipe sideways on a payslip to move to the older (left) or newer (right) one. Ignores edge swipes (system back) and mostly-vertical drags.
let sw0 = null;
window.addEventListener('touchstart', (e) => { const t = e.touches[0]; sw0 = e.touches.length === 1 && t.clientX > 28 && t.clientX < innerWidth - 28 && !e.target.closest?.('textarea,input,table') ? { x: t.clientX, y: t.clientY } : null; }, { passive: true });
window.addEventListener('touchend', (e) => {
  if (!sw0 || !location.hash.startsWith('#/p/')) return;
  const t = e.changedTouches[0], dx = t.clientX - sw0.x, dy = t.clientY - sw0.y;
  sw0 = null;
  if (Math.abs(dx) < 90 || Math.abs(dx) < Math.abs(dy) * 2) return;
  const order = sorted(load()), at = order.findIndex((x) => x.id === decodeURIComponent(location.hash.slice(4)));
  const to = order[at + (dx < 0 ? 1 : -1)];
  if (to) location.hash = '#/p/' + encodeURIComponent(to.id);
}, { passive: true });
window.addEventListener('beforeprint', () => document.querySelectorAll('details').forEach((d) => { d.dataset.wasOpen = d.open ? '1' : ''; d.open = true; }));
window.addEventListener('afterprint', () => document.querySelectorAll('details').forEach((d) => { d.open = d.dataset.wasOpen === '1'; }));
window.__app = { importText, render, pdfToText };

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (!location.hash || location.hash === '#/') render(); });
window.addEventListener('appinstalled', () => { installEvt = null; toast('Installed'); render(); });

function showUpdate() {
  if ($('#upd')) return;
  const d = document.createElement('div');
  d.id = 'upd';
  d.innerHTML = 'A new version is ready <button class="btn" id="updgo">Reload</button>';
  document.body.append(d);
  $('#updgo').onclick = () => location.reload();
}
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller; // false on the very first visit, so no banner then
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) showUpdate(); });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); // ask the browser not to evict saved payslips
render();
if (new URLSearchParams(location.search).has('shared')) {
  const none = new URLSearchParams(location.search).get('shared') === '0';
  history.replaceState(null, '', location.pathname + location.hash);
  if (none) toast("That didn't look like a payslip PDF. In Employment Hero open the payslip and share the PDF.");
  navigator.serviceWorker?.ready.then(readSharedInbox);
  readSharedInbox();
}
