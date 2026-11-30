# Yrammus · 不摘要

[简体中文](README.md)

**Expands a Chinese text to a chosen length ratio without adding any information, and restores it character for character.**

**Try it online: <https://eas00000n.github.io/Yrammus/>**

Yrammus is "Summary" spelled backwards. A summary makes a text shorter and drops details. Yrammus makes it longer, and drops nothing and adds nothing.

## What it does

- Expands a text to a target ratio such as 300%, and hits it exactly whenever an exact hit is possible.
- Uses equivalent substitution only: words become their definitions, idioms become their explanations, abbreviations become their full names, and numbers become arithmetic (`3` → `二加一`, "two plus one"). Every substitution comes from a public table, `src/lexicon.js`.
- Every output can be restored to the original text exactly, including punctuation, whitespace, line breaks, Latin text and emoji. Each output is restored and compared before it is returned. If the comparison fails, nothing is returned.
- Can estimate first (`plan`), enforce a tolerance, or maximize. In maximize mode, words inside definitions are expanded again, up to 3 levels deep.
- Runs as a web page (`index.html`, works from `file://`) and as a CLI (`cli.js`). Both use the same core file. It has no dependencies, makes no network calls and uses no language models.

## Ratio

```
ratio = output characters ÷ input characters × 100%
```

Characters are counted as Unicode code points, excluding whitespace. 100% means the text is unchanged. The target cannot be below 100%.

## Rules

1. **No new information.** Only substitutions from the public table are allowed. Nothing is generated at runtime.
2. **Lossless.** `restore(expand(x)) === x` holds for every output the tool produces. Because the table is public and the mapping is one-to-one, the output carries exactly the same information as the input.
3. **No hidden markers.** The tool does not insert zero-width characters, special brackets or footnote numbers. The output is plain Chinese.
4. **Collisions are handled, not ignored.** If the input already contains an expanded form (for example `北京大学`, the full name of `北大`), the tool replaces another word inside that span so the restorer cannot misread it. If no word there can be replaced (for example `一加一`, "one plus one"), the tool refuses before generating and reports the line and column.

## How restoring works

The restorer makes one left-to-right pass and replaces the longest matching expanded form at each position. The table is checked by tests to be one-to-one and **prefix-free**, which means no expanded form is the beginning of another one. Generation solves a multiple-choice subset-sum problem to hit the target length. It then verifies every replacement against this restorer, and it bans or forces replacements until the round trip is exact.

## Table

| Kind | Example | Count |
|---|---|---|
| Word → definition | 苹果 → 蔷薇科植物结出的圆形果实 | 479 |
| Idiom → explanation | 画蛇添足 → 做了多余的事反而坏了事 | 118 |
| Abbreviation → full name | 北大 → 北京大学 | 35 |
| Number → arithmetic | 3 → 二加一 | 1–999 |
| Recursive expansions | (definitions inside definitions) | 499 |

The table has 6,971 expanded forms in total. All definitions were written for this project. None were copied from an existing dictionary.

## CLI

```
node cli.js plan    [file] [--target 300 | --maximize] [--tolerance 0.1] [--json]
node cli.js create  [file] [--target 300 | --maximize] [--tolerance 0.1] [--json] [-o out]
node cli.js restore [file] [--json] [-o out]
```

The tolerance is in percentage points. If no file is given, the input is read from stdin. Exit codes: 0 means success; 2 means a bad argument or an unmet constraint (tolerance exceeded, or lossless output impossible); 3 means a runtime error.

## Demo (actual output)

Input, 23 characters:

```
我和同学在公园里看见3只小鸟，大家都非常高兴。
```

With `--target 300`, the output is 69 characters, exactly 300.00%:

```
我和在同一个班级或同一所学校里共同学习的伙伴在公园里用眼睛注意到一与二之和只体型较小的鸟，在场或一定范围内的所有人都非常心情愉快而且兴奋。
```

`restore` turns it back into the input exactly.

## Tests

```sh
node --test
```

The suite covers round trips, adversarial inputs, 4,000 seeded fuzz cases, table self-checks, ratio targeting and the CLI.

## Limitations

The tool does not understand context. Substitutions can read awkwardly, especially in maximize mode. Some inputs are refused in order to stay lossless. The restorer applies the table to any text you give it, so lossless restoration is guaranteed only for unmodified output from this tool.

## License

MIT. See [LICENSE](LICENSE).
