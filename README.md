# Rubik's Cube Solver — make.fun 6 December 2026

A two-phase (Kociemba-style) solver for the `rubiks-cube-solver-01-run-20261206`
competition. Pure TypeScript, no dependencies, deterministic (fixed node budget
per cube — never the wall clock).

## Algorithm

- **Cubie model** with coordinates: twist (2187), flip (2048), slice (495),
  FRtoBR (11880), URFtoDLF (20160), URtoDF (20160), URtoUL/UBtoDF (1320).
- **Pruning tables** built by BFS at startup: combined twist-flip, slice-flip,
  slice-twist, slice-URFtoDLF, slice-URtoDF, and the 336x336 URtoUL/UBtoDF
  merge table.
- **48 views**: all 24 cube rotations (generated from two 90-degree face-axis
  generators) x normal/inverse, ordered by their phase-1 lower bound.
- **Phase 1** (IDA*) reduces the cube to the G1 subgroup; **phase 2** is solved
  optimally (IDA* from the lower bound upward) for each leaf.
- Search order: a quick first-solution pass over the views, then an improvement
  pass over the most promising views (phase-1 bound within 2 of the best) at
  phase-1 depths 0..12, with phase-2 depth capped at 9. Node budget is
  48,000,000 per cube, shared across both passes.

## Measured results (kit practice set, `grade-local --driver process`)

- **Score 711,462** (10/10 answered), house baseline two-phase 1.0.0: 585,405.
- Move counts: i001 19, i002 20, i003 19, i004 19, i005 19, i006 19, i007 20,
  i008 18, i009 20, i010 16 (avg 19.0 moves/cube).
- Runtime ~24 s of the 60 s wall budget (two executions, byte-identical).

## Files

- `main.ts` — the whole solver (entry point, reads `/input/<id>/cube.txt`,
  writes `/output/<id>/solution.txt`).
- `README.md` — this file.
