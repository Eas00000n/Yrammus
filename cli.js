#!/usr/bin/env node
/*!
 * 不摘要 · Yrammus —— 命令行
 *
 * 退出码：0 成功；2 参数错误或约束不满足（超出误差容限、无法保证无损）；3 运行错误。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const EXIT_OK = 0;
const EXIT_CONSTRAINT = 2;
const EXIT_RUNTIME = 3;

const USAGE = [
  '不摘要 · Yrammus —— 把一段中文扩写到指定比例，不增加任何信息，并且可以一字不差地还原。',
  '',
  '用法：',
  '  node cli.js plan    [输入文件] [--target 300 | --maximize] [--tolerance 0.1] [--json]',
  '  node cli.js create  [输入文件] [--target 300 | --maximize] [--tolerance 0.1] [--json] [-o 输出文件]',
  '  node cli.js restore [输入文件] [--json] [-o 输出文件]',
  '',
  '命令：',
  '  plan      预估：只计算字数与可达比例，不产出文本',
  '  create    生成不摘要；输出前已通过还原自检',
  '  restore   还原：把不摘要还原成原文',
  '',
  '选项：',
  '  --target N       目标比例（百分比，≥ 100），默认 300',
  '  --maximize       在当前替换表下扩到最大（释义里的词也会继续展开）',
  '  --tolerance T    误差容限，单位为百分点；实际比例与目标相差超过 T 时不生成，退出码 2',
  '  --json           以 JSON 输出',
  '  -o, --output F   把文本写入文件 F（统计信息写到标准输出）',
  '  -h, --help       显示本帮助',
  '  -v, --version    显示版本',
  '',
  '不给输入文件时，从标准输入读取。',
  '退出码：0 成功；2 参数错误或约束不满足；3 运行错误。'
].join('\n');

class ArgError extends Error {}

function parseArgs(argv) {
  const o = { command: null, input: null, target: null, maximize: false, tolerance: null, json: false, output: null, help: false, version: false };
  const takeValue = function (i, name) {
    if (i + 1 >= argv.length) throw new ArgError(name + ' 需要一个值。');
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    let m;
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '-v' || a === '--version') o.version = true;
    else if (a === '--json') o.json = true;
    else if (a === '--maximize' || a === '--max') o.maximize = true;
    else if (a === '--target' || a === '-t') { o.target = takeValue(i, a); i++; }
    else if ((m = /^--target=(.*)$/.exec(a))) o.target = m[1];
    else if (a === '--tolerance') { o.tolerance = takeValue(i, a); i++; }
    else if ((m = /^--tolerance=(.*)$/.exec(a))) o.tolerance = m[1];
    else if (a === '-o' || a === '--output') { o.output = takeValue(i, a); i++; }
    else if ((m = /^--output=(.*)$/.exec(a))) o.output = m[1];
    else if (a === '-') { if (o.command === null) throw new ArgError('请先给出命令。'); if (o.input !== null) throw new ArgError('只能给一个输入文件。'); o.input = '-'; }
    else if (a.startsWith('-')) throw new ArgError('未知选项：' + a);
    else if (o.command === null) o.command = a;
    else if (o.input === null) o.input = a;
    else throw new ArgError('多余的参数：' + a);
  }
  if (o.target !== null) {
    const s = String(o.target).trim().replace(/%$/, '');
    if (!/^\d+(\.\d+)?$/.test(s)) throw new ArgError('--target 必须是数字，例如 --target 300。');
    o.target = Number(s);
  }
  if (o.tolerance !== null) {
    const s = String(o.tolerance).trim();
    if (!/^\d+(\.\d+)?$/.test(s)) throw new ArgError('--tolerance 必须是不小于 0 的数字（单位：百分点）。');
    o.tolerance = Number(s);
  }
  if (o.maximize && o.target !== null) throw new ArgError('--target 与 --maximize 不能同时使用。');
  return o;
}

function readInput(file) {
  if (file && file !== '-') return fs.readFileSync(path.resolve(file), 'utf8');
  if (process.stdin.isTTY) throw new ArgError('请提供输入文件，或通过标准输入传入文本。');
  return fs.readFileSync(0, 'utf8');
}

function pct(v) { return v.toFixed(2) + '%'; }

function pad(label, width) {
  let w = 0;
  for (const ch of label) w += ch.charCodeAt(0) > 0x2e7f ? 2 : 1;
  return label + ' '.repeat(Math.max(1, width - w));
}

function formatReport(title, r) {
  const rows = [];
  rows.push(['原文字数', String(r.originalChars)]);
  if (r.mode === 'maximize') rows.push(['目标比例', '最大化']);
  else rows.push(['目标比例', pct(r.target) + (r.tolerance !== null ? '（容限 ±' + r.tolerance + ' 个百分点）' : '')]);
  rows.push([title === '预估' ? '预计产物字数' : '产物字数', String(r.outputChars)]);
  rows.push(['实际比例', pct(r.ratio) + (r.hit === true ? '（正好命中）' : r.hit === false ? '（偏差 ' + (r.deviation > 0 ? '+' : '') + r.deviation.toFixed(2) + ' 个百分点）' : '')]);
  rows.push(['可达范围', pct(r.range.minRatio) + ' ~ ' + pct(r.range.maxRatio)]);
  rows.push(['替换处数', r.replacements + ' / ' + r.candidates + ' 个可替换位置']);
  if (r.escapes) rows.push(['打断处数', String(r.escapes)]);
  rows.push(['新增信息量', '0']);
  rows.push(['还原自检', r.verified ? '通过' : '未通过']);
  return '不摘要 · ' + title + '\n' + rows.map(function (kv) { return '  ' + pad(kv[0], 14) + kv[1]; }).join('\n') + '\n';
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    if (e instanceof ArgError) { process.stderr.write('错误：' + e.message + '\n\n' + USAGE + '\n'); return EXIT_CONSTRAINT; }
    throw e;
  }
  if (opts.help) { process.stdout.write(USAGE + '\n'); return EXIT_OK; }

  let Y;
  try {
    Y = require('./src/yrammus.js');
  } catch (e) {
    process.stderr.write('运行错误：无法加载核心：' + e.message + '\n');
    return EXIT_RUNTIME;
  }
  if (opts.version) { process.stdout.write(Y.VERSION + '\n'); return EXIT_OK; }

  const cmd = opts.command;
  if (!cmd) { process.stderr.write('错误：缺少命令。\n\n' + USAGE + '\n'); return EXIT_CONSTRAINT; }
  if (['plan', 'create', 'restore'].indexOf(cmd) < 0) { process.stderr.write('错误：未知命令「' + cmd + '」。\n\n' + USAGE + '\n'); return EXIT_CONSTRAINT; }
  if (cmd === 'restore' && (opts.target !== null || opts.maximize || opts.tolerance !== null)) {
    process.stderr.write('错误：restore 不接受 --target / --maximize / --tolerance。\n');
    return EXIT_CONSTRAINT;
  }
  if (cmd === 'plan' && opts.output) { process.stderr.write('错误：plan 只做预估，不产出文本，不接受 -o。\n'); return EXIT_CONSTRAINT; }

  let input;
  try {
    input = readInput(opts.input);
  } catch (e) {
    if (e instanceof ArgError) { process.stderr.write('错误：' + e.message + '\n'); return EXIT_CONSTRAINT; }
    process.stderr.write('运行错误：无法读取输入：' + e.message + '\n');
    return EXIT_RUNTIME;
  }

  const options = { target: opts.target, maximize: opts.maximize, tolerance: opts.tolerance };

  try {
    if (cmd === 'restore') {
      const r = Y.restore(input);
      if (opts.output) fs.writeFileSync(path.resolve(opts.output), r.text, 'utf8');
      if (opts.json) {
        process.stdout.write(JSON.stringify({ ok: true, command: 'restore', inputChars: r.inputChars, outputChars: r.outputChars, restored: r.restored, output: opts.output || null, text: r.text }, null, 2) + '\n');
      } else if (opts.output) {
        process.stdout.write('不摘要 · 还原\n  输入字数      ' + r.inputChars + '\n  还原后字数    ' + r.outputChars + '\n  换回处数      ' + r.restored + '\n  已写入        ' + opts.output + '\n');
      } else {
        process.stdout.write(r.text);
      }
      return EXIT_OK;
    }

    if (cmd === 'plan') {
      const r = Y.plan(input, options);
      if (opts.json) process.stdout.write(JSON.stringify(Object.assign({ command: 'plan' }, r), null, 2) + '\n');
      else process.stdout.write(formatReport('预估', r));
      return EXIT_OK;
    }

    // create
    const r = Y.expand(input, options);
    // 输出前再独立核对一遍（核心内部已自检，这里是第二道保险）
    if (Y.restore(r.text).text !== input) {
      process.stderr.write('运行错误：还原校验未通过，拒绝输出。\n');
      return EXIT_RUNTIME;
    }
    if (opts.output) fs.writeFileSync(path.resolve(opts.output), r.text, 'utf8');
    if (opts.json) {
      const out = Object.assign({ command: 'create', output: opts.output || null }, r);
      process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    } else if (opts.output) {
      process.stdout.write(formatReport('生成', r) + '  ' + pad('已写入', 14) + opts.output + '\n');
    } else {
      process.stdout.write(r.text);
      if (!/\n$/.test(r.text)) process.stdout.write('\n');
      process.stderr.write('\n' + formatReport('生成', r));
    }
    return EXIT_OK;
  } catch (e) {
    if (e && e.name === 'YrammusError') {
      const code = e.code === 'INTERNAL' ? EXIT_RUNTIME : (e.code === 'UNVERIFIABLE' ? EXIT_CONSTRAINT : EXIT_CONSTRAINT);
      if (opts.json) {
        process.stdout.write(JSON.stringify({ ok: false, command: cmd, error: { code: e.code, message: e.message, detail: e.detail && e.detail.report ? null : e.detail }, report: e.detail && e.detail.report ? e.detail.report : null }, null, 2) + '\n');
      }
      process.stderr.write('错误（' + e.code + '）：' + e.message + '\n');
      return code;
    }
    process.stderr.write('运行错误：' + (e && e.stack ? e.stack : String(e)) + '\n');
    return EXIT_RUNTIME;
  }
}

if (require.main === module) {
  let code;
  try {
    code = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write('运行错误：' + (e && e.stack ? e.stack : String(e)) + '\n');
    code = EXIT_RUNTIME;
  }
  process.exitCode = code;
}

module.exports = { main: main, parseArgs: parseArgs };
