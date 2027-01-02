// Stands in for the server in the preview: made-up maps, kept only until the page is closed.
'use strict';
(() => {
  const T = {map: 'maps', kind: 'kinds', slider: 'sliders', node: 'nodes', link: 'links', thought: 'thoughts', answer: 'answers'}, D = Object.fromEntries(Object.values(T).map(t => [t, []])), starts = window.previewStarts;
  let next = 10, now = Date.now() / 1000 - 1e5, job;
  const put = (t, row) => { row = {id: next++, private: false, changed: now += 9, ...row}; D[T[t]].push(row); return row; };
  const of = (t, map) => D[T[t]].filter(r => r.map === map), get = (t, id) => D[T[t]].find(r => r.id === id), fail = text => { throw new Error(text); };
  const clash = (t, map, name, id) => D[T[t]].some(r => r.map === map && r.id !== id && r.name.toLowerCase() === name.toLowerCase()) && fail(`There is already a ${t} with that name.`);
  function make({start, name}) {
    clash('map', undefined, name);
    const s = starts.find(s => s.id === start), m = put('map', {name, purpose: s.purpose, hows: [...s.hows], questions: [...s.questions]});
    s.kinds.forEach(([name, about]) => put('kind', {map: m.id, name, about}));
    const made = s.sliders.map(([name, low, high, both]) => put('slider', {map: m.id, name, low, high, both: !!both, hidden: false, low_colour: '', high_colour: ''}).id);
    m.colour = made[s.colour] ?? null; m.size = made[s.size] ?? null; return m;
  }
  const named = (map, name) => of('node', map).find(n => n.name.toLowerCase() === name.toLowerCase());
  const end = (e, map) => { if (typeof e === 'number') return e; const g = typeof e === 'string' ? {name: e} : e; return (named(map, g.name) || put('node', {about: '', ratings: {}, x: null, y: null, ...g, kind: g.kind || of('kind', map)[0].id, map})).id; };

  function fill(start, name, nodes, links) {
    const m = make({start, name}), kinds = of('kind', m.id), sliders = of('slider', m.id);
    for (const [name, kind, rates, ...thoughts] of nodes) { const id = end({name, kind: kinds[kind].id, ratings: Object.fromEntries(rates.map((v, i) => [sliders[i].id, v]).filter(([, v]) => v !== null))}, m.id); for (const text of thoughts) put('thought', {node: id, link: null, text}); }
    for (const [a, how, b, why] of links) { const l = put('link', {a: named(m.id, a).id, b: named(m.id, b).id, how}); if (why) put('thought', {node: null, link: l.id, text: why}); }
    return m;
  }
  const me = fill('me', 'About Robin', [
    ['Woodworking', 0, [5, 5, 3], 'The only hobby where I forget to check my phone.', 'I’d rather make one ugly stool than buy a perfect one.'],
    ['I can repair it myself', 1, [4, 5, 4], 'If I can’t open it, I don’t really own it.'], ['Quiet focus', 1, [4, 4, 3]],
    ['Old hand tools', 0, [4, 3, 5], 'They were made by someone who expected them to be handed down.'], ['Steel bicycles', 0, [4, 3, 4]],
    ['Subscriptions for everything', 0, [-5, 3, 2], 'I don’t mind paying. I mind paying forever.'],
    ['Slow science fiction', 0, [5, 4, 4], 'Give me the one where nothing explodes and I think about it for a week.'], ['Big ideas, small stories', 1, [4, 4, 4]],
    ['Superhero films', 0, [-2, 1, 1]], ['Filter coffee', 0, [3, 2, 2]], ['Small daily rituals', 1, [3, 3, 3]],
    ['Walking in the rain', 0, [4, 3, 5], 'Nobody else is out. That’s the whole point.'], ['Smart fridges', 0, [-4, 1, 2]],
    ['Things should last longer than their warranty', 2, [null, 5, 3]], ['Chess', 0, []],
  ], [
    ['Woodworking', 'because of', 'Quiet focus', 'The saw is loud, but my head isn’t.'], ['Woodworking', 'because of', 'I can repair it myself'], ['Old hand tools', 'part of', 'Woodworking'],
    ['Steel bicycles', 'because of', 'I can repair it myself', 'Every part has a bolt I can reach.'], ['Subscriptions for everything', 'opposite of', 'I can repair it myself'], ['Slow science fiction', 'because of', 'Big ideas, small stories'],
    ['Superhero films', 'opposite of', 'Big ideas, small stories', 'Huge story, no idea in it.'], ['Filter coffee', 'because of', 'Small daily rituals'], ['Walking in the rain', 'because of', 'Quiet focus'],
    ['Walking in the rain', 'similar to', 'Small daily rituals'], ['Smart fridges', 'opposite of', 'Things should last longer than their warranty'], ['I can repair it myself', 'leads to', 'Things should last longer than their warranty'], ['Old hand tools', 'because of', 'Things should last longer than their warranty'],
  ]);
  put('answer', {map: me.id, question: 'A friend cancels plans an hour before. What do you text back?', text: 'No worries, honestly a bit relieved. Same time next week?'});
  fill('subject', 'Growing tomatoes', [
    ['Watering', 0, [5, 5], 'Deep and every few days beats a splash every evening.'], ['Blossom end rot', 2, [4, 4], 'Looks like a disease, but it’s about water.'], ['Uneven watering', 2, [4, 5]],
    ['Mulch', 0, [5, 3]], ['Pinch out side shoots', 1, [3, 3], 'Only on the tall kinds. Bush kinds need theirs.'], ['Tall kinds', 0, [4, 3]], ['Bush kinds', 0, [4, 3]],
    ['Eggshells fix it', 2, [2, 2], 'Everyone says so. I have never seen it work.'], ['Plant the stem deep', 1, [5, 4], 'The buried part grows roots.'], ['The neighbour’s notebook', 3, [3, 2]], ['Late blight', 2, []],
  ], [
    ['Uneven watering', 'leads to', 'Blossom end rot'], ['Mulch', 'prevents', 'Uneven watering', 'It stays damp under there even in a hot week.'], ['Watering', 'prevents', 'Blossom end rot'], ['Pinch out side shoots', 'depends on', 'Tall kinds'],
    ['Eggshells fix it', 'contradicts', 'Uneven watering'], ['Plant the stem deep', 'comes from', 'The neighbour’s notebook'], ['Pinch out side shoots', 'comes from', 'The neighbour’s notebook'], ['Bush kinds', 'contradicts', 'Pinch out side shoots'],
  ]);

  function pretend({map, node, turns}) {
    const n = get('node', node), said = turns.at(-1)?.who === 'you' ? turns.at(-1).text : '', out = {state: 'done', nodes: [], links: []}, [how, like] = get('map', map).hows.map(w => w.split(': ')[0]);
    const why = said.match(/\b(?:because|since)\b\s+(?:of\s+)?([^.,;!?\n]{3,60})/i);
    if (why) {
      const name = why[1].trim().replace(/^./, c => c.toUpperCase());
      if (!named(map, name)) { out.nodes.push({name, kind: (of('kind', map)[1] || of('kind', map)[0]).id, quote: why[0]}); if (n && how) out.links.push({from: n.name, how, to: name}); }
    }
    for (const o of of('node', map)) if (n && o !== n && said.toLowerCase().includes(o.name.toLowerCase()) && !D.links.some(l => [l.a, l.b].includes(n.id) && [l.a, l.b].includes(o.id))) out.links.push({from: n.name, how: like || how || 'related to', to: o.name});
    const it = n ? n.name : 'that', used = turns.map(t => t.text);
    out.question = [said ? `When did you last notice that with ${it}?` : `What is the one thing to know about ${it}?`, `Can you give an example of ${it}?`, `What is easily confused with ${it}, and what’s the difference?`, `How would you explain ${it} to someone who knows nothing about it?`, 'When does that stop being true?'].find(q => !used.includes(q)) || 'What else belongs on the map?';
    if (!n && !turns.length) out.question = 'What have you learned or noticed lately that belongs on this map?';
    return out;
  }
  function drop(t, id) {
    D[T[t]] = D[T[t]].filter(r => r.id !== id);
    if (t === 'map') for (const k of ['kind', 'slider', 'node', 'answer']) D[T[k]] = D[T[k]].filter(r => r.map !== id);
    if (t === 'slider') { for (const n of D.nodes) delete n.ratings[id]; for (const m of D.maps) for (const k of ['colour', 'size']) if (m[k] === id) m[k] = null; }
    D.links = D.links.filter(l => get('node', l.a) && get('node', l.b));
    D.thoughts = D.thoughts.filter(t => t.node ? get('node', t.node) : get('link', t.link));
  }
  window.previewCall = async (method, path, data) => {
    const [, , table, id, more] = path.split('/'), number = +id;
    if (table === 'maps') return {maps: D.maps.map(m => ({id: m.id, name: m.name, purpose: m.purpose, nodes: of('node', m.id).length})), starts: starts.map(s => ({...s, sliders: s.sliders.map(k => k[0])})), helper: true};
    if (table === 'map' && method === 'GET') {
      const nodes = of('node', number), links = D.links.filter(l => nodes.some(n => n.id === l.a));
      return structuredClone({map: get('map', number), kinds: of('kind', number), sliders: of('slider', number), nodes, answers: of('answer', number), links, thoughts: D.thoughts.filter(t => t.node ? nodes.some(n => n.id === t.node) : links.some(l => l.id === t.link))});
    }
    if (more === 'tidy') { for (const n of of('node', number)) n.x = n.y = null; return {}; }
    if (table === 'password') fail('The preview has no password.');
    if (table === 'talk' && method === 'POST') { job = pretend(data); return {job: 'x'}; }
    if (table === 'talk') { await new Promise(r => setTimeout(r, 900)); return job; }
    now = Date.now() / 1000;
    if (method === 'DELETE') {
      if (table === 'kind' && D.nodes.some(n => n.kind === number)) fail('Some nodes are still of this kind. Give them another kind first.');
      drop(table, number); return {};
    }
    if (method === 'PATCH') {
      const r = get(table, number);
      if (data.name && T[table] && table !== 'link') clash(table, r.map, data.name, number);
      for (const k of ['hows', 'questions']) if (data[k]) data[k] = data[k].map(x => x.trim()).filter(Boolean);
      const {ratings, ...rest} = data; Object.assign(r, rest); if (!('x' in data)) r.changed = now;
      for (const [k, v] of Object.entries(ratings || {})) if (v === null) delete r.ratings[k]; else r.ratings[k] = v;
      return {};
    }
    if (table === 'map') return {id: make(data).id};
    if (table === 'node') { clash('node', data.map, data.name); return {id: end(data, data.map)}; }
    if (table === 'link') {
      const map = data.map ?? get('node', [data.a, data.b].find(e => typeof e === 'number')).map, a = end(data.a, map), b = end(data.b, map);
      if (a === b) fail('A node can’t be linked to itself.');
      if (D.links.some(l => l.a === a && l.b === b && l.how === data.how)) fail('That link is already there.');
      return put('link', {a, b, how: data.how});
    }
    if (data.name) clash(table, data.map, data.name);
    return put(table, table === 'slider' ? {hidden: false, low_colour: '', high_colour: '', ...data} : table === 'thought' ? {node: null, link: null, ...data} : data);
  };
  document.addEventListener('click', e => { if (e.target.closest('a[download], form[action="/sign-out"] button')) { e.preventDefault(); toast('This works only in the real app.'); } });
  new MutationObserver(() => { map.colours = null; map.draw(); }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
})();
