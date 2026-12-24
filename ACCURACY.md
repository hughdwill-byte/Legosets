# Accuracy: why not 99.99%, and what gets us closer

99.99% means one mistake in 10,000 pieces. No scanner can promise that, for four reasons.

1. **It can't be proved with the photos we have.** Showing 99.99% takes about 30,000 checked pieces without one mistake. `test-photos/` has 417.
2. **A photo doesn't always hold the answer.** A 2 x 4 brick upside down, a white piece on a white floor, or two parts that differ only
   underneath can look the same.
3. **Naming is mostly done by Brickognize**, a free outside service. We can't retrain it.
4. **The test answers have mistakes too.** In `paper-26-58.jpg` a real green brick isn't labelled, so finding it counts as an error.

The scanner can get close, and a person's glance catches most of what is left. So the fixes work on both.

## Piece finder, on the 26 test photos (417 bricks)

| Version | Missed | False extras |
|---|---|---|
| First trained finder | 10 | 37 |
| Same finder, with voting | 26 | 1 |
| **Trained longer on three times the photos, with voting (in the app)** | **7** | **6** |

On 240 bricks from photos kept out of training, with wooden floors, wrappers, keys and other clutter, voting cut false extras from 345
to about 60. The longer training then cut missed bricks from 29 to 6 and extras to 34. All these photos come from one university collection, so expect
lower scores on other floors.

## Fixes

| Problem | Fix | State |
|---|---|---|
| Half pieces, shadows and patterns marked as pieces | Voting: a piece must be seen by most of the overlapping views that show it | Done |
| Confident names were never shown to anyone | Review > Quick check: compare pictures with names, a group at a time | Done |
| One doubtful picture decided a name | Second look: names that aren't accepted are asked again with the picture turned, and the two are averaged. Takes twice as long for those pieces | Done. It hardly changes the result |
| Two parts scored almost the same and one was accepted | Only names that are at least 98% likely are accepted | Done, measured below |
| The same wrong name could be accepted again and again | Once the owner corrects a name, that name always goes to Review | Done |
| Only one opinion on each name | Our own part recogniser checks Brickognize, see below | Done, measured below |
| Trained on few photos, with soft shadows only | Three times as many photos, with clutter and harder shadows | Done |
| Naming accuracy unknown | Review now shows a running score of right part names, colours not included. It means something from about 50 checked pieces | Needs the owner |
| The owner's floor was never seen in training | Add photos of the empty floor to a `my-floors` folder in the Colab notebook | Needs the owner |
| Training here has no graphics card | Run `training/train.ipynb` on a free Colab GPU | Needs the owner |

## Naming: Brickognize and our own recogniser together

Measured on 24 December 2026 with real Brickognize answers for university photos our recogniser had not learned from, one piece per photo.
**They are not photos of the owner's floor.** The app was tuned on 972 photos, then given an exam on 757 new ones with everything fixed beforehand.

| The exam (757 photos, 440 parts) | Right first time | Right name among the five offered | Accepted without asking | Wrong among those |
|---|---|---|---|---|
| Brickognize alone | 95.0% | 97.9% | 57% | 11 |
| Both, with the university's labels as they are | 95.5% | 98.7% | 77% | 7 |
| Both, after checking those 7 by eye and against LEGO's colours | | | 77% | **1** |

Six of the seven were labelled wrongly by the university: four show 64867 and not 48933, one shows 30044 and not 94161, and one is a tan pin
labelled 6558, which was never made in tan. The seventh, a wheel, could not be settled and counts as a mistake.

So about 99.8% of the names the app accepts by itself were right (1 wrong in about 580). With that few photos, the true figure could be as low
as 99%. The other 23% go to Review, where the owner taps the right name. The exam covers only parts our recogniser knows. For others the app
accepts far fewer names by itself.

What the measuring led to:

| Problem | Fix |
|---|---|
| Brickognize's numbers for prints, fitted pieces and some common parts were not recognised, so right answers counted for nothing | They now become the plain part (`src/data.ts`), and six common odd ones are listed in `scripts/build-data.ts` |
| Our recogniser had too much say and made the first name worse | How much each clue counts is now fitted to real answers, and a name is accepted from 98% |
| A part could be named in a colour it was never made in | Colour is now a clue to the part |
| Mirror images can't be told apart reliably | A left or right twin always goes to Review |
| Our recogniser is sure of another part | Always goes to Review |
| Two parts were learned from wrongly labelled photos | Left out, and skipped in future training |

What would help next: the free Rebrickable key (`SETUP.md`), which translates every part number and colour and not just the common ones; and the owner
checking 50 or more pieces, which gives the first score on their own floor.

## Our own part recogniser

A second opinion on every name, running on the phone. It knows 746 parts, which make up about 90% of the pieces in sets, and learned from
about 184,000 pictures: 66,000 real photos and 117,000 computer-made ones. Where it disagrees with Brickognize, the score drops and the piece
usually goes to Review.

Measured on university photos kept out of training, one piece per photo. **These are not photos of the owner's floor, and this is not the
score of the whole app**, which also uses Brickognize.

| Photos | Right first time | Right when at least 90% sure |
|---|---|---|
| Taken on another occasion than the training photos (8,560 photos, 77 parts) | 74% | 97% (sure on 36% of them) |
| Later on the same occasion (3,000 photos) | 92% | 99.7% (sure on 72%) |
| Parts it only knew from computer-made pictures (1,770 photos, 20 parts) | 70% | 94% (sure on 47%) |

**The version in the app had one more round of training after these scores**, this time on the test photos too, so it knows more kinds of light.
That leaves no unseen real photos to score it on. On 6,000 computer-made pictures that neither version had seen, it named 86.0% right, against
85.7% before, and both were 99% right when sure.

The first row is the fairest guide. It looks at each piece turned four ways there, as in the app, and once in the other rows. Its first
version scored 54% on that row. Many of the mistakes are between near twins, such as a 2 x 2 tile and the same tile with a stud, seen from below.
