// Сетка на canvas: рисует только видимые клетки, обрабатывает рисование, прокрутку и масштаб.
import { SC, stitchOf, colorOf, line, clamp, rowInfo, viewSize, fromView } from './logic.js';

const LEFT = 38, BOTTOM = 24, PAD = 12, MIN = 2, MAX = 48;
const PAPER = [221, 228, 224];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const css = (c) => `rgb(${c.map(Math.round).join(',')})`;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const isLight = ([r, g, b]) => r * 0.299 + g * 0.587 + b * 0.114 > 140;

export class Grid {
  // opts: getPart, getColors, getGauge, getMode, getTool, valueFor(idx, strokeOn), onChange(changes)
  constructor(host, opts) {
    Object.assign(this, opts);
    this.host = host;
    this.space = document.createElement('div');
    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('role', 'img');
    this.space.append(this.canvas);
    host.append(this.space);
    this.size = 22;
    this.pointers = new Map();
    this.stroke = null;
    this.pan = null;

    host.addEventListener('scroll', () => this.draw());
    host.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const [x, y] = this.local(e);
      this.zoom(this.size * Math.exp(-e.deltaY * 0.01), x, y);
    }, { passive: false });
    this.canvas.addEventListener('pointerdown', (e) => this.down(e));
    this.canvas.addEventListener('pointermove', (e) => this.move(e));
    this.canvas.addEventListener('pointerup', (e) => this.up(e));
    this.canvas.addEventListener('pointercancel', (e) => this.up(e, true));
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(host);
  }

  destroy() { this.dead = true; this.observer.disconnect(); }

  layout() {
    const [cols, lines] = viewSize(this.getPart());
    this.vw = this.host.clientWidth;
    this.vh = this.host.clientHeight;
    if (!this.vw || !this.vh) return;
    const gw = cols * this.size, gh = lines * this.size;
    const sw = Math.max(this.vw, LEFT + gw + PAD), sh = Math.max(this.vh, gh + BOTTOM + PAD);
    this.space.style.width = `${sw}px`;
    this.space.style.height = `${sh}px`;
    this.ox = LEFT + (sw - LEFT - PAD - gw) / 2;
    this.oy = PAD + (sh - BOTTOM - PAD - gh) / 2;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.vw * dpr);
    this.canvas.height = Math.round(this.vh * dpr);
    this.canvas.style.width = `${this.vw}px`;
    this.canvas.style.height = `${this.vh}px`;
    this.draw();
  }

  fit() {
    const [cols, lines] = viewSize(this.getPart());
    const s = Math.min((this.host.clientWidth - LEFT - PAD) / cols, (this.host.clientHeight - BOTTOM - PAD) / lines);
    this.size = clamp(s, MIN, 30);
    this.layout();
  }

  // Удобный размер для пальца, внизу экрана — нужный ряд.
  goToRow(r) {
    this.size = Math.max(this.size, 22);
    this.layout();
    const p = this.getPart();
    if (p.turned) {
      this.host.scrollLeft = this.ox + r * this.size - this.vw * 0.5;
      this.host.scrollTop = this.host.scrollHeight; // первая петля ряда внизу
    } else this.host.scrollTop = this.oy + (p.h - r) * this.size - this.vh * 0.65;
    this.draw();
  }

  zoom(size, x = this.vw / 2, y = this.vh / 2) {
    const old = this.size;
    const gx = (this.host.scrollLeft + x - this.ox) / old, gy = (this.host.scrollTop + y - this.oy) / old;
    this.size = clamp(size, MIN, MAX);
    this.layout();
    this.host.scrollLeft = this.ox + gx * this.size - x;
    this.host.scrollTop = this.oy + gy * this.size - y;
    this.draw();
  }

  local(e) {
    const b = this.canvas.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  }

  cellAt(x, y) {
    return fromView(
      this.getPart(),
      Math.floor((x + this.host.scrollLeft - this.ox) / this.size),
      Math.floor((y + this.host.scrollTop - this.oy) / this.size),
    );
  }

  // --- Жесты ---
  down(e) {
    if (e.button > 0) return;
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId);
    const pos = this.local(e);
    this.pointers.set(e.pointerId, pos);
    if (this.pointers.size === 2) {
      this.revert(); // второй палец — это прокрутка, а не рисование
      this.pan = this.gesture();
      return;
    }
    if (this.pointers.size > 2) return;
    if (this.getTool() === 'hand') { this.pan = this.gesture(); return; }
    const [c, r] = this.cellAt(...pos);
    const p = this.getPart();
    const tool = this.getTool();
    if (r < 0 || r >= p.h || (tool !== 'row' && (c < 0 || c >= p.w))) return;
    const first = r * p.w + clamp(c, 0, p.w - 1);
    let on = !p.done[first];
    if (tool === 'row') {
      const info = rowInfo(p, r, this.getGauge());
      on = info.done < info.total;
    } else if (this.getMode() === 'progress' && !p.cells[first]) on = true;
    this.stroke = { tool, on, start: [c, r], last: [c, r], changes: new Map() };
    this.extend(c, r);
  }

  move(e) {
    if (!this.pointers.has(e.pointerId)) return;
    const pos = this.local(e);
    this.pointers.set(e.pointerId, pos);
    if (this.pan) {
      const g = this.gesture();
      this.host.scrollLeft -= g.x - this.pan.x;
      this.host.scrollTop -= g.y - this.pan.y;
      if (g.d && this.pan.d) this.zoom((this.size * g.d) / this.pan.d, g.x, g.y);
      this.pan = g;
      this.draw();
    } else if (this.stroke) {
      this.extend(...this.cellAt(...pos));
    }
  }

  up(e, cancelled) {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pan) {
      // После щипка оставшийся палец не должен рисовать.
      this.pan = this.pointers.size ? this.gesture() : null;
      return;
    }
    if (cancelled) { this.revert(); return; }
    const s = this.stroke;
    this.stroke = null;
    if (s?.changes.size) this.onChange(s.changes);
    this.draw();
  }

  gesture() {
    const pts = [...this.pointers.values()].slice(0, 2);
    const [a, b = a] = pts;
    return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: pts.length > 1 ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0 };
  }

  revert() {
    if (!this.stroke) return;
    const p = this.getPart();
    for (const [i, [cell, done]] of this.stroke.changes) { p.cells[i] = cell; p.done[i] = done; }
    this.stroke = null;
    this.draw();
  }

  extend(c, r) {
    const s = this.stroke, p = this.getPart();
    if (s.tool === 'area') {
      for (const [i, [cell, done]] of s.changes) { p.cells[i] = cell; p.done[i] = done; }
      s.changes.clear();
      const c2 = clamp(c, 0, p.w - 1), r2 = clamp(r, 0, p.h - 1);
      for (let y = Math.min(s.start[1], r2); y <= Math.max(s.start[1], r2); y++) {
        for (let x = Math.min(s.start[0], c2); x <= Math.max(s.start[0], c2); x++) this.apply(x, y);
      }
    } else {
      for (const [x, y] of line(...s.last, c, r)) {
        if (s.tool === 'row') for (let k = 0; k < p.w; k++) this.apply(k, y);
        else this.apply(x, y);
      }
      s.last = [c, r];
    }
    this.draw();
  }

  apply(c, r) {
    const p = this.getPart();
    if (c < 0 || r < 0 || c >= p.w || r >= p.h) return;
    const i = r * p.w + c;
    const [cell, done] = this.valueFor(i, this.stroke.on);
    if (cell === p.cells[i] && done === p.done[i]) return;
    if (!this.stroke.changes.has(i)) this.stroke.changes.set(i, [p.cells[i], p.done[i]]);
    p.cells[i] = cell;
    p.done[i] = done;
  }

  // --- Отрисовка ---
  draw() {
    if (!this.vw || this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; if (!this.dead) this.paint(); });
  }

  paint() {
    const p = this.getPart(), s = this.size, ctx = this.canvas.getContext('2d');
    const [cols, lines] = viewSize(p);
    const progress = this.getMode() === 'progress';
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.vw, this.vh);
    const x0 = this.ox - this.host.scrollLeft, y0 = this.oy - this.host.scrollTop;
    const cMin = Math.max(0, Math.floor((LEFT - x0) / s)), cMax = Math.min(cols - 1, Math.floor((this.vw - x0) / s));
    const dMin = Math.max(0, Math.floor(-y0 / s)), dMax = Math.min(lines - 1, Math.floor((this.vh - BOTTOM - y0) / s));
    const palette = this.getColors().map((c) => {
      const full = rgb(c.hex), pale = mix(PAPER, full, 0.3);
      const ink = (bg, a) => (isLight(bg) ? `rgba(20,40,37,${a})` : `rgba(255,255,255,${a})`);
      // При мелком масштабе значков нет, поэтому столбики без накида рисуем другим оттенком.
      const shade = (c) => css(mix(c, isLight(c) ? [28, 51, 48] : [255, 255, 255], 0.28));
      return { full: css(full), pale: css(pale), fullSc: shade(full), paleSc: shade(pale), inkFull: ink(full, 0.85), inkPale: ink(pale, 0.4) };
    });
    const gap = s >= 9 ? 1 : s >= 4 ? 0.5 : 0;
    const marks = [];

    for (let d = dMin; d <= dMax; d++) {
      const y = y0 + d * s;
      for (let c = cMin; c <= cMax; c++) {
        const [st, r] = fromView(p, c, d);
        const i = r * p.w + st, code = p.cells[i], x = x0 + c * s;
        if (!code) {
          if (s >= 9) {
            ctx.fillStyle = 'rgba(36,64,61,.16)';
            ctx.fillRect(x + s / 2 - 1, y + s / 2 - 1, 2, 2);
          }
          continue;
        }
        const col = palette[colorOf(code)], solid = !progress || p.done[i];
        const alt = s < 12 && stitchOf(code) === SC;
        if (solid) {
          ctx.fillStyle = alt ? col.fullSc : col.full;
          ctx.fillRect(x, y, s - gap, s - gap);
        } else {
          // Не связано: бледная клетка с отступом, чтобы отличалась и для белой пряжи.
          const inset = s * 0.16;
          ctx.fillStyle = alt ? col.paleSc : col.pale;
          ctx.fillRect(x + inset, y + inset, s - gap - 2 * inset, s - gap - 2 * inset);
        }
        if (s >= 12) marks.push([x, y, stitchOf(code), solid ? col.inkFull : col.inkPale]);
      }
    }

    ctx.lineWidth = Math.max(1, s / 16);
    ctx.lineCap = 'round';
    for (const [x, y, stitch, color] of marks) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      stitchPath(ctx, stitch, x + (s - gap) / 2, y + (s - gap) / 2, s * 0.24);
      ctx.stroke();
    }

    // Каждые 10 петель и рядов — направляющая.
    ctx.beginPath();
    const top = Math.max(0, y0), bottom = Math.min(this.vh, y0 + lines * s);
    const left = Math.max(0, x0), right = Math.min(this.vw, x0 + cols * s);
    for (let c = 10; c < cols; c += 10) { const x = x0 + c * s - gap / 2; ctx.moveTo(x, top); ctx.lineTo(x, bottom); }
    for (let r = 10; r < lines; r += 10) { const y = y0 + (lines - r) * s - gap / 2; ctx.moveTo(left, y); ctx.lineTo(right, y); }
    // Светлая подложка видна на тёмной пряже, тёмная линия — на светлой.
    ctx.strokeStyle = 'rgba(255,255,255,.75)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(28,51,48,.6)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const current = progress ? this.getCurrentRow() : -1;
    if (current >= 0) {
      ctx.strokeStyle = '#c4285a';
      ctx.lineWidth = 2;
      if (p.turned) ctx.strokeRect(x0 + current * s - 1, y0 - 1, s + 1, lines * s + 1);
      else ctx.strokeRect(x0 - 1, y0 + (p.h - 1 - current) * s - 1, p.w * s + 1, s + 1);
    }

    // Номера слева и снизу всегда на виду; текущий ряд выделен на своей оси.
    const curY = p.turned ? 0 : current + 1, curX = p.turned ? current + 1 : 0;
    ctx.fillStyle = '#e9eeeb';
    ctx.fillRect(0, 0, LEFT - 2, this.vh);
    ctx.fillRect(0, this.vh - BOTTOM + 2, this.vw, BOTTOM);
    ctx.textBaseline = 'middle';
    const step = s >= 16 ? 1 : s >= 8 ? 5 : 10;
    ctx.textAlign = 'right';
    for (let d = dMin; d <= dMax; d++) {
      const n = lines - d;
      if (n % step && n !== 1 && n !== curY) continue;
      ctx.fillStyle = n === curY ? '#c4285a' : '#4d6661';
      ctx.font = `${n === curY ? 700 : 500} 11px system-ui, sans-serif`;
      ctx.fillText(n, LEFT - 8, y0 + (d + 0.5) * s);
    }
    ctx.textAlign = 'center';
    const cStep = s >= 26 ? 1 : s >= 8 ? 5 : 10;
    for (let c = cMin; c <= cMax; c++) {
      const x = x0 + (c + 0.5) * s;
      const n = c + 1, now = n === curX;
      // Номер текущего ряда важнее соседних, чтобы они не слипались.
      if (x <= LEFT || (!now && ((n % cStep && n !== 1) || (curX && Math.abs(n - curX) * s < 24)))) continue;
      ctx.fillStyle = now ? '#c4285a' : '#4d6661';
      ctx.font = `${now ? 700 : 500} 11px system-ui, sans-serif`;
      ctx.fillText(n, x, this.vh - BOTTOM / 2 + 2);
    }
  }
}

// Условные обозначения: с накидом — «Т» с чертой, без накида — крестик.
export function stitchPath(ctx, stitch, x, y, k) {
  if (stitch === SC) {
    ctx.moveTo(x - k * 0.8, y - k * 0.8); ctx.lineTo(x + k * 0.8, y + k * 0.8);
    ctx.moveTo(x + k * 0.8, y - k * 0.8); ctx.lineTo(x - k * 0.8, y + k * 0.8);
  } else {
    ctx.moveTo(x, y - k * 1.2); ctx.lineTo(x, y + k * 1.2);
    ctx.moveTo(x - k * 0.8, y - k * 1.2); ctx.lineTo(x + k * 0.8, y - k * 1.2);
    ctx.moveTo(x - k * 0.6, y + k * 0.35); ctx.lineTo(x + k * 0.6, y - k * 0.35);
  }
}
