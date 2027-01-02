'use strict';
const $ = s => document.querySelector(s);
const panel = $('#panel'), side = $('#side'), rail = $('#rail'), cardBox = $('#card'), bar = $('#find'), phone = matchMedia('(max-width: 899px)');
let S = {map: null, kinds: [], sliders: [], nodes: [], links: [], thoughts: [], answers: []}, A = {maps: [], starts: [], helper: false};
const drafts = {}, opened = new Set(), talks = {};
let sort = 'recent', only = false, last = null, asked = null, card = null, here = null;
try { here = +localStorage.getItem('map') || null; } catch { /* the first map then */ }

// ---- small tools ----
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list' && k !== 'form') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(3).filter(k => k !== null && k !== undefined && k !== false));
  return e;
}
const btn = (text, onclick, cls = '', more = {}) => h('button', {type: 'button', className: cls, onclick, ...more}, text);
const same = (a, b) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
const nodeOf = id => S.nodes.find(n => n.id === id);
const nodeNamed = name => S.nodes.find(n => same(n.name, name));
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const go = to => { if (location.hash === to) render(); else location.hash = to; };
let toastEnd;
function toast(text) { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(toastEnd); toastEnd = setTimeout(() => t.hidden = true, 3500); }

async function call(method, path, data) {
  if (window.previewCall) return window.previewCall(method, path, data);
  let r;
  try { r = await fetch(path, {method, headers: data ? {'Content-Type': 'application/json'} : {}, body: data && JSON.stringify(data)}); }
  catch { throw new Error('The server didn’t answer. Nothing was saved.'); }
  const out = await r.json().catch(() => ({}));
  if (r.status === 401) { location.href = '/sign-in'; throw new Error('Sign in again.'); }
  if (!r.ok) throw new Error(out.error || 'Something went wrong. Nothing was saved.');
  return out;
}
const sliders = () => S.sliders.filter(s => !s.hidden);
const toneOf = (s, v) => !s || v == null ? null : s.both ? v / 5 : (v - 1) / 4;  // -1 or 0 at the low end, 1 at the high end
const sizeOf = (s, v) => !s || v == null ? null : s.both ? 3 + v * .4 : v;  // 1 to 5
const COLOURS = ['grey', 'red', 'orange', 'yellow', 'lime', 'green', 'blue', 'purple', 'pink', 'brown'];  // the same as in app.py
const endsOf = s => [s.low_colour || (s.both ? 'orange' : 'grey'), s.high_colour || 'green'];
function tintOf(s, tone) {  // the CSS colour of a rating: from one end to the other, through grey if the slider has a neutral middle
  if (!s || tone === null) return null;
  const [low, high] = endsOf(s), from = s.both ? 'grey' : low, part = Math.abs(tone), share = !part ? 0 : from === 'grey' ? .35 + .65 * part : part;
  return `color-mix(in srgb, var(--${tone < 0 ? low : high}) ${Math.round(share * 100)}%, var(--${from}))`;
}
function look(n) {  // what the map shows of a node: its colour, size and shape
  const pick = id => { const s = sliders().find(s => s.id === id); return [s, s && n.ratings[id]]; };
  n.tone = toneOf(...pick(S.map.colour)); n.tint = tintOf(pick(S.map.colour)[0], n.tone); n.size = sizeOf(...pick(S.map.size)); n.shape = Math.max(0, S.kinds.findIndex(k => k.id === n.kind)) % SHAPES.length;
}
async function load() {
  A = await call('GET', '/api/maps');
  if (!A.maps.some(m => m.id === here)) here = A.maps[0]?.id ?? null;
  if (here) { S = await call('GET', `/api/map/${here}`); S.words = S.map.hows; S.map.hows = S.words.map(w => w.split(': ')[0]); } else S = {map: null, kinds: [], sliders: [], nodes: [], links: [], thoughts: [], answers: []};
  S.near = new Map(S.nodes.map(n => [n.id, {thoughts: [], links: []}]));
  for (const t of S.thoughts) if (t.node) S.near.get(t.node).thoughts.push(t);
  for (const l of S.links) { S.near.get(l.a).links.push(l); S.near.get(l.b).links.push(l); }
  S.nodes.forEach(look); map.set(S.nodes, S.links);
}
function openMap(id) {
  here = id; card = null; asked = null; bar.value = '';
  try { localStorage.setItem('map', id); } catch { /* opens on the first map next time */ }
  map.fitted = false; map.points = new Map();
  return load().then(() => go('#map'), e => toast(e.message));
}
// Runs something that saves, then shows the result. Says so if it fails, and keeps what was typed
async function save(work, focus) {
  try { const out = await work(); await load(); render(true); if (focus) document.querySelector(focus)?.focus(); return out ?? true; }
  catch (e) { toast(e.message); return false; }
}
function area(key, props) {
  return h('textarea', {value: drafts[key] || '', maxLength: 4000, ...props, oninput: e => { drafts[key] = e.target.value; }, onkeydown: e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.target.form?.requestSubmit(); } }});
}
function sure(question) {
  const d = $('#sure'); d.querySelector('p').textContent = question; d.returnValue = 'no'; d.showModal();
  return new Promise(done => d.addEventListener('close', () => done(d.returnValue === 'yes'), {once: true}));
}
async function remove(table, id, question, then) {
  if (!await sure(question) || !await save(() => call('DELETE', `/api/${table}/${id}`))) return;
  if (table === 'node') for (const k of ['node', 'new', 'talk']) delete drafts[k + id];
  if (then) go(then);
}
const privacy = (table, row, what) => h('label', {className: 'switch'}, h('input', {type: 'checkbox', checked: row.private, onchange: e => save(() => call('PATCH', `/api/${table}/${row.id}`, {private: e.target.checked}))}), `Use ${what} only in chats with me`);
function mark(n) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '-1.35 -1.35 2.7 2.7'); svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `mark${n.tint ? '' : ' unrated'}`);
  if (n.tint) path.style.fill = n.tint;
  path.setAttribute('d', SHAPES[n.shape]); svg.append(path); return svg;
}

// ---- lists ----
const thoughtsOf = id => S.near.get(id).thoughts;
const linksOf = id => S.near.get(id).links;
const unrated = n => sliders().filter(s => !(s.id in n.ratings)).length;
const gaps = n => 2 * !thoughtsOf(n.id).length + 2 * !linksOf(n.id).length + (unrated(n) > 0 && unrated(n) === sliders().length ? 2 : 0) + (unrated(n) > 0);
const todo = () => S.nodes.filter(n => gaps(n) > 1).sort((a, b) => gaps(b) - gaps(a) || (b.size || 0) - (a.size || 0));
function summary(n) {
  const t = thoughtsOf(n.id).length, l = linksOf(n.id).length;
  if (only) return `Needs ${[unrated(n) > 0 && unrated(n) === sliders().length && 'rating', !t && 'a thought', !l && 'a link'].filter(Boolean).join(', ') || 'more'}`;
  return [S.kinds.length > 1 && S.kinds.find(k => k.id === n.kind)?.name, t && count(t, 'thought'), l && count(l, 'link')].filter(Boolean).join(' · ') || 'Nothing written yet';
}
const item = (n, to = 'node') => h('li', {}, h('a', {href: `#${to}-${n.id}`, 'aria-current': route().id === n.id && 'true'}, mark(n), h('span', {}, h('b', {}, n.name), h('span', {className: 'soft small'}, summary(n)))));
function nodeList() {
  const text = bar.value.trim().toLowerCase(), latest = n => Math.max(n.changed, ...thoughtsOf(n.id).map(t => t.changed), ...linksOf(n.id).map(l => l.changed)), gap = todo();
  const by = {recent: n => -latest(n), important: n => -(n.size || 0) * 10 - Math.abs(n.tone || 0), name: () => 0}[sort];
  const rows = only ? gap.filter(n => n.name.toLowerCase().includes(text)) : S.nodes.filter(n => n.name.toLowerCase().includes(text)).map(n => [by(n), n]).sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).map(r => r[1]);
  const tab = (on, label) => btn(label, () => { only = on; if (phone.matches) go(on ? '#fill' : '#list'); else { render(true); side.scrollTop = 0; } }, '', {'aria-pressed': String(only === on)});
  return [h('div', {className: 'which', role: 'group', 'aria-label': 'Which nodes'}, tab(false, `All ${S.nodes.length}`), tab(true, `To fill in ${gap.length}`)),
    !only && h('select', {id: 'sort', 'aria-label': 'Order', onchange: e => { sort = e.target.value; render(true); }}, [['recent', 'Latest first'], ['important', 'Largest first'], ['name', 'A to Z']].map(([v, t]) => h('option', {value: v, selected: v === sort}, t))),
    h('ul', {className: 'nodes'}, rows.length ? rows.map(n => item(n)) : h('li', {className: 'soft none'}, text ? 'Not here. Press Add to put it on the map.' : only ? 'Everything has a rating, a thought and a link.' : 'Nothing here yet.'))];
}

// ---- sliders on a node ----
function word(s, v) {
  const low = s.low.toLowerCase(), high = s.high.toLowerCase();
  if (!s.both) return [s.low, `Closer to “${low}”`, 'In between', `Closer to “${high}”`, s.high][v - 1];
  const end = v < 0 ? s.low : s.high;
  return v === 0 ? 'Neutral' : Math.abs(v) === 5 ? end : `${Math.abs(v) > 2 ? 'Mostly' : 'Slightly'} “${end.toLowerCase()}”`;
}
function paint(track, s) {  // the slider's colours, along its track
  const [low, high] = endsOf(s);
  track.style.setProperty('--low', `var(--${low})`); track.style.setProperty('--middle', s.both ? 'var(--grey)' : `color-mix(in srgb, var(--${low}), var(--${high}))`); track.style.setProperty('--high', `var(--${high})`);
  return track;
}
function swatches(d, both) {  // a colour for each end. d is what is being filled in for the slider
  const now = () => ({...d, both}), track = paint(h('div', {className: 'track'}), now()), row = (key, i, label) => h('fieldset', {}, h('legend', {}, label), h('div', {className: 'swatches'}, COLOURS.map(c => {
    const b = btn('', () => { d[key] = c; paint(track, now()); for (const x of b.parentNode.children) x.setAttribute('aria-pressed', String(x === b)); }, 'swatch', {'aria-label': c === 'lime' ? 'light green' : c, title: c === 'lime' ? 'light green' : c, 'aria-pressed': String(endsOf(now())[i] === c)});
    b.style.background = `var(--${c})`; return b;
  })));
  return h('div', {className: 'colours'}, row('low_colour', 0, 'Colour of the low end'), row('high_colour', 1, 'Colour of the high end'), track);
}
function rating(n, s) {
  const id = `slider${s.id}`, start = s.both ? 0 : 3, get = () => n.ratings[s.id] ?? null, set = v => { if (v === null) delete n.ratings[s.id]; else n.ratings[s.id] = v; look(n); map.set(S.nodes, S.links); map.draw(); if (side.firstChild) swap(side, nodeList()); };
  const out = h('output', {}), box = h('div', {className: 'rate'}), clear = btn('Clear', () => put(null), 'quiet', {'aria-label': `Clear ${s.name}`});
  const slide = h('input', {type: 'range', min: s.both ? -5 : 1, max: 5, step: 1, id});
  const show = v => { slide.value = v ?? start; box.classList.toggle('unset', v === null); out.textContent = v === null ? 'Not set' : s.both ? (v > 0 ? `+${v}` : v ? `−${-v}` : '0') : `${v} of 5`; clear.hidden = v === null; slide.setAttribute('aria-valuetext', v === null ? 'Not set' : word(s, v)); };
  const put = async v => {
    const before = get(); show(v);
    if (v === before) return;
    set(v);
    try { await call('PATCH', `/api/node/${n.id}`, {ratings: {[s.id]: v}}); } catch (e) { set(before); show(before); toast(e.message); }
  };
  paint(slide, s);
  slide.addEventListener('input', () => show(+slide.value));
  slide.addEventListener('change', () => put(+slide.value));
  slide.addEventListener('click', () => put(+slide.value));  // the middle can be chosen without moving the slider
  slide.addEventListener('keydown', e => { if (e.key === 'Enter') put(+slide.value); });
  show(get());
  box.append(h('div', {}, h('label', {htmlFor: id}, s.name), h('span', {}, out, clear)), slide, h('div', {}, h('small', {}, s.low), h('small', {}, s.high)));
  return box;
}

// ---- thoughts and links ----
// What was written, as plain text. Tapping it opens it, with everything that can be done to it
function written(table, row, most) {
  const key = `${table}${row.id}-edit`, done = () => { delete drafts[key]; render(true); };
  if (!(key in drafts)) return [h('button', {type: 'button', className: 'written', title: 'Change it', onclick: () => { drafts[key] = row.text; render(true); document.getElementById(key)?.focus(); }}, row.text), row.private && h('span', {className: 'tag'}, 'Only in chats with me')];
  return h('form', {onsubmit: e => { e.preventDefault(); save(async () => { await call('PATCH', `/api/${table}/${row.id}`, {text: drafts[key]}); delete drafts[key]; }); }},
    area(key, {id: key, maxLength: most, 'aria-label': 'Change it', required: true}), privacy(table, row, 'this'),
    h('div', {className: 'row'}, h('button', {}, 'Save'), btn('Cancel', done, 'quiet'), btn('Delete', () => remove(table, row.id, table === 'answer' ? 'Delete this answer?' : 'Delete this thought?'), 'quiet bad')));
}
const thoughtList = (place, id) => h('ul', {className: 'thoughts'}, S.thoughts.filter(t => t[place] === id).map(t => h('li', {}, written('thought', t, 4000))));
// Every paragraph becomes a thought of its own
async function think(place, id, text) { for (const p of text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)) await call('POST', '/api/thought', {[place]: id, text: p}); }
function thinkForm(place, id, label, hint, shown = true) {
  const key = `${place}${id}`;
  return h('form', {className: 'think', onsubmit: e => { e.preventDefault(); const text = drafts[key]; if (text?.trim()) save(async () => { await think(place, id, text); delete drafts[key]; }, `#${key}`); }},
    shown && h('label', {htmlFor: key}, label), area(key, {id: key, 'aria-label': label, placeholder: hint}), h('div', {className: 'row'}, h('button', {}, 'Save')));
}
// Chips to choose how two nodes relate. d.how is the choice, or 'own' with the words in d.own
const meaning = how => how === 'own' ? 'Anything short that reads well between the two names, such as “got me into”' : (S.words.find(w => same(w.split(': ')[0], how)) || '').split(': ').slice(1).join(': ');
// The meaning with the two names in it, so that a link the wrong way round stands out
const explain = (how, one, two) => meaning(how).replace(/\bthe (first|second)\b/gi, (all, which) => (which.toLowerCase() === 'first' ? one : two) || all);
function howChips(d, onpick, ends = () => []) {
  const means = h('p', {className: 'soft small means', 'aria-live': 'polite'}), say = () => { means.textContent = explain(d.how, ...ends()); };
  say();
  const own = h('input', {id: 'own', value: d.own || '', maxLength: 40, placeholder: 'In your own words', 'aria-label': 'How they relate, in your own words', hidden: d.how !== 'own', oninput: e => d.own = e.target.value});
  const out = [h('div', {className: 'chips', role: 'group', 'aria-label': 'How they relate'}, [...S.map.hows, 'own'].map(w => btn(w === 'own' ? 'own words…' : w, e => {
    d.how = w; say(); onpick?.(); own.hidden = w !== 'own'; if (w === 'own') own.focus();
    for (const b of e.target.parentNode.children) b.setAttribute('aria-pressed', String(b === e.target));
  }, 'chip', {'aria-pressed': String(d.how === w)}))), means, own]; out.say = say; return out;
}
const howOf = d => (d.how === 'own' ? d.own || '' : d.how).trim();
// A new node at the end of a link gets the kind that this link word usually leads to
function kindFor(how, turned) {
  const tally = {};
  for (const l of S.links) if (l.how === how) { const k = nodeOf(turned ? l.a : l.b).kind; tally[k] = (tally[k] || 0) + 1; }
  const best = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  return best ? +best[0] : how === 'because of' && !turned ? (S.kinds.find(k => same(k.name, 'Reason')) || S.kinds[0]).id : S.kinds[0].id;
}
function linkForm(n) {
  const key = `new${n.id}`, d = drafts[key] = drafts[key] || {how: S.map.hows[0] || 'own', own: '', to: '', why: '', turned: false};
  if (!d.open) return btn('Add a link', () => { d.open = true; render(true); $('#to')?.focus(); }, 'quiet start');
  const to = h('input', {id: 'to', value: d.to, maxLength: 80, list: 'names', autocomplete: 'off', placeholder: 'Another node, or a new one', 'aria-label': 'The other node', oninput: e => { d.to = e.target.value; chips.say(); }});
  const chips = howChips(d, null, () => d.turned ? [d.to.trim(), n.name] : [n.name, d.to.trim()]), parts = [h('b', {}, n.name), chips, to]; if (d.turned) parts.reverse();
  return h('form', {className: 'box', onsubmit: e => {
    e.preventDefault(); const how = howOf(d), name = d.to.trim();
    if (!name || !how) return toast(name ? 'Write how they relate.' : 'Choose the other node.');
    const other = nodeNamed(name)?.id ?? {name, kind: kindFor(how, d.turned)};
    save(async () => {
      const out = await call('POST', '/api/link', {a: d.turned ? other : n.id, b: d.turned ? n.id : other, how});
      const text = d.why; drafts[key] = {...d, to: '', why: ''};
      await think('link', out.id, text);
    }, '#to');
  }}, parts, h('textarea', {id: 'why', value: d.why, maxLength: 4000, placeholder: 'Why? (optional)', 'aria-label': 'Why are they connected?', oninput: e => d.why = e.target.value}),
  h('div', {className: 'row'}, h('button', {}, 'Add link'), btn('Swap the two', () => { d.turned = !d.turned; render(true); }, 'quiet'), btn('Close', () => { d.open = false; render(true); }, 'quiet')));
}
const sentence = (l, at) => at === l.b ? `${nodeOf(l.a).name} ${l.how} this` : `This ${l.how} ${nodeOf(l.b).name}`;
const says = (l, at) => { const end = id => id === at ? h('b', {}, nodeOf(id).name) : h('a', {href: `#node-${id}`}, nodeOf(id).name); return h('p', {}, at === l.a ? [l.how[0].toUpperCase() + l.how.slice(1) + ' ', end(l.b)] : at === l.b ? [end(l.a), ` ${l.how} this`] : [end(l.a), ` ${l.how} `, end(l.b)], l.private && h('span', {className: 'tag'}, ' · private')); };
const linkInside = l => [thoughtList('link', l.id), thinkForm('link', l.id, 'Why these two go together', 'Your thoughts on this link', false), privacy('link', l, 'this link'), btn('Delete link', () => remove('link', l.id, 'Delete this link and its thoughts? Both nodes stay.'), 'quiet start')];
function linkRow(l, at) {
  const open = opened.has(l.id), notes = S.thoughts.filter(t => t.link === l.id);
  return h('li', {}, h('div', {className: 'says'}, says(l, at),
    btn(open ? 'Close' : notes.length ? 'Open' : 'Say why', () => { open ? opened.delete(l.id) : opened.add(l.id); render(true); if (!open) $(`#link${l.id}`)?.focus(); }, 'quiet', {'aria-expanded': String(open)})),
  !open && notes.map(t => h('p', {className: 'preview'}, t.text)), open && h('div', {className: 'inside'}, linkInside(l)));
}

// ---- a node, written out ----
function field(n, name, el) {
  el.addEventListener('change', async () => {
    const value = el.value.trim(); if (value === n[name]) return;
    if (!await save(() => call('PATCH', `/api/node/${n.id}`, {[name]: value}))) el.value = n[name];
  });
  return el;
}
const nameField = n => field(n, 'name', h('input', {className: 'name', id: 'name', value: n.name, maxLength: 80, 'aria-label': 'Name', autocomplete: 'off', onkeydown: e => { if (e.key === 'Enter') e.target.blur(); }}));
const toKinds = () => h('a', {href: '#setup', className: 'small more', onclick: () => setTimeout(() => $('#kinds')?.scrollIntoView(), 60)}, S.kinds.length > 1 ? 'Change kinds' : 'Add other kinds');
function kindChips(chosen, onpick) {  // one tap to choose what kind of node it is
  return h('div', {className: 'chips kinds', role: 'group', 'aria-label': 'Kind'}, S.kinds.map((k, i) => h('button', {type: 'button', className: 'chip kind', 'aria-pressed': String(k.id === chosen), onclick: () => k.id !== chosen && onpick(k.id)}, mark({tint: 'currentColor', shape: i % SHAPES.length}), k.name)));
}
const setKind = n => kindChips(n.kind, kind => save(() => call('PATCH', `/api/node/${n.id}`, {kind})));
const kindField = n => [h('h4', {}, 'Kind'), setKind(n), h('p', {className: 'soft small'}, S.kinds.find(k => k.id === n.kind)?.about), toKinds()];
const rates = n => [sliders().map(s => rating(n, s)), h('a', {href: '#setup', className: 'small more'}, 'Change sliders')];
const ending = n => h('div', {className: 'end'}, privacy('node', n, 'this node'), btn('Delete node', () => remove('node', n.id, `Delete “${n.name}”, with ${count(thoughtsOf(n.id).length, 'thought')} and ${count(linksOf(n.id).length, 'link')}?`, '#list'), 'danger'));
function writing(n) {
  return [h('section', {className: 'wrote'}, thoughtList('node', n.id), thinkForm('node', n.id, 'Your thoughts', thoughtsOf(n.id).length ? 'Keep writing. A blank line starts a new thought.' : 'What do you think about it? A blank line starts a new thought.', false)),
    h('h3', {}, 'Links'), h('ul', {className: 'links'}, linksOf(n.id).map(l => linkRow(l, n.id))), linkForm(n)];
}
const aboutField = n => [h('label', {htmlFor: 'about', className: 'gap'}, 'What it is'), field(n, 'about', h('textarea', {id: 'about', value: n.about, maxLength: 2000, placeholder: 'Only if the name doesn’t say it all'}))];
function nodePage(id) {
  const n = nodeOf(id);
  if (!n) return [h('p', {}, 'That node isn’t on this map.'), h('a', {href: '#list'}, 'Back to the list')];
  return phone.matches ? [nameField(n), kindField(n), rates(n), h('h3', {}, 'Thoughts'), h('p', {}, h('a', {href: `#talk-${id}`}, 'Talk it through with the helper')), writing(n), h('h3', {}, 'Details'), aboutField(n), ending(n)] : [nameField(n), writing(n)];
}
function railPage(n) {
  const t = talks[`talk${n.id}`];
  return [rates(n), h('div', {className: 'helper'}, h('h2', {}, 'The helper'), t ? talkBody(n.id) : [h('p', {}, `It can ask you about ${n.name}, and suggest what to link.`), btn('Ask me something', () => { talkOf(n.id); ask(talkOf(n.id), n.id); })]), kindField(n), aboutField(n), ending(n)];
}

// ---- talk with the helper ----
const talkOf = id => talks[`talk${id || ''}`] = talks[`talk${id || ''}`] || {turns: [], nodes: [], links: [], keep: true, map: here};
const standard = n => n ? [`What matters most about ${n.name}?`, `What made you put ${n.name} on this map?`, `Can you give an example of ${n.name}?`, `When does that stop being true for ${n.name}?`, `What is the closest thing to ${n.name}, and how do they differ?`]
  : [...S.map.questions, 'What belongs on this map that isn’t there yet?', 'What would you tell someone who knows nothing about this?', 'What do you know about this that most people don’t?'];
async function ask(t, id) {
  t.waiting = true; t.since = Date.now(); render(true);
  let out;
  try {
    const {job} = await call('POST', '/api/talk', {map: t.map, node: id, turns: t.turns});
    for (;;) { out = await call('GET', `/api/talk/${job}`); if (out.state !== 'working') break; await new Promise(r => setTimeout(r, 1000)); }
    if (out.state === 'failed') throw new Error(out.error);
    t.problem = '';
  } catch (e) {
    const used = t.turns.map(x => x.text), all = standard(nodeOf(id));
    out = {question: all.find(q => !used.includes(q)) || all[0], nodes: [], links: []};
    t.problem = `${e.message} Here’s a standard question instead.`;
  }
  t.turns.push({who: 'helper', text: out.question}); t.waiting = false;
  if (t.map !== here) return;  // another map was opened meanwhile
  for (const n of out.nodes) if (!nodeNamed(n.name) && !t.nodes.some(o => same(o.name, n.name))) t.nodes.push(n);
  for (const l of out.links) if (!t.links.some(o => o.from === l.from && o.to === l.to)) t.links.push(l);
  render(true);
  if (route().page === 'talk') $('#say')?.form.scrollIntoView({block: 'nearest'});
}
function suggestions(t) {
  if (!t.nodes.length && !t.links.length) return null;
  const keepNode = async n => {
    const id = nodeNamed(n.name)?.id ?? (await call('POST', '/api/node', {map: here, name: n.name, kind: n.kind})).id;
    if (n.quote) await call('POST', '/api/thought', {node: id, text: n.quote});
    t.nodes = t.nodes.filter(o => o !== n);
  };
  const keepLink = async l => {
    for (const name of [l.from, l.to]) { const n = t.nodes.find(n => same(n.name, name)); if (n) await keepNode(n); }
    await call('POST', '/api/link', {map: here, a: l.from, b: l.to, how: l.how}); t.links = t.links.filter(o => o !== l);
  };
  const off = t.off = t.off || new Set(), all = [...t.nodes, ...t.links], clear = () => { t.nodes = []; t.links = []; off.clear(); };
  const tick = (x, ...text) => h('li', {}, h('label', {className: 'switch'}, h('input', {type: 'checkbox', checked: !off.has(x), onchange: e => { e.target.checked ? off.delete(x) : off.add(x); render(true); }}), h('span', {}, text)));
  const left = all.filter(x => !off.has(x)).length;
  return h('div', {className: 'suggest'}, h('h3', {}, 'Add to your map?'), h('ul', {},
    t.nodes.map(n => tick(n, h('b', {}, n.name), S.kinds.length > 1 && ` · ${S.kinds.find(k => k.id === n.kind)?.name.toLowerCase() || ''}`, n.quote && h('q', {}, n.quote))),
    t.links.map(l => tick(l, h('b', {}, l.from), ` ${l.how} `, h('b', {}, l.to)))),
  h('div', {className: 'row'}, btn(left ? `Add ${left}` : 'Add', () => save(async () => { for (const n of t.nodes.filter(n => !off.has(n))) await keepNode(n); for (const l of t.links.filter(l => !off.has(l))) await keepLink(l); clear(); }), '', {disabled: !left}), btn('Skip', () => { clear(); render(true); }, 'quiet')));
}
function talkBody(id) {
  const n = nodeOf(id), key = `talk${id || ''}`, t = talkOf(id), late = t.waiting && Date.now() - t.since > 12000;
  if (t.waiting && !late && !t.timer) t.timer = setTimeout(() => { t.timer = 0; if (t.waiting) render(true); }, 12500);
  return [h('div', {className: 'talk', 'aria-live': 'polite'}, t.turns.slice(rail.hidden ? -7 : -2).map((x, i, all) => h('p', {className: x.who === 'you' ? 'says-you' : `says-helper${i < all.length - 1 ? ' old' : ''}`}, x.text)),
      t.waiting && h('p', {className: 'wait'}, late ? 'Still thinking. A model that isn’t loaded yet takes a minute or two' : 'Thinking')),
    t.problem && !t.waiting && h('p', {className: 'problem small'}, t.problem), suggestions(t),
    h('form', {onsubmit: async e => {
      e.preventDefault(); const text = (drafts[key] || '').trim(); if (!text || t.waiting) return;
      if (n && t.keep && !await save(() => call('POST', '/api/thought', {node: id, text}))) return;
      delete drafts[key]; t.turns.push({who: 'you', text}); ask(t, id);
    }}, area(key, {id: 'say', 'aria-label': 'Your answer', placeholder: 'Ramble as much as you like'}),
    n ? h('label', {className: 'switch small'}, h('input', {type: 'checkbox', checked: t.keep, onchange: e => t.keep = e.target.checked}), 'Save my answers as thoughts')
      : h('p', {className: 'soft small'}, 'This talk isn’t saved. Only the suggestions you keep are, with your own words on them.'),
    h('div', {className: 'row'}, h('button', {disabled: t.waiting}, 'Send'), btn('Ask something else', () => ask(t, id), 'quiet', {disabled: t.waiting})))];
}
function talkPage(id) {
  const n = nodeOf(id); if (id && !n) return nodePage(id);
  const t = talkOf(id); if (!t.turns.length && !t.waiting) { t.waiting = true; t.since = Date.now(); setTimeout(() => ask(t, id)); }
  return [h('h2', {}, n ? ['Talking about ', h('a', {href: `#node-${id}`}, n.name)] : `Talk about ${S.map.name}`), talkBody(id),
    !n && todo().length > 0 && [h('h3', {}, 'Or pick up where there’s little written'), h('ul', {className: 'nodes'}, todo().slice(0, 5).map(g => item(g, 'talk')))]];
}

// ---- example answers ----
function nextQuestion() {
  const done = new Set([...S.answers.map(a => a.question), asked]), left = S.map.questions.filter(q => !done.has(q));
  return left.length ? left[Math.floor(Math.random() * left.length)] : '';
}
function answersPage() {
  if (asked === null) asked = nextQuestion();
  const own = drafts.own !== undefined || !asked;
  return [h('h2', {}, 'Answer as you’d really say it'), h('p', {className: 'soft'}, 'These show the chatbot what a good answer looks like, and how you word it. A few lines each is plenty.'),
    h('form', {onsubmit: async e => {
      e.preventDefault(); const q = own ? (drafts.own || '').trim() : asked, text = drafts.answer;
      if (!q || !text?.trim()) return toast(q ? 'Write your answer first.' : 'Write the question first.');
      await save(async () => { await call('POST', '/api/answer', {map: here, question: q, text}); delete drafts.answer; delete drafts.own; asked = null; }, '#answer');
    }}, own ? [h('label', {htmlFor: 'question'}, 'The question'), h('input', {id: 'question', maxLength: 500, value: drafts.own || '', placeholder: 'Something people could ask', oninput: e => drafts.own = e.target.value})] : h('p', {className: 'says-helper'}, asked),
    area('answer', {id: 'answer', className: 'gap', maxLength: 8000, 'aria-label': 'Your answer', placeholder: 'Your answer'}),
    h('div', {className: 'row'}, h('button', {}, 'Save answer'), S.map.questions.length > 0 && btn('Another question', () => { delete drafts.own; asked = nextQuestion(); render(true); }, 'quiet'), !own && btn('Write my own', () => { drafts.own = ''; render(true); $('#question').focus(); }, 'quiet'))),
    S.answers.length > 0 && h('h3', {}, count(S.answers.length, 'answer') + ' so far'),
    h('ul', {className: 'thoughts'}, [...S.answers].reverse().map(a => h('li', {}, h('b', {}, a.question), written('answer', a, 8000))))];
}

// ---- this map's set-up ----
const SLIDER = [['name', 'Name', 40, true], ['low', 'Low end', 30, true], ['high', 'High end', 30, true]];
const startOf = (row, fields) => ({...Object.fromEntries(fields.map(([k]) => [k, row[k]])), ...fields === SLIDER && {low_colour: row.low_colour, high_colour: row.high_colour}});
function editable(table, row, fields, text, actions) {  // a row that turns into a small form
  const key = `${table}${row.id}-set`, e = drafts[key];
  if (e) return h('li', {id: `${table}-${row.id}`}, h('form', {onsubmit: x => { x.preventDefault(); save(async () => { await call('PATCH', `/api/${table}/${row.id}`, e); delete drafts[key]; }); }},
    fields.map(([k, label, most, needed]) => h('label', {className: 'gap'}, label, h('input', {value: e[k], required: needed, maxLength: most, oninput: x => e[k] = x.target.value}))), fields === SLIDER && swatches(e, row.both), h('div', {className: 'row'}, h('button', {}, 'Save'), btn('Cancel', () => { delete drafts[key]; render(true); }, 'quiet'))));
  const edit = btn('Edit', () => { drafts[key] = startOf(row, fields); render(true); }, 'quiet', {'aria-label': `Edit ${row.name}`});
  return h('li', {className: 'line'}, h('p', {}, h('b', {}, row.name), h('span', {className: 'soft small'}, text)), h('div', {className: 'row'}, actions(edit)));
}
// A form that stays out of the way until it's wanted
const opener = (d, text, focus, cls = 'second') => !d.open && btn(text, () => { d.open = true; render(true); $(focus)?.focus(); }, cls);
const closer = d => btn('Cancel', () => { d.open = false; render(true); }, 'quiet');
function sample(s, key) {  // made-up nodes, drawn as the map would, from the lowest rating to the highest and without one
  const node = v => {
    const tone = key === 'colour' ? toneOf(s, v) : v === null ? null : 0, r = 9 + 3.2 * (key === 'size' && sizeOf(s, v) || 1.5), svg = mark({tint: key === 'colour' ? tintOf(s, tone) : tone === null ? null : 'var(--grey)', shape: 0});
    svg.setAttribute('width', 2.7 * r); svg.setAttribute('height', 2.7 * r); return svg;
  };
  return h('div', {className: 'sample small'}, h('div', {}, h('div', {className: 'dots'}, (s.both ? [-5, -2, 0, 2, 5] : [1, 2, 3, 4, 5]).map(node)), h('div', {className: 'ends'}, h('span', {}, s.low), h('span', {}, s.high))), h('div', {}, h('div', {className: 'dots'}, node(null)), 'Not rated'));
}
function setupPage() {
  const m = S.map, set = data => save(() => call('PATCH', `/api/map/${m.id}`, data)), gone = S.sliders.filter(s => s.hidden);
  const d = drafts.slider = drafts.slider || {name: '', low: '', high: '', both: false, low_colour: '', high_colour: ''}, k = drafts.kind = drafts.kind || {name: '', about: ''};
  const text = (o, key, props) => h('input', {value: o[key], autocomplete: 'off', oninput: e => o[key] = e.target.value, ...props});
  const lines = (key, label, hint) => [h('h3', {}, label), h('p', {className: 'soft'}, hint), h('textarea', {id: key, rows: Math.min(12, m[key].length + 1), value: (key === 'hows' ? S.words : m[key]).join('\n'), 'aria-label': `${label}, one on each line`, onchange: async e => { if (await set({[key]: e.target.value.split('\n')})) toast('Saved.'); }})];
  const pick = (key, label) => { const s = sliders().find(s => s.id === m[key]); return [pickMenu(key, label), h('p', {className: 'small soft'}, !s ? (key === 'colour' ? 'Nodes stay outlines, without a colour.' : 'Every node is the same size.')
    : key === 'size' ? 'A higher rating makes a bigger node.' : s.both ? 'From one colour to the other, with grey in the middle.' : 'From one colour to the other as the rating goes up.', s && !used(s) && ' No node has this rating yet, so rate some to see it on your map.'), s && sample(s, key), s && key === 'colour' && btn('Change these colours', () => { drafts[`slider${s.id}-set`] = startOf(s, SLIDER); render(true); $(`#slider-${s.id}`).scrollIntoView({block: 'center'}); }, 'quiet start')]; };
  const pickMenu = (key, label) => h('div', {}, h('label', {htmlFor: key}, label), h('select', {id: key, onchange: e => set({[key]: +e.target.value || null})}, h('option', {value: 0}, 'Nothing'), sliders().map(s => h('option', {value: s.id, selected: s.id === m[key]}, s.name))));
  const used = s => S.nodes.filter(n => s.id in n.ratings).length, slider = s => editable('slider', s, SLIDER, `${s.low} to ${s.high}${used(s) ? ` · ${count(used(s), 'rating')}` : ''}`, edit => s.hidden
    ? [btn('Bring back', () => save(() => call('PATCH', `/api/slider/${s.id}`, {hidden: false})), 'quiet', {'aria-label': `Bring back ${s.name}`}), btn('Delete', () => remove('slider', s.id, `Delete “${s.name}” for good, with its ${count(used(s), 'rating')}?`), 'quiet', {'aria-label': `Delete ${s.name} for good`})]
    : [edit, btn('Remove', () => save(() => call('PATCH', `/api/slider/${s.id}`, {hidden: true})), 'quiet', {'aria-label': `Remove ${s.name}`})]);
  const sets = A.starts.filter(s => s.kinds.length > 1).map(s => s.kinds.filter(([name]) => !S.kinds.some(x => same(x.name, name)))).filter(set => set.length && set.length + S.kinds.length <= 6);
  return [h('h2', {}, 'Edit this map'),
    h('label', {htmlFor: 'map-name'}, 'Name'), h('input', {id: 'map-name', value: m.name, maxLength: 60, onchange: e => set({name: e.target.value}).then(ok => { if (!ok) e.target.value = m.name; })}),
    h('label', {htmlFor: 'purpose', className: 'gap'}, 'What it’s for'), h('textarea', {id: 'purpose', value: m.purpose, maxLength: 1000, placeholder: 'What is this map about, and what should its chatbot do with it?', onchange: async e => { if (await set({purpose: e.target.value})) toast('Saved.'); }}), h('p', {className: 'soft small'}, 'The helper follows this, and the chatbot will too.'),
    h('h3', {}, 'Sliders'), h('p', {className: 'soft'}, 'Every node on this map gets these. Removing one keeps its ratings, so you can bring it back.'), h('ul', {className: 'sliders'}, sliders().map(slider)),
    opener(d, 'Add a slider', '#slider-name') || h('form', {className: 'box', onsubmit: e => { e.preventDefault(); save(async () => { await call('POST', '/api/slider', {...d, map: here}); delete drafts.slider; }, '#slider-name'); }}, h('label', {htmlFor: 'slider-name'}, 'Name'), text(d, 'name', {id: 'slider-name', required: true, maxLength: 40, placeholder: 'Such as Nostalgia or Cost'}),
      h('div', {className: 'row'}, text(d, 'low', {id: 'slider-low', required: true, maxLength: 30, placeholder: 'Low end', 'aria-label': 'Word for the low end'}), text(d, 'high', {id: 'slider-high', required: true, maxLength: 30, placeholder: 'High end', 'aria-label': 'Word for the high end'})),
      h('label', {className: 'switch'}, h('input', {type: 'checkbox', id: 'slider-both', checked: d.both, onchange: e => { d.both = e.target.checked; render(true); }}), 'Neutral in the middle, like hate to love'), swatches(d, d.both), h('div', {className: 'row'}, h('button', {}, 'Add slider'), closer(d))),
    gone.length > 0 && [h('h4', {}, 'Removed'), h('ul', {className: 'sliders'}, gone.map(slider))],
    h('h3', {}, 'How nodes look'), sliders().length ? [h('p', {className: 'soft'}, 'Ratings can show on the map. Choose which slider sets the colour and which sets the size.'), h('div', {className: 'pair'}, h('div', {}, pick('colour', 'Colour')), h('div', {}, pick('size', 'Size')))]
      : [h('p', {className: 'soft'}, 'Ratings can set the colour and size of nodes. Add a slider above first, then choose it here. A slider for importance could do this:'), h('div', {className: 'pair'}, ['colour', 'size'].map(key => h('div', {}, h('b', {}, key === 'colour' ? 'Colour' : 'Size'), sample({low: 'Barely matters', high: 'Very important'}, key))))],
    h('h3', {id: 'kinds'}, 'Kinds of nodes'), h('p', {className: 'soft'}, 'Each kind has its own shape. Choose a node’s kind when you add it, or later beside it. A note on what belongs in it is shown beside its nodes, and helps the helper choose.'), h('ul', {className: 'sliders'}, S.kinds.map(x => editable('kind', x, [['name', 'Name', 30, true], ['about', 'What belongs in this kind? (optional)', 300]], x.about || 'No description', edit => [edit, S.kinds.length > 1 && btn('Delete', () => remove('kind', x.id, `Delete the kind “${x.name}”?`), 'quiet', {'aria-label': `Delete ${x.name}`})]))),
    S.kinds.length < 6 && (opener(k, 'Add a kind', '#kind-name') || h('form', {className: 'box', onsubmit: e => { e.preventDefault(); save(async () => { await call('POST', '/api/kind', {...k, map: here}); delete drafts.kind; }, '#kind-name'); }}, h('label', {htmlFor: 'kind-name'}, 'Name'), text(k, 'name', {id: 'kind-name', required: true, maxLength: 30, placeholder: 'Such as Person or Recipe'}), h('label', {htmlFor: 'kind-about'}, 'What belongs in this kind? (optional)'), text(k, 'about', {id: 'kind-about', maxLength: 300, placeholder: 'Such as: someone I know or look up to'}), h('div', {className: 'row'}, h('button', {}, 'Add kind'), closer(k)))),
    sets.length > 0 && [h('p', {className: 'soft small gap'}, 'Or add a ready-made set. A kind you don’t use can be deleted.'), h('div', {className: 'chips'}, sets.map(set => btn(set.map(([name]) => name).join(', '), () => save(async () => { for (const [name, about] of set) await call('POST', '/api/kind', {map: here, name, about}); }), 'chip')))],
    lines('hows', 'Link words', 'How two nodes can relate, one on each line: the word, a colon, then what it means. The first is the node you link from. You can always use other words on a link.'), lines('questions', 'Questions', 'What the Answers page asks, one on each line.'),
    h('div', {className: 'end'}, btn('Delete this map', () => remove('map', m.id, `Delete “${m.name}” with all ${count(S.nodes.length, 'node')}, its links, thoughts and answers? This can’t be undone.`, '#maps'), 'danger'))];
}

// ---- maps, menu and settings ----
function mapsPage() {
  const d = drafts.map = drafts.map || {name: '', start: A.starts[0]?.id};
  return [A.maps.length > 0 && [h('h2', {}, 'Your maps'), h('ul', {className: 'nodes'}, A.maps.map(m => h('li', {}, h('a', {href: '#map', 'aria-current': m.id === here && 'true', onclick: e => { e.preventDefault(); openMap(m.id); }}, h('span', {}, h('b', {}, m.name), h('span', {className: 'soft small'}, [count(m.nodes, 'node'), m.purpose].filter(Boolean).join(' · ')))))))],
    A.maps.length && !d.open ? h('div', {className: 'gap'}, opener(d, 'New map', '#new-map', '')) : [h('h2', {className: 'gap'}, A.maps.length ? 'New map' : 'What’s your first map about?'), h('form', {onsubmit: async e => { e.preventDefault(); try { const {id} = await call('POST', '/api/map', d); delete drafts.map; await openMap(id); } catch (x) { toast(x.message); } }},
      h('label', {htmlFor: 'new-map'}, 'Name'), h('input', {id: 'new-map', value: d.name, required: true, maxLength: 60, autocomplete: 'off', placeholder: 'Such as Me, Home brewing or New kitchen', oninput: e => d.name = e.target.value}),
      h('fieldset', {}, h('legend', {}, 'Start from'), A.starts.map(s => h('label', {className: 'start-from'}, h('input', {type: 'radio', name: 'start', value: s.id, checked: s.id === d.start, onchange: () => d.start = s.id}), h('span', {}, h('b', {}, s.name), h('span', {className: 'soft small'}, `${s.kinds.map(([name]) => name).join(', ')}${s.sliders.length ? `. Sliders: ${s.sliders.join(', ')}` : '. No sliders'}`))))),
      h('p', {className: 'soft small'}, 'You can change all of it later with Edit map.'), h('div', {className: 'row'}, h('button', {}, 'Make map'), A.maps.length > 0 && closer(d)))]];
}
const menuPage = () => [h('ul', {className: 'nodes'}, [['#talk', 'Talk', 'The helper asks, you answer'], ['#answers', 'Answers', 'Show how you’d answer'], ['#setup', 'Edit map', 'Sliders, kinds, link words and questions'], ['#maps', 'Other maps', 'Open another one, or make one'], ['#options', 'Settings', 'Password, download, sign out']].map(([to, name, about]) => h('li', {}, h('a', {href: to}, h('span', {}, h('b', {}, name), h('span', {className: 'soft small'}, about))))))];
function settingsPage() {
  const f = (id, label, mode) => [h('label', {htmlFor: id, className: 'gap'}, label), h('input', {id, type: 'password', required: true, autocomplete: mode, minLength: mode === 'new-password' ? 10 : undefined})];
  return [h('h2', {}, 'Settings'), h('h3', {}, 'AI helper'), h('p', {}, A.helper ? 'It uses your own models at home: the gaming PC’s fast writer if it’s in AI mode, otherwise Quick on the server.' : 'No AI is connected, so Talk asks standard questions.'),
    h('h3', {}, 'Your own copy'), h('p', {}, h('a', {href: '/api/export', download: ''}, 'Download all maps'), ' as one readable file. It isn’t protected by the password.'),
    h('h3', {}, 'Change password'), h('form', {onsubmit: async e => {
      e.preventDefault(); const v = id => e.target.querySelector(`#${id}`).value;
      try { await call('POST', '/api/password', {old: v('old'), new: v('new')}); e.target.reset(); toast('Changed. Your other devices are signed out.'); } catch (x) { toast(x.message); }
    }}, f('old', 'Current password', 'current-password'), f('new', 'New password, at least 10 characters', 'new-password'), h('div', {className: 'row'}, h('button', {}, 'Change password'))),
    h('form', {className: 'end', method: 'post', action: '/sign-out'}, h('button', {className: 'second'}, 'Sign out'))];
}

// ---- the card on the map: a small window on a computer, a sheet on a phone ----
function cardLinks(n) {  // what it's linked to, and the others one tap away
  const links = linksOf(n.id), linked = new Set(links.flatMap(l => [l.a, l.b])), last = lastLink.from === n.id ? lastLink : {how: S.map.hows[0] || 'own', own: '', turned: false};
  const to = id => () => openCard({type: 'new', from: n.id, to: id, back: n.id, menu: !!id, how: last.how, own: last.own, turned: last.turned}).then(() => id || $('#card-name')?.focus());
  return [h('p', {className: 'soft small hint'}, links.length ? 'Linked' : 'Not linked yet. On the map, you can also drag it onto another node.'), links.length > 0 && h('ul', {className: 'linked'}, links.slice(-3).reverse().map(l => h('li', {}, h('button', {type: 'button', className: 'written', onclick: () => openCard({type: 'link', id: l.id})}, sentence(l, n.id)))), links.length > 3 && h('li', {}, h('a', {href: `#node-${n.id}`, className: 'small'}, `All ${links.length} links`))),
    h('p', {className: 'soft small hint'}, 'Link it to'), h('div', {className: 'chips slide'}, S.nodes.filter(o => o.id !== n.id && !linked.has(o.id)).sort((a, b) => b.changed - a.changed).slice(0, 12).map(o => btn(o.name, to(o.id), 'chip')), btn('New or other…', to(), 'chip'))];
}
let lastLink = {};  // so that several nodes can be linked to one in the same way
async function closeCard() {  // what was typed is saved first
  const c = card, key = `${c?.type}${c?.id}`, text = drafts[key];
  if (text?.trim() && !await save(async () => { await think(c.type, c.id, text); delete drafts[key]; })) return false;
  if (card === c) card = null;
  render(true); return true;
}
async function openCard(next) { if (card && !await closeCard()) return; card = next; render(true); }
function cardBody() {
  const close = btn('×', closeCard, 'quiet x', {'aria-label': 'Close'}), c = card;
  if (c.type === 'node') {
    const n = nodeOf(c.id), all = sliders(), few = phone.matches ? all.slice(0, 1) : all, notes = thoughtsOf(n.id);
    return [h('div', {className: 'top'}, h('h2', {}, n.name), close), S.kinds.length > 1 && setKind(n), few.map(s => rating(n, s)),
      notes.slice(-1).map(t => h('p', {className: 'note-line'}, t.text)), area(`node${n.id}`, {id: `node${n.id}`, className: 'short', 'aria-label': 'Your thought', placeholder: notes.length ? 'Another thought' : 'Why? One line is plenty'}), cardLinks(n),
      h('div', {className: 'foot'}, h('a', {href: `#node-${n.id}`}, phone.matches ? 'More about it' : 'Open in Write'), btn('Done', closeCard))];
  }
  if (c.type === 'link') { const l = S.links.find(l => l.id === c.id); return [h('div', {className: 'top'}, says(l), close), h('p', {className: 'soft small means'}, explain(l.how, nodeOf(l.a).name, nodeOf(l.b).name)), thoughtList('link', l.id), area(`link${l.id}`, {id: `link${l.id}`, className: 'short', 'aria-label': 'Your thought', placeholder: 'Why do these two go together?'}), privacy('link', l, 'this link'),
    h('div', {className: 'foot'}, btn('Delete link', () => remove('link', l.id, 'Delete this link and its thoughts? Both nodes stay.'), 'quiet start'), btn('Done', closeCard))]; }
  const from = nodeOf(c.from), to = nodeOf(c.to);  // a new node, a new link, or both
  if (c.menu) {  // one tap on a relation makes the link
    const ends = c.turned ? [to, from] : [from, to];
    const pick = how => save(async () => { const {id} = await call('POST', '/api/link', {a: ends[0].id, b: ends[1].id, how}); lastLink = {from: from.id, how, own: '', turned: c.turned}; card = c.back ? {type: 'node', id: c.back} : {type: 'link', id}; });
    return [h('div', {className: 'top'}, h('h2', {}, 'How do they relate?'), close), h('ul', {className: 'linked relations'}, S.map.hows.map(how => h('li', {}, h('button', {type: 'button', className: 'written', onclick: () => pick(how)}, h('span', {}, `${ends[0].name} `, h('b', {}, how), ` ${ends[1].name}`), h('span', {className: 'soft small'}, explain(how, ends[0].name, ends[1].name)))))),
      h('div', {className: 'foot'}, btn('Swap the two', () => { c.turned = !c.turned; render(true); }, 'second'), btn('Own words…', () => { c.menu = false; c.how = 'own'; render(true); $('#own')?.focus(); }, 'quiet'))];
  }
  const name = !to && h('input', {id: 'card-name', value: c.name || '', required: true, maxLength: 80, autocomplete: 'off', list: from ? 'names' : undefined, placeholder: 'Name', 'aria-label': 'Name', oninput: e => { c.name = e.target.value; chips?.say(); }});
  const kind = !to && S.kinds.length > 1 && h('div', {});
  const guess = () => { if (kind) kind.replaceChildren(kindChips(c.kind || (from ? kindFor(howOf(c), c.turned) : S.kinds[0].id), id => { c.kind = id; guess(); })); };
  guess();
  const other = () => to ? to.name : (c.name || '').trim(), chips = from && howChips(c, guess, () => c.turned ? [other(), from.name] : [from.name, other()]);
  const parts = from ? [h('b', {}, from.name), chips, to ? h('b', {}, to.name) : name] : [name]; if (c.turned) parts.reverse();
  return [h('div', {className: 'top'}, h('h2', {}, to ? 'New link' : from ? 'New node, linked' : 'New node'), close), h('form', {onsubmit: async e => {
    e.preventDefault(); const how = from && howOf(c); if (from && !how) return toast('Write how they relate.');
    let id = c.to;
    const ok = await save(async () => {
      if (!to) {
        const there = nodeNamed(c.name);
        id = there ? there.id : (await call('POST', '/api/node', {map: here, name: c.name, x: c.x, y: c.y, ...(c.kind || from) && {kind: c.kind || kindFor(how, c.turned)}})).id;
      }
      if (from) { const l = await call('POST', '/api/link', {a: c.turned ? id : c.from, b: c.turned ? c.from : id, how}); await think('link', l.id, c.why || ''); }
      if (from) lastLink = {from: c.from, how: c.how, own: c.own, turned: c.turned};
      card = c.back ? {type: 'node', id: c.back} : to ? null : {type: 'node', id};
    });
    if (ok && !to && !c.back) $(`#node${id}`)?.focus();
  }}, parts, kind, from && h('textarea', {id: 'card-why', className: 'short', value: c.why || '', maxLength: 4000, placeholder: 'Why? (optional)', 'aria-label': 'Why are they connected?', oninput: e => c.why = e.target.value}),
  h('div', {className: 'foot'}, from ? btn('Swap the two', () => { c.turned = !c.turned; render(true); }, 'quiet start') : h('span', {}), h('button', {}, to ? 'Add link' : 'Add to map')))];
}
function placeCard() {  // beside its node, and never off the map
  const docked = card && card.type !== 'new' && !phone.matches;
  cardBox.classList.toggle('docked', !!docked);
  if (!card || docked || phone.matches || cardBox.hidden) { cardBox.style.left = cardBox.style.top = ''; return; }
  const v = map.view, at = map.outside(card.to) || {x: card.x * v.k + v.x, y: card.y * v.k + v.y, r: 0};
  const w = cardBox.offsetWidth, tall = cardBox.offsetHeight, right = at.x + at.r + 34;
  cardBox.style.left = `${Math.max(8, Math.min(map.w - w - 8, right + w + 8 > map.w ? at.x - at.r - 24 - w : right))}px`;
  cardBox.style.top = `${Math.max(8, Math.min(map.h - tall - 8, at.y - 80))}px`;
}

// ---- pages ----
const PAGES = {map: () => [], list: () => phone.matches ? nodeList() : [h('p', {className: 'soft'}, 'Add your first node at the top.')], fill: () => phone.matches ? nodeList() : [h('p', {className: 'soft'}, 'Nothing needs filling in.')], node: nodePage, talk: talkPage, answers: answersPage, setup: setupPage, maps: mapsPage, menu: menuPage, options: settingsPage};
function route() {
  const [page = '', id] = location.hash.slice(1).split('-');
  return {page: !S.map && page !== 'options' ? 'maps' : page in PAGES ? page : 'map', id: id ? +id : null};
}
let shown = '';
function swap(box, kids) { const top = box.scrollTop; box.replaceChildren(...kids.flat(3).filter(Boolean)); box.scrollTop = top; }
function render(stay) {
  let {page, id} = route();
  if (page === 'fill' || page === 'list') {  // one list, all of it or only what needs more. On a computer a node is always open beside it
    only = page === 'fill';
    const rows = only ? todo() : S.nodes, open = card?.type === 'node' ? card.id : last, pick = rows.find(n => n.id === open) || (only ? rows[0] : [...rows].sort((a, b) => b.changed - a.changed)[0]);
    if (!phone.matches && pick) { page = 'node'; id = pick.id; history.replaceState(null, '', `#node-${id}`); }
  }
  if (page === 'node') last = id;
  const now = `${here}${page}${id}`, kept = stay && now === shown, focus = kept && document.activeElement?.id, n = page === 'node' && nodeOf(id);
  if (!kept && page !== 'map') card = null;
  if (card && (card.type === 'node' ? !nodeOf(card.id) : card.type === 'link' ? !S.links.some(l => l.id === card.id) : false)) card = null;
  const view = page === 'map' ? 'map' : page === 'list' || page === 'fill' || page === 'node' ? 'write' : 'page';
  document.body.className = `${view} on-${page}`;
  $('#which').textContent = S.map?.name || 'Mind map'; document.title = S.map ? `${S.map.name} · Mind map` : 'Mind map';
  $('#names').replaceChildren(...S.nodes.map(o => h('option', {value: o.name})));
  for (const a of document.querySelectorAll('header nav a')) a.setAttribute('aria-current', a.hash === `#${page}` || ((page === 'node' || page === 'fill') && a.hash === '#list') || (phone.matches && view === 'page' && page !== 'maps' && a.hash === '#menu') ? 'page' : 'false');
  const left = todo().length, t = $('#todo'); t.textContent = `${left} to fill in`; t.hidden = !left || !!card;
  $('#empty').hidden = S.nodes.length > 0 || !!card;
  $('#tidy').hidden = !S.nodes.some(o => o.x !== null);
  const colour = sliders().find(s => s.id === S.map?.colour), key = (tint, shape, text) => h('span', {}, mark({tint, shape}), text);
  $('#legend').replaceChildren(...[colour && [key(tintOf(colour, 1), 0, colour.high), key(tintOf(colour, colour.both ? -1 : 0), 0, colour.low), key(null, 0, 'Not rated')], S.kinds.length > 1 && S.kinds.map((k, i) => key('var(--grey)', i % SHAPES.length, k.name))].flat().filter(Boolean));
  rail.hidden = !n || phone.matches;
  swap(side, view === 'write' && !phone.matches ? nodeList() : []);
  swap(panel, PAGES[page](id)); if (!kept) panel.scrollTop = 0;
  swap(rail, rail.hidden ? [] : railPage(n)); if (!kept) rail.scrollTop = 0;
  cardBox.hidden = !card; swap(cardBox, card ? cardBody() : []);
  if (focus) document.getElementById(focus)?.focus({preventScroll: true});
  placeCard(); map.covered = card && phone.matches ? cardBox.offsetHeight : 0; map.coveredX = cardBox.classList.contains('docked') ? cardBox.offsetWidth + 20 : 0;
  map.line = card?.type === 'link' ? card.id : null; map.draw();
  map.select(card ? (card.type === 'node' ? card.id : card.from ?? null) : null);
  placeCard(); shown = now;
}
const map = new MindMap($('canvas'), {
  open: id => openCard({type: 'node', id}), link: id => openCard({type: 'link', id}), empty: () => { if (card) closeCard(); },
  add: (x, y) => { if (!phone.matches) openCard({type: 'new', x, y}).then(() => $('#card-name')?.focus()); },
  join: (from, to, x, y) => openCard({type: 'new', from, to, x, y, menu: !!to, how: S.map.hows[0] || 'own'}).then(() => to || $('#card-name')?.focus()),
  place: (id, x, y) => { const n = nodeOf(id); n.x = x; n.y = y; $('#tidy').hidden = false; call('PATCH', `/api/node/${id}`, {x, y}).catch(e => toast(e.message)); },
  moved: () => placeCard(),
});
$('#bigger').onclick = () => map.zoom(1.35); $('#smaller').onclick = () => map.zoom(1 / 1.35); $('#fit').onclick = () => map.fit();
$('#tidy').onclick = () => save(async () => { await call('POST', `/api/map/${here}/tidy`); map.points = new Map(); map.fitted = false; });
bar.addEventListener('input', () => { if (document.body.classList.contains('write')) { const box = phone.matches ? panel : side; if (!phone.matches || ['list', 'fill'].includes(route().page)) swap(box, nodeList()); } });
$('#bar').addEventListener('submit', async e => {
  e.preventDefault(); const name = bar.value.trim(); if (!name || !S.map) return;
  if (card && !await closeCard()) return;
  let id = nodeNamed(name)?.id;
  if (!id) { const out = await save(() => call('POST', '/api/node', {map: here, name})); if (!out) return; id = out.id; }
  bar.value = ''; bar.blur();
  if (document.body.classList.contains('write') && !phone.matches) { go(`#node-${id}`); return setTimeout(() => $(`#node${id}`)?.focus(), 50); }
  if (route().page !== 'map') { location.hash = '#map'; await new Promise(r => setTimeout(r, 50)); }
  openCard({type: 'node', id});
});
addEventListener('hashchange', async () => { if (card && route().page !== 'map') await closeCard(); render(); if (phone.matches) panel.focus({preventScroll: true}); });
addEventListener('keydown', e => { if (e.key === 'Escape' && card && !$('#sure').open) closeCard(); });
phone.addEventListener('change', () => render());
// The keyboard of a phone covers the bottom of the page. This keeps the page above it, and puts away what isn't needed to type
const seen = window.visualViewport, root = document.documentElement;
function makeRoom() {
  const small = phone.matches && seen.scale < 1.05, keys = small && root.clientHeight - seen.height > 120, on = document.activeElement;
  document.body.style.height = small ? `${seen.height}px` : '';
  root.classList.toggle('keys', keys);
  root.style.setProperty('--seen', `${seen.height}px`);
  root.classList.toggle('thinking', keys && (on.matches('#card>textarea') || (on === document.body && root.classList.contains('thinking'))));  // pressing a button mustn't move it away
  if (keys && cardBox.contains(on)) on.scrollIntoView({block: 'nearest'});
  if (phone.matches) scrollTo(0, 0);
}
seen?.addEventListener('resize', makeRoom);
addEventListener('focusin', () => { if (root.classList.contains('keys')) makeRoom(); });
const unsaved = v => typeof v === 'string' ? v.trim() : ['to', 'why'].some(k => v[k]?.trim());
addEventListener('beforeunload', e => { if (Object.values(drafts).some(unsaved)) e.preventDefault(); });
load().then(() => render(), e => toast(e.message));
