'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('../src/yrammus.js');
const S = require('../fixtures/samples.js');

const MODES = [
  { target: 100 }, { target: 120 }, { target: 150 }, { target: 200 },
  { target: 250 }, { target: 300 }, { target: 400 }, { target: 800 },
  { maximize: true }
];

for (const [name, text] of Object.entries(S)) {
  test('往返：' + name, function () {
    for (const mode of MODES) {
      const r = Y.expand(text, mode);
      const back = Y.restore(r.text);
      assert.equal(back.text, text, name + ' ' + JSON.stringify(mode) + ' 还原结果与原文不同');
      assert.equal(r.verified, true);
      assert.equal(r.addedInformation, 0);
      assert.equal(r.originalChars, Y.countChars(text));
      assert.equal(r.outputChars, Y.countChars(r.text));
      // 产物里每一处替换都能在表里查到，且与原文位置一一对应
      for (const rep of r.replacementList) {
        assert.equal(r.text.slice(rep.start, rep.end), rep.form);
        assert.equal(text.slice(rep.originalStart, rep.originalEnd), rep.original);
        assert.equal(Y.sourceOf(rep.form).source, rep.original);
      }
      // 替换之外的部分逐字保留
      let rebuilt = '', pos = 0;
      for (const rep of r.replacementList) {
        rebuilt += r.text.slice(pos, rep.start) + rep.original;
        pos = rep.end;
      }
      rebuilt += r.text.slice(pos);
      assert.equal(rebuilt, text);
    }
  });
}

test('往返：空文本与纯标点比例为 100%，不做任何改动', function () {
  for (const t of [S.empty, S.punct, S.whitespace]) {
    const r = Y.expand(t, { target: 300 });
    assert.equal(r.text, t);
    assert.equal(r.ratio, 100);
    assert.equal(r.replacements, 0);
  }
});

test('往返：产物中不含零宽字符、私用区字符或其他隐藏标记', function () {
  const hidden = /[\p{Cf}\p{Co}\p{Cn}]/u;
  for (const [name, text] of Object.entries(S)) {
    for (const mode of MODES) {
      const r = Y.expand(text, mode);
      // 原文本身带的（如 emoji 里的零宽连接符）不算；只检查新写进去的展开形式
      for (const rep of r.replacementList) assert.ok(!hidden.test(rep.form), name + ' 含隐藏字符：' + rep.form);
    }
  }
});

test('往返：同一输入多次生成结果完全相同（确定性）', function () {
  const a = Y.expand(S.essay, { target: 300 }).text;
  const b = Y.expand(S.essay, { target: 300 }).text;
  assert.equal(a, b);
});

test('往返：还原器只扫一遍，换回的文字不会被二次还原', function () {
  // “北京大学”是“北大”的展开形式；“大学”的展开形式还原后得到“北京大学”这四个字，
  // 但不能再被继续还原成“北大”。
  const r = Y.expand('我考上了北京大学。', { target: 100 });
  assert.equal(Y.restore(r.text).text, '我考上了北京大学。');
});
