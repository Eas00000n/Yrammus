'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('../src/yrammus.js');
const S = require('../fixtures/samples.js');

test('比例：可整除的目标正好命中', function () {
  for (const text of [S.essay, S.essay2, S.news, S.idioms, S.numbers]) {
    const n = Y.countChars(text);
    const r0 = Y.plan(text, { target: 300 });
    for (const t of [150, 200, 250, 300]) {
      const goal = Math.round(n * t / 100);
      const maxChars = r0.range.maxChars;
      if (goal > maxChars) continue;
      const r = Y.expand(text, { target: t });
      assert.equal(r.outputChars, goal, t + '% 应命中 ' + goal + ' 字，实际 ' + r.outputChars);
      assert.equal(r.hit, true);
      if (n * t % 100 === 0) assert.equal(r.ratio, t);
    }
  }
});

test('比例：不可整除时取最接近的整数字数', function () {
  const n = Y.countChars(S.essay); // 136
  const r = Y.expand(S.essay, { target: 123 });
  assert.equal(r.outputChars, Math.round(n * 1.23));
  assert.ok(Math.abs(r.ratio - 123) <= 100 / n / 2 + 1e-9);
});

test('比例：超出容限时在生成前失败', function () {
  assert.throws(function () { Y.expand(S.essay, { target: 5000, tolerance: 1 }); }, function (e) {
    assert.equal(e.code, 'TOLERANCE');
    assert.ok(e.detail.report.ratio < 5000);
    assert.equal(e.detail.report.text, undefined, '失败时不得带出文本');
    return true;
  });
  assert.throws(function () { Y.plan(S.punct, { target: 300, tolerance: 0 }); }, /误差容限/);
});

test('比例：容限内则成功；容限为 0 且能命中时成功', function () {
  const r = Y.expand(S.essay, { target: 300, tolerance: 0 });
  assert.equal(r.ratio, 300);
  const r2 = Y.expand(S.essay, { target: 5000, tolerance: 5000 });
  assert.equal(r2.ratio, r2.range.maxRatio);
});

test('比例：最大化等于可达上限，且不低于任何目标的结果', function () {
  for (const text of [S.essay, S.essay2, S.news, S.emoji]) {
    const m = Y.expand(text, { maximize: true });
    assert.equal(m.ratio, m.range.maxRatio);
    assert.equal(m.mode, 'maximize');
    for (const t of [200, 300, 400]) assert.ok(Y.plan(text, { target: t }).outputChars <= m.outputChars);
  }
});

test('比例：最大化会递归展开（释义里的词继续展开）', function () {
  const m = Y.expand(S.essay, { maximize: true });
  assert.ok(m.depth >= 1);
  assert.ok(m.replacementList.some(function (rep) { return Y.sourceOf(rep.form).depth > 0; }));
});

test('比例：预估与生成的数字完全一致，预估不产出文本', function () {
  for (const mode of [{ target: 180 }, { target: 300 }, { maximize: true }]) {
    const p = Y.plan(S.essay2, mode);
    const c = Y.expand(S.essay2, mode);
    assert.equal(p.text, undefined);
    for (const k of ['originalChars', 'outputChars', 'ratio', 'replacements', 'candidates', 'escapes']) assert.equal(p[k], c[k], k);
    assert.deepEqual(p.range, c.range);
  }
});

test('比例：参数校验', function () {
  assert.throws(function () { Y.plan('你好', { target: 50 }); }, function (e) { return e.code === 'ARG'; });
  assert.throws(function () { Y.plan('你好', { target: 'abc' }); }, function (e) { return e.code === 'ARG'; });
  assert.throws(function () { Y.plan('你好', { target: 200, tolerance: -1 }); }, function (e) { return e.code === 'ARG'; });
  assert.equal(Y.plan('你好', {}).target, 300, '默认目标 300%');
});
