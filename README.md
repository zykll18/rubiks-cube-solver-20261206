# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/zykll18/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/zykll18/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

An own-implementation Rubik's Cube solver for the [make.fun Rubik's Cube
solver bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206):
a two-phase (Kociemba-style) solver written from scratch in `main.ts`
(Node 22, standard library only, no network, no wall clock).

How it works: a cubie model (corner/edge permutation and orientation)
with move tables built at runtime, orientation/permutation pruning
tables built by BFS (twist, flip, slice; phase-2 corner and edge
permutation), and a deterministic IDA* search. Phase 1 reaches the
subgroup G1 (all pieces oriented, slice edges in the slice); phase 2
finishes inside G1. Two phase-1 search orders are used because they are
complementary — an ascending-depth search that finds short solutions
cheaply, and a deep-first search that reliably secures a first solution
on hard cubes. A shortening ladder then re-searches for 21, 20, … 14
moves, with the work budget counted in search nodes only (never the
clock), so two runs produce byte-identical output. A fair-share node
budget guarantees every cube gets its share of the pool: the shortening
searches are capped so a hard early cube can never starve the later
ones.

Practice set (10 cubes, kit `practice/`): score **612,334** (house
two-phase baseline: 585,405), all 10 solved — lengths 22, 20, 22, 21,
19, 22, 22, 21, 20, 21. Runtime about 3.2 s on the build machine for
the whole set, against a 60 s wall budget.

Run it: `MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts`.
It reads `<input>/<id>/cube.txt` (54-letter facelet string, Kociemba
order U,R,F,D,L,B) and writes `<output>/<id>/solution.txt`.
