import * as L from './logic.js';
import { Grid } from './grid.js';

const KEY = 'crochet-planner';
const $app = document.getElementById('app');
const $toast = document.getElementById('toast');

// --- Мелкие помощники ---
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') el[k] = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}
const num = (n, digits = 1) => n.toLocaleString('uk-UA', { maximumFractionDigits: digits });
const plural = (n, one, few, many) => {
  const a = n % 100, b = n % 10;
  return `${num(n)} ${a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many}`;
};
const sts = (n) => plural(n, 'петля', 'петлі', 'петель');
const rows = (n) => plural(n, 'ряд', 'ряди', 'рядів');
const ICON = {
  dc: 'M12 4v16M7 4h10M8 14l8-5',
  sc: 'M6 6l12 12M18 6L6 18',
  color: 'M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z',
  empty: 'M5 5h14v14H5zM5 19L19 5',
  cell: 'M8 8h8v8H8z',
  row: 'M3 9h18v6H3zM9 9v6M15 9v6',
  area: 'M4 4h16v16H4zM4 12h16M12 4v16',
  hand: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3',
  redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h3',
  turn: 'M20 12a8 8 0 1 1-2.5-5.8M20 3v4.5h-4.5',
  back: 'M15 5l-7 7 7 7',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  more: 'M5 11.5v1M12 11.5v1M19 11.5v1',
  close: 'M6 6l12 12M18 6L6 18',
  rows: 'M4 6h5M12 6h8M4 12h5M12 12h8M4 18h5M12 18h8',
  check: 'M5 13l5 5L19 7',
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICON[name]);
  svg.append(path);
  return svg;
}
let toastTimer;
function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), 4500);
}

// --- Данные ---
const state = { projects: [], projectId: null, partId: null, mode: 'plan' };
const ui = { stitch: 'dc', color: 0, tool: 'cell' };
const history = new Map(); // id части -> { undo, redo }
let grid = null, saveTimer = null;

const project = () => state.projects.find((p) => p.id === state.projectId) ?? state.projects[0];
const part = () => project()?.parts.find((p) => p.id === state.partId);

function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return;
  const data = JSON.parse(raw);
  state.projects = L.deserialize(data);
  state.projectId = data.projectId ?? null;
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...L.serialize(state.projects), projectId: state.projectId }));
  } catch (err) {
    console.error(err);
    toast('Не вдалося зберегти. Завантаж копію через меню проєкту, щоб не втратити зміни.');
  }
}
const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 300); };
addEventListener('pagehide', () => saveTimer && save());
document.addEventListener('visibilitychange', () => document.hidden && saveTimer && save());
// Приложение открыто в другой вкладке: берём её изменения.
addEventListener('storage', (e) => {
  if (e.key !== KEY || !e.newValue) return;
  try {
    const current = state.projectId;
    load();
    state.projectId = current;
    history.clear();
    document.querySelectorAll('dialog').forEach((d) => d.close());
    render();
  } catch (err) { console.error(err); }
});

// --- Диалоги ---
function dialog(title, body, { submit = 'Зберегти', danger, onSubmit, extra } = {}) {
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h('form', {
    novalidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      const msg = onSubmit?.();
      if (msg) error.textContent = msg;
      else d.close();
    },
  },
  h('h2', {}, title), body, error,
  h('div', { class: 'actions' }, extra,
    h('button', { type: 'button', class: 'btn quiet', onclick: () => d.close() }, onSubmit ? 'Скасувати' : 'Закрити'),
    onSubmit && h('button', { type: 'submit', class: `btn ${danger ? 'danger' : 'primary'}` }, submit)));
  const d = h('dialog', { onclose: () => d.remove(), 'aria-label': title }, form);
  document.body.append(d);
  d.showModal();
  return d;
}
const confirmDialog = (title, text, submit, run) =>
  dialog(title, h('p', {}, text), { submit, danger: true, onSubmit: run });

function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint));
}

function menu(title, items) {
  const d = dialog(title, h('div', { class: 'menu' }, items.map(([label, run, cls]) =>
    h('button', { type: 'button', class: cls ?? '', onclick: () => { d.close(); run(); } }, label))));
}

function nameDialog(title, value, submit, run) {
  const input = h('input', { value, maxlength: 80, autofocus: true });
  dialog(title, field('Назва', input), {
    submit,
    onSubmit: () => {
      const name = input.value.trim();
      if (!name) return 'Напиши назву.';
      run(name);
    },
  });
}

function gaugeDialog(after) {
  const p = project();
  const inp = (k, f) => h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: 1, max: 200, value: p.gauge[k][f] });
  const f = { dc: { st: inp('dc', 'st'), rows: inp('dc', 'rows') }, sc: { st: inp('sc', 'st'), rows: inp('sc', 'rows') } };
  const block = (k, label) => h('fieldset', {}, h('legend', {}, icon(k), label),
    h('div', { class: 'pair' }, field('Петель у 10 см', f[k].st), field('Рядів у 10 см', f[k].rows)));
  dialog('Щільність в’язання', h('div', {},
    h('p', {}, 'Зв’яжи зразок і порахуй петлі та ряди в 10 см. За цими числами рахуються всі сантиметри.'),
    block('dc', 'З накидом'), block('sc', 'Без накиду')), {
    onSubmit: () => {
      const next = {};
      for (const k of ['dc', 'sc']) {
        next[k] = { st: +f[k].st.value, rows: +f[k].rows.value };
        if (![next[k].st, next[k].rows].every((v) => v > 0 && v <= 200)) return 'Потрібні числа більші за 0 і не більші за 200.';
      }
      p.gauge = next;
      p.gaugeSet = true;
      save();
      render();
      after?.();
    },
  });
}

// Два связанных поля: петли/ряды и сантиметры.
function linked(label, unit, count, per10, onInput) {
  const n = h('input', { type: 'number', inputmode: 'numeric', min: 1, step: 1, value: count, 'aria-label': `${label || 'Кількість'}, ${unit}` });
  const cm = h('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', 'aria-label': `${label || 'Кількість'}, см` });
  let last = 'n';
  const round = (v) => Math.round(v * 10) / 10;
  const sync = () => {
    if (last === 'n') cm.value = +n.value > 0 ? round(L.toCm(+n.value, per10())) : '';
    else n.value = +cm.value > 0 ? L.fromCm(+cm.value, per10()) : '';
  };
  n.addEventListener('input', () => { last = 'n'; sync(); onInput?.(); });
  cm.addEventListener('input', () => { last = 'cm'; sync(); onInput?.(); });
  sync();
  const title = h('span', { hidden: !label }, label);
  return {
    sync,
    label(t) {
      title.textContent = t;
      n.setAttribute('aria-label', `${t}, ${unit}`);
      cm.setAttribute('aria-label', `${t}, см`);
    },
    get value() { return +n.value; },
    set(count) { n.value = count; last = 'n'; sync(); },
    focus() { n.focus(); n.select(); },
    el: h('div', { class: 'linked' }, title,
      h('label', {}, n, h('small', {}, unit)), h('i', {}, '='), h('label', {}, cm, h('small', {}, 'см'))),
  };
}

// Список участков ряда: сколько петель, какие столбики, какой цвет.
function segmentEditor(initial, onChange) {
  const p = project();
  const items = [];
  const list = h('div', { class: 'segments' });
  const gaugeOf = (it) => p.gauge[it.stitch.value];
  const add = ({ n, code }) => {
    const it = {};
    const select = (label, options, value, change) => {
      const el = h('select', { 'aria-label': label, onchange: change }, options.map(([v, t]) => h('option', { value: v }, t)));
      el.value = value;
      return el;
    };
    it.stitch = select('Стовпчики', [['dc', 'З накидом'], ['sc', 'Без накиду']], L.stitchOf(code) === L.SC ? 'sc' : 'dc', () => { it.count.sync(); changed(); });
    it.color = select('Колір', p.colors.map((c, i) => [i, c.name]), L.colorOf(code), () => changed());
    it.count = linked('', 'петель', n, () => gaugeOf(it).st, () => changed());
    it.remove = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Прибрати', onclick: () => { items.splice(items.indexOf(it), 1); it.el.remove(); changed(); } }, icon('close'));
    it.el = h('div', { class: 'segment' }, h('div', { class: 'segment-head' }, it.stitch, it.color, it.remove), it.count.el);
    items.push(it);
    list.append(it.el);
  };
  const code = (it) => L.cellCode(it.stitch.value === 'sc' ? L.SC : L.DC, +it.color.value);
  const changed = () => {
    items.forEach((it) => { it.remove.hidden = items.length === 1; });
    onChange?.();
  };
  const reset = (segments) => { items.length = 0; list.replaceChildren(); segments.forEach(add); changed(); };
  const api = {
    reset,
    get value() { return items.map((it) => ({ n: it.count.value, code: code(it) })); },
    get valid() { return items.every((it) => Number.isInteger(it.count.value) && it.count.value >= 1); },
    get total() { return items.reduce((a, it) => a + it.count.value, 0); },
    get cm() { return items.reduce((a, it) => a + L.toCm(it.count.value, gaugeOf(it).st), 0); },
    // Высоту ряда задают столбики с накидом, если они есть.
    get rowsPer10() { return p.gauge[items.some((it) => it.stitch.value === 'dc') ? 'dc' : 'sc'].rows; },
    el: h('div', { class: 'segments-box' }, list,
      h('button', {
        type: 'button', class: 'btn', onclick: () => {
          const last = code(items.at(-1));
          add({ n: 10, code: L.cellCode(L.stitchOf(last) === L.SC ? L.DC : L.SC, L.colorOf(last)) });
          changed();
          items.at(-1).count.focus();
        },
      }, icon('plus'), 'Додати інші стовпчики')),
  };
  api.init = () => reset(initial);
  return api;
}

// Участки формы: длина и ширина в конце. Пока ширину не трогали, она равна предыдущей.
function stageEditor(seg, isTurned) {
  const items = [];
  const list = h('div', { class: 'segments' });
  const total = h('p', { class: 'total', 'aria-live': 'polite' });
  const st = () => (seg.cm ? (seg.total / seg.cm) * 10 : project().gauge.dc.st);
  const sync = () => {
    let prev = seg.total;
    items.forEach((it, i) => {
      if (it.touched) it.width.sync(); else it.width.set(prev);
      it.rows.sync();
      const w = it.width.value;
      it.title.textContent = `${i + 1}. ${!w || w === prev ? 'Рівно' : w > prev ? 'Збільшення' : 'Зменшення'}`;
      it.side.hidden = !w || w === prev;
      const t = isTurned();
      it.rows.label(t ? 'Ширина ділянки' : 'Довжина');
      it.width.label(t ? 'Висота в кінці' : 'Ширина в кінці');
      it.side.options[1].textContent = t ? 'Лише знизу' : 'Лише зліва';
      it.side.options[2].textContent = t ? 'Лише зверху' : 'Лише справа';
      it.remove.hidden = items.length === 1;
      prev = w;
    });
    const n = items.reduce((a, it) => a + it.rows.value, 0);
    total.textContent = `Разом: ${rows(n)}, ${num(L.toCm(n, seg.rowsPer10))} см`;
  };
  const add = (count) => {
    const it = { touched: false, title: h('b', {}) };
    it.rows = linked('Довжина', 'рядів', count, () => seg.rowsPer10, () => sync());
    it.width = linked('Ширина в кінці', 'петель', seg.total, st, () => { it.touched = true; sync(); });
    it.side = h('select', { 'aria-label': 'З якого боку змінюється ширина' },
      [['both', 'З обох боків'], ['left', 'Лише зліва'], ['right', 'Лише справа']].map(([v, t]) => h('option', { value: v }, t)));
    it.remove = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Прибрати ділянку', onclick: () => { items.splice(items.indexOf(it), 1); it.el.remove(); sync(); } }, icon('close'));
    it.el = h('div', { class: 'segment' }, h('div', { class: 'segment-head stage-head' }, it.title, it.remove), it.rows.el, it.width.el, it.side);
    items.push(it);
    list.append(it.el);
  };
  add(40);
  return {
    sync,
    get value() { return items.map((it) => ({ h: it.rows.value, w: it.width.value, side: it.side.value })); },
    el: h('div', { class: 'segments-box' }, list, total,
      h('button', { type: 'button', class: 'btn', onclick: () => { add(10); sync(); items.at(-1).rows.focus(); } }, icon('plus'), 'Додати ділянку')),
  };
}

function partDialog(existing) {
  if (existing) { resizeDialog(existing); return; }
  const p = project();
  const name = h('input', { maxlength: 80, placeholder: 'Наприклад, спинка', autofocus: true });
  const total = h('p', { class: 'total', 'aria-live': 'polite' });
  // Следующие части обычно вяжут в ту же сторону, что и предыдущую.
  let turned = !!p.parts.at(-1)?.turned;
  const segTitle = h('legend', {}), formTitle = h('legend', {});
  const direction = (v, label) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: 'turned', checked: turned === v, onchange: () => { turned = v; refresh(); } }), label);
  const seg = segmentEditor([{ n: 60, code: L.cellCode(L.DC, Math.min(ui.color, p.colors.length - 1)) }], () => {
    refresh();
  });
  const form = stageEditor(seg, () => turned);
  function refresh() {
    segTitle.textContent = `З чого складається ряд, ${turned ? 'знизу вгору' : 'зліва направо'}`;
    formTitle.textContent = `Форма, ${turned ? 'зліва направо' : 'знизу вгору'}`;
    total.textContent = `Перший ряд: ${sts(seg.total)}, ${num(seg.cm)} см`;
    form.sync();
  }
  seg.init();
  dialog('Нова частина', h('div', {},
    field('Назва', name),
    h('fieldset', {}, h('legend', {}, 'Як іде ряд'),
      h('div', { class: 'choices' }, direction(false, 'По ширині'), direction(true, 'По висоті'))),
    h('fieldset', {}, segTitle, seg.el),
    total,
    h('fieldset', {}, formTitle, form.el),
    h('p', { class: 'note' }, 'Коли петель у ряду стає більше або менше, змінюється найбільша група стовпчиків, решта лишається як є. Окремі ряди можна змінити потім кнопкою «Склад ряду», а пройму й горловину вирізати клітинками «Немає петлі».')), {
    submit: 'Створити частину',
    onSubmit: () => {
      const n = name.value.trim(), w = seg.total, stages = form.value;
      if (!n) return 'Напиши назву частини.';
      if (!seg.valid) return 'Кількість петель: ціле число від 1.';
      for (const s of stages) {
        const msg = sizeError(w, s.h) || sizeError(s.w, s.h);
        if (msg) return msg;
      }
      const msg = sizeError(L.shape(w, stages).w, stages.reduce((a, s) => a + s.h, 0));
      if (msg) return `Уся частина завелика. ${msg}`;
      const created = L.newPart({ name: n, bottomW: w, segments: seg.value, stages, turned });
      p.parts.push(created);
      state.partId = created.id;
      state.mode = 'plan';
      save();
      render();
    },
  });
}
function sizeError(w, len) {
  const ok = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
  if (!ok(w, L.MAX_W)) return `Петель у ряду: ціле число від 1 до ${L.MAX_W}.`;
  if (!ok(len, L.MAX_H)) return `Рядів: ціле число від 1 до ${L.MAX_H}.`;
  return '';
}

function resizeDialog(q) {
  const p = project();
  let stitch = mainStitch(q);
  const g = () => p.gauge[stitch === L.SC ? 'sc' : 'dc'];
  const name = h('input', { value: q.name, maxlength: 80 });
  const width = linked('Петлі в ряду', 'петель', q.w, () => g().st);
  const height = linked('Ряди', 'рядів', q.h, () => g().rows);
  const radio = (v, label) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: 'stitch', checked: stitch === v, onchange: () => { stitch = v; width.sync(); height.sync(); } }),
    icon(v === L.SC ? 'sc' : 'dc'), label);
  const color = h('select', {}, p.colors.map((c, i) => h('option', { value: i }, c.name)));
  dialog('Назва й розмір', h('div', {},
    field('Назва', name), width.el, height.el,
    h('fieldset', {}, h('legend', {}, `Петлі, що додаються ${q.turned ? 'зверху' : 'справа'}`),
      h('div', { class: 'choices' }, radio(L.DC, 'З накидом'), radio(L.SC, 'Без накиду'))),
    field('Їхній колір', color),
    h('p', { class: 'note' }, `Нові ряди додаються ${q.turned ? 'справа' : 'зверху'} й повторюють склад останнього ряду. Малюнок і прогрес решти клітинок збережуться.`)), {
    onSubmit: () => {
      const n = name.value.trim(), w = width.value, len = height.value;
      if (!n) return 'Напиши назву частини.';
      const msg = sizeError(w, len);
      if (msg) return msg;
      const changed = w !== q.w || len !== q.h;
      p.parts[p.parts.indexOf(q)] = { ...(changed ? L.resizePart(q, w, len, L.cellCode(stitch, +color.value)) : q), name: n };
      if (changed) history.delete(q.id);
      save();
      render();
    },
  });
}

// Меняет состав одного или нескольких рядов в готовом плане.
function rowsDialog() {
  const q = part();
  const from = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: q.h, value: 1 });
  const to = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: q.h, value: q.h });
  const total = h('p', { class: 'total', 'aria-live': 'polite' });
  const valid = (v) => Number.isInteger(v) && v >= 1 && v <= q.h;
  const inRow = () => (valid(+from.value) ? L.rowInfo(q, +from.value - 1, project().gauge).total : 0);
  const update = () => {
    const diff = seg.total - inRow();
    total.textContent = `Разом: ${sts(seg.total)}, ${num(seg.cm)} см`
      + (diff ? `. ${diff > 0 ? 'Додасться' : 'Забереться'} ${num(Math.abs(diff))} п.` : '');
    sideField.hidden = !diff;
  };
  const side = h('select', {}, [['end', q.turned ? 'Зверху' : 'Справа'], ['start', q.turned ? 'Знизу' : 'Зліва']].map(([v, t]) => h('option', { value: v }, t)));
  const sideField = field('З якого краю змінити кількість петель', side);
  const seg = segmentEditor([], update);
  const loadRow = () => {
    const now = inRow() ? L.rowSegments(q, +from.value - 1) : [];
    // Пёстрый ряд не разворачиваем в десятки участков.
    seg.reset(now.length && now.length <= 12 ? now : [{ n: inRow() || 1, code: now[0]?.code ?? L.cellCode(L.DC, 0) }]);
  };
  from.addEventListener('change', loadRow);
  loadRow();
  dialog('Склад ряду', h('div', {},
    h('div', { class: 'pair' }, field('Від ряду', from), field('До ряду', to)),
    h('fieldset', {}, h('legend', {}, `Стовпчики ${q.turned ? 'знизу вгору' : 'зліва направо'}`), seg.el),
    total, sideField,
    h('p', { class: 'note' }, 'Петель може бути скільки завгодно, полотно розшириться саме. Якщо вибрати кілька рядів, у кожному додасться або забереться однакова кількість петель. Вирізи й прогрес збережуться.')), {
    submit: 'Застосувати',
    onSubmit: () => {
      const a = +from.value, b = +to.value;
      if (!valid(a) || !valid(b) || a > b) return `Ряди: від 1 до ${q.h}, перший не більший за останній.`;
      if (!seg.valid) return 'Кількість петель: ціле число від 1.';
      const next = L.composeRows(q, a - 1, b - 1, seg.value, side.value);
      if (!next) return `Полотно завелике: у ряду може бути до ${L.MAX_W} петель.`;
      const before = canvasOf(q);
      Object.assign(q, next);
      commit(before);
      grid.layout();
    },
  });
}
function mainStitch(q) {
  let dc = 0, sc = 0;
  for (const code of q.cells) if (code) L.stitchOf(code) === L.SC ? sc++ : dc++;
  return sc > dc ? L.SC : L.DC;
}

function colorDialog(index) {
  const p = project(), c = p.colors[index];
  const hex = h('input', { type: 'color', value: c?.hex ?? '#c4285a' });
  const name = h('input', { value: c?.name ?? '', maxlength: 80, placeholder: 'Наприклад, бордо' });
  const canRemove = c && p.colors.length > 1 && !L.colorUsed(p, index);
  const d = dialog(c ? 'Змінити колір' : 'Новий колір', h('div', {},
    field('Колір пряжі', hex), field('Назва', name),
    c && h('p', { class: 'note' }, canRemove ? 'Цей колір поки ніде не використовується.' : 'Колір зміниться в усіх частинах, де він використовується.')), {
    extra: canRemove && h('button', {
      type: 'button', class: 'btn quiet left',
      onclick: () => { L.removeColor(p, index); ui.color = 0; history.clear(); save(); d.close(); render(); },
    }, 'Видалити'),
    onSubmit: () => {
      const next = { hex: hex.value, name: name.value.trim() || `Колір ${(c ? index : p.colors.length) + 1}` };
      if (c) p.colors[index] = next;
      else ui.color = p.colors.push(next) - 1;
      save();
      render();
    },
  });
}

// --- Резервная копия ---
function exportFile() {
  const blob = new Blob([JSON.stringify(L.serialize(state.projects))], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: `petli-${new Date().toLocaleDateString('sv')}.crochet.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function importFile() {
  const input = h('input', { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    let incoming;
    try {
      incoming = L.deserialize(JSON.parse(await input.files[0].text()));
    } catch (err) {
      console.error(err);
      toast('Файл не відкрився. Потрібен файл, завантажений із цього застосунку.');
      return;
    }
    const run = () => {
      for (const p of incoming) {
        const i = state.projects.findIndex((q) => q.id === p.id);
        if (i < 0) state.projects.push(p); else state.projects[i] = p;
      }
      if (incoming.length) state.projectId = incoming[0].id;
      history.clear();
      save();
      render();
      toast('Схеми завантажено.');
    };
    const same = incoming.filter((p) => state.projects.some((q) => q.id === p.id)).map((p) => `«${p.name}»`);
    if (same.length) confirmDialog('Замінити проєкти?', `На цьому пристрої вже є ${same.join(', ')}. Версія з файлу замінить їх разом із прогресом.`, 'Замінити', run);
    else run();
  });
  input.click();
}

// --- Главный экран ---
function thumb(q, colors) {
  const [cols, lines] = L.viewSize(q);
  const k = Math.max(1, Math.ceil(Math.max(cols, lines) / 120));
  const c = h('canvas', { width: Math.ceil(cols / k), height: Math.ceil(lines / k), 'aria-hidden': 'true' });
  const ctx = c.getContext('2d');
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const [st, r] = L.fromView(q, x * k, y * k);
    const i = r * q.w + st, code = q.cells[i];
    if (!code) continue;
    ctx.globalAlpha = q.done[i] ? 1 : 0.28;
    ctx.fillStyle = colors[L.colorOf(code)].hex;
    ctx.fillRect(x, y, 1, 1);
  }
  return h('div', { class: 'thumb' }, c);
}
const bar = (pct) => h('div', { class: 'bar' }, h('div', { style: `width:${pct}%` }));

function renderHome() {
  const p = project();
  if (!p) {
    $app.replaceChildren(h('main', { class: 'home welcome' },
      h('h1', {}, 'Що в’яжемо?'),
      h('p', {}, 'Одна клітинка на схемі дорівнює одній петлі. Намалюй план кожної частини, а потім зафарбовуй те, що вже зв’язано.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => createProject('Кардиган') }, 'Створити проєкт'),
        h('button', { class: 'btn', onclick: importFile }, 'Відкрити з файлу'))));
    return;
  }
  const stats = p.parts.map((q) => L.partStats(q, p.gauge));
  const done = stats.reduce((a, s) => a + s.done, 0), total = stats.reduce((a, s) => a + s.total, 0);
  const pct = L.percent(done, total);
  const pick = h('select', { class: 'project-pick', 'aria-label': 'Проєкт', onchange: (e) => { state.projectId = e.target.value; ui.color = 0; save(); render(); } },
    state.projects.map((q) => h('option', { value: q.id }, q.name)));
  pick.value = p.id;
  const g = p.gauge;

  $app.replaceChildren(h('main', { class: 'home' },
    h('header', { class: 'home-head' },
      state.projects.length > 1 ? pick : h('h1', {}, p.name),
      h('button', { class: 'icon-btn', 'aria-label': 'Меню проєкту', onclick: projectMenu }, icon('more'))),
    total > 0 && h('section', { class: 'overall', 'aria-label': 'Загальний прогрес' },
      h('strong', {}, `${pct}%`),
      h('div', {}, bar(pct), h('span', {}, `Зв’язано ${num(done)} із ${plural(total, 'петлі', 'петель', 'петель')}`))),
    h('button', { class: `gauge ${p.gaugeSet ? '' : 'todo'}`, onclick: () => gaugeDialog() },
      h('b', {}, p.gaugeSet ? 'Щільність у 10 см' : 'Вкажи щільність свого зразка'),
      h('span', {}, `З накидом: ${num(g.dc.st)} п. × ${num(g.dc.rows)} р.`),
      h('span', {}, `Без накиду: ${num(g.sc.st)} п. × ${num(g.sc.rows)} р.`),
      !p.gaugeSet && h('span', {}, 'Зараз стоять приблизні числа, тому сантиметри можуть не збігтися.')),
    h('div', { class: 'section-head' }, h('h2', {}, 'Частини'),
      p.parts.length > 0 && h('button', { class: 'btn primary', onclick: () => partDialog() }, icon('plus'), 'Нова частина')),
    p.parts.length
      ? h('div', { class: 'parts' }, p.parts.map((q, i) => partCard(q, stats[i], p)))
      : h('div', { class: 'empty' },
        h('p', {}, 'Додай першу частину: спинку, пілочку або рукав.'),
        h('button', { class: 'btn primary', onclick: () => partDialog() }, icon('plus'), 'Нова частина'))));
}

// Размер так, как деталь видна на схеме: ширина × высота.
const sizeText = (q, s) => (q.turned
  ? [`${rows(s.rows)} × ${sts(s.maxStitches)}`, `${num(s.lengthCm)} × ${num(s.widthCm)} см`]
  : [`${sts(s.maxStitches)} × ${rows(s.rows)}`, `${num(s.widthCm)} × ${num(s.lengthCm)} см`]);

function partCard(q, s, p) {
  const pct = L.percent(s.done, s.total);
  return h('article', { class: 'part' },
    h('button', { class: 'part-open', onclick: () => openPart(q.id, s.done ? 'progress' : 'plan') },
      thumb(q, p.colors),
      h('span', { class: 'part-text' },
        h('b', {}, q.name),
        sizeText(q, s).map((t) => h('span', {}, t)),
        bar(pct), h('span', {}, `${pct}%`))),
    h('button', { class: 'icon-btn', 'aria-label': `Меню: ${q.name}`, onclick: () => partMenu(q) }, icon('more')));
}

function createProject(suggest) {
  nameDialog('Новий проєкт', suggest, 'Створити', (name) => {
    const p = L.newProject(name);
    state.projects.push(p);
    state.projectId = p.id;
    ui.color = 0;
    save();
    render();
    navigator.storage?.persist?.().catch(() => {});
  });
}

function projectMenu() {
  const p = project();
  menu(p.name, [
    ['Перейменувати', () => nameDialog('Назва проєкту', p.name, 'Зберегти', (n) => { p.name = n; save(); render(); })],
    ['Новий проєкт', () => createProject('')],
    ['Завантажити копію всіх схем', exportFile],
    ['Відкрити з файлу', importFile],
    ['Видалити проєкт', () => confirmDialog(`Видалити «${p.name}»?`, 'Проєкт, усі його частини та прогрес буде видалено. Повернути їх можна буде лише із завантаженої копії.', 'Видалити проєкт', () => {
      state.projects = state.projects.filter((q) => q !== p);
      state.projectId = state.projects[0]?.id ?? null;
      save();
      render();
    }), 'red'],
  ]);
}

function partMenu(q) {
  const p = project();
  const copy = (mirror) => nameDialog(mirror ? 'Дзеркальна копія' : 'Копія частини', `${q.name} 2`, 'Створити копію', (n) => {
    p.parts.splice(p.parts.indexOf(q) + 1, 0, L.copyPart(q, n, mirror));
    state.partId = null;
    save();
    render();
  });
  menu(q.name, [
    ['Назва й розмір', () => partDialog(q)],
    ['Зробити копію', () => copy(false)],
    ['Зробити дзеркальну копію', () => copy(true)],
    ['Скинути прогрес', () => confirmDialog('Скинути прогрес?', `Усі зафарбовані клітинки частини «${q.name}» стануть незв’язаними. План залишиться.`, 'Скинути', () => {
      q.done.fill(0);
      history.delete(q.id);
      save();
      render();
    })],
    ['Видалити частину', () => confirmDialog(`Видалити «${q.name}»?`, 'План і прогрес цієї частини буде видалено без можливості повернути.', 'Видалити частину', () => {
      p.parts = p.parts.filter((x) => x !== q);
      history.delete(q.id);
      state.partId = null;
      save();
      render();
    }), 'red'],
  ]);
}

// --- Экран части ---
function openPart(id, mode) {
  state.partId = id;
  state.mode = mode;
  render();
}

function valueFor(i, on) {
  const q = part(), cell = q.cells[i], done = q.done[i];
  if (state.mode === 'progress') return [cell, cell && on ? 1 : 0];
  if (ui.stitch === 'empty') return [0, 0];
  if (ui.stitch === 'color') return cell ? [L.cellCode(L.stitchOf(cell), ui.color), done] : [0, 0];
  return [L.cellCode(ui.stitch === 'sc' ? L.SC : L.DC, ui.color), done];
}

const hist = () => {
  const id = state.partId;
  if (!history.has(id)) history.set(id, { undo: [], redo: [] });
  return history.get(id);
};
const canvasOf = ({ w, h: height, cells, done }) => ({ w, h: height, cells, done });
// changes: Map(клетка -> [код, связана]) или вся сетка { w, h, cells, done } до изменения.
function commit(changes) {
  const hs = hist();
  hs.undo.push(changes);
  if (hs.undo.length > 100) hs.undo.shift();
  hs.redo = [];
  afterEdit();
}
function step(from, to) {
  const hs = hist(), changes = hs[from].pop(), q = part();
  if (!changes) return;
  if (!(changes instanceof Map)) { // менялся размер сетки: возвращаем её целиком
    hs[to].push(canvasOf(q));
    Object.assign(q, changes);
    afterEdit();
    grid.layout();
    return;
  }
  const back = new Map();
  for (const [i, [cell, done]] of changes) {
    back.set(i, [q.cells[i], q.done[i]]);
    q.cells[i] = cell;
    q.done[i] = done;
  }
  hs[to].push(back);
  afterEdit();
}
function afterEdit() {
  saveSoon();
  updateEditor();
  grid.draw();
}
function finishRow() {
  const q = part(), r = editor.stats.currentRow, changes = new Map();
  if (r < 0) return;
  for (let i = r * q.w; i < (r + 1) * q.w; i++) {
    if (q.cells[i] && !q.done[i]) { changes.set(i, [q.cells[i], 0]); q.done[i] = 1; }
  }
  commit(changes);
  if (editor.stats.currentRow < 0) toast(`«${q.name}» зв’язано повністю!`);
}

function turnPart() {
  const q = part();
  q.turned = !q.turned;
  save();
  render();
  toast(q.turned ? 'Тепер ряд іде знизу вгору, а нові ряди додаються праворуч.' : 'Тепер ряд іде зліва направо, а нові ряди додаються зверху.');
}

const editor = {};
function renderEditor() {
  const q = part(), p = project(), progress = state.mode === 'progress';
  ui.color = Math.min(ui.color, p.colors.length - 1);
  if (progress && ui.tool === 'area') ui.tool = 'cell';
  const set = (key, value) => () => { ui[key] = value; if (key === 'color' && ui.stitch === 'empty') ui.stitch = 'color'; renderEditor.tools(); };
  const toggle = (key, value, label) => h('button', { class: 'tool', 'aria-pressed': String(ui[key] === value), onclick: set(key, value) },
    icon(value), h('span', {}, label));
  const mode = (m, label) => h('button', { 'aria-pressed': String(state.mode === m), onclick: () => { state.mode = m; render(true); } }, label);

  editor.info = h('p', { class: 'info' });
  editor.undo = h('button', { class: 'icon-btn', 'aria-label': 'Скасувати дію', onclick: () => step('undo', 'redo') }, icon('undo'));
  editor.redo = h('button', { class: 'icon-btn', 'aria-label': 'Повторити дію', onclick: () => step('redo', 'undo') }, icon('redo'));
  editor.finish = h('button', { class: 'btn primary finish', onclick: finishRow });
  editor.barHost = h('div', { class: 'head-bar' });
  const tools = h('div', { class: 'tools' });
  const host = h('div', { class: 'grid', tabindex: 0, 'aria-label': 'Схема' });

  renderEditor.tools = () => {
    tools.replaceChildren(...[
      !progress && h('div', { class: 'group', role: 'group', 'aria-label': 'Петля' },
        toggle('stitch', 'dc', 'З накидом'), toggle('stitch', 'sc', 'Без накиду'), toggle('stitch', 'color', 'Лише колір'), toggle('stitch', 'empty', 'Немає петлі')),
      !progress && h('div', { class: 'group colors', role: 'group', 'aria-label': 'Колір' },
        p.colors.map((c, i) => h('button', {
          class: 'swatch', style: `--c:${c.hex}`, title: c.name, 'aria-label': c.name,
          'aria-pressed': String(ui.color === i && ui.stitch !== 'empty'), onclick: set('color', i),
        })),
        p.colors.length < L.MAX_COLORS && h('button', { class: 'swatch add', 'aria-label': 'Додати колір', onclick: () => colorDialog() }, icon('plus')),
        h('button', { class: 'link', onclick: () => colorDialog(ui.color) }, 'Змінити колір')),
      h('div', { class: 'group', role: 'group', 'aria-label': 'Чим зафарбовувати' },
        toggle('tool', 'cell', 'Клітинка'), toggle('tool', 'row', 'Ряд'), !progress && toggle('tool', 'area', 'Область'), toggle('tool', 'hand', 'Рухати')),
      !progress && h('button', { class: 'btn compose', onclick: rowsDialog }, icon('rows'), 'Склад ряду'),
      progress && editor.finish,
    ].filter(Boolean));
  };
  renderEditor.tools();

  $app.replaceChildren(h('main', { class: 'editor' },
    h('header', {},
      h('button', { class: 'icon-btn', 'aria-label': 'До списку частин', onclick: () => { state.partId = null; render(); } }, icon('back')),
      h('h1', {}, q.name),
      h('div', { class: 'modes', role: 'group', 'aria-label': 'Режим' }, mode('plan', 'План'), mode('progress', 'Прогрес')),
      h('button', { class: 'icon-btn', 'aria-label': 'Меню частини', onclick: () => partMenu(part()) }, icon('more')),
      editor.barHost),
    h('div', { class: 'sub' }, editor.info,
      h('div', { class: 'sub-btns' }, editor.undo, editor.redo,
        h('button', { class: 'icon-btn', 'aria-label': 'Повернути полотно', title: 'Повернути полотно', onclick: turnPart }, icon('turn')),
        h('button', { class: 'icon-btn', 'aria-label': 'Дрібніше', onclick: () => grid.zoom(grid.size / 1.3) }, icon('minus')),
        h('button', { class: 'icon-btn', 'aria-label': 'Більше', onclick: () => grid.zoom(grid.size * 1.3) }, icon('plus')),
        h('button', { class: 'icon-btn', 'aria-label': 'Показати повністю', onclick: () => grid.fit() }, icon('fit')))),
    host, tools));

  grid = new Grid(host, {
    getPart: part,
    getColors: () => project().colors,
    getGauge: () => project().gauge,
    getMode: () => state.mode,
    getTool: () => ui.tool,
    getCurrentRow: () => editor.stats.currentRow,
    valueFor,
    onChange: commit,
  });
  updateEditor();
}

function updateEditor() {
  const q = part(), g = project().gauge, s = (editor.stats = L.partStats(q, g)), hs = hist();
  const pct = L.percent(s.done, s.total);
  editor.undo.disabled = !hs.undo.length;
  editor.redo.disabled = !hs.redo.length;
  editor.barHost.replaceChildren(bar(pct));
  grid?.canvas.setAttribute('aria-label', `${q.name}: ${rows(s.rows)}, зв’язано ${pct}%`);
  if (state.mode === 'plan') {
    editor.info.textContent = sizeText(q, s).join(', ');
    return;
  }
  const r = s.currentRow;
  if (r < 0) {
    editor.info.textContent = s.total ? `Готово: ${num(s.lengthCm)} см, ${rows(s.rows)}` : 'У плані поки немає петель';
  } else {
    const row = L.rowInfo(q, r, g);
    editor.info.textContent = `${pct}%, зв’язано ${num(s.doneCm)} із ${num(s.lengthCm)} см. Ряд ${r + 1}: ${row.done} із ${row.total} п.`;
  }
  editor.finish.disabled = r < 0;
  editor.finish.replaceChildren(icon('check'), r < 0 ? 'Усе зв’язано' : `Ряд ${r + 1} готовий`);
}

function render(keepView) {
  const view = keepView && grid ? [grid.size, grid.host.scrollLeft, grid.host.scrollTop] : null;
  grid?.destroy();
  grid = null;
  if (!part()) { state.partId = null; renderHome(); return; }
  renderEditor();
  if (view) {
    grid.size = view[0];
    grid.layout();
    [, grid.host.scrollLeft, grid.host.scrollTop] = view;
  } else if (state.mode === 'progress' && editor.stats.currentRow >= 0) {
    grid.fit();
    grid.goToRow(editor.stats.currentRow);
  } else grid.fit();
}

addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || !grid || document.querySelector('dialog')) return;
  e.preventDefault();
  if (e.shiftKey) step('redo', 'undo'); else step('undo', 'redo');
});

try {
  load();
  render();
} catch (err) {
  console.error(err);
  // Не затираем нечитаемые данные: откладываем их под отдельным ключом.
  localStorage.setItem(`${KEY}-damaged-${Date.now()}`, localStorage.getItem(KEY));
  localStorage.removeItem(KEY);
  render();
  toast('Збережені схеми не прочиталися. Їх не видалено; відкрий останню завантажену копію.');
}
