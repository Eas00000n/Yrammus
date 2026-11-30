/*!
 * 不摘要 · Yrammus —— 核心
 *
 * 同一个文件同时供浏览器 <script> 与 Node require() 使用，无任何依赖。
 * 浏览器中需先加载 src/lexicon.js，再加载本文件；之后可用全局变量 Yrammus。
 *
 * 术语
 *   原词     替换表左边的词，例如“苹果”“3”“北大”。
 *   展开形式 替换表右边的写法，例如“蔷薇科植物结出的圆形果实”“二加一”“北京大学”。
 *   位置     原文中可以被替换的一处原词。
 *   打断     原文自己就含有某个展开形式时，为防止还原器误读而强制替换其中的另一个词。
 *
 * 还原算法（restore）
 *   从左到右扫描；在每个位置取能匹配上的最长展开形式，换回它的原词，然后跳过这段；
 *   匹配不上就原样输出一个字符。只扫一遍，换回来的文字不会被再次扫描。
 *
 * 生成算法（expand）
 *   1. 用替换表做正向最大匹配，找出原文中所有可替换的位置；
 *   2. 在这些位置上为“替换或不替换、用哪个展开形式”求解一个多选子集和问题，使产物字数贴近目标；
 *   3. 拼出产物，立即用上面的还原算法还原，并逐处比对；
 *   4. 比对不一致的地方：若牵涉某处替换，就禁用那个写法后重新求解；
 *      若原文自己就含有展开形式，就强制替换其中一个词把它“打断”；打断不了就报错并指出位置；
 *   5. 直到还原结果与原文逐字符相同，才允许输出。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./lexicon.js'));
  } else {
    root.Yrammus = factory(root.YrammusLexicon);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (LEX) {
  'use strict';

  if (!LEX) throw new Error('Yrammus: 找不到替换表，请先加载 src/lexicon.js');

  const VERSION = '1.0.0';
  /** 释义里的词最多再展开几层。 */
  const MAX_DEPTH = 3;
  /** 派生展开形式的最大长度（UTF-16 单位）。 */
  const MAX_FORM_LEN = 160;
  /** 数字替换的范围。 */
  const NUM_MIN = 1;
  const NUM_MAX = 999;
  /** 生成—自检—修正 的最大轮数。 */
  const MAX_ROUNDS = 5000;

  const KIND_LABEL = { word: '释义', idiom: '成语', abbr: '全称', num: '算式' };

  class YrammusError extends Error {
    constructor(code, message, detail) {
      super(message);
      this.name = 'YrammusError';
      this.code = code;
      this.detail = detail || null;
    }
  }

  // ── 基础工具 ────────────────────────────────────────────────

  const WS = /\s/u;

  /** 字数：按 Unicode 码位计，不计空白字符（空格、制表符、换行等）。 */
  function countChars(s) {
    let n = 0;
    for (const ch of s) if (!WS.test(ch)) n++;
    return n;
  }

  function isAsciiAlnum(c) {
    if (!c) return false;
    const k = c.charCodeAt(0);
    return (k >= 48 && k <= 57) || (k >= 65 && k <= 90) || (k >= 97 && k <= 122);
  }

  const CN_DIGITS = '零一二三四五六七八九';

  /** 阿拉伯数字 → 中文数字（0 ~ 9999）。 */
  function toChinese(n) {
    if (n < 10) return CN_DIGITS[n];
    if (n < 20) return '十' + (n % 10 ? CN_DIGITS[n % 10] : '');
    if (n < 100) return CN_DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? CN_DIGITS[n % 10] : '');
    if (n < 1000) {
      const r = n % 100;
      let s = CN_DIGITS[Math.floor(n / 100)] + '百';
      if (r === 0) return s;
      if (r < 10) return s + '零' + CN_DIGITS[r];
      return s + CN_DIGITS[Math.floor(r / 10)] + '十' + (r % 10 ? CN_DIGITS[r % 10] : '');
    }
    const r = n % 1000;
    let s = CN_DIGITS[Math.floor(n / 1000)] + '千';
    if (r === 0) return s;
    if (r < 100) {
      if (r < 10) return s + '零' + CN_DIGITS[r];
      return s + '零' + CN_DIGITS[Math.floor(r / 10)] + '十' + (r % 10 ? CN_DIGITS[r % 10] : '');
    }
    return s + toChinese(r);
  }

  /**
   * 数字 n 的全部展开形式。每个形式都是一道结果恰好为 n 的算式，
   * 因此算式本身就唯一决定了原数字。
   *   A  (n-1)加一        3 → 二加一
   *   B  (n+1)减一        3 → 四减一
   *   C  a与b之和         3 → 一与二之和
   *   D  2n的一半         3 → 六的一半
   *   E  p与q之积         6 → 二与三之积
   */
  function numberForms(n) {
    const out = [];
    out.push(toChinese(n - 1) + '加一');
    out.push(toChinese(n + 1) + '减一');
    if (n >= 2) {
      const a = Math.floor(n / 2);
      out.push(toChinese(a) + '与' + toChinese(n - a) + '之和');
    }
    if (n >= 4) out.push('一与' + toChinese(n - 1) + '之和');
    out.push(toChinese(n * 2) + '的一半');
    for (let p = 2; p * p <= n; p++) {
      if (n % p === 0) { out.push(toChinese(p) + '与' + toChinese(n / p) + '之积'); break; }
    }
    return out;
  }

  // ── 替换表 ──────────────────────────────────────────────────

  function parseBlock(text, kind, entries, order, issues) {
    const lines = text.split('\n');
    for (let ln = 0; ln < lines.length; ln++) {
      const line = lines[ln].trim();
      if (!line || line[0] === '#') continue;
      const eq = line.indexOf('=');
      if (eq <= 0) { issues.push({ type: 'syntax', line: line }); continue; }
      const src = line.slice(0, eq);
      const forms = line.slice(eq + 1).split('|').filter(Boolean);
      if (entries.has(src)) { issues.push({ type: 'duplicate-source', src: src }); continue; }
      entries.set(src, { src: src, kind: kind, base: forms });
      order.push(src);
    }
  }

  function buildTable(lex) {
    const issues = [];
    const entries = new Map();
    const order = [];
    parseBlock(lex.WORDS, 'word', entries, order, issues);
    parseBlock(lex.IDIOMS, 'idiom', entries, order, issues);
    parseBlock(lex.ABBREVIATIONS, 'abbr', entries, order, issues);

    // 分词词典：原词 + 保护词
    const segDict = new Map();
    let maxSegLen = 1;
    for (const src of order) {
      segDict.set(src, 'src');
      if (src.length > maxSegLen) maxSegLen = src.length;
    }
    for (const w of lex.PROTECTED.split(/\s+/)) {
      if (!w) continue;
      if (!segDict.has(w)) segDict.set(w, 'protected');
      if (w.length > maxSegLen) maxSegLen = w.length;
    }

    // 展开形式 → 原词
    const formMap = new Map(); // form -> { src, kind, depth }
    const BAD_CHARS = /[\s0-9|=\p{Cf}\p{Co}\p{Cn}\[\]{}<>【】〔〕〖〗「」『』《》（）()]/u;
    function addBase(src, kind, form) {
      if (form === src) { issues.push({ type: 'form-equals-source', src: src, form: form }); return; }
      if (countChars(form) <= countChars(src)) { issues.push({ type: 'not-longer', src: src, form: form }); return; }
      if (kind !== 'num' && BAD_CHARS.test(form)) { issues.push({ type: 'bad-char', src: src, form: form }); return; }
      if (segDict.get(form) === 'src') { issues.push({ type: 'form-is-source', src: src, form: form }); return; }
      const prev = formMap.get(form);
      if (prev) {
        if (prev.src !== src) issues.push({ type: 'shared-form', src: src, other: prev.src, form: form });
        return;
      }
      formMap.set(form, { src: src, kind: kind, depth: 0 });
    }
    for (const src of order) {
      const e = entries.get(src);
      for (const f of e.base) addBase(src, e.kind, f);
    }
    for (let n = NUM_MIN; n <= NUM_MAX; n++) {
      for (const f of numberForms(n)) addBase(String(n), 'num', f);
    }

    // 正向最大匹配（仅用于在释义内部找可继续展开的词）
    function segmentForDerive(text) {
      const toks = [];
      let i = 0;
      while (i < text.length) {
        let hit = 0, kind = null;
        for (let L = Math.min(maxSegLen, text.length - i); L >= 2; L--) {
          const k = segDict.get(text.substr(i, L));
          if (k) { hit = L; kind = k; break; }
        }
        if (hit) { toks.push({ t: text.substr(i, hit), src: kind === 'src' }); i += hit; }
        else { toks.push({ t: text[i], src: false }); i++; }
      }
      return toks;
    }

    // 递归派生：把展开形式里出现的原词再展开一层，最多 MAX_DEPTH 层。
    // 全称（简称→全称）不派生：原文里自带的全称要靠“展开其中一个词”来打断，
    // 若全称的派生形式也在表里，这条退路就被堵死了。
    const derived = [];
    for (const src of order) {
      const e = entries.get(src);
      if (e.kind === 'abbr') continue;
      e.base.forEach(function (b) {
        if (formMap.get(b) === undefined || formMap.get(b).src !== src) return;
        let cur = b;
        const chain = new Set([src]);
        for (let d = 1; d <= MAX_DEPTH; d++) {
          const toks = segmentForDerive(cur);
          const used = [];
          let changed = false;
          const next = toks.map(function (tk) {
            if (tk.src && !chain.has(tk.t)) {
              const inner = entries.get(tk.t);
              if (inner && inner.base.length) { used.push(tk.t); changed = true; return inner.base[0]; }
            }
            return tk.t;
          }).join('');
          if (!changed || next.length > MAX_FORM_LEN) break;
          used.forEach(function (u) { chain.add(u); });
          cur = next;
          derived.push({ src: src, kind: e.kind, form: cur, depth: d });
        }
      });
    }
    let derivedDropped = 0;
    for (const c of derived) {
      if (formMap.has(c.form) || segDict.get(c.form) === 'src') { derivedDropped++; continue; }
      formMap.set(c.form, { src: c.src, kind: c.kind, depth: c.depth });
    }

    // 保证全表无前缀：排序后，以 s 为前缀的字符串必然紧跟在 s 后面。
    for (;;) {
      const keys = Array.from(formMap.keys()).sort();
      const drop = new Set();
      for (let i = 0; i + 1 < keys.length; i++) {
        const a = keys[i], b = keys[i + 1];
        if (drop.has(a) || !b.startsWith(a)) continue;
        const ia = formMap.get(a), ib = formMap.get(b);
        if (ib.depth > 0) drop.add(b);
        else if (ia.depth > 0) drop.add(a);
        else { issues.push({ type: 'prefix', form: a, of: b, src: ia.src, otherSrc: ib.src }); drop.add(b); }
      }
      if (!drop.size) break;
      drop.forEach(function (k) { formMap.delete(k); derivedDropped++; });
    }

    // 按原词归组，按字数增量分组
    const formsBySrc = new Map();
    const lensByFirst = new Map();
    formMap.forEach(function (info, form) {
      let list = formsBySrc.get(info.src);
      if (!list) { list = []; formsBySrc.set(info.src, list); }
      list.push({ form: form, delta: countChars(form) - countChars(info.src), depth: info.depth, kind: info.kind });
      const c = form[0];
      let ls = lensByFirst.get(c);
      if (!ls) { ls = []; lensByFirst.set(c, ls); }
      if (ls.indexOf(form.length) < 0) ls.push(form.length);
    });
    lensByFirst.forEach(function (ls) { ls.sort(function (x, y) { return y - x; }); });
    // 每个原词的展开形式按“字数增量、递归层数、字符串”排序，保证结果确定
    formsBySrc.forEach(function (list) {
      list.sort(function (x, y) { return x.delta - y.delta || x.depth - y.depth || (x.form < y.form ? -1 : x.form > y.form ? 1 : 0); });
    });

    const counts = { word: 0, idiom: 0, abbr: 0 };
    entries.forEach(function (e) { counts[e.kind]++; });
    let derivedCount = 0, numberFormCount = 0;
    formMap.forEach(function (info) {
      if (info.depth > 0) derivedCount++;
      if (info.kind === 'num') numberFormCount++;
    });

    return {
      entries: entries,
      order: order,
      segDict: segDict,
      maxSegLen: maxSegLen,
      formMap: formMap,
      formsBySrc: formsBySrc,
      lensByFirst: lensByFirst,
      issues: issues,
      stats: {
        words: counts.word,
        idioms: counts.idiom,
        abbreviations: counts.abbr,
        sources: order.length,
        numbers: NUM_MAX - NUM_MIN + 1,
        protectedWords: Array.from(segDict.values()).filter(function (k) { return k === 'protected'; }).length,
        forms: formMap.size,
        derivedForms: derivedCount,
        numberForms: numberFormCount,
        derivedDropped: derivedDropped
      }
    };
  }

  const T = buildTable(LEX);

  // ── 还原 ────────────────────────────────────────────────────

  /** 还原，并返回每一处被换回的位置（以输入文本的 UTF-16 下标计）。 */
  function restoreTrace(text) {
    text = String(text);
    const out = [];
    const matches = [];
    let i = 0, plain = 0;
    const n = text.length;
    while (i < n) {
      const lens = T.lensByFirst.get(text[i]);
      let hitLen = 0, hit = null;
      if (lens) {
        for (let k = 0; k < lens.length; k++) {
          const L = lens[k];
          if (i + L > n) continue;
          const info = T.formMap.get(text.substr(i, L));
          if (info) { hitLen = L; hit = info; break; }
        }
      }
      if (hit) {
        if (i > plain) out.push(text.slice(plain, i));
        out.push(hit.src);
        matches.push({ start: i, end: i + hitLen, src: hit.src, kind: hit.kind });
        i += hitLen;
        plain = i;
      } else {
        i++;
      }
    }
    if (plain < n) out.push(text.slice(plain));
    return { text: out.join(''), matches: matches };
  }

  function restore(text) {
    const r = restoreTrace(text);
    return {
      text: r.text,
      restored: r.matches.length,
      inputChars: countChars(String(text)),
      outputChars: countChars(r.text),
      matches: r.matches
    };
  }

  // ── 找位置 ──────────────────────────────────────────────────

  const NUM_BAD_PREV = '.,:/-+#$¥￥€£@_~\'"%&*^=<>\\|．：／－＋＃＄＠';
  const NUM_BAD_NEXT = '.,:/-%‰°℃_~\'"&*^=<>\\|．：／－％年月日号时点分秒万亿千百兆';
  const CN_NUM_CHARS = '零〇一二三四五六七八九十百千万亿两壹贰叁肆伍陆柒捌玖拾佰仟';

  /** 数字只在“拿得准”的时候才替换：1~999 的独立整数，不是年份、小数、百分数、时间、编号等。 */
  function numberReplaceable(x, i, j) {
    const run = x.slice(i, j);
    if (run.length > 3 || run[0] === '0') return false;
    const v = Number(run);
    if (v < NUM_MIN || v > NUM_MAX) return false;
    const p = i > 0 ? x[i - 1] : '';
    const q = j < x.length ? x[j] : '';
    if (p && NUM_BAD_PREV.indexOf(p) >= 0) return false;
    if (q && NUM_BAD_NEXT.indexOf(q) >= 0) return false;
    if ((p && CN_NUM_CHARS.indexOf(p) >= 0) || (q && CN_NUM_CHARS.indexOf(q) >= 0)) return false;
    // 列表编号（“1、”“2.”“3)”）不替换
    if ((!p || WS.test(p)) && q && '、.)）．'.indexOf(q) >= 0) return false;
    return true;
  }

  function findSites(x) {
    const sites = [];
    let i = 0;
    const n = x.length;
    while (i < n) {
      const c = x[i];
      if (isAsciiAlnum(c)) {
        let j = i;
        while (j < n && isAsciiAlnum(x[j])) j++;
        const run = x.slice(i, j);
        if (/^[0-9]+$/.test(run)) {
          if (numberReplaceable(x, i, j) && T.formsBySrc.has(run)) {
            sites.push({ start: i, end: j, src: run, kind: 'num' });
          }
        } else if (T.segDict.get(run) === 'src') {
          sites.push({ start: i, end: j, src: run, kind: T.entries.get(run).kind });
        }
        i = j;
        continue;
      }
      let hit = 0, kind = null;
      for (let L = Math.min(T.maxSegLen, n - i); L >= 2; L--) {
        const w = x.substr(i, L);
        if (isAsciiAlnum(w[0])) continue;
        const k = T.segDict.get(w);
        if (k) { hit = L; kind = k; break; }
      }
      if (hit) {
        const w = x.substr(i, hit);
        if (kind === 'src' && T.formsBySrc.has(w)) sites.push({ start: i, end: i + hit, src: w, kind: T.entries.get(w).kind });
        i += hit;
      } else {
        i++;
      }
    }
    for (const s of sites) s.forms = T.formsBySrc.get(s.src);
    return sites;
  }

  // ── 求解：多选子集和 ────────────────────────────────────────

  /**
   * 每个位置当前可用的选项：不替换（增量 0），以及每种字数增量下的一个展开形式。
   * 同一增量有多个形式时，优先用递归层数浅的；被禁用的写法跳过。
   */
  function availableOptions(sites, banned, mandatory, depthLimit) {
    const opts = new Array(sites.length);
    for (let i = 0; i < sites.length; i++) {
      const arr = [];
      const ban = banned.get(i);
      for (const f of sites[i].forms) {
        if ((f.depth > depthLimit && !mandatory.has(i)) || (ban && ban.has(f.form))) continue;
        const last = arr[arr.length - 1];
        if (last && last.delta === f.delta) continue;
        arr.push({ delta: f.delta, form: f.form });
      }
      if (mandatory.has(i) && arr.length === 0) mandatory.delete(i);
      if (!mandatory.has(i)) arr.unshift({ delta: 0, form: null });
      opts[i] = arr;
    }
    return opts;
  }

  /**
   * 为每个位置挑一个选项，使总增量尽量等于 goal（goal = Infinity 表示最大化）。
   * 先按比例均匀铺开，再用动态规划把剩余误差精确补平。
   */
  function choose(opts, goal) {
    const n = opts.length;
    const pick = new Array(n).fill(0);
    if (n === 0) return pick;
    let minSum = 0, maxSum = 0;
    for (let i = 0; i < n; i++) {
      minSum += opts[i][0].delta;
      maxSum += opts[i][opts[i].length - 1].delta;
    }
    if (goal === Infinity || goal >= maxSum) {
      for (let i = 0; i < n; i++) pick[i] = opts[i].length - 1;
      return pick;
    }
    if (goal <= minSum) return pick;

    // 1) 按比例铺开
    const f = (goal - minSum) / (maxSum - minSum);
    let cum = 0, cumMin = 0, cumMax = 0;
    for (let i = 0; i < n; i++) {
      const o = opts[i];
      cumMin += o[0].delta;
      cumMax += o[o.length - 1].delta;
      const want = cumMin + f * (cumMax - cumMin);
      let best = 0, bestErr = Infinity;
      for (let k = 0; k < o.length; k++) {
        const err = Math.abs(cum + o[k].delta - want);
        if (err < bestErr - 1e-9) { bestErr = err; best = k; }
      }
      pick[i] = best;
      cum += o[best].delta;
    }

    // 2) 动态规划补平误差
    const e = goal - cum;
    if (e !== 0) dpFix(opts, pick, e);
    return pick;
  }

  function dpFix(opts, pick, e) {
    let cand = [];
    for (let i = 0; i < opts.length; i++) if (opts[i].length > 1) cand.push(i);
    if (!cand.length) return;
    const LIMIT = 400;
    if (cand.length > LIMIT) {
      const step = cand.length / LIMIT;
      const sampled = [];
      for (let k = 0; k < LIMIT; k++) sampled.push(cand[Math.floor(k * step)]);
      cand = sampled;
    }
    const pad = 64;
    const lo = Math.min(0, e) - pad;
    const hi = Math.max(0, e) + pad;
    const W = hi - lo + 1;
    if (W > 60000) return;
    const K = cand.length;
    const par = new Int16Array(K * W).fill(-1);
    let cur = new Uint8Array(W);
    cur[-lo] = 1;
    for (let k = 0; k < K; k++) {
      const s = cand[k];
      const o = opts[s];
      const base = o[pick[s]].delta;
      const next = new Uint8Array(W);
      for (let v = 0; v < W; v++) {
        if (!cur[v]) continue;
        for (let oi = 0; oi < o.length; oi++) {
          const nv = v + o[oi].delta - base;
          if (nv < 0 || nv >= W || next[nv]) continue;
          next[nv] = 1;
          par[k * W + nv] = oi;
        }
      }
      cur = next;
    }
    const target = e - lo;
    let v = -1;
    for (let d = 0; d < W; d++) {
      if (target - d >= 0 && cur[target - d]) { v = target - d; break; }
      if (target + d < W && cur[target + d]) { v = target + d; break; }
    }
    if (v < 0) return;
    const bases = cand.map(function (s) { return opts[s][pick[s]].delta; });
    for (let k = K - 1; k >= 0; k--) {
      const s = cand[k];
      const oi = par[k * W + v];
      pick[s] = oi;
      v -= opts[s][oi].delta - bases[k];
    }
  }

  // ── 拼接与自检 ──────────────────────────────────────────────

  function assemble(x, sites, opts, pick) {
    const parts = [];
    const segs = [];
    let pos = 0, out = 0;
    for (let i = 0; i < sites.length; i++) {
      const o = opts[i][pick[i]];
      if (!o.form) continue;
      const s = sites[i];
      if (s.start > pos) {
        parts.push(x.slice(pos, s.start));
        segs.push({ natural: true, os: pos, oe: s.start, es: out, ee: out + (s.start - pos) });
        out += s.start - pos;
      }
      parts.push(o.form);
      segs.push({ natural: false, site: i, os: s.start, oe: s.end, es: out, ee: out + o.form.length, src: s.src, form: o.form, kind: s.kind });
      out += o.form.length;
      pos = s.end;
    }
    if (pos < x.length) {
      parts.push(x.slice(pos));
      segs.push({ natural: true, os: pos, oe: x.length, es: out, ee: out + (x.length - pos) });
    }
    return { text: parts.join(''), segs: segs };
  }

  function lineCol(x, idx) {
    let line = 1, col = 1;
    for (let i = 0; i < idx && i < x.length; i++) {
      if (x[i] === '\n') { line++; col = 1; } else col++;
    }
    return { line: line, column: col };
  }

  /** 检查一次拼接结果；返回 null 表示通过，否则返回需要的修正。 */
  function inspect(x, sites, built, restored) {
    const expected = new Map();
    const replaced = built.segs.filter(function (s) { return !s.natural; });
    replaced.forEach(function (s) { expected.set(s.es + ':' + s.ee, s); });
    const ok = new Set();
    const bad = [];
    for (const m of restored.matches) {
      const s = expected.get(m.start + ':' + m.end);
      if (s && s.src === m.src) ok.add(s);
      else bad.push(m);
    }
    for (const s of replaced) if (!ok.has(s)) bad.push({ start: s.es, end: s.ee, src: null });
    if (!bad.length) {
      if (restored.text === x) return null;
      throw new YrammusError('INTERNAL', '内部错误：逐处比对一致但还原结果不同。');
    }
    const bans = [];
    const collisions = [];
    for (const m of bad) {
      const hits = replaced.filter(function (s) { return s.es < m.end && m.start < s.ee; });
      if (hits.length) { hits.forEach(function (s) { bans.push({ site: s.site, form: s.form }); }); continue; }
      const seg = built.segs.find(function (s) { return s.natural && s.es <= m.start && m.end <= s.ee; });
      const a = seg.os + (m.start - seg.es);
      const b = a + (m.end - m.start);
      collisions.push({ start: a, end: b, text: x.slice(a, b), src: m.src });
    }
    return { bans: bans, collisions: collisions };
  }

  /**
   * 核心求解循环。goal：目标字数增量（Infinity 表示最大化）。
   * 返回 { text, segs, replacements, escapes, rounds }，保证 restore(text) === x。
   */
  function solve(x, sites, goal, depthLimit) {
    const banned = new Map();
    const mandatory = new Set();
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const opts = availableOptions(sites, banned, mandatory, depthLimit);
      const pick = choose(opts, goal);
      const built = assemble(x, sites, opts, pick);
      const restored = restoreTrace(built.text);
      const verdict = inspect(x, sites, built, restored);
      if (!verdict) {
        const reps = built.segs.filter(function (s) { return !s.natural; });
        return {
          text: built.text,
          segs: built.segs,
          replacements: reps.length,
          escapes: Array.from(mandatory).filter(function (i) { return opts[i][pick[i]].form; }).length,
          rounds: round,
          depth: depthLimit,
          forced: mandatory
        };
      }
      for (const b of verdict.bans) {
        let set = banned.get(b.site);
        if (!set) { set = new Set(); banned.set(b.site, set); }
        set.add(b.form);
      }
      for (const c of verdict.collisions) {
        // 在这段原文里挑一个还有可用写法的词，强制替换它来“打断”。
        // 优先挑非全称的词、靠后的词（避免“清华大学”被打断成“清华大学大学”这种写法）。
        let chosen = -1, chosenRank = -1;
        for (let i = 0; i < sites.length; i++) {
          const s = sites[i];
          if (s.end <= c.start || s.start >= c.end || mandatory.has(i)) continue;
          const ban = banned.get(i);
          if (!s.forms.some(function (f) { return !ban || !ban.has(f.form); })) continue;
          const rank = (s.kind === 'abbr' ? 0 : 1) * 1e9 + s.start;
          if (rank > chosenRank) { chosen = i; chosenRank = rank; }
        }
        if (chosen < 0) {
          const pos = lineCol(x, c.start);
          throw new YrammusError(
            'COLLISION',
            '第 ' + pos.line + ' 行第 ' + pos.column + ' 字处的「' + c.text + '」恰好是替换表中「' + c.src +
              '」的展开形式，且其中没有可以替换的词来把它打断。若照常输出，还原时它会被误还原成「' + c.src +
              '」。为保证无损，本次不生成。',
            { line: pos.line, column: pos.column, index: c.start, text: c.text, source: c.src }
          );
        }
        mandatory.add(chosen);
      }
    }
    throw new YrammusError('UNVERIFIABLE', '在 ' + MAX_ROUNDS + ' 轮内没能找到一个可以无损还原的方案，本次不生成。');
  }

  // ── 对外接口 ────────────────────────────────────────────────

  function ratioOf(outChars, inChars) {
    if (inChars === 0) return 100;
    return outChars / inChars * 100;
  }

  function round2(v) { return Math.round(v * 100) / 100; }

  function normalizeOptions(options) {
    options = options || {};
    const maximize = !!options.maximize;
    let target = options.target;
    if (target === undefined || target === null || target === '') target = maximize ? null : 300;
    if (target !== null) {
      target = Number(target);
      if (!isFinite(target)) throw new YrammusError('ARG', '目标比例必须是数字。');
      if (target < 100) throw new YrammusError('ARG', '目标比例不能低于 100%：本工具只扩写，不删字。');
      if (target > 100000) throw new YrammusError('ARG', '目标比例不能超过 100000%。');
    }
    let tolerance = options.tolerance;
    if (tolerance === undefined || tolerance === null || tolerance === '') tolerance = null;
    else {
      tolerance = Number(tolerance);
      if (!isFinite(tolerance) || tolerance < 0) throw new YrammusError('ARG', '误差容限必须是不小于 0 的数字（单位：百分点）。');
    }
    return { maximize: maximize, target: maximize ? null : target, tolerance: tolerance };
  }

  function run(x, options, withText) {
    if (typeof x !== 'string') throw new YrammusError('ARG', '输入必须是字符串。');
    const opt = normalizeOptions(options);
    const n0 = countChars(x);
    const sites = findSites(x);

    const minSol = solve(x, sites, 0, 0);
    const maxSol = solve(x, sites, Infinity, MAX_DEPTH);
    let goalChars = null, sol;
    if (opt.maximize) {
      sol = maxSol;
    } else {
      // 先只用替换表里的直接释义；凑不够再允许释义里的词继续展开，一层一层放开。
      goalChars = Math.round(n0 * opt.target / 100);
      let bestDiff = Infinity;
      for (let d = 0; d <= MAX_DEPTH; d++) {
        const s = solve(x, sites, goalChars - n0, d);
        const diff = Math.abs(countChars(s.text) - goalChars);
        if (diff < bestDiff) { bestDiff = diff; sol = s; }
        if (diff === 0) break;
      }
    }
    const outChars = countChars(sol.text);
    const ratio = ratioOf(outChars, n0);
    const report = {
      ok: true,
      mode: opt.maximize ? 'maximize' : 'target',
      target: opt.target,
      tolerance: opt.tolerance,
      originalChars: n0,
      goalChars: goalChars,
      outputChars: outChars,
      ratio: round2(ratio),
      hit: goalChars === null ? null : outChars === goalChars,
      deviation: opt.target === null ? null : round2(ratio - opt.target),
      replacements: sol.replacements,
      candidates: sites.length,
      escapes: sol.escapes,
      range: {
        minChars: countChars(minSol.text),
        maxChars: countChars(maxSol.text),
        minRatio: round2(ratioOf(countChars(minSol.text), n0)),
        maxRatio: round2(ratioOf(countChars(maxSol.text), n0))
      },
      addedInformation: 0,
      verified: true,
      depth: sol.depth,
      rounds: sol.rounds
    };
    if (opt.tolerance !== null && opt.target !== null && Math.abs(ratio - opt.target) > opt.tolerance + 1e-9) {
      report.ok = false;
      throw new YrammusError(
        'TOLERANCE',
        '实际比例 ' + report.ratio.toFixed(2) + '% 与目标 ' + opt.target + '% 相差 ' +
          Math.abs(report.deviation).toFixed(2) + ' 个百分点，超出误差容限 ' + opt.tolerance +
          ' 个百分点（当前替换表下可达范围 ' + report.range.minRatio.toFixed(2) + '% ~ ' +
          report.range.maxRatio.toFixed(2) + '%）。未生成任何文本。',
        { report: report }
      );
    }
    if (withText) {
      report.text = sol.text;
      report.replacementList = sol.segs.filter(function (s) { return !s.natural; }).map(function (s) {
        return { start: s.es, end: s.ee, original: s.src, form: s.form, kind: s.kind, originalStart: s.os, originalEnd: s.oe, escape: sol.forced.has(s.site) };
      });
    }
    return report;
  }

  /** 预估：只计算字数与比例，不返回文本。 */
  function plan(x, options) { return run(x, options, false); }

  /** 生成：返回产物文本与统计；产物在返回前已通过还原自检。 */
  function expand(x, options) { return run(x, options, true); }

  /** 查表：返回某个原词的全部展开形式。 */
  function lookup(word) {
    const list = T.formsBySrc.get(word);
    if (!list) return null;
    const e = T.entries.get(word);
    return {
      source: word,
      kind: e ? e.kind : 'num',
      forms: list.map(function (f) { return { form: f.form, delta: f.delta, depth: f.depth }; })
    };
  }

  /** 查表：某个展开形式属于哪个原词。 */
  function sourceOf(form) {
    const info = T.formMap.get(form);
    return info ? { source: info.src, kind: info.kind, depth: info.depth } : null;
  }

  return {
    VERSION: VERSION,
    KIND_LABEL: KIND_LABEL,
    YrammusError: YrammusError,
    countChars: countChars,
    toChinese: toChinese,
    numberForms: numberForms,
    plan: plan,
    expand: expand,
    restore: restore,
    lookup: lookup,
    sourceOf: sourceOf,
    findSites: findSites,
    table: {
      stats: T.stats,
      issues: T.issues,
      sources: function () { return T.order.slice(); },
      forms: function () { return Array.from(T.formMap.entries()).map(function (kv) { return { form: kv[0], source: kv[1].src, kind: kv[1].kind, depth: kv[1].depth }; }); },
      isSource: function (w) { return T.segDict.get(w) === 'src'; },
      maxDepth: MAX_DEPTH
    }
  };
});
