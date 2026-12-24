# Piece Finder

**Open the app: https://hughdwill-byte.github.io/Legosets/**

Scan loose LEGO on the floor, see which sets you can build, and outline the pieces to pick up.
Your steps are in [SETUP.md](SETUP.md); the full design is in [SPEC.md](SPEC.md).

| Command | What it does |
|---|---|
| `npm run data` | Makes the set data from Rebrickable's daily files. `REBRICKABLE_KEY` is optional but recommended |
| `npm run dev` / `npm run build` | Runs or builds the app |
| `npm test` | Checks matching, translation, merging and shot joining |
| `npm run test:browser` | Drives the built app in Chromium, with Brickognize and GitHub faked |
| `npm run eval` | Measures the piece finder on `test-photos/` |
| `node scripts/check-matching.ts` | Prints the numbers in SPEC section 6 |

`training/train.ipynb` trains the piece finder on a free Google Colab GPU. The result goes in `public/models/detector.onnx`;
`training/train_names.py` trains the part recogniser. Scores are in [ACCURACY.md](ACCURACY.md).

LEGO is a trademark of the LEGO Group, which does not sponsor, authorise or endorse this app.
