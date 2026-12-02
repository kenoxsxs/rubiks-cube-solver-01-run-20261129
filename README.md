# rubiks-cube-solver-01-run-20261129

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/kenoxsxs/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/kenoxsxs/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A genuine two-phase Kociemba solver for the 3x3x3 Rubik's Cube, written from scratch in TypeScript. One program answers 10 scrambled cubes in a single run: it builds its own cubie model, computes all pruning tables at startup, and searches with a node-budgeted IDA* — fully deterministic, no clock, no randomness, no network, no dependencies beyond Node 22 built-ins. Each cube is solved twice, as-is and as its inverse, with the node budget split between the two searches; the shorter solution wins.

Practice set score: **654,622** (10/10 cubes solved, ~19–20 moves on average, ~10 s locally). The house baseline (two-phase 1.0.0) scores 564,967 on the same set.

## Run it

```sh
# input dir holds i001..i010/cube.txt (54-letter facelet strings, Kociemba order U,R,F,D,L,B)
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
# writes /path/to/output/<id>/solution.txt for each cube (moves separated by spaces, half-turn metric)
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=ew1nqp5h&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
