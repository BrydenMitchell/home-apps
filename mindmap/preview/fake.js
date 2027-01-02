// Stands in for the server in the preview: made-up data, kept only until the page is closed.
'use strict';
(() => {
  const D = {nodes: [], links: [], thoughts: [], answers: [], sliders: [{id: 1, name: 'Importance', low: 'Barely matters', high: 'Part of who I am', hidden: false}, {id: 2, name: 'Uniqueness', low: 'Anyone would say it', high: 'Very much me', hidden: false}, {id: 3, name: 'Nostalgia', low: 'None', high: 'Takes me right back', hidden: false}]}, T = {slider: 'sliders', node: 'nodes', link: 'links', thought: 'thoughts', answer: 'answers'};
  let next = 10, now = Date.now() / 1000 - 1e5, job;
  const put = (t, row) => { row = {id: next++, private: false, changed: now += 9, ...row}; D[T[t]].push(row); return row; };
  const node = (name, likes, importance, uniqueness, kind = 'thing', ...thoughts) => { const n = put('node', {name, likes, kind, about: '', ratings: {...importance && {1: importance}, ...uniqueness && {2: uniqueness}}}); thoughts.forEach(text => put('thought', {node: n.id, link: null, text})); return n.id; };
  const link = (a, how, b, why) => { const l = put('link', {a, b, how}); if (why) put('thought', {node: null, link: l.id, text: why}); };
  const wood = node('Woodworking', 5, 5, 3, 'thing', 'The only hobby where I forget to check my phone.', 'I’d rather make one ugly stool than buy a perfect one.');
  const fix = node('I can repair it myself', 4, 5, 4, 'reason', 'If I can’t open it, I don’t really own it.');
  const quiet = node('Quiet focus', 4, 4, 3, 'reason');
  const old = node('Old hand tools', 4, 3, 5, 'thing', 'They were made by someone who expected them to be handed down.');
  const bikes = node('Steel bicycles', 4, 3, 4);
  const subs = node('Subscriptions for everything', -5, 3, 2, 'thing', 'I don’t mind paying. I mind paying forever.');
  const sci = node('Slow science fiction', 5, 4, 4, 'thing', 'Give me the one where nothing explodes and I think about it for a week.');
  const big = node('Big ideas, small stories', 4, 4, 4, 'reason');
  const hero = node('Superhero films', -2, 1, 1);
  const coffee = node('Filter coffee', 3, 2, 2);
  const ritual = node('Small daily rituals', 3, 3, 3, 'reason');
  const walk = node('Walking in the rain', 4, 3, 5, 'thing', 'Nobody else is out. That’s the whole point.');
  const smart = node('Smart fridges', -4, 1, 2);
  const last = node('Things should last longer than their warranty', null, 5, 3, 'opinion');
  node('Chess', null, null, null);
  link(wood, 'because of', quiet, 'The saw is loud, but my head isn’t.'); link(wood, 'because of', fix); link(old, 'part of', wood);
  link(bikes, 'because of', fix, 'Every part has a bolt I can reach.'); link(subs, 'opposite of', fix); link(sci, 'because of', big);
  link(hero, 'opposite of', big, 'Huge story, no idea in it.'); link(coffee, 'because of', ritual); link(walk, 'because of', quiet);
  link(walk, 'similar to', ritual); link(smart, 'opposite of', last); link(fix, 'leads to', last); link(old, 'because of', last);
  put('answer', {question: 'A friend cancels plans an hour before. What do you text back?', text: 'No worries, honestly a bit relieved. Same time next week?'});

  const fail = text => { throw new Error(text); };
  const named = name => D.nodes.find(n => n.name.toLowerCase() === name.toLowerCase());
  const end = e => { if (typeof e === 'number') return e; const g = typeof e === 'string' ? {name: e} : e; return (named(g.name) || put('node', {name: g.name, kind: g.kind || 'thing', likes: null, ratings: {}, about: ''})).id; };
  function pretend({node, turns}) {
    const n = D.nodes.find(x => x.id === node), said = turns.at(-1)?.who === 'you' ? turns.at(-1).text : '', out = {state: 'done', nodes: [], links: []};
    const why = said.match(/\b(?:because|since)\b\s+(?:of\s+)?([^.,;!?\n]{3,60})/i);
    if (why) {
      const name = why[1].trim().replace(/^./, c => c.toUpperCase());
      if (!named(name)) { out.nodes.push({name, kind: 'reason', quote: why[0]}); if (n) out.links.push({from: n.name, how: 'because of', to: name}); }
    }
    for (const o of D.nodes) if (n && o !== n && said.toLowerCase().includes(o.name.toLowerCase()) && !D.links.some(l => [l.a, l.b].includes(n.id) && [l.a, l.b].includes(o.id))) out.links.push({from: n.name, how: 'reminds me of', to: o.name});
    const it = n ? n.name : 'that', used = turns.map(t => t.text);
    out.question = [said ? `When did ${it} last make you feel that way?` : `What is it about ${it} that gets you?`, `What would have to change for you to stop caring about ${it}?`, 'What’s something similar that leaves you cold, and what’s the difference?', `How would you explain ${it} to someone who has never tried it?`, 'Is that about the thing itself, or about who you are when you do it?'].find(q => !used.includes(q)) || 'What else belongs on the map?';
    if (!n && !turns.length) out.question = 'What have you enjoyed lately, and what made it good?';
    return out;
  }
  window.previewCall = async (method, path, data) => {
    const [, , table, id] = path.split('/'), list = D[T[table]];
    if (table === 'map') return structuredClone({...D, questions: window.previewQuestions, helper: true});
    if (table === 'password') fail('The preview has no password.');
    if (table === 'talk' && method === 'POST') { job = pretend(data); return {job: 'x'}; }
    if (table === 'talk') { await new Promise(r => setTimeout(r, 900)); return job; }
    if (method === 'DELETE') {
      D[T[table]] = list.filter(r => r.id !== +id);
      if (table === 'node') D.links = D.links.filter(l => l.a !== +id && l.b !== +id);
      D.thoughts = D.thoughts.filter(t => t.node ? D.nodes.some(n => n.id === t.node) : D.links.some(l => l.id === t.link));
      return {};
    }
    if (table === 'node' && data.name && named(data.name) && named(data.name).id !== +id) fail('There is already a node with that name.');
    now = Date.now() / 1000;
    if (table === 'slider' && data.name && D.sliders.some(s => s.name.toLowerCase() === data.name.toLowerCase() && s.id !== +id)) fail('There is already a slider with that name.');
    if (method === 'PATCH' && data.ratings) { const r = list.find(r => r.id === +id).ratings; for (const [k, v] of Object.entries(data.ratings)) if (v === null) delete r[k]; else r[k] = v; return {}; }
    if (method === 'PATCH') { Object.assign(list.find(r => r.id === +id), data, {changed: now}); return {}; }
    if (table === 'node') return {id: end(data)};
    if (table === 'link') {
      const a = end(data.a), b = end(data.b);
      if (a === b) fail('A node can’t be linked to itself.');
      if (D.links.some(l => l.a === a && l.b === b && l.how === data.how)) fail('That link is already there.');
      return put('link', {a, b, how: data.how});
    }
    return put(table, table === 'slider' ? {hidden: false, ...data} : table === 'thought' ? {node: null, link: null, ...data} : data);
  };
  document.addEventListener('click', e => { if (e.target.closest('a[download], form[action="/sign-out"] button')) { e.preventDefault(); toast('This works only in the real app.'); } });
  new MutationObserver(() => { map.colours = null; map.draw(); }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
})();
