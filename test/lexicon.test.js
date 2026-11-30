'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const LEX = require('../src/lexicon.js');
const Y = require('../src/yrammus.js');

/** 直接解析原始词表（不经过核心的去重逻辑），用于独立核对。 */
function rawEntries() {
  const out = [];
  for (const [kind, block] of [['word', LEX.WORDS], ['idiom', LEX.IDIOMS], ['abbr', LEX.ABBREVIATIONS]]) {
    for (const line of block.split('\n')) {
      const l = line.trim();
      if (!l || l[0] === '#') continue;
      const eq = l.indexOf('=');
      out.push({ kind: kind, src: l.slice(0, eq), forms: l.slice(eq + 1).split('|') });
    }
  }
  return out;
}

const CN = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function parseCn(s) {
  let total = 0, cur = 0;
  for (const ch of s) {
    if (ch in CN) cur = CN[ch];
    else if (ch === '十') { total += (cur || 1) * 10; cur = 0; }
    else if (ch === '百') { total += cur * 100; cur = 0; }
    else if (ch === '千') { total += cur * 1000; cur = 0; }
    else throw new Error('bad numeral ' + s);
  }
  return total + cur;
}
function evalNumberForm(f) {
  let m;
  if ((m = /^(.+)加一$/.exec(f))) return parseCn(m[1]) + 1;
  if ((m = /^(.+)减一$/.exec(f))) return parseCn(m[1]) - 1;
  if ((m = /^(.+)与(.+)之和$/.exec(f))) return parseCn(m[1]) + parseCn(m[2]);
  if ((m = /^(.+)与(.+)之积$/.exec(f))) return parseCn(m[1]) * parseCn(m[2]);
  if ((m = /^(.+)的一半$/.exec(f))) return parseCn(m[1]) / 2;
  throw new Error('unknown number form ' + f);
}

test('词表：核心构建时没有发现任何问题', function () {
  assert.deepEqual(Y.table.issues, []);
});

test('词表：规模', function () {
  const st = Y.table.stats;
  assert.ok(st.words >= 400, '词条 ' + st.words);
  assert.ok(st.idioms >= 100, '成语 ' + st.idioms);
  assert.ok(st.abbreviations >= 30, '简称 ' + st.abbreviations);
  assert.ok(st.derivedForms >= 300, '递归派生形式 ' + st.derivedForms);
});

test('词表：原词不重复', function () {
  const seen = new Set();
  for (const e of rawEntries()) {
    assert.ok(!seen.has(e.src), '重复原词：' + e.src);
    seen.add(e.src);
  }
});

test('词表：没有两个原词共用同一个展开形式（原始表）', function () {
  const owner = new Map();
  for (const e of rawEntries()) {
    for (const f of e.forms) {
      assert.ok(!owner.has(f) || owner.get(f) === e.src, '「' + f + '」同时属于「' + owner.get(f) + '」和「' + e.src + '」');
      owner.set(f, e.src);
    }
  }
});

test('词表：最终生效的每个展开形式只对应一个原词，且单独还原就得到它', function () {
  const all = Y.table.forms();
  const owner = new Map();
  for (const f of all) {
    assert.ok(!owner.has(f.form), '重复的展开形式：' + f.form);
    owner.set(f.form, f.source);
    assert.equal(Y.restore(f.form).text, f.source, f.form);
  }
});

test('词表：全表无前缀（任何展开形式都不是另一个展开形式的开头）', function () {
  const keys = Y.table.forms().map(function (f) { return f.form; }).sort();
  for (let i = 0; i + 1 < keys.length; i++) {
    assert.ok(!keys[i + 1].startsWith(keys[i]), '「' + keys[i] + '」是「' + keys[i + 1] + '」的前缀');
  }
});

test('词表：展开形式不等于任何原词，且一定比原词长', function () {
  for (const f of Y.table.forms()) {
    assert.ok(!Y.table.isSource(f.form), '展开形式同时是原词：' + f.form);
    assert.ok(Y.countChars(f.form) > Y.countChars(f.source), '没有变长：' + f.source + ' → ' + f.form);
  }
});

test('词表：原词本身不含任何展开形式（否则原词在原文中出现就必然冲突）', function () {
  for (const s of Y.table.sources()) assert.equal(Y.restore(s).text, s, s);
});

test('词表：展开形式里没有隐藏字符、空白、特殊括号或阿拉伯数字', function () {
  const bad = /[\s0-9\p{Cf}\p{Co}\p{Cn}\[\]{}<>【】〔〕〖〗「」『』《》（）()]/u;
  for (const f of Y.table.forms()) assert.ok(!bad.test(f.form), f.form);
});

test('词表：数字算式的结果恰好等于原数字', function () {
  let n = 0;
  for (const f of Y.table.forms()) {
    if (f.kind !== 'num') continue;
    assert.equal(evalNumberForm(f.form), Number(f.source), f.form + ' ≠ ' + f.source);
    n++;
  }
  assert.ok(n > 4000);
});

test('词表：中文数字转换', function () {
  const cases = { 1: '一', 10: '十', 11: '十一', 20: '二十', 101: '一百零一', 110: '一百一十', 999: '九百九十九', 1000: '一千', 1001: '一千零一', 1010: '一千零一十', 1998: '一千九百九十八' };
  for (const [n, s] of Object.entries(cases)) assert.equal(Y.toChinese(Number(n)), s);
  for (let n = 0; n <= 2000; n++) assert.equal(parseCn(Y.toChinese(n)), n);
});

test('词表：递归派生形式确实来自释义内部的再展开', function () {
  const apple = Y.lookup('苹果');
  assert.ok(apple.forms.some(function (f) { return f.depth > 0; }));
  for (const f of apple.forms) assert.equal(Y.sourceOf(f.form).source, '苹果');
});
