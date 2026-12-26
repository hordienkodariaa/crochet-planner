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
