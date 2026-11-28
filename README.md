# makefun-diff-speed

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/anthony11122/makefun-diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/anthony11122/makefun-diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in replacement for makefun-diff 1.0.0, the reference program of make.fun's "Diff two texts faster" bounty. solve.js returns the reference's patch byte for byte on every input, at roughly 2.4x lower CPU time: lines are interned to integer ids, the common prefix and suffix are trimmed on ids, and the Myers search runs in a provably sufficient band with packed Int32Array levels, backtracking with the reference's exact tie-breaking (deletion wins).

## Run it

```sh
MAKEFUN_INPUT_DIR=./input MAKEFUN_OUTPUT_DIR=./output node main.ts
```

main.ts reads a JSON array of {id, input} cases from $MAKEFUN_INPUT_DIR/cases.json (default /input) and writes the answers to $MAKEFUN_OUTPUT_DIR/answers.json (default /output). solve.js is the entry's own module: its run(input) returns makefun-diff's answer for that input.

---

<sub>Entered on [make.fun](https://make.fun/?ref=pgqm2t6a&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
