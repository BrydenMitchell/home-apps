'use strict';
const $ = s => document.querySelector(s);
const panel = $('#panel'), phone = matchMedia('(max-width: 899px)');
const LIKES = ['Hate it', 'Really dislike it', 'Dislike it', 'Not for me', 'Slightly off', 'Neutral', 'It’s fine', 'Like it a bit', 'Like it', 'Really like it', 'Love it'];
const KINDS = {thing: 'Thing', reason: 'Reason', opinion: 'Opinion'};
const HOWS = ['because of', 'similar to', 'reminds me of', 'part of', 'leads to', 'opposite of'];
let S = {nodes: [], links: [], thoughts: [], answers: [], sliders: [], questions: [], helper: false};
const drafts = {}, opened = new Set(), talks = {};
let sort = 'recent', picking = null, asked = null;

// ---- small tools ----
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list' && k !== 'form') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
}
const btn = (text, onclick, cls = '', more = {}) => h('button', {type: 'button', className: cls, onclick, ...more}, text);
const nodeOf = id => S.nodes.find(n => n.id === id);
const nodeNamed = name => S.nodes.find(n => n.name.toLowerCase() === name.trim().replace(/\s+/g, ' ').toLowerCase());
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
// Importance sets the size on the map. Without that slider, every node is the same size
const size = n => { n.size = S.sliders.some(s => s.id === 1 && !s.hidden) ? n.ratings[1] ?? null : null; };
async function load() { S = await call('GET', '/api/map'); S.nodes.forEach(size); map.set(S.nodes, S.links); $('#empty').hidden = S.nodes.length > 0; }
// Runs something that saves, then shows the result. Says so if it fails, and keeps what was typed
async function save(work, focus) {
  try { const out = await work(); await load(); render(true); if (focus) { const f = panel.querySelector(focus); if (f) f.focus(); } return out ?? true; }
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
  if (!await sure(question)) return;
  if (!await save(() => call('DELETE', `/api/${table}/${id}`))) return;
  if (table === 'node') for (const k of ['node', 'new', 'talk']) delete drafts[k + id];
  if (then) go(then);
}
function privacy(table, row, what) {
  return h('label', {className: 'switch'}, h('input', {type: 'checkbox', checked: row.private, onchange: e => save(() => call('PATCH', `/api/${table}/${row.id}`, {private: e.target.checked}))}),
    `Keep ${what} private from Petal’s chats`);
}
const mark = n => h('i', {className: `${n.kind} ${n.likes === null ? 'unrated' : n.likes > 0 ? 'like' : n.likes < 0 ? 'dislike' : 'neutral'}`});

// ---- list ----
const thoughtsOf = id => S.thoughts.filter(t => t.node === id);
const linksOf = id => S.links.filter(l => l.a === id || l.b === id);
function gaps(n) {
  return (n.likes === null && n.kind === 'thing') + sliders().some(s => !(s.id in n.ratings)) + 2 * !thoughtsOf(n.id).length + 2 * !linksOf(n.id).length;
}
function summary(n) {
  const t = thoughtsOf(n.id).length, l = linksOf(n.id).length;
  return [n.kind !== 'thing' && KINDS[n.kind], n.likes === null ? n.kind === 'thing' && 'Not rated' : LIKES[n.likes + 5], t ? count(t, 'thought') : 'no thoughts yet', l ? count(l, 'link') : 'no links yet'].filter(Boolean).join(' · ');
}
function listPage() {
  const list = h('ul', {className: 'nodes'}), input = h('input', {id: 'find', maxLength: 80, autocomplete: 'off', enterKeyHint: 'go', placeholder: 'Such as woodworking', value: drafts.find || ''});
  const add = h('button', {}, 'Add');
  const fill = () => {
    drafts.find = input.value;
    const text = input.value.trim().toLowerCase(), last = n => Math.max(n.changed, ...thoughtsOf(n.id).map(t => t.changed), ...linksOf(n.id).map(l => l.changed));
    const by = {recent: n => -last(n), important: n => -(n.size || 0) * 10 - Math.abs(n.likes || 0), gaps: n => -gaps(n) * 10 - (n.size || 0), name: null}[sort];
    const rows = S.nodes.filter(n => n.name.toLowerCase().includes(text)).map(n => [by ? by(n) : 0, n]).sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name));
    list.replaceChildren(...rows.map(([, n]) => h('li', {}, h('a', {href: `#node-${n.id}`}, mark(n), h('span', {}, h('b', {}, n.name), h('span', {className: 'soft small'}, summary(n)))))));
    if (!rows.length) list.append(h('li', {className: 'soft'}, text ? 'Not on your map yet. Press Add to put it there.' : 'Nothing here yet. Add the first thing above.'));
    add.textContent = nodeNamed(input.value) ? 'Open' : 'Add';
  };
  input.addEventListener('input', fill);
  const sorter = h('select', {'aria-label': 'Order', onchange: e => { sort = e.target.value; fill(); }},
    ...[['recent', 'Latest first'], ['gaps', 'Needs filling in'], ['important', 'Most important'], ['name', 'A to Z']].map(([v, t]) => h('option', {value: v, selected: v === sort}, t)));
  fill();
  return [h('form', {onsubmit: async e => {
    e.preventDefault(); const name = input.value.trim(); if (!name) return;
    const there = nodeNamed(name); drafts.find = '';
    if (there) return go(`#node-${there.id}`);
    const out = await save(() => call('POST', '/api/node', {name}));
    if (out) go(`#node-${out.id}`); else drafts.find = name;
  }}, h('label', {htmlFor: 'find'}, 'Add something, or find it'), h('div', {className: 'row'}, input, add)),
  h('div', {className: 'tools'}, h('span', {className: 'soft'}, count(S.nodes.length, 'node')), sorter), list];
}

// ---- one node ----
// "How much I like it" is always there. The others are Bryden's own: five steps, named by their two ends
const LIKE = {id: 'likes', name: 'How much I like it', from: -5, start: 0, ends: ['Hate', 'Love'], word: v => LIKES[v + 5], get: n => n.likes, set: (n, v) => { n.likes = v; }, send: v => ({likes: v})};
const own = s => ({id: `slider${s.id}`, name: s.name, from: 1, start: 3, ends: [s.low, s.high], word: v => [s.low, `More “${s.low}”`, 'In between', `More “${s.high}”`, s.high][v - 1],
  get: n => n.ratings[s.id] ?? null, set: (n, v) => { if (v === null) delete n.ratings[s.id]; else n.ratings[s.id] = v; size(n); }, send: v => ({ratings: {[s.id]: v}})});
const sliders = () => S.sliders.filter(s => !s.hidden);
function rating(n, r) {
  const value = r.get(n), out = h('output', {}), box = h('div', {className: 'rate'});
  const clear = btn('Clear', () => put(null), 'quiet', {'aria-label': `Clear ${r.name}`});
  const slide = h('input', {type: 'range', min: r.from, max: 5, step: 1, id: r.id});
  slide.value = value ?? r.start;
  const show = v => { box.classList.toggle('unset', v === null); out.textContent = v === null ? 'Not set' : r.word(v); clear.hidden = v === null; slide.setAttribute('aria-valuetext', out.textContent); };
  const put = async v => {
    const before = r.get(n);
    if (v === before) return show(v);
    r.set(n, v); if (v === null) slide.value = r.start;
    show(v); map.set(S.nodes, S.links);
    try { await call('PATCH', `/api/node/${n.id}`, r.send(v)); } catch (e) { r.set(n, before); slide.value = before ?? r.start; show(before); map.set(S.nodes, S.links); toast(e.message); }
  };
  slide.addEventListener('input', () => show(+slide.value));
  slide.addEventListener('change', () => put(+slide.value));
  slide.addEventListener('click', () => put(+slide.value));  // the middle can be chosen without moving the slider
  slide.addEventListener('keydown', e => { if (e.key === 'Enter') put(+slide.value); });
  show(value);
  box.append(h('div', {}, h('label', {htmlFor: r.id}, r.name), h('span', {}, out, clear)), slide, h('div', {}, h('small', {}, r.ends[0]), h('small', {}, r.ends[1])));
  return box;
}
function thoughtList(place, id, label, hint) {
  const key = `${place}${id}`, rows = S.thoughts.filter(t => t[place] === id);
  return [h('ul', {className: 'thoughts'}, rows.map(t => {
    const edit = `edit${t.id}`;
    if (edit in drafts) return h('li', {}, h('form', {onsubmit: async e => { e.preventDefault(); const text = drafts[edit]; if (await save(async () => { await call('PATCH', `/api/thought/${t.id}`, {text}); delete drafts[edit]; })) toast('Saved.'); }},
      area(edit, {'aria-label': 'Change this thought', required: true}), h('button', {}, 'Save'), btn('Cancel', () => { delete drafts[edit]; render(true); }, 'quiet')));
    return h('li', {}, h('p', {}, t.text), h('div', {className: 'row'},
      btn('Edit', () => { drafts[edit] = t.text; render(true); panel.querySelector('.thoughts textarea')?.focus(); }, 'quiet'),
      btn(t.private ? 'Private ✓' : 'Make private', () => save(() => call('PATCH', `/api/thought/${t.id}`, {private: !t.private})), 'quiet', {'aria-pressed': t.private ? 'true' : 'false', title: 'Private thoughts are never used in Petal’s chats'}),
      btn('Delete', () => remove('thought', t.id, 'Delete this thought?'), 'quiet')));
  })),
  h('form', {onsubmit: e => { e.preventDefault(); const text = drafts[key]; if (text?.trim()) save(async () => { await call('POST', '/api/thought', {[place]: id, text}); delete drafts[key]; }, `#${key}`); }},
    h('label', {htmlFor: key}, label), area(key, {id: key, placeholder: hint}), h('div', {className: 'row'}, h('button', {}, 'Add thought')))];
}
function linkForm(n) {
  const key = `new${n.id}`, d = drafts[key] = drafts[key] || {how: HOWS[0], own: '', to: '', why: '', turned: false};
  const own = h('input', {value: d.own, maxLength: 40, placeholder: 'In your own words', 'aria-label': 'How they relate, in your own words', hidden: d.how !== 'own', oninput: e => d.own = e.target.value});
  const how = h('select', {'aria-label': 'How they relate', onchange: e => { d.how = e.target.value; own.hidden = d.how !== 'own'; if (!own.hidden) own.focus(); }},
    ...HOWS.map(x => h('option', {value: x, selected: d.how === x}, x)), h('option', {value: 'own', selected: d.how === 'own'}, 'your own words…'));
  const to = h('input', {id: 'to', value: d.to, maxLength: 80, list: 'names', autocomplete: 'off', placeholder: 'Another node, or a new one', 'aria-label': 'The other node', oninput: e => d.to = e.target.value});
  const why = h('textarea', {value: d.why, maxLength: 4000, placeholder: 'Why are they connected? (optional)', 'aria-label': 'Why are they connected?', oninput: e => d.why = e.target.value});
  const me = h('b', {}, n.name), parts = [me, h('div', {className: 'row'}, how, own), h('div', {className: 'row'}, to, !phone.matches && btn('Pick on map', () => { picking = picking ? null : name => { d.to = name; render(true); panel.querySelector('#to')?.focus(); }; toast(picking ? 'Click a node on the map.' : 'Stopped picking.'); }, 'quiet'))];
  if (d.turned) parts.reverse();
  return h('form', {className: 'box', onsubmit: e => {
    e.preventDefault();
    const words = d.how === 'own' ? d.own.trim() : d.how, name = d.to.trim();
    if (!name || !words) return toast(name ? 'Write how they relate.' : 'Choose the other node.');
    const other = nodeNamed(name)?.id ?? {name, kind: words === 'because of' && !d.turned ? 'reason' : 'thing'};
    save(async () => {
      const out = await call('POST', '/api/link', {a: d.turned ? other : n.id, b: d.turned ? n.id : other, how: words});
      const text = d.why; delete drafts[key];
      if (text.trim()) await call('POST', '/api/thought', {link: out.id, text});
    }, '#to');
  }}, h('datalist', {id: 'names'}, S.nodes.filter(o => o.id !== n.id).map(o => h('option', {value: o.name}))), ...parts, why,
  h('div', {className: 'row'}, h('button', {}, 'Add link'), btn('Swap the two', () => { d.turned = !d.turned; render(true); }, 'quiet')));
}
function linkRow(l, here) {
  const side = id => id === here ? h('b', {}, nodeOf(id).name) : h('a', {href: `#node-${id}`}, nodeOf(id).name), open = opened.has(l.id), notes = S.thoughts.filter(t => t.link === l.id);
  return h('li', {}, h('div', {className: 'says'}, h('p', {}, side(l.a), ` ${l.how} `, side(l.b), l.private && h('span', {className: 'tag'}, ' · private')),
    btn(open ? 'Close' : notes.length ? 'Open' : 'Say why', () => { open ? opened.delete(l.id) : opened.add(l.id); render(true); if (!open) panel.querySelector(`#link${l.id}`)?.focus(); }, 'quiet', {'aria-expanded': String(open)})),
  !open && notes.map(t => h('p', {className: 'preview'}, t.text)),
  open && h('div', {className: 'inside'}, thoughtList('link', l.id, 'Thought on this link', 'Why these two go together'), privacy('link', l, 'this link'), btn('Delete link', () => remove('link', l.id, 'Delete this link and its thoughts? Both nodes stay.'), 'quiet')));
}
function nodePage(id) {
  const n = nodeOf(id);
  if (!n) return [h('p', {}, 'That node isn’t there any more.'), h('a', {href: '#list'}, 'Back to the list')];
  const text = (field, el) => { el.addEventListener('change', async () => {
    const value = el.value.trim(); if (value === n[field]) return;
    try { await call('PATCH', `/api/node/${n.id}`, {[field]: value}); n[field] = value; map.set(S.nodes, S.links); toast('Saved.'); }
    catch (e) { toast(e.message); if (field === 'name') el.value = n.name; }
  }); return el; };
  const links = linksOf(id), t = thoughtsOf(id).length;
  return [
    text('name', h('input', {className: 'name', value: n.name, maxLength: 80, 'aria-label': 'Name', autocomplete: 'off', onkeydown: e => { if (e.key === 'Enter') e.target.blur(); }})),
    h('div', {className: 'kinds', role: 'radiogroup', 'aria-label': 'Kind'}, Object.entries(KINDS).map(([k, w]) => h('label', {}, h('input', {type: 'radio', name: 'kind', checked: n.kind === k, onchange: () => save(() => call('PATCH', `/api/node/${id}`, {kind: k}), `.kinds :checked`)}), h('span', {}, w)))),
    n.kind === 'reason' && h('p', {className: 'soft small'}, 'A reason can explain many things you like, so link each of them to it.'),
    h('a', {href: `#talk-${id}`}, 'Talk it through with the helper'),
    rating(n, LIKE), sliders().map(s => rating(n, own(s))), h('a', {href: '#sliders', className: 'small'}, 'Add or remove sliders'),
    h('h3', {}, 'Thoughts'), thoughtList('node', id, t ? 'Another thought' : 'What do you think about it?', 'In your own words, as you’d say it'),
    h('h3', {}, 'Links'), h('ul', {className: 'links'}, links.map(l => linkRow(l, id))), linkForm(n),
    h('h3', {}, 'What it is'), text('about', h('textarea', {value: n.about, maxLength: 2000, 'aria-label': 'What it is', placeholder: 'Only if the name doesn’t say it all'})),
    h('div', {className: 'end'}, privacy('node', n, 'this node'), btn('Delete node', () => remove('node', id, `Delete “${n.name}”, with ${count(t, 'thought')} and ${count(links.length, 'link')}?`, '#list'), 'danger')),
  ];
}

// ---- talk with the helper ----
const standard = n => n ? [`What do you like or dislike about ${n.name}?`, `When did ${n.name} start to matter to you?`, `What would make you go off ${n.name}?`, `Who would you recommend ${n.name} to, and who not?`, `What’s the closest thing to ${n.name}, and which is better?`]
  : ['What have you enjoyed lately, and why?', 'What annoyed you this week?', 'What could you talk about for an hour?', 'What do you own that you’d replace the same day?', 'What do others like that leaves you cold?'];
async function ask(t, id) {
  t.waiting = true; t.since = Date.now(); render(true);
  let out;
  try {
    const {job} = await call('POST', '/api/talk', {node: id, turns: t.turns});
    for (;;) { out = await call('GET', `/api/talk/${job}`); if (out.state !== 'working') break; await new Promise(r => setTimeout(r, 1000)); }
    if (out.state === 'failed') throw new Error(out.error);
    t.problem = '';
  } catch (e) {
    const used = t.turns.map(x => x.text), all = standard(nodeOf(id));
    out = {question: all.find(q => !used.includes(q)) || all[0], nodes: [], links: []};
    t.problem = `${e.message} Here’s a standard question instead, and your thoughts are still saved.`;
  }
  t.turns.push({who: 'helper', text: out.question});
  const has = (list, same) => list.some(same);
  for (const n of out.nodes) if (!nodeNamed(n.name) && !has(t.nodes, o => o.name.toLowerCase() === n.name.toLowerCase())) t.nodes.push(n);
  for (const l of out.links) if (!has(t.links, o => o.from === l.from && o.to === l.to)) t.links.push(l);
  t.waiting = false;
  if (route().page === 'talk') { render(true); panel.scrollTop = panel.scrollHeight; }
}
function suggestions(t) {
  if (!t.nodes.length && !t.links.length) return null;
  const end = name => nodeNamed(name)?.id ?? {name, kind: t.nodes.find(n => n.name.toLowerCase() === name.toLowerCase())?.kind || 'thing'};
  const keepNode = async n => {
    const there = nodeNamed(n.name), id = there ? there.id : (await call('POST', '/api/node', {name: n.name, kind: n.kind})).id;
    if (n.quote) await call('POST', '/api/thought', {node: id, text: n.quote});
    t.nodes = t.nodes.filter(o => o !== n);
  };
  const keepLink = async l => {
    for (const name of [l.from, l.to]) { const n = t.nodes.find(n => n.name.toLowerCase() === name.toLowerCase()); if (n) { await keepNode(n); await load(); } }
    await call('POST', '/api/link', {a: end(l.from), b: end(l.to), how: l.how}); t.links = t.links.filter(o => o !== l);
  };
  const choice = (yes, no, what) => h('div', {className: 'row'}, btn('Keep', yes, 'quiet', {'aria-label': `Keep ${what}`}), btn('Skip', no, 'quiet', {'aria-label': `Skip ${what}`}));
  return h('div', {className: 'suggest'}, h('h3', {}, 'Add to your map?'), h('ul', {},
    t.nodes.map(n => h('li', {}, h('p', {}, h('b', {}, n.name), ` · ${KINDS[n.kind].toLowerCase()}`, n.quote && h('q', {}, n.quote)),
      choice(() => save(() => keepNode(n)), () => { t.nodes = t.nodes.filter(o => o !== n); t.links = t.links.filter(l => ![l.from, l.to].some(x => x.toLowerCase() === n.name.toLowerCase())); render(true); }, n.name))),
    t.links.map(l => h('li', {}, h('p', {}, h('b', {}, l.from), ` ${l.how} `, h('b', {}, l.to)),
      choice(() => save(() => keepLink(l)), () => { t.links = t.links.filter(o => o !== l); render(true); }, `${l.from} ${l.how} ${l.to}`)))),
  t.nodes.length + t.links.length > 1 && btn('Keep all', () => save(async () => { for (const n of [...t.nodes]) await keepNode(n); await load(); for (const l of [...t.links]) await keepLink(l); }), 'second'));
}
function talkPage(id) {
  const n = nodeOf(id), key = `talk${id || ''}`;
  if (id && !n) return nodePage(id);
  const t = talks[key] = talks[key] || {turns: [], nodes: [], links: [], keep: true};
  if (!t.turns.length && !t.waiting) setTimeout(() => ask(t, id));
  const last = t.turns.length - 1, late = t.waiting && Date.now() - t.since > 12000;
  if (t.waiting && !late) setTimeout(() => t.waiting && route().page === 'talk' && render(true), 12500);
  return [h('h2', {}, n ? ['Talking about ', h('a', {href: `#node-${id}`}, n.name)] : 'Talk about anything'),
    h('div', {className: 'talk', 'aria-live': 'polite'}, t.turns.slice(-7).map((x, i, all) => h('p', {className: x.who === 'you' ? 'says-you' : `says-helper${i < all.length - 1 ? ' old' : ''}`}, x.text)),
      t.waiting && h('p', {className: 'wait'}, late ? 'Still thinking. A model that isn’t loaded yet takes a minute or two' : 'Thinking')),
    t.problem && !t.waiting && h('p', {className: 'problem small'}, t.problem),
    suggestions(t),
    h('form', {onsubmit: async e => {
      e.preventDefault(); const text = (drafts[key] || '').trim(); if (!text || t.waiting) return;
      if (n && t.keep && !await save(() => call('POST', '/api/thought', {node: id, text}))) return;
      delete drafts[key]; t.turns.push({who: 'you', text}); ask(t, id);
    }}, h('label', {htmlFor: 'say'}, 'Your answer'), area(key, {id: 'say', placeholder: n ? 'Ramble as much as you like' : 'Tell me about anything you like or can’t stand'}),
    n ? h('label', {className: 'switch'}, h('input', {type: 'checkbox', checked: t.keep, onchange: e => t.keep = e.target.checked}), `Save my answers as thoughts on ${n.name}`)
      : h('p', {className: 'soft small'}, 'This talk isn’t saved. Only the suggestions you keep are, with your own words on them.'),
    h('div', {className: 'row'}, h('button', {disabled: t.waiting}, 'Send'), btn('Ask me something else', () => ask(t, id), 'quiet', {disabled: t.waiting || last < 0}))),
    !n && S.nodes.length > 0 && [h('h3', {}, 'Or pick up where there’s little written'), h('ul', {className: 'nodes'}, S.nodes.filter(gaps).sort((a, b) => gaps(b) - gaps(a) || (b.size || 0) - (a.size || 0)).slice(0, 5).map(g => h('li', {}, h('a', {href: `#talk-${g.id}`}, mark(g), h('span', {}, h('b', {}, g.name), h('span', {className: 'soft small'}, summary(g)))))))],
  ];
}

// ---- example answers ----
function nextQuestion() {
  const done = new Set([...S.answers.map(a => a.question), asked]), left = S.questions.filter(q => !done.has(q));
  return left.length ? left[Math.floor(Math.random() * left.length)] : '';
}
function answersPage() {
  if (asked === null) asked = nextQuestion();
  const own = drafts.own !== undefined || !asked;
  const question = own ? h('input', {id: 'question', maxLength: 500, value: drafts.own || '', placeholder: 'A question people ask you', oninput: e => drafts.own = e.target.value}) : null;
  return [h('h2', {}, 'Answer as you’d really say it'), h('p', {className: 'soft'}, 'These answers teach the chatbot your opinions and how you write. A few lines each is plenty.'),
    h('form', {onsubmit: async e => {
      e.preventDefault(); const q = own ? (drafts.own || '').trim() : asked, text = drafts.answer;
      if (!q || !text?.trim()) return toast(q ? 'Write your answer first.' : 'Write the question first.');
      if (await save(async () => { await call('POST', '/api/answer', {question: q, text}); delete drafts.answer; delete drafts.own; asked = null; }, '#answer')) toast('Saved.');
    }}, own ? [h('label', {htmlFor: 'question'}, 'Your question'), question] : h('p', {className: 'says-helper', id: 'asked'}, asked),
    h('div', {className: 'row'}), area('answer', {id: 'answer', maxLength: 8000, 'aria-label': 'Your answer', placeholder: 'Your answer'}),
    h('div', {className: 'row'}, h('button', {}, 'Save answer'), btn('Another question', () => { delete drafts.own; asked = nextQuestion(); render(true); }, 'quiet'), !own && btn('Write my own', () => { drafts.own = ''; render(true); panel.querySelector('#question').focus(); }, 'quiet'))),
    S.answers.length > 0 && h('h3', {}, count(S.answers.length, 'answer') + ' so far'),
    h('ul', {className: 'thoughts'}, [...S.answers].reverse().map(a => {
      const edit = `answer${a.id}`;
      if (edit in drafts) return h('li', {}, h('form', {onsubmit: e => { e.preventDefault(); save(async () => { await call('PATCH', `/api/answer/${a.id}`, {text: drafts[edit]}); delete drafts[edit]; }); }}, h('b', {}, a.question), area(edit, {maxLength: 8000, required: true, 'aria-label': 'Change this answer'}), h('button', {}, 'Save'), btn('Cancel', () => { delete drafts[edit]; render(true); }, 'quiet')));
      return h('li', {}, h('b', {}, a.question), h('p', {}, a.text), h('div', {className: 'row'}, btn('Edit', () => { drafts[edit] = a.text; render(true); }, 'quiet'),
        btn(a.private ? 'Private ✓' : 'Make private', () => save(() => call('PATCH', `/api/answer/${a.id}`, {private: !a.private})), 'quiet', {'aria-pressed': a.private ? 'true' : 'false', title: 'Private answers are never used in Petal’s chats'}), btn('Delete', () => remove('answer', a.id, 'Delete this answer?'), 'quiet')));
    }))];
}

// ---- sliders ----
function slidersPage() {
  const d = drafts.slider = drafts.slider || {name: '', low: '', high: ''}, gone = S.sliders.filter(s => s.hidden);
  const field = (key, props) => h('input', {value: d[key], required: true, autocomplete: 'off', oninput: e => d[key] = e.target.value, ...props});
  const row = s => {
    const key = `slider${s.id}`, e = drafts[key];
    if (e) {
      const f = (k, label, longest) => h('input', {value: e[k], required: true, maxLength: longest, 'aria-label': label, oninput: x => e[k] = x.target.value});
      return h('li', {}, h('form', {onsubmit: x => { x.preventDefault(); save(async () => { await call('PATCH', `/api/slider/${s.id}`, e); delete drafts[key]; }); }}, f('name', 'Name', 40), h('div', {className: 'row'}, f('low', 'Low end', 30), f('high', 'High end', 30)),
        h('div', {className: 'row'}, h('button', {}, 'Save'), btn('Cancel', () => { delete drafts[key]; render(true); }, 'quiet'))));
    }
    const used = S.nodes.filter(n => s.id in n.ratings).length;
    return h('li', {className: 'line'}, h('p', {}, h('b', {}, s.name), h('span', {className: 'soft small'}, `${s.low} to ${s.high}${used ? ` · ${count(used, 'rating')}` : ''}`)), h('div', {className: 'row'}, s.hidden
      ? [btn('Bring back', () => save(() => call('PATCH', `/api/slider/${s.id}`, {hidden: false})), 'quiet', {'aria-label': `Bring back ${s.name}`}), btn('Delete', () => remove('slider', s.id, `Delete “${s.name}” for good, with its ${count(used, 'rating')}?`), 'quiet', {'aria-label': `Delete ${s.name} for good`})]
      : [btn('Edit', () => { drafts[key] = {name: s.name, low: s.low, high: s.high}; render(true); }, 'quiet', {'aria-label': `Edit ${s.name}`}), btn('Remove', () => save(() => call('PATCH', `/api/slider/${s.id}`, {hidden: true})), 'quiet', {'aria-label': `Remove ${s.name}`})]));
  };
  return [h('h2', {}, 'Your sliders'), h('p', {className: 'soft'}, 'Every node gets these. Removing one keeps its ratings, so you can bring it back.'),
    h('ul', {className: 'sliders'}, h('li', {className: 'line'}, h('p', {}, h('b', {}, LIKE.name), h('span', {className: 'soft small'}, 'Hate to Love · always there, because it colours the map'))), sliders().map(row)),
    h('form', {className: 'box', onsubmit: e => { e.preventDefault(); save(async () => { await call('POST', '/api/slider', d); delete drafts.slider; }, '#slider-name'); }},
      h('label', {htmlFor: 'slider-name'}, 'New slider'), field('name', {id: 'slider-name', maxLength: 40, placeholder: 'Such as Nostalgia'}),
      h('div', {className: 'row'}, field('low', {id: 'slider-low', maxLength: 30, placeholder: 'Low end', 'aria-label': 'Word for the low end'}), field('high', {id: 'slider-high', maxLength: 30, placeholder: 'High end', 'aria-label': 'Word for the high end'})), h('div', {className: 'row'}, h('button', {}, 'Add slider'))),
    gone.length > 0 && [h('h3', {}, 'Removed'), h('ul', {className: 'sliders'}, gone.map(row))]];
}

// ---- settings ----
function settingsPage() {
  const f = (id, label, mode) => [h('label', {htmlFor: id}, label), h('input', {id, type: 'password', required: true, autocomplete: mode, minLength: mode === 'new-password' ? 10 : undefined})];
  return [h('h2', {}, 'Settings'),
    h('p', {}, `${count(S.nodes.length, 'node')}, ${count(S.links.length, 'link')}, ${count(S.thoughts.length, 'thought')} and ${count(S.answers.length, 'example answer')}.`),
    h('h3', {}, 'Sliders'), h('p', {}, h('a', {href: '#sliders'}, 'Add or remove your own sliders')),
    h('h3', {}, 'AI helper'), h('p', {}, S.helper ? 'It uses your own models at home: the gaming PC’s fast writer if it’s in AI mode, otherwise Quick on the server.' : 'No AI is connected, so Talk asks standard questions.'),
    h('h3', {}, 'Your own copy'), h('p', {}, h('a', {href: '/api/export', download: ''}, 'Download everything'), ' as one readable file. It isn’t protected by the password.'),
    h('h3', {}, 'Change password'), h('form', {onsubmit: async e => {
      e.preventDefault(); const v = id => e.target.querySelector(`#${id}`).value;
      try { await call('POST', '/api/password', {old: v('old'), new: v('new')}); e.target.reset(); toast('Changed. Your other devices are signed out.'); } catch (x) { toast(x.message); }
    }}, f('old', 'Current password', 'current-password'), h('div', {className: 'row'}), f('new', 'New password, at least 10 characters', 'new-password'), h('div', {className: 'row'}, h('button', {}, 'Change password'))),
    h('form', {className: 'end', method: 'post', action: '/sign-out'}, h('button', {className: 'second'}, 'Sign out'))];
}

// ---- pages ----
function route() {
  const [page = '', id] = location.hash.slice(1).split('-');
  return {page: ['map', 'list', 'node', 'talk', 'answers', 'sliders', 'options'].includes(page) ? page : phone.matches ? 'map' : 'list', id: id ? +id : null};
}
let shown = '';
function render(stay) {
  const {page, id} = route(), now = `${page}${id}`, top = panel.scrollTop, same = stay && now === shown;
  document.body.classList.toggle('map', page === 'map');
  for (const a of document.querySelectorAll('nav a')) a.toggleAttribute('aria-current', a.hash === `#${page}` || (page === 'node' && a.hash === '#list') || (page === 'sliders' && a.hash === '#options'));
  const body = {map: listPage, list: listPage, node: () => nodePage(id), talk: () => talkPage(id), answers: answersPage, sliders: slidersPage, options: settingsPage}[page]();
  const focus = same && document.activeElement?.id;
  panel.replaceChildren(...body.flat(3).filter(Boolean));
  panel.scrollTop = same ? top : 0;
  if (focus) panel.querySelector(`#${CSS.escape(focus)}`)?.focus({preventScroll: true});
  map.select((page === 'node' || page === 'talk') ? id : null);
  shown = now;
}
const map = new MindMap($('canvas'), id => {
  if (picking) { const use = picking; picking = null; return use(nodeOf(id).name); }
  go(`#node-${id}`);
});
$('#bigger').onclick = () => map.zoom(1.35); $('#smaller').onclick = () => map.zoom(1 / 1.35); $('#fit').onclick = () => map.fit();
addEventListener('hashchange', () => { picking = null; render(); if (!phone.matches) return; panel.focus({preventScroll: true}); });
phone.addEventListener('change', () => render());
addEventListener('beforeunload', e => { if (Object.entries(drafts).some(([k, v]) => k !== 'find' && (typeof v === 'string' ? v : (v.to || '') + (v.why || '') + (v.own || '') + (k === 'slider' ? v.name : '')).trim())) e.preventDefault(); });
load().then(() => render(), e => toast(e.message));
