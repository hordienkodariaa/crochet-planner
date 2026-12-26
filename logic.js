// Чистая логика без DOM. Ряд 0 — самый нижний (первый вязаный).
// part.turned — вяжут поперёк: на экране ряд идёт снизу вверх, ряд 1 слева.
// Код клетки: 0 — петли нет, иначе 1 + тип + 2 * индекс цвета.
export const DC = 0; // столбик с накидом
export const SC = 1; // столбик без накида
export const MAX_W = 400;
export const MAX_H = 600;
export const MAX_COLORS = 60;

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const cellCode = (stitch, color) => 1 + stitch + 2 * color;
export const stitchOf = (code) => (code - 1) & 1;
export const colorOf = (code) => (code - 1) >> 1;
// Экранные координаты клетки (x вправо, y вниз) <-> петля c и ряд r.
export const viewSize = (p) => (p.turned ? [p.h, p.w] : [p.w, p.h]);
export const fromView = (p, x, y) => (p.turned ? [p.w - 1 - y, x] : [x, p.h - 1 - y]);
export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

// gauge[тип] = { st: петель в 10 см, rows: рядов в 10 см }
export const toCm = (count, per10) => (count / per10) * 10;
export const fromCm = (cm, per10) => Math.max(1, Math.round((cm * per10) / 10));

export function newProject(name) {
  return {
    id: uid(),
    name,
    gauge: { dc: { st: 14, rows: 8 }, sc: { st: 14, rows: 16 } },
    gaugeSet: false,
    colors: [
      { name: 'Основний', hex: '#3f7f8c' },
      { name: 'Додатковий', hex: '#f0c4cf' },
    ],
    parts: [],
  };
}

// Состав ряда: [{ n: петель, code }] слева направо. Если ряд шире или уже состава,
// меняется самый большой участок, а края (например, планка) сохраняют число петель.
export function fitSegments(segments, width) {
  const out = new Uint16Array(width);
  const total = segments.reduce((a, s) => a + s.n, 0);
  const big = segments.reduce((best, s, i) => (s.n > segments[best].n ? i : best), 0);
  let i = 0;
  segments.forEach((s, k) => {
    const n = k === big ? Math.max(0, s.n + width - total) : s.n;
    out.fill(s.code, i, i + n);
    i += n;
  });
  return out;
}

// Из чего состоит ряд сейчас (пустые клетки пропускаются).
export function rowSegments(part, r) {
  const out = [];
  for (let i = r * part.w; i < (r + 1) * part.w; i++) {
    const code = part.cells[i];
    if (!code) continue;
    if (out.at(-1)?.code === code) out.at(-1).n++;
    else out.push({ n: 1, code });
  }
  return out;
}

// Задаёт состав рядов from..to. Число петель может измениться: ряд from получает ровно
// столько, сколько в составе, остальные — на столько же больше или меньше, так форма
// сохраняется. side: 'end' | 'start' — с какого края добавить или убрать петли.
// Сетка расширяется, если нужно. Возвращает { w, h, cells, done } или null, если слишком широко.
export function composeRows(part, from, to, segments, side = 'end') {
  const filled = (r) => {
    const idx = [];
    for (let c = 0; c < part.w; c++) if (part.cells[r * part.w + c]) idx.push(c);
    return idx;
  };
  const total = segments.reduce((a, s) => a + s.n, 0);
  const base = filled(from).length;
  const plan = [];
  let min = 0, max = part.w - 1;
  for (let r = from; r <= to; r++) {
    let cols = filled(r);
    if (!cols.length && base) continue; // пустые ряды не трогаем, если правим не их
    const n = Math.max(1, cols.length + total - base);
    const extra = n - cols.length;
    if (extra <= 0) cols = side === 'end' ? cols.slice(0, n) : cols.slice(-n);
    else if (side === 'end' || !cols.length) {
      const next = cols.length ? cols.at(-1) + 1 : 0;
      cols = [...cols, ...Array.from({ length: extra }, (_, i) => next + i)];
    } else {
      const first = cols[0];
      cols = [...Array.from({ length: extra }, (_, i) => first - extra + i), ...cols];
    }
    min = Math.min(min, cols[0]);
    max = Math.max(max, cols.at(-1));
    plan.push([r, cols]);
  }
  const w = max - min + 1;
  if (w > MAX_W) return null;
  const cells = new Uint16Array(w * part.h), done = new Uint8Array(w * part.h);
  for (let r = 0; r < part.h; r++) {
    cells.set(part.cells.subarray(r * part.w, (r + 1) * part.w), r * w - min);
    done.set(part.done.subarray(r * part.w, (r + 1) * part.w), r * w - min);
  }
  for (const [r, cols] of plan) {
    const codes = fitSegments(segments, cols.length);
    const old = done.slice(r * w, (r + 1) * w);
    cells.fill(0, r * w, (r + 1) * w);
    done.fill(0, r * w, (r + 1) * w);
    cols.forEach((c, k) => {
      cells[r * w + c - min] = codes[k];
      done[r * w + c - min] = old[c - min];
    });
  }
  return { w, h: part.h, cells, done };
}

// Форма детали снизу вверх. stages: [{ h: рядов, w: ширина в конце, side }], ширина внутри
// участка меняется равномерно; side: 'both' | 'left' | 'right' — с какого края.
// Возвращает ширину сетки и для каждого ряда { start, width }.
export function shape(bottomW, stages) {
  const list = [];
  let width = bottomW, left = 0;
  stages.forEach((s, k) => {
    const from = width, fromLeft = left;
    const share = { both: 0.5, left: 1, right: 0 }[s.side ?? 'both'];
    for (let i = 0; i < s.h; i++) {
      // Первый ряд детали — ровно bottomW, дальше каждый участок продолжает предыдущий.
      const t = k ? (i + 1) / s.h : s.h > 1 ? i / (s.h - 1) : 0;
      width = Math.round(from + (s.w - from) * t);
      left = fromLeft - (width - from) * share;
      list.push({ start: left, width });
    }
  });
  const min = Math.min(...list.map((r) => r.start));
  for (const r of list) r.start = Math.floor(r.start - min);
  return { w: Math.max(...list.map((r) => r.start + r.width)), rows: list };
}

export function newPart({ name, bottomW, topW = bottomW, h, code, segments = [{ n: bottomW, code }], stages = [{ h, w: topW }], turned = false }) {
  const { w, rows: list } = shape(bottomW, stages);
  const cells = new Uint16Array(w * list.length);
  list.forEach((row, r) => cells.set(fitSegments(segments, row.width), r * w + row.start));
  return { id: uid(), name, turned, w, h: list.length, cells, done: new Uint8Array(cells.length) };
}

// Ряды добавляются/убираются сверху и повторяют состав верхнего ряда, петли — справа.
export function resizePart(part, w, h, code) {
  const cells = new Uint16Array(w * h).fill(code);
  const done = new Uint8Array(w * h);
  for (let r = 0; r < Math.min(h, part.h); r++) {
    for (let c = 0; c < Math.min(w, part.w); c++) {
      cells[r * w + c] = part.cells[r * part.w + c];
      done[r * w + c] = part.done[r * part.w + c];
    }
  }
  const top = rowSegments(part, part.h - 1);
  if (top.length) {
    const row = fitSegments(top, part.w).subarray(0, w);
    for (let r = part.h; r < h; r++) cells.set(row, r * w);
  }
  return { ...part, w, h, cells, done };
}

export function copyPart(part, name, mirror) {
  const cells = new Uint16Array(part.cells);
  if (mirror && part.turned) {
    // Ряды стоят вертикально: зеркало слева направо меняет порядок рядов.
    for (let r = 0; r < part.h; r++) cells.set(part.cells.subarray(r * part.w, (r + 1) * part.w), (part.h - 1 - r) * part.w);
  } else if (mirror) {
    for (let r = 0; r < part.h; r++) cells.subarray(r * part.w, (r + 1) * part.w).reverse();
  }
  return { ...part, id: uid(), name, cells, done: new Uint8Array(part.w * part.h) };
}

export function rowInfo(part, r, gauge) {
  let dc = 0, sc = 0, done = 0;
  for (let i = r * part.w; i < (r + 1) * part.w; i++) {
    const code = part.cells[i];
    if (!code) continue;
    if (stitchOf(code) === SC) sc++; else dc++;
    if (part.done[i]) done++;
  }
  return {
    total: dc + sc,
    done,
    widthCm: toCm(dc, gauge.dc.st) + toCm(sc, gauge.sc.st),
    // Высоту ряда задаёт самая высокая петля в нём.
    heightCm: dc ? 10 / gauge.dc.rows : sc ? 10 / gauge.sc.rows : 0,
  };
}

export function partStats(part, gauge) {
  const s = { total: 0, done: 0, rows: 0, rowsDone: 0, maxStitches: 0, widthCm: 0, lengthCm: 0, doneCm: 0, currentRow: -1 };
  for (let r = 0; r < part.h; r++) {
    const row = rowInfo(part, r, gauge);
    if (!row.total) continue;
    s.rows++;
    s.total += row.total;
    s.done += row.done;
    s.maxStitches = Math.max(s.maxStitches, row.total);
    s.widthCm = Math.max(s.widthCm, row.widthCm);
    s.lengthCm += row.heightCm;
    if (row.done === row.total) {
      s.rowsDone++;
      s.doneCm += row.heightCm;
    } else if (s.currentRow < 0) s.currentRow = r;
  }
  return s;
}

// 100 % только когда связано действительно всё.
export const percent = (done, total) => (total ? Math.floor((done / total) * 100) : 0);

export const colorUsed = (project, index) =>
  project.parts.some((p) => p.cells.some((code) => code && colorOf(code) === index));

export function removeColor(project, index) {
  if (project.colors.length < 2 || colorUsed(project, index)) return false;
  project.colors.splice(index, 1);
  for (const p of project.parts) {
    p.cells.forEach((code, i) => {
      if (code && colorOf(code) > index) p.cells[i] = code - 2;
    });
  }
  return true;
}

// Клетки на отрезке между двумя точками, чтобы быстрый жест не оставлял пропусков.
export function line(c0, r0, c1, r1) {
  const n = Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = n ? i / n : 0;
    out.push([Math.round(c0 + (c1 - c0) * t), Math.round(r0 + (r1 - r0) * t)]);
  }
  return out;
}

// --- Хранение: массивы сжимаются как "значение*количество,..." ---
export function pack(arr) {
  const out = [];
  for (let i = 0; i < arr.length; ) {
    let j = i;
    while (j < arr.length && arr[j] === arr[i]) j++;
    out.push(`${arr[i]}*${j - i}`);
    i = j;
  }
  return out.join(',');
}

export function unpack(text, length, Type, max) {
  const out = new Type(length);
  let i = 0;
  for (const run of String(text).split(',')) {
    const m = /^(\d+)\*(\d+)$/.exec(run);
    if (!m || +m[1] > max || i + +m[2] > length) throw new Error('Пошкоджено клітинки схеми');
    out.fill(+m[1], i, i + +m[2]);
    i += +m[2];
  }
  if (i !== length) throw new Error('Пошкоджено клітинки схеми');
  return out;
}

export const serialize = (projects) => ({
  app: 'crochet-planner',
  version: 1,
  projects: projects.map((p) => ({
    ...p,
    parts: p.parts.map((q) => ({ ...q, cells: pack(q.cells), done: pack(q.done) })),
  })),
});

const text = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : fallback);
const density = (v) => {
  if (!(Number.isFinite(v) && v > 0 && v <= 200)) throw new Error('Неправильна щільність в’язання');
  return v;
};

export function deserialize(data) {
  if (data?.app !== 'crochet-planner' || data.version !== 1 || !Array.isArray(data.projects)) {
    throw new Error('Це не файл зі схемами');
  }
  return data.projects.map((p) => {
    if (!Array.isArray(p.colors) || !p.colors.length || p.colors.length > MAX_COLORS || !Array.isArray(p.parts)) {
      throw new Error('Пошкоджено проєкт');
    }
    const colors = p.colors.map((c) => {
      if (!/^#[0-9a-f]{6}$/i.test(c?.hex)) throw new Error('Неправильний колір');
      return { name: text(c.name, 'Колір'), hex: c.hex };
    });
    const g = (k) => ({ st: density(p.gauge?.[k]?.st), rows: density(p.gauge?.[k]?.rows) });
    return {
      id: text(p.id, uid()),
      name: text(p.name, 'Без назви'),
      gauge: { dc: g('dc'), sc: g('sc') },
      gaugeSet: !!p.gaugeSet,
      colors,
      parts: p.parts.map((q) => {
        const { w, h } = q;
        if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > MAX_W || h > MAX_H) {
          throw new Error('Неправильний розмір частини');
        }
        return {
          id: text(q.id, uid()),
          name: text(q.name, 'Частина'),
          turned: !!q.turned,
          w,
          h,
          cells: unpack(q.cells, w * h, Uint16Array, colors.length * 2),
          done: unpack(q.done, w * h, Uint8Array, 1),
        };
      }),
    };
  });
}
