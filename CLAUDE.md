# LEGO scanner

A personal web app: scan loose LEGO on the floor, log every piece, show which sets can be built, open the
instructions, and outline the needed pieces on the scan so they can be picked up.

Read `SPEC.md` before writing code. It is the source of truth. `SETUP.md` lists what the owner does by hand.

## Rules
- Work one milestone at a time (SPEC section 10). Finish its check, show the owner, then stop and wait.
- The owner is not a programmer. Explain in plain words, and give exact clicks when you need something from them.
- Static site only: no server and no paid service.
- Vite + plain TypeScript. Allowed runtime packages: an opencv.js build and `onnxruntime-web`. Ask before adding any other.
- Never put a key or token in the code, the built site or the logs. See SPEC section 9.
- Never call the real Brickognize API from automated tests. Use saved responses.
- Do not scrape Rebrickable or LEGO pages. Use only the sources in SPEC section 3.
- `reference/` holds tested Python for the two hardest algorithms. Port the method and keep its constants until
  real photos give a reason to change them.
- If something in the spec turns out to be wrong, say so and propose a fix. Do not quietly work around it.
- Never claim a scan accuracy that was not measured, and say which photos it was measured on.
- Never train on anything in `test-photos/`.
