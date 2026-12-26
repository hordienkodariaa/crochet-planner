import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';

const gauge = { dc: { st: 14, rows: 8 }, sc: { st: 20, rows: 16 } };
const dc = L.cellCode(L.DC, 0);
const sc = L.cellCode(L.SC, 1);

test('код клетки хранит тип и цвет', () => {
  for (const s of [L.DC, L.SC]) for (const c of [0, 1, 59]) {
    const code = L.cellCode(s, c);
    assert.ok(code > 0);
    assert.equal(L.stitchOf(code), s);
    assert.equal(L.colorOf(code), c);
  }
});

test('см и петли пересчитываются по плотности', () => {
  assert.equal(L.fromCm(50, 14), 70);
  assert.equal(L.toCm(70, 14), 50);
  assert.equal(L.fromCm(0.1, 14), 1);
});

test('деталь сужается от низа к верху', () => {
  const p = L.newPart({ name: 'Рукав', bottomW: 10, topW: 4, h: 7, code: dc });
  assert.equal(p.w, 10);
  assert.deepEqual([...Array(7).keys()].map((r) => L.rowInfo(p, r, gauge).total), [10, 9, 8, 7, 6, 5, 4]);
  assert.equal(L.newPart({ name: '', bottomW: 4, topW: 10, h: 2, code: dc }).w, 10);
});

test('размеры и прогресс учитывают тип петель и пустые клетки', () => {
  const p = L.newPart({ name: 'A', bottomW: 14, h: 3, code: dc });
  p.cells.fill(sc, 14, 28);
  p.cells.fill(0, 28, 42);
  p.done.fill(1, 0, 14);
  const s = L.partStats(p, gauge);
  assert.equal(s.total, 28);
  assert.equal(s.done, 14);
  assert.equal(s.rows, 2);
  assert.equal(s.rowsDone, 1);
  assert.equal(s.currentRow, 1);
  assert.equal(s.widthCm, 10);
  assert.equal(s.lengthCm, 1.25 + 0.625);
  assert.equal(s.doneCm, 1.25);
});

test('100% только когда всё готово', () => {
  assert.equal(L.percent(999, 1000), 99);
  assert.equal(L.percent(1000, 1000), 100);
  assert.equal(L.percent(0, 0), 0);
});

test('изменение размера сохраняет рисунок и прогресс', () => {
  const p = L.newPart({ name: 'A', bottomW: 3, h: 2, code: dc });
  p.cells[4] = sc; p.done[4] = 1;
  const q = L.resizePart(p, 5, 3, dc);
  assert.equal(q.cells[1 * 5 + 1], sc);
  assert.equal(q.done[1 * 5 + 1], 1);
  assert.equal(q.done.reduce((a, b) => a + b), 1);
});

test('зеркальная копия без прогресса, исходник не меняется', () => {
  const p = L.newPart({ name: 'A', bottomW: 3, h: 2, code: dc });
  p.cells[0] = 0; p.done[1] = 1;
  const q = L.copyPart(p, 'B', true);
  assert.deepEqual([...q.cells], [dc, dc, 0, dc, dc, dc]);
  assert.equal(p.cells[0], 0);
  assert.equal(q.done[1], 0);
});

test('удаляется только неиспользуемый цвет, остальные не сбиваются', () => {
  const pr = L.newProject('K');
  pr.colors.push({ name: 'Третий', hex: '#000000' });
  pr.parts.push(L.newPart({ name: 'A', bottomW: 1, h: 1, code: L.cellCode(L.SC, 2) }));
  assert.equal(L.removeColor(pr, 2), false);
  assert.equal(L.removeColor(pr, 0), true);
  assert.equal(L.colorOf(pr.parts[0].cells[0]), 1);
  assert.equal(L.stitchOf(pr.parts[0].cells[0]), L.SC);
});

test('ряд из разных столбиков: 12 без накида и 98 с накидом', () => {
  const segments = [{ n: 12, code: sc }, { n: 98, code: dc }];
  const p = L.newPart({ name: 'A', bottomW: 110, h: 3, segments });
  for (let r = 0; r < 3; r++) assert.deepEqual(L.rowSegments(p, r), segments);
  assert.deepEqual(L.rowSegments(L.resizePart(p, 110, 5, dc), 4), segments);
});

test('при сужении планка сохраняет число петель', () => {
  const p = L.newPart({ name: 'A', bottomW: 20, topW: 10, h: 2, segments: [{ n: 3, code: sc }, { n: 14, code: dc }, { n: 3, code: sc }] });
  assert.deepEqual(L.rowSegments(p, 1).map((s) => s.n), [3, 4, 3]);
  assert.equal(L.fitSegments([{ n: 5, code: sc }, { n: 9, code: dc }], 3).length, 3);
});

test('состав ряда меняет только выбранные ряды и не заполняет вырез', () => {
  const p = L.newPart({ name: 'A', bottomW: 6, h: 3, code: dc });
  p.cells[6 + 2] = 0;
  const q = L.composeRows(p, 1, 1, [{ n: 3, code: sc }, { n: 2, code: dc }]);
  assert.equal(q.w, 6);
  assert.deepEqual([...q.cells.slice(6, 12)], [sc, sc, 0, sc, dc, dc]);
  assert.deepEqual([...q.cells.slice(0, 6)], [...p.cells.slice(0, 6)]);
});

test('в ряд можно добавить петли с любого края, прогресс не сдвигается', () => {
  const p = L.newPart({ name: 'A', bottomW: 110, h: 3, segments: [{ n: 12, code: sc }, { n: 98, code: dc }] });
  p.done[0] = 1;
  const more = [{ n: 17, code: sc }, { n: 98, code: dc }];
  const end = { ...p, ...L.composeRows(p, 0, 2, more, 'end') };
  assert.equal(end.w, 115);
  for (let r = 0; r < 3; r++) assert.deepEqual(L.rowSegments(end, r), more);
  assert.equal(end.done[0], 1);
  const start = { ...p, ...L.composeRows(p, 0, 0, more, 'start') };
  assert.equal(start.w, 115);
  assert.equal(start.done.indexOf(1), 5);
  assert.deepEqual(L.rowSegments(start, 0), more);
  assert.deepEqual([...start.cells.slice(115, 121)], [0, 0, 0, 0, 0, sc]);
});

test('петли можно убрать, форма остальных рядов сохраняется', () => {
  const p = L.newPart({ name: 'A', bottomW: 10, h: 3, stages: [{ h: 3, w: 14, side: 'right' }], code: dc });
  p.done.fill(1);
  const q = { ...p, ...L.composeRows(p, 0, 2, [{ n: 8, code: dc }]) };
  assert.deepEqual([0, 1, 2].map((r) => L.rowInfo(q, r, gauge).total), [8, 10, 12]);
  assert.equal(q.done.reduce((a, b) => a + b), 30);
});

test('слишком широкий ряд отклоняется, пустой заполняется', () => {
  const p = L.newPart({ name: 'A', bottomW: 5, h: 2, code: dc });
  assert.equal(L.composeRows(p, 0, 1, [{ n: L.MAX_W + 1, code: dc }]), null);
  p.cells.fill(0, 0, 5);
  const q = { ...p, ...L.composeRows(p, 0, 0, [{ n: 7, code: sc }]) };
  assert.equal(L.rowInfo(q, 0, gauge).total, 7);
  assert.equal(L.rowInfo(q, 1, gauge).total, 5);
});

test('спинка расширяется, идёт ровно и сужается', () => {
  const p = L.newPart({ name: 'Спинка', bottomW: 10, segments: [{ n: 2, code: sc }, { n: 8, code: dc }], stages: [{ h: 5, w: 18 }, { h: 3, w: 18 }, { h: 4, w: 10 }] });
  assert.equal(p.h, 12);
  assert.equal(p.w, 18);
  const widths = [...Array(12).keys()].map((r) => L.rowInfo(p, r, gauge).total);
  assert.deepEqual(widths, [10, 12, 14, 16, 18, 18, 18, 18, 16, 14, 12, 10]);
  for (let r = 0; r < 12; r++) assert.equal(L.rowSegments(p, r)[0].n, 2);
  assert.equal(p.cells.slice(0, 18).findIndex(Boolean), 4);
});

test('форма меняется только с одного края', () => {
  const right = L.shape(10, [{ h: 3, w: 10 }, { h: 5, w: 5, side: 'right' }]);
  assert.equal(right.w, 10);
  assert.ok(right.rows.every((r) => r.start === 0));
  const left = L.shape(10, [{ h: 5, w: 14, side: 'left' }, { h: 4, w: 6, side: 'left' }]);
  assert.equal(left.w, 14);
  assert.ok(left.rows.every((r) => r.start + r.width === 14));
});

test('повёрнутое полотно: ряд идёт снизу вверх, ряд 1 слева', () => {
  const p = L.newPart({ name: 'A', bottomW: 5, h: 3, code: dc, turned: true });
  assert.deepEqual(L.viewSize(p), [3, 5]);
  assert.deepEqual(L.fromView(p, 0, 4), [0, 0]);
  assert.deepEqual(L.fromView(p, 2, 0), [4, 2]);
  p.cells[0] = 0;
  const m = L.copyPart(p, 'B', true);
  assert.equal(m.cells[2 * 5], 0);
  assert.equal(m.cells[0], dc);
  assert.equal(m.turned, true);
  assert.equal(L.resizePart(p, 5, 4, dc).turned, true);
  const pr = L.newProject('K');
  pr.parts.push(p);
  const file = L.serialize([pr]);
  assert.equal(L.deserialize(file)[0].parts[0].turned, true);
  delete file.projects[0].parts[0].turned;
  assert.equal(L.deserialize(file)[0].parts[0].turned, false);
});

test('линия без пропусков', () => {
  assert.deepEqual(L.line(0, 0, 3, 0), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  assert.deepEqual(L.line(2, 2, 2, 2), [[2, 2]]);
});

test('сохранение и загрузка без потерь', () => {
  const pr = L.newProject('Кардиган');
  const p = L.newPart({ name: 'Спинка', bottomW: 9, topW: 5, h: 6, code: sc });
  p.done[4] = 1;
  pr.parts.push(p);
  const back = L.deserialize(JSON.parse(JSON.stringify(L.serialize([pr]))));
  assert.deepEqual(back, [pr]);
});

test('повреждённый файл отклоняется', () => {
  assert.throws(() => L.deserialize({}));
  const pr = L.newProject('K');
  pr.parts.push(L.newPart({ name: 'A', bottomW: 2, h: 2, code: dc }));
  const broken = (f) => { const d = JSON.parse(JSON.stringify(L.serialize([pr]))); f(d.projects[0]); return d; };
  assert.throws(() => L.deserialize(broken((p) => { p.parts[0].cells = '1*3'; })));
  assert.throws(() => L.deserialize(broken((p) => { p.parts[0].cells = '99*4'; })));
  assert.throws(() => L.deserialize(broken((p) => { p.parts[0].w = 1e9; })));
  assert.throws(() => L.deserialize(broken((p) => { p.colors[0].hex = 'red'; })));
  assert.throws(() => L.deserialize(broken((p) => { p.gauge.dc.st = 0; })));
});
