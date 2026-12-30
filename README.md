# Crochet simulator

Write an amigurumi pattern one round per line, see its 3D shape, and watch one strand of yarn thread itself through every stitch.

**[Try it](https://ed-barnes937.github.io/crochet-sim/)**

```
R1: MR 6SC (6)
R2: 6inc (12)
R3: [1SC, 1inc]x6 (18)
```

- **Stitches:** SC, HDC, DC, TR, inc, dec, chains, slip stitches, and front or back loop only.
- **Pieces:** name several pieces in one pattern, then sew them or crochet them together.
- **Views:** a 3D shape, threaded yarn you can step through a stitch at a time, and a flat stitch map.
- **Saving:** patterns you save stay in your own browser. They aren't uploaded, and clearing the site's data removes them.

Flat rows, working into a chain space and joining a chain into a ring aren't supported yet.

## Run it locally

There is no build step. Serve the folder and open it:

```
python3 -m http.server 8000
```

Run the tests with `npm test`, using a recent version of Node.

## Code

| File | What it does |
| --- | --- |
| `pattern.js` | Reads the written pattern into a map of stitches |
| `shape.js` | Works out the 3D shape |
| `path.js`, `yarn.js` | Lay the strand through the stitches, then tighten it |
| `assemble.js`, `yarn-worker.js` | Thread each piece in a worker, then join the pieces |
| `view.js` | Draws it with [three.js](https://threejs.org), which is included in `vendor/` under the MIT licence |
