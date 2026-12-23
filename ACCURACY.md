# Accuracy: why not 99.99%, and what gets us closer

99.99% means one mistake in 10,000 pieces. No scanner can promise that, for four reasons.

1. **It can't be proved with the photos we have.** Showing 99.99% takes about 30,000 checked pieces without one mistake. `test-photos/` has 417.
2. **A photo doesn't always hold the answer.** A 2 x 4 brick upside down, a white piece on a white floor, or two parts that differ only
   underneath can look the same.
3. **Naming is mostly done by Brickognize**, a free outside service. We can't retrain it, and its accuracy here hasn't been measured yet.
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
| One doubtful picture decided a name | Second look: names under 90% are asked again with the picture turned, and the owner decides if the two disagree. Takes twice as long for those pieces | Done, gain not measured |
| Two parts scored almost the same and one was accepted | If the best two are within 10 points, it goes to Review | Done, gain not measured |
| The same wrong name could be accepted again and again | Once the owner corrects a name, that name always goes to Review | Done |
| Only one opinion on each name | Our own part recogniser checks Brickognize, see below | Done, combined gain not measured |
| Trained on few photos, with soft shadows only | Three times as many photos, with clutter and harder shadows | Done |
| Naming accuracy unknown | Review now shows a running score of right part names, colours not included. It means something from about 50 checked pieces | Needs the owner |
| The owner's floor was never seen in training | Add photos of the empty floor to a `my-floors` folder in the Colab notebook | Needs the owner |
| Training here has no graphics card | Run `training/train.ipynb` on a free Colab GPU | Needs the owner |

## Our own part recogniser

A second opinion on every name, running on the phone. It knows 746 parts, which make up about 90% of the pieces in sets, and learned from
about 184,000 pictures: 66,000 real photos and 117,000 computer-made ones. Where it disagrees with Brickognize, the score drops and the piece
goes to Review.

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
