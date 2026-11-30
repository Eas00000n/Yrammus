'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('../src/yrammus.js');

const MODES = [{ target: 100 }, { target: 200 }, { target: 300 }, { maximize: true }];

/** 要么生成成功且严格可还原，要么以 COLLISION 拒绝；不允许第三种结果。 */
function check(text) {
  const outcomes = [];
  for (const mode of MODES) {
    try {
      const r = Y.expand(text, mode);
      assert.equal(Y.restore(r.text).text, text, JSON.stringify(mode) + ' 误还原：' + text);
      outcomes.push({ ok: true, r: r });
    } catch (e) {
      assert.equal(e.name, 'YrammusError', String(e && e.stack));
      assert.equal(e.code, 'COLLISION', e.message);
      // 只有原文自己就会被还原器改动时，才允许拒绝
      assert.notEqual(Y.restore(text).text, text);
      assert.ok(e.detail && e.detail.text && text.indexOf(e.detail.text) >= 0, '报错必须指出原文中的具体片段');
      assert.ok(e.detail.line >= 1 && e.detail.column >= 1);
      outcomes.push({ ok: false, e: e });
    }
  }
  return outcomes;
}

test('对抗：原文自带全称，靠替换其中的词来打断，仍能无损还原', function () {
  const cases = [
    '我考上了北京大学。',
    '清华大学和北京大学都在北京。',
    '奥林匹克运动会每四年举行一次。',
    '今年的春节联欢晚会很热闹。',
    '他参加了普通高等学校招生全国统一考试。',
    '国内生产总值是衡量经济的重要指标。',
    '空气调节器坏了，屋里很热。',
    '中央电视台播出了这条新闻。'
  ];
  for (const t of cases) {
    const out = check(t);
    assert.ok(out.every(function (o) { return o.ok; }), '应当可以打断而不是拒绝：' + t);
    // 目标 100% 时，打断是唯一的改动
    const r = out[0].r;
    assert.ok(r.escapes >= 1, '应记录打断：' + t);
  }
});

test('对抗：原文自带释义原文，同样被打断或拒绝，绝不误还原', function () {
  const forms = ['蔷薇科植物结出的圆形果实', '在学校里读书学习的人', '实施高等教育的学校',
    '一年四季中最热的季节', '做了多余的事反而坏了事', '对母亲的亲热称呼', '程度极高地'];
  for (const f of forms) {
    check(f);
    check('我觉得' + f + '很好。');
    check(f + f);
  }
});

test('对抗：原文自带算式写法', function () {
  // 没有任何可替换的词能打断它们 → 必须拒绝，并指出位置
  for (const t of ['二加一', '一加一等于二。', '他问：“九十九加一是多少？”', '四减一', '六的一半', '二与三之积']) {
    const out = check(t);
    assert.ok(out.every(function (o) { return !o.ok; }), '应当拒绝：' + t);
    assert.ok(out[0].e.message.indexOf('第 1 行') >= 0);
  }
  // 能被打断的就打断
  check('老师说二加一的答案很简单。');
});

test('对抗：拒绝时指出正确的行列', function () {
  const t = '第一行没问题。\n第二行有个一加一。';
  try {
    Y.expand(t, { target: 200 });
    assert.fail('应当拒绝');
  } catch (e) {
    assert.equal(e.code, 'COLLISION');
    assert.equal(e.detail.line, 2);
    assert.equal(e.detail.column, 6);
    assert.equal(e.detail.text, '一加一');
    assert.equal(e.detail.source, '2');
  }
});

test('对抗：展开形式与相邻原文拼在一起不会形成别的展开形式', function () {
  // 数字前后紧挨中文数字时不替换，避免“十”+“二加一”被读成“十二加一”（=13）
  const r = Y.expand('十3', { maximize: true });
  assert.equal(r.text, '十3');
  // 拼接后的产物由自检保证可还原
  check('3加一');
  check('加一3');
  check('三3三');
  check('学生学生学生学生');
  check('北大北京大学北大');
});

test('对抗：不该动的数字不动', function () {
  const keep = ['2024年', '3.14', '50%', '3月', '10:30', '1,000', 'v2', 'A4纸', '3D', '007', '1000', '¥128', 'COVID-19', '第1.5版'];
  for (const t of keep) {
    const r = Y.expand(t, { maximize: true });
    assert.equal(r.text, t, '不应替换：' + t);
  }
  const r = Y.expand('我有3个苹果', { maximize: true });
  assert.notEqual(r.text.indexOf('3'), 3, '独立整数应当可以被替换');
});
