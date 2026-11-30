'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('../src/yrammus.js');

// 固定种子的伪随机数，失败可复现
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const SOURCES = Y.table.sources();
const FORMS = Y.table.forms().map(function (f) { return f.form; });
const NON_NUM_FORMS = Y.table.forms().filter(function (f) { return f.kind !== 'num'; }).map(function (f) { return f.form; });
const PUNCT = '，。！？、；：“”‘’（）《》…—,.!?;:()-%/'.split('');
const FILLER = '的了是在我你他她们这那有和就也都很不要会去来说看想上下里中大小天人一二三十百加减与之和积半'.split('');
const EMOJI = ['😀', '👍🏽', '👨‍👩‍👧', '🇨🇳', '☀️', '🐼'];
const SPACES = [' ', '\n', '\t', '\r\n', '　'];
const ASCII = ['GDP', 'NBA', 'WTO', 'abc', 'Hello', 'x', 'A4', 'v2'];

function piece(rnd) {
  const k = rnd();
  if (k < 0.30) return SOURCES[Math.floor(rnd() * SOURCES.length)];
  if (k < 0.38) return NON_NUM_FORMS[Math.floor(rnd() * NON_NUM_FORMS.length)];
  if (k < 0.41) return FORMS[Math.floor(rnd() * FORMS.length)];
  if (k < 0.53) return PUNCT[Math.floor(rnd() * PUNCT.length)];
  if (k < 0.63) return String(Math.floor(rnd() * (rnd() < 0.8 ? 120 : 3000)));
  if (k < 0.85) {
    let s = '';
    const n = 1 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) s += FILLER[Math.floor(rnd() * FILLER.length)];
    return s;
  }
  if (k < 0.90) return EMOJI[Math.floor(rnd() * EMOJI.length)];
  if (k < 0.95) return SPACES[Math.floor(rnd() * SPACES.length)];
  return ASCII[Math.floor(rnd() * ASCII.length)];
}

test('模糊：随机拼接 4000 条文本，要么严格往返，要么以 COLLISION 正确拒绝', function () {
  const rnd = mulberry32(20261130);
  let ok = 0, refused = 0, replaced = 0, clean = 0, escaped = 0;
  for (let n = 0; n < 4000; n++) {
    let text = '';
    const len = 1 + Math.floor(rnd() * 14);
    for (let i = 0; i < len; i++) text += piece(rnd);
    const mode = rnd() < 0.2 ? { maximize: true } : { target: 100 + Math.floor(rnd() * 600) };
    // “干净”的原文：还原器读它时一个展开形式也碰不到。这类原文绝不允许被拒绝。
    const isClean = Y.restore(text).text === text;
    if (isClean) clean++;
    let r;
    try {
      r = Y.expand(text, mode);
    } catch (e) {
      assert.ok(!isClean, 'case ' + n + ': 干净的原文被拒绝了：' + JSON.stringify(text));
      assert.equal(e.name, 'YrammusError', 'case ' + n + ': ' + JSON.stringify(text) + '\n' + (e && e.stack));
      assert.equal(e.code, 'COLLISION', 'case ' + n + ': ' + JSON.stringify(text) + ' ' + e.message);
      assert.notEqual(Y.restore(text).text, text, 'case ' + n + ': 原文本身不会被误还原，却被拒绝了：' + JSON.stringify(text));
      assert.ok(text.indexOf(e.detail.text) >= 0);
      refused++;
      continue;
    }
    assert.equal(Y.restore(r.text).text, text, 'case ' + n + ': ' + JSON.stringify(text) + ' ' + JSON.stringify(mode));
    assert.equal(r.outputChars, Y.countChars(r.text));
    ok++;
    replaced += r.replacements;
    if (!isClean) escaped++;
  }
  // 不能靠“全部拒绝”来通过测试
  assert.equal(ok + refused, 4000);
  assert.ok(ok >= clean, '干净原文必须全部成功');
  assert.ok(clean > 1500, '干净样本过少：' + clean);
  assert.ok(escaped > 200, '含冲突但被成功打断的样本过少：' + escaped);
  assert.ok(replaced > 3000, '替换处数过少：' + replaced);
  console.log('  模糊测试：4000 条中，干净原文 ' + clean + ' 条（全部往返成功）；含冲突原文 ' + (4000 - clean) +
    ' 条，其中打断后往返成功 ' + escaped + ' 条、正确拒绝 ' + refused + ' 条；共替换 ' + replaced + ' 处');
});

test('模糊：只由原词和标点组成的文本永远不会被拒绝', function () {
  const rnd = mulberry32(42);
  // 原词里不含任何展开形式时才成立；先确认这个前提
  for (const s of SOURCES) assert.equal(Y.restore(s).text, s, '原词本身就会被还原器改动：' + s);
  for (let n = 0; n < 1500; n++) {
    let text = '';
    const len = 1 + Math.floor(rnd() * 20);
    for (let i = 0; i < len; i++) text += rnd() < 0.75 ? SOURCES[Math.floor(rnd() * SOURCES.length)] : PUNCT[Math.floor(rnd() * PUNCT.length)];
    if (Y.restore(text).text !== text) continue; // 拼接后碰巧组成了展开形式，交给上一个测试
    const r = Y.expand(text, rnd() < 0.5 ? { maximize: true } : { target: 100 + Math.floor(rnd() * 400) });
    assert.equal(Y.restore(r.text).text, text, JSON.stringify(text));
  }
});
