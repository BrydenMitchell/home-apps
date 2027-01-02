// Draws the map on a canvas: a small physics model spreads the nodes, and links pull them together.
'use strict';
// One shape for each kind, in order, drawn around 0,0 with a radius of 1. The lists use them too
const SHAPES = ['M1 0A1 1 0 1 1-1 0A1 1 0 1 1 1 0Z', 'M-.7-.9H.7Q.9-.9.9-.7V.7Q.9.9.7.9H-.7Q-.9.9-.9.7V-.7Q-.9-.9-.7-.9Z', 'M0-1.18L1.18 0 0 1.18-1.18 0Z', 'M0-1.15L1.1.85H-1.1Z', 'M1.05 0L.53.92H-.53L-1.05 0-.53-.92H.53Z', 'M0 1.15L1.1-.85H-1.1Z'];
// A name on one line, or on two if it is long
function lines(name) {
  if (name.length <= 18) return [name];
  let cut = -1;
  for (let i = 0; i < name.length; i++) if (name[i] === ' ' && (cut < 0 || Math.abs(i - name.length / 2) < Math.abs(cut - name.length / 2))) cut = i;
  const short = t => t.length > 30 ? t.slice(0, 29).trimEnd() + '…' : t;
  return cut < 0 ? [short(name)] : [short(name.slice(0, cut)), short(name.slice(cut + 1))];
}
class MindMap {
  // on holds what to do: open(id), link(id), empty(), add(x, y), join(from, to or null, x, y), place(id, x, y), moved()
  constructor(canvas, on) {
    this.canvas = canvas; this.on = on; this.shapes = SHAPES.map(s => new Path2D(s)); this.c = canvas.getContext('2d');
    this.points = new Map(); this.links = []; this.selected = null;
    this.view = {x: 0, y: 0, k: 1}; this.heat = 0; this.fitted = false;
    this.fingers = new Map();
    new ResizeObserver(() => this.resize()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { this.colours = null; this.draw(); });
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, e => this.up(e));
    canvas.addEventListener('pointerleave', () => { if (this.hover && !this.fingers.size) { this.hover = null; this.draw(); } });
    // Without this, a phone also sends a click to whatever has opened under the finger, such as a slider
    canvas.addEventListener('touchstart', e => e.preventDefault(), {passive: false});  // or an iPhone selects text when a finger is held down
    canvas.addEventListener('touchend', e => { if (e.cancelable) e.preventDefault(); }, {passive: false});
    canvas.addEventListener('dblclick', e => { if (!this.at(e) && !this.lineAt(e)) this.on.add(...this.inside(e)); });
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0015)), e.offsetX, e.offsetY); }, {passive: false});
  }

  set(nodes, links) {
    const old = this.points, fresh = new Map();
    let added = old.size !== nodes.length || links.length !== this.links.length;
    for (const n of nodes) {
      let p = old.get(n.id);
      if (!p) {
        // A new node starts beside one it is linked to. The start depends only on its number, so the map looks the same each time
        const l = links.find(l => (l.a === n.id && old.has(l.b)) || (l.b === n.id && old.has(l.a)));
        const near = l && old.get(l.a === n.id ? l.b : l.a), turn = n.id * 2.4, v = this.view, seen = old.size && this.w;
        // Otherwise in the middle of what is on the screen, or on a spiral when the map opens
        const from = near || (seen ? {x: (this.w / 2 - v.x) / v.k, y: (this.h / 2 - v.y) / v.k} : {x: 0, y: 0}), far = near || seen ? 70 : 34 * Math.sqrt(fresh.size + 1);
        p = {x: from.x + Math.cos(turn) * far, y: from.y + Math.sin(turn) * far, vx: 0, vy: 0};
        added = true;
      }
      if (n.x !== null && p !== this.held) { p.x = n.x; p.y = n.y; }
      p.fixed = n.x !== null; p.n = n; p.r = 9 + 3.2 * (n.size || 1.5); p.degree = 0; p.text = lines(n.name); p.half = Math.max(...p.text.map(t => t.length)) * 3.8 + 4;
      fresh.set(n.id, p);
    }
    this.points = fresh;
    this.links = links.map(l => ({l, a: fresh.get(l.a), b: fresh.get(l.b)}));
    for (const l of this.links) { l.a.degree++; l.b.degree++; }
    if (!old.size && nodes.length) { this.heat = 1; for (let i = 0; i < (nodes.length > 400 ? 60 : 260); i++) this.step(); this.fitted = false; }
    else if (added) this.heat = Math.max(this.heat, .5);
    this.run();
  }

  select(id) { if (id === this.selected) return; this.selected = id; this.show(id); this.draw(); }
  inside(e) { const v = this.view; return [(e.offsetX - v.x) / v.k, (e.offsetY - v.y) / v.k]; }
  outside(id) { const p = this.points.get(id), v = this.view; return p && {x: p.x * v.k + v.x, y: p.y * v.k + v.y, r: p.r * v.k}; }
  dot(p) { return {x: p.x + p.r * 1.2 + 9 / this.view.k, y: p.y}; }  // drag from here to make a link

  step() {
    // Fills the shape of the screen: wider on a computer, taller on a phone
    const ps = [...this.points.values()], h = this.heat, wide = Math.sqrt(Math.max(.4, Math.min(2.5, (this.w || this.canvas.clientWidth || 1) / (this.h || this.canvas.clientHeight || 1))));
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j]; let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
      if (d2 > 250000) continue;
      if (d2 < 1) { dx = 1; dy = (i % 2) - .5; d2 = 1; }
      const d = Math.sqrt(d2), room = a.r + b.r + 58;
      const push = (5200 / d2 + (d < room ? (room - d) * .12 : 0)) * h / d;
      a.vx -= dx * push; a.vy -= dy * push; b.vx += dx * push; b.vy += dy * push;
    }
    for (const {a, b} of this.links) {
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, pull = (d - 145) * .09 * h / d / Math.sqrt(Math.min(a.degree, b.degree));
      a.vx += dx * pull; a.vy += dy * pull; b.vx -= dx * pull; b.vy -= dy * pull;
    }
    for (const p of ps) {
      p.vx -= p.x * .009 * h / wide; p.vy -= p.y * .009 * h * wide;
      if (p !== this.held && !p.fixed && p.n.id !== this.selected) { p.x += Math.max(-30, Math.min(30, p.vx)); p.y += Math.max(-30, Math.min(30, p.vy)); }
      p.vx *= .72; p.vy *= .72;
    }
    this.part(ps);
    this.heat *= .985;
  }

  // Keeps nodes and their names clear of each other, and nodes clear of links that aren't theirs
  part(ps) {
    const grow = this.w && this.w < 600 ? 1.25 : 1, free = p => p !== this.held && !p.fixed && p.n.id !== this.selected;
    const nudge = (a, b, x, y) => { const f = free(a), g = free(b), s = f && g ? .5 : 1; if (f) { a.x -= x * s; a.y -= y * s; } if (g) { b.x += x * s; b.y += y * s; } };
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j], up = a.y < b.y ? a : b, low = up === a ? b : a, dx = b.x - a.x;
      const wide = Math.max(a.r, a.half * grow) + Math.max(b.r, b.half * grow) + 8 - Math.abs(dx), tall = up.r * 1.15 + (8 + 18 * up.text.length) * grow + low.r * 1.15 + 6 - (low.y - up.y);
      if (wide > 0 && tall > 0) { if (wide < tall) nudge(a, b, Math.sign(dx || 1) * wide * .4, 0); else nudge(up, low, 0, tall * .4); }
    }
    if (ps.length <= 150) for (const {a, b} of this.links) for (const p of ps) {
      if (p === a || p === b || !free(p)) continue;
      const dx = b.x - a.x, dy = b.y - a.y, t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
      if (t < .05 || t > .95) continue;
      const ox = p.x - a.x - t * dx, oy = p.y - a.y - t * dy, d = Math.hypot(ox, oy) || 1, near = p.r + 14 - d;
      if (near > 0) { p.x += ox / d * near * .25; p.y += oy / d * near * .25; }
      // and its name too, if the link passes under it
      const drop = (p.r + 8 + 9 * p.text.length) * grow, cross = Math.abs(dx) > 1 && a.y + dy * (p.x - a.x) / dx, off = cross === false ? 99 : p.y + drop - cross, room = 9 * p.text.length + 5;
      if (Math.abs(off) < room) p.y += (off > 0 ? 1 : -1) * (room - Math.abs(off)) * .15;
    }
  }

  run() {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      if (this.heat > .03) this.step();
      if (!this.fitted && this.w) { this.fit(); this.fitted = true; }
      this.draw();
      if (this.heat > .03 && !this.calm) requestAnimationFrame(tick);
      else { this.running = false; if (this.calm && this.heat > .03) { while (this.heat > .03) this.step(); this.draw(); } }
    };
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(tick);
  }

  resize() {
    const {clientWidth: w, clientHeight: h} = this.canvas, d = devicePixelRatio || 1;
    if (!w || !h) return;
    const first = !this.w;
    this.w = w; this.h = h;
    this.canvas.width = w * d; this.canvas.height = h * d; this.d = d;
    if (first) this.fit();
    if (first && this.selected) this.show(this.selected);
    this.draw();
  }

  fit() {
    const ps = [...this.points.values()];
    if (!this.w) return;
    if (!ps.length) { this.view = {x: this.w / 2, y: this.h / 2, k: 1}; return; }
    const x0 = Math.min(...ps.map(p => p.x - p.r)) - 45, x1 = Math.max(...ps.map(p => p.x + p.r)) + 45;
    const y0 = Math.min(...ps.map(p => p.y - p.r)) - 15, y1 = Math.max(...ps.map(p => p.y + p.r)) + 30;
    const foot = 40, k = Math.min(this.w / (x1 - x0), (this.h - foot) / (y1 - y0), 1.5);
    this.view = {k, x: this.w / 2 - k * (x0 + x1) / 2, y: (this.h - foot) / 2 - k * (y0 + y1) / 2};
    this.draw();
  }

  show(id) {  // moves the view only as far as needed to see the node, beside or above its card
    const p = this.points.get(id), v = this.view;
    if (!p || !this.w) return;
    const x = p.x * v.k + v.x, y = p.y * v.k + v.y;
    const right = this.w - (this.coveredX || 0), low = this.h - (this.covered || 0), side = Math.min(90, right / 3);
    v.x += Math.max(side, Math.min(right - side, x)) - x; v.y += Math.max(70, Math.min(low - 75, y)) - y;
  }

  zoom(by, x = this.w / 2, y = this.h / 2) {
    const v = this.view, k = Math.max(.15, Math.min(4, v.k * by));
    v.x = x - (x - v.x) * k / v.k; v.y = y - (y - v.y) * k / v.k; v.k = k;
    this.draw();
  }

  at(e) {
    const v = this.view, x = (e.offsetX - v.x) / v.k, y = (e.offsetY - v.y) / v.k;
    let best = null, near = Infinity;
    for (const p of this.points.values()) { const d = Math.hypot(p.x - x, p.y - y) - p.r; if (d < near) { near = d; best = p; } }
    return near * v.k < (e.pointerType === 'mouse' ? 4 : 14) ? best : null;
  }

  lineAt(e) {
    const [x, y] = this.inside(e); let best = null, near = (e.pointerType === 'mouse' ? 6 : 14) / this.view.k;
    for (const {l, a, b} of this.links) {
      const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(a.x + t * dx - x, a.y + t * dy - y);
      if (d < near) { near = d; best = l; }
    }
    return best;
  }

  under(e) {  // the node that the one being dragged would be dropped on
    const [x, y] = this.inside(e); let best = null, near = (e.pointerType === 'mouse' ? 2 : 10) / this.view.k;
    for (const p of this.points.values()) if (p !== this.held) { const d = Math.hypot(p.x - x, p.y - y) - p.r; if (d < near) { near = d; best = p; } }
    return best;
  }

  onDot(e) {
    if (e.pointerType === 'touch') return null;
    const [x, y] = this.inside(e);
    for (const p of [this.hover, this.points.get(this.selected)]) if (p) { const d = this.dot(p); if (Math.hypot(d.x - x, d.y - y) * this.view.k < 11) return p; }
    return null;
  }

  down(e) {
    if (e.button) return;
    if (e.pointerType === 'touch') document.activeElement?.blur();
    this.canvas.setPointerCapture(e.pointerId);
    this.fingers.set(e.pointerId, {x: e.offsetX, y: e.offsetY});
    if (this.fingers.size === 1) { this.from = this.onDot(e); this.held = this.from ? null : this.at(e); this.start = {x: e.offsetX, y: e.offsetY}; this.moved = false; this.home = this.held && [this.held.x, this.held.y]; }
    else { this.goHome(); this.held = this.from = null; this.moved = true; }
  }

  goHome() { if (this.held && this.moved) { [this.held.x, this.held.y] = this.home; this.target = null; this.draw(); } }

  move(e) {
    const f = this.fingers.get(e.pointerId);
    if (!f) {
      const over = this.onDot(e) || this.at(e);
      this.canvas.classList.toggle('over', !!over || !!this.lineAt(e));
      if (over !== this.hover) { this.hover = over; this.draw(); }
      return;
    }
    const others = [...this.fingers.entries()].filter(([id]) => id !== e.pointerId);
    if (others.length) {
      const o = others[0][1], was = Math.hypot(f.x - o.x, f.y - o.y), is = Math.hypot(e.offsetX - o.x, e.offsetY - o.y);
      this.view.x += (e.offsetX - f.x) / 2; this.view.y += (e.offsetY - f.y) / 2;
      if (was > 10) this.zoom(is / was, (e.offsetX + o.x) / 2, (e.offsetY + o.y) / 2);
    } else {
      if (!this.moved && Math.hypot(e.offsetX - this.start.x, e.offsetY - this.start.y) < 6) return;
      this.moved = true;
      if (this.from) { [this.toX, this.toY] = this.inside(e); this.hover = this.at(e); }
      else if (this.held) {
        [this.held.x, this.held.y] = this.inside(e);
        this.heat = 0; this.target = this.under(e);  // the others stay put, so that it can be dropped on one
      } else { this.view.x += e.offsetX - f.x; this.view.y += e.offsetY - f.y; }
      this.draw();
    }
    f.x = e.offsetX; f.y = e.offsetY;
  }

  up(e) {
    if (!this.fingers.delete(e.pointerId) || this.fingers.size) return;
    const p = this.held, from = this.from, done = e.type === 'pointerup', target = this.target;
    if (p && this.moved && (target || !done)) { this.goHome(); this.held = null; if (done) this.on.join(p.n.id, target.n.id, ...this.inside(e)); return; }
    this.target = null;
    this.held = this.from = null;
    if (from) { this.draw(); if (done && this.moved) { const to = this.at(e); if (to !== from) this.on.join(from.n.id, to && to.n.id, ...this.inside(e)); } return; }
    if (this.moved) { if (p) { p.fixed = true; this.on.place(p.n.id, p.x, p.y); this.heat = Math.max(this.heat, .25); this.run(); } return; }
    if (!done) return;
    if (p) return this.on.open(p.n.id);
    const l = this.lineAt(e);
    if (l) this.on.link(l.id); else this.on.empty();
  }

  colour(name) { return this.shade(`var(--${name})`); }
  shade(name) {  // what a CSS colour is in the light or dark page, as the canvas can't follow that by itself
    if (!this.colours) this.colours = {};
    if (!this.colours[name]) {
      const probe = document.createElement('i');
      probe.style.color = name; this.canvas.parentNode.append(probe);
      this.colours[name] = getComputedStyle(probe).color; probe.remove();
    }
    return this.colours[name];
  }

  fill(n) { return n.tint && this.shade(n.tint); }  // null when there is no rating

  shape(p, grow = 0) { const path = new Path2D(), r = p.r + grow; path.addPath(this.shapes[p.n.shape], new DOMMatrix([r, 0, 0, r, p.x, p.y])); return path; }

  draw() {
    if (!this.w) return;
    const c = this.c, v = this.view, chosen = this.points.get(this.selected), close = new Set([chosen]);
    c.setTransform(this.d, 0, 0, this.d, 0, 0); c.clearRect(0, 0, this.w, this.h);
    c.setTransform(this.d * v.k, 0, 0, this.d * v.k, this.d * v.x, this.d * v.y);
    for (const {l, a, b} of this.links) {
      const on = l.id === this.line || (chosen && (a === chosen || b === chosen));
      if (on) { close.add(a); close.add(b); }
      c.globalAlpha = chosen && !on ? .35 : 1;
      c.strokeStyle = this.colour(on ? 'accent' : 'edge'); c.lineWidth = (on ? 2.5 : 1.5) / Math.sqrt(v.k);
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }
    for (const p of this.points.values()) {
      c.globalAlpha = 1; const fill = this.fill(p.n);
      c.fillStyle = this.colour('bg'); c.fill(this.shape(p, 2));
      c.globalAlpha = chosen && !close.has(p) ? .4 : 1;
      if (fill) { c.fillStyle = fill; c.fill(this.shape(p)); } else { c.strokeStyle = this.colour('neutral'); c.lineWidth = 2; c.stroke(this.shape(p)); }
      if (p === chosen) { c.strokeStyle = this.colour('accent'); c.lineWidth = 3; c.stroke(this.shape(p, 5)); }
      if (p === this.target || (this.from && this.moved && p === this.hover && p !== this.from)) { c.globalAlpha = 1; c.strokeStyle = this.colour('accent'); c.lineWidth = 4; c.stroke(this.shape(p, 10)); }
      if (!this.from && !this.held && (p === this.hover || p === chosen) && matchMedia('(hover: hover)').matches) {
        const d = this.dot(p); c.globalAlpha = 1; c.beginPath(); c.arc(d.x, d.y, 6.5 / v.k, 0, 7); c.fillStyle = this.colour('accent'); c.fill(); c.strokeStyle = this.colour('bg'); c.lineWidth = 2 / v.k; c.stroke();
      }
    }
    if (this.from && this.moved) {
      const d = this.dot(this.from); c.globalAlpha = 1; c.strokeStyle = this.colour('accent'); c.lineWidth = 3 / v.k; c.setLineDash([7 / v.k, 6 / v.k]);
      c.beginPath(); c.moveTo(d.x, d.y); c.lineTo(this.toX, this.toY); c.stroke(); c.setLineDash([]);
    }
    // Names, the most important first, below the node or else on a side with room. If there is none, the name waits until you zoom in
    c.setTransform(this.d, 0, 0, this.d, 0, 0);
    c.textAlign = 'center'; c.textBaseline = 'top'; c.lineJoin = 'round';
    const all = [...this.points.values()], spots = all.map(p => ({p, x: p.x * v.k + v.x, y: p.y * v.k + v.y, r: p.r * v.k})).filter(s => s.x > -100 && s.y > -60 && s.x < this.w + 100 && s.y < this.h + 60);
    const taken = [], order = [...spots].sort(({p: a}, {p: b}) => (b === chosen) - (a === chosen) || close.has(b) - close.has(a) || (b.n.size || 0) - (a.n.size || 0) || b.degree - a.degree);
    for (const s of order) {
      const {p, x, y, r} = s, two = p.text.length * 17, edge = r * (p.n.shape > 1 ? 1.15 : 1);
      c.font = `${p === chosen ? 700 : 500} 14px Schibsted, system-ui, sans-serif`;
      const half = Math.max(...p.text.map(t => c.measureText(t).width)) / 2 + 2, clear = (cx, top) => !taken.some(t => cx - half < t[1] && cx + half > t[0] && top < t[3] && top + two > t[2])
        && !spots.some(o => o !== s && Math.abs(o.x - cx) < o.r + half && o.y + o.r > top && o.y - o.r < top + two);
      const fits = ([cx]) => cx - half > 0 && cx + half < this.w, inside = cx => x > 0 && x < this.w && half * 2 < this.w ? Math.max(half, Math.min(this.w - half, cx)) : cx;  // the whole name stays in sight
      const places = [[inside(x), y + edge + 5], [inside(x), y - edge - 5 - two], [x + edge + 7 + half, y - two / 2], [x - edge - 7 - half, y - two / 2]];
      const place = places.find((q, i) => clear(...q) && (i < 2 || fits(q))) || (p === chosen && places[0]);
      if (!place) continue;
      taken.push([place[0] - half, place[0] + half, place[1], place[1] + two]);
      c.globalAlpha = chosen && !close.has(p) ? .5 : 1;
      c.strokeStyle = this.colour('bg'); c.lineWidth = 5; c.fillStyle = this.colour('ink');
      p.text.forEach((t, i) => { c.strokeText(t, place[0], place[1] + 17 * i); });
      p.text.forEach((t, i) => { c.fillText(t, place[0], place[1] + 17 * i); });
    }
    c.globalAlpha = 1;
    this.on.moved();
  }
}
