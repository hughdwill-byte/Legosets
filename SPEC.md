# LEGO scanner: specification

Facts marked **[tested]** were checked on 23 December 2026. Anything marked **[confirm]** needs checking when you build it.

## 1. What it does

1. **Scan** loose pieces by sweeping the phone across the floor, or from one or more photos.
2. **Identify** each piece's part and colour, and let the owner fix mistakes.
3. **Log** pieces in sections, so a collection that doesn't fit on the floor can be scanned in several goes.
4. **Match** the collection against official sets and imported unofficial designs. Colour matters by default, with a
   switch to ignore it. Minifigures and similar pieces never count.
5. **Open instructions** for any matched set.
6. **Find pieces**: outline the exact pieces a chosen set needs, on the scan picture, and tick them off as they are pulled.

It works on a phone (installed to the home screen) and a computer, with one collection synced between them.
Expected size: 500 to 2,000 pieces, on plain floors and on patterned, wood or carpet floors.

## 2. Screens

- **Collection**: total pieces, list of sections (thumbnail, count, date), "New scan", search and filter by part or colour.
- **Scan**: "Sweep", "Take photo" and "Choose photos". Then the picture with an outline on every piece found.
  Tap to remove a false one, drag a box to add a missed one, then "Identify".
- **Review**: uncertain pieces first. Shows the crop beside the top guesses. Tap a guess, search by name or number, change
  the colour, or mark "not LEGO". Confident pieces need no action but stay editable.
- **Sets**: ranked results. Controls: "Ignore colour", minimum completion (100% by default, down to 50%), set size,
  theme, and official / my designs.
- **Set page**: picture, year, colour and shape completion, what's missing, which pieces were left out of the count,
  "Instructions" and "Find these pieces".
- **Find pieces**: see section 7.
- **Settings**: sync, backup file export and import, Rebrickable export, credits.

Phone first, large tap targets, one-handed use. Never signal anything by colour alone: outlines also carry a number.

## 3. Outside services

| Need | Source | Facts |
|---|---|---|
| Identify a piece | Brickognize, `POST https://api.brickognize.com/predict/parts/?predict_color=true` | No key. Multipart field `query_image`, repeatable for several views of the same piece. Browser calls from any site allowed **[tested]**. One piece per image. |
| Sets, parts, colours, inventories | `https://cdn.rebrickable.com/media/downloads/{name}.csv.gz` | Free, refreshed daily. No browser cross-site access **[tested]**, so fetch in a GitHub Action. |
| Number translation | Rebrickable API v3 `/lego/colors/` and `/lego/parts/?part_nums=...&inc_part_details=1` | Free key, build step only. About 1 request a second. On a 429, wait; ignoring them gets the address banned. |
| Official instructions | `https://www.lego.com/en-au/service/building-instructions/{number}` | Number without the `-1`. 31058 shows its four PDFs **[tested]**. Open in a new tab. |
| Unofficial designs | Owner's own imports, plus hand-off to Rebrickable | See section 6. |

**Brickognize**
- Colour ids are BrickLink's, not Rebrickable's: Red comes back as `5`, while Rebrickable uses `4` **[tested]**. Translate both
  colours and part numbers through a table made in the build step from each record's `external_ids` **[confirm the shape]**.
- It confused old Light Gray (0.41) with Light Bluish Gray (0.33) on a Light Bluish Gray plate **[tested]**. So:
  discard colours the part was never made in (from `elements.csv`). If the old and new versions of a grey or brown are
  within 0.15, take the modern one and mark it for review.
- No request limit is published. Send one at a time, at most one a second, with increasing waits after 429 or 5xx. The queue
  must survive closing the app and resume. 2,000 pieces will take at least 35 minutes, so show progress and let the owner browse.
- Its terms describe personal, non-commercial use and let it keep uploaded images, including for training. Send only the
  small crop of each piece, never the whole floor. Tell the owner on first use. Credit Brickognize and Rebrickable in Settings.

**Our own part recogniser** (added while building, runs on the phone as a second opinion). Trained on open pictures from Gdańsk
University of Technology, all CC BY 4.0: photos and renders https://doi.org/10.34808/rcza-jy08, tagged photos
https://doi.org/10.34808/dmx2-p304, conveyor belt renders https://doi.org/10.34808/xfgk-6f77. Credit them in Settings.

## 4. Scanning

### Sweep
1. Live camera (`getUserMedia`, rear camera, highest resolution offered). Guide text: phone flat, 30 to 40 cm up, move slowly.
2. Take a still automatically when the view has moved so it overlaps the last still by about half, and the frame is sharp.
   Show covered area on a small map. Warn when moving too fast. A manual shutter is always available.
3. Join the stills into **one flat picture**, then look for pieces **once** in that picture. This is what prevents counting a
   piece twice. Do not count per frame and merge afterwards: that was tried and gave many duplicates **[tested]**.
4. Port `reference/stitch.py`. In a simulation of 20 shots per floor, every shot joined on all four floor types **[tested]**.
   Rules that mattered: allow only shift, rotation and scale; start from the strongest links; then solve all shots together;
   no blending.
5. If a shot doesn't join, show where the gap is and ask for another pass. Never drop it silently.
6. Crop each piece from the sharpest original still that shows all of it, not from the joined picture.

`@techstark/opencv-js` 5.0.0-release.1 (Apache-2.0, about 3.8 MB compressed) has ORB, BFMatcher, findHomography,
warpPerspective and findContours, but **not** `estimateAffinePartial2D` or `Stitcher` **[tested]**. Write a small two-point
RANSAC for the similarity fit. Load the library only on the Scan screen, run it in a Web Worker and cache it.

Keep each picture within 4096 x 4096 pixels, because iPhones limit canvas size. At about 4 pixels per millimetre that is
roughly one square metre, so end the section there and offer "Add another section". Sections can be named, such as "Box 3", so
the app can also say which box a piece is in once the floor is cleared.

### Finding the pieces
**Use a trained detector, as Brickit does.** Brickit is the quality bar. What its makers have published: it trains on endless
computer-made 3D piles of bricks, finds everything in one photo, runs on the phone itself, points to pieces on the original
photo, and improves from corrections. Its model isn't public, so train our own.

Why not the simpler no-training finder (`brickscope`, npm, MIT)? Measured on the real photos in `test-photos/` **[tested]**:

| Background | Bricks | Found | False extras |
|---|---|---|---|
| Plain | 125 | 86% | 24 |
| Paper | 127 | 87% | 30 |
| Carpet or fabric | 165 | 65% | 211 |

Keep that finder only as the fallback while the model downloads, and to cut pieces out for making training pictures.

**Training.** One class, "LEGO piece". Permissive model and code (for example RF-DETR or YOLOX, not AGPL Ultralytics)
**[confirm licences]**. Write a Colab notebook the owner can run by pressing "Run all" on a free GPU.
- Real photos: *Tagged images with LEGO bricks*, CC BY 4.0, https://doi.org/10.34808/anq4-rn44. One 7.3 GB zip with Pascal VOC
  boxes; the server supports range requests, so files can be fetched singly **[tested]**. Use only photos with 1 to 7
  bricks, because the test photos come from the busier ones. Credit it in Settings.
- Most of those show a single brick, so also make crowded pictures: paste cut-out bricks onto varied floors (wood, tile, carpet,
  patterned rugs), 20 to 150 per picture, with shadows, some touching or partly overlapping, and varied light and size.
- Later, add the owner's empty-floor photos as backgrounds, and pieces corrected in Review.

**Running it.** Export to ONNX and run with `onnxruntime-web` (MIT) on the phone. Cut large pictures into overlapping
tiles so small pieces stay big enough, then merge duplicate boxes in the overlaps. Aim for a model under 30 MB, and cache it.

**Target**: at least 90% found with at most 1 false extra per 10 bricks, in every background group.

**Outlines.** Get the piece's real shape with GrabCut inside its box, then `findContours`, simplified to at most 40 points. If that
fails, use the box.

**Edge cases.** Pieces that touch are fine if the detector separates them. Mark pieces cut off by the picture's edge and don't identify them. If a shape is far larger than the rest, warn
that pieces may be touching. If Brickognize returns nothing or a very low score, put it under "Probably not LEGO".

## 5. Which pieces count

Leave these Rebrickable part categories out of the collection totals and every set's needs:
`4 13 17 27 28 41 42 43 48 50 56 57 58 59 60 61 62 63 64 65 66 70 71 72 73 74 75 77 78`
(minifigures, minidolls and everything they wear or hold; animals; buildable-figure parts; Duplo and other non-System lines;
stickers; tools; merchandise.) Also leave out spares. Set minifigures are in a separate file, so simply don't load it.

- Treat a printed piece or mould variant as its plain parent (`part_relationships`, types `P` and `M`). The scanner can't
  reliably tell them apart. Note on the set page when a print was swapped.
- Offer a set only if it needs at least 20 building pieces **and** they are at least half of all its pieces. Otherwise a set
  that is mostly figures looks falsely complete.
- The set page lists what was left out, so the owner knows the box had more in it.

## 6. Matching

Port `reference/match.py`. For each set compute:
- **Colour completion**: share of pieces owned in the right part and colour.
- **Shape completion**: share owned in the right part, any colour.

Default order is colour completion, then shape completion. Always show both, for example "82% in the right colours, 100% if you
mix colours". With "Ignore colour" on, rank by shape completion. Colours `-1` and `9999` (unknown, any) match anything.
Pieces already pulled for another set don't count as available.

Expected results, 22 December 2026 data **[tested]** (small shifts are normal as the data grows):
- 12,757 eligible sets. Compact JSON is about 10 MB, or 3 MB compressed. One full match took under a second.
- Owning exactly 10696-1: 1 set complete with colours, 11 ignoring colour.
- Owning 10698-1, 10696-1, 31058-1 and 60198-1 (2,622 pieces): 4 with colours, 186 ignoring colour.

So exact-colour matches are rare in a mixed collection. When there are none, show the closest sets, not an empty page.

### Unofficial designs
Rebrickable removed fan designs from its API and its terms forbid reusing them without the designer's permission. So:
1. **Import a design.** The owner exports its parts list from the design's page as a Rebrickable CSV and adds a name and an
   instructions link or PDF. The app then treats it like any set. PDFs stay on that device; links sync.
2. **Search on Rebrickable.** "Export for Rebrickable" makes a CSV with the header `Part,Color,Quantity`, using Rebrickable
   numbers **[confirm by importing one]**. Show short steps: import it as a part list, then open rebrickable.com/build/.

### Instructions
Official: the LEGO link above, plus the Rebrickable set page (`https://rebrickable.com/sets/{set_num}/`) as a second link. LEGO
doesn't have every old set and the app can't check from the browser, so say that beside the button. Design: its link or PDF.

## 7. Find pieces

From a set page, "Find these pieces":
1. Choose which physical pieces to use: right colour first, then the sections holding the most needed pieces, to keep the
   hunt short. Never offer the same piece twice.
2. Show the section's picture, dimmed, with each needed piece bright inside its true outline and numbered. Pinch to zoom.
   Tapping a list row zooms to its piece, and tapping a piece highlights its row.
3. Tap a piece to tick it as pulled. Its outline changes to a tick and progress updates ("34 of 120, section 1 of 3").
4. If a piece isn't there or was misidentified, "Not this one" offers the next match and sends that piece to Review.
5. Pulled pieces are marked as used by that set. "Put everything back" on the set page frees them, but their old outline is then
   marked "moved", because the picture no longer shows where they are.
6. Before starting, remind the owner that outlines are only right if the pieces haven't moved since the scan.

The same outlines work from the Collection screen: search for any part and see it highlighted.

## 8. Stored data

```
Section { id, name, createdAt, updatedAt, deleted, picture: {file, width, height}, pieces: Piece[] }
Piece   { id, outline: [x,y][] (0..1 of picture), part, color, confidence, guesses[], status, usedBy, moved }
          status: queued | ok | review | not-lego
Design  { id, updatedAt, deleted, name, link, needs: [part, color, quantity][] }
```
Use Rebrickable numbers everywhere after identification. Keep it in IndexedDB. The collection total is always worked out from the
sections, never stored. Re-scanning a section replaces it.

**Sync.** Private repo `lego-data`, through GitHub's Contents API, one JSON file per section or design and one JPEG per
picture (at most 1.5 MB). Newest `updatedAt` wins per piece, and deletions leave a marker so they don't return. Send the
file's `sha`; on a conflict, fetch, merge and retry. Sync on open, after changes and on a button. Everything must work offline
and with sync off.

## 9. Hosting and safety

- GitHub Pages from the public app repo. An Action builds the set data and deploys weekly and on push. Fail the build if the
  data has fewer than 10,000 eligible sets, so a bad download can't replace good data. GitHub pauses schedules in quiet
  repositories after about 60 days, so show the data's date in Settings.
- The Rebrickable key is an Actions secret used only in the build. The GitHub token is typed into Settings, kept on that device
  and sent only to `api.github.com`.
- Set a Content-Security-Policy listing only the needed addresses. Load no third-party scripts. Treat imported files and API
  text as untrusted: insert as text, never as HTML.
- Installable: manifest, icons including `apple-touch-icon`, and a service worker that caches the app and set data.
- Don't use LEGO's logo or name the app as if it were official. Add "LEGO is a trademark of the LEGO Group, which does not
  sponsor, authorise or endorse this app."

## 10. Milestones

Stop after each one and show the owner.

1. **Set data and matching.** Build step, matcher, Sets screen with a typed-in collection. *Check: the numbers in section 6.*
2. **Live site.** Pages, installable, works offline. *Check: on the home screen of the owner's phone.*
3. **Detector and photo scan.** Training notebook, detector in the browser, outlines, add and remove by hand, identify, Review,
   sections. *Check: a script prints found, missed and false per background for `test-photos/`, against the target in section 4.
   Also show 20 identified pieces for the owner to mark right or wrong.*
4. **Find pieces, instructions and unofficial designs.** *Check: the owner pulls a real set using only the outlines.*
5. **Sweep scan.** *Check: both test videos join into one picture with no piece counted twice.*
6. **Sync.** *Check: scan on the phone, see it on the computer; edit both offline and lose nothing.*
7. **Tune for the owner's floors.** Test on the owner's own photos. If any floor is under target, add their empty-floor photos and
   corrected pieces to training and repeat. *Check: the same target on their photos.*

**Leave out unless asked:** accounts, sharing, prices, live outlines over the moving camera, built-up models. Deep piles are out too: hidden pieces
can't be seen by any scanner.

## 11. What changed while building

- **Brickognize hides weak guesses.** By default it returns nothing that scores under 0.5, so the app asks for
  `min_similarity_items=0.2`. Its documentation now calls `/predict/parts/` "legacy", so it may be replaced one day.
- **`brickscope` can't run in a browser**, because it needs native Node modules. Its finder is plain JavaScript, so that one file is
  copied into `src/vendor/` with its licence.
- **Pieces have their own `updatedAt` and `deleted`.** Section 8 left them out, but "newest wins per piece" needs them.
- **The detector is a small RetinaNet on MobileNetV3** from torchvision (BSD), not RF-DETR or YOLOX. It is already installed on Colab,
  is under GitHub's 25 MB web upload limit, and could be tested here.
- **The training photos come as `photos/<number of bricks>/`**, beside computer-made `renders/`, which are left out.
- **First trained detector** (`public/models/detector.onnx`): one hour on an ordinary processor, 675 photos of 1 to 7 bricks plus
  invented crowded floors. Measured on `test-photos/` with `npm run eval`:

  | Background | Bricks | Found | False extras | Target |
  |---|---|---|---|---|
  | Plain | 125 | 98% | 10 | met |
  | Paper | 127 | 96% | 14 | missed by 2 extras (limit 12) |
  | Carpet or fabric | 165 | 98% | 13 | met |

  Both sets of photos come from the same collection, so expect lower scores on other floors. On invented crowded floors it found only
  60%, so spread pieces out. The Colab notebook trains longer on more photos. The score cut-off was not tuned on the test photos.
- **Second trained detector** (now in the app): trained longer on 2,260 photos of 1 to 7 bricks, with tiles voting. On `test-photos/`: plain
  98% found and 1 extra, paper 99% and 1, carpet or fabric 98% and 4. The target is met on every background.
- **Each chosen photo becomes its own section.** Photos that overlap would count pieces twice.
- **One view per piece** is sent to Brickognize, though it accepts several.
- **Some pieces are sent to Brickognize twice**, the second time turned, when the first name isn't accepted. See `ACCURACY.md`.
- The limit for "certain" (`src/identify.ts`) is fitted to real answers for university photos. The one for "probably not LEGO" is still a guess.
