'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'cli.js');
const ESSAY = path.join(__dirname, '..', 'examples', 'essay.txt');

function run(args, input) {
  const r = spawnSync(process.execPath, [CLI].concat(args), { input: input === undefined ? '' : input, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yrammus-'));
test.after(function () { fs.rmSync(tmp, { recursive: true, force: true }); });

test('CLI：plan 只预估，不输出文本', function () {
  const r = run(['plan', ESSAY, '--target', '300']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /实际比例\s+300\.00%/);
  assert.match(r.out, /新增信息量\s+0/);
  const j = run(['plan', ESSAY, '--target', '300', '--json']);
  const o = JSON.parse(j.out);
  assert.equal(o.command, 'plan');
  assert.equal(o.text, undefined);
  assert.equal(o.ratio, 300);
});

test('CLI：create → restore 逐字还原（文件）', function () {
  const out = path.join(tmp, 'out.txt');
  const back = path.join(tmp, 'back.txt');
  const c = run(['create', ESSAY, '--target', '300', '-o', out]);
  assert.equal(c.code, 0, c.err);
  assert.match(c.out, /还原自检\s+通过/);
  const r = run(['restore', out, '-o', back]);
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(back, 'utf8'), fs.readFileSync(ESSAY, 'utf8'));
});

test('CLI：标准输入 / 标准输出 与 --maximize、--json', function () {
  const text = '我和同学在操场上跑步，大家都非常开心。';
  const c = run(['create', '--maximize', '--json'], text);
  assert.equal(c.code, 0, c.err);
  const o = JSON.parse(c.out);
  assert.equal(o.mode, 'maximize');
  const r = run(['restore'], o.text);
  assert.equal(r.code, 0);
  assert.equal(r.out, text);
});

test('CLI：超出容限退出码 2，且不输出文本', function () {
  const out = path.join(tmp, 'never.txt');
  const r = run(['create', ESSAY, '--target', '5000', '--tolerance', '0.1', '-o', out]);
  assert.equal(r.code, 2);
  assert.match(r.err, /误差容限/);
  assert.equal(fs.existsSync(out), false);
});

test('CLI：无法保证无损时退出码 2，并指出位置', function () {
  const r = run(['create', '--target', '200'], '一加一等于二。');
  assert.equal(r.code, 2);
  assert.match(r.err, /第 1 行第 1 字/);
  const j = run(['create', '--target', '200', '--json'], '一加一等于二。');
  assert.equal(j.code, 2);
  assert.equal(JSON.parse(j.out).error.code, 'COLLISION');
});

test('CLI：参数错误退出码 2', function () {
  assert.equal(run([]).code, 2);
  assert.equal(run(['explode', ESSAY]).code, 2);
  assert.equal(run(['create', ESSAY, '--target', 'abc']).code, 2);
  assert.equal(run(['create', ESSAY, '--target', '50']).code, 2);
  assert.equal(run(['create', ESSAY, '--target', '300', '--maximize']).code, 2);
  assert.equal(run(['create', ESSAY, '--bogus']).code, 2);
  assert.equal(run(['restore', ESSAY, '--target', '300']).code, 2);
  assert.equal(run(['plan', ESSAY, '-o', path.join(tmp, 'x')]).code, 2);
});

test('CLI：运行错误退出码 3', function () {
  assert.equal(run(['plan', path.join(tmp, 'does-not-exist.txt')]).code, 3);
  assert.equal(run(['create', ESSAY, '-o', path.join(tmp, 'no', 'such', 'dir', 'x.txt')]).code, 3);
});

test('CLI：帮助与版本', function () {
  const h = run(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.out, /用法/);
  assert.match(run(['--version']).out, /^\d+\.\d+\.\d+/);
});
