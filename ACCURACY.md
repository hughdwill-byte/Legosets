# Accuracy: why not 99.99%, and what gets us closer

99.99% means one mistake in 10,000 pieces. No scanner can promise that, for four reasons.

1. **It can't be proved with the photos we have.** Showing 99.99% takes about 30,000 checked pieces without one mistake. `test-photos/` has 417.
2. **A photo doesn't always hold the answer.** A 2 x 4 brick upside down, a white piece on a white floor, or two parts that differ only
   underneath can look the same.
3. **Naming is done by Brickognize**, a free outside service. We can't retrain it, and its accuracy here hasn't been measured yet.
4. **The test answers have mistakes too.** In `paper-26-58.jpg` a real green brick isn't labelled, so finding it counts as an error.

The scanner can get close, and a person's glance catches most of what is left. So the fixes work on both.

## Piece finder, on the 26 test photos (417 bricks)

| Version | Missed | False extras |
|---|---|---|
| First trained finder | 10 | 37 |
| Same finder, with voting | 26 | 1 |

On 240 bricks from photos kept out of training, with wooden floors, wrappers, keys and other clutter, voting cut false extras from 345 to 59.

## Fixes

| Problem | Fix | State |
|---|---|---|
| Half pieces, shadows and patterns marked as pieces | Voting: a piece must be seen by most of the overlapping views that show it | Done |
| Confident names were never shown to anyone | Review > Quick check: compare pictures with names, a group at a time | Done |
| One doubtful picture decided a name | Second look: names under 90% are asked again with the picture turned, and the owner decides if the two disagree. Takes twice as long for those pieces | Done, gain not measured |
| Two parts scored almost the same and one was accepted | If the best two are within 10 points, it goes to Review | Done, gain not measured |
| The same wrong name could be accepted again and again | Once the owner corrects a name, that name always goes to Review | Done |
| Trained on few photos, with soft shadows only | Three times as many photos, with clutter and harder shadows | Training |
| Naming accuracy unknown | Review now shows a running score of right part names, colours not included. It means something from about 50 checked pieces | Needs the owner |
| The owner's floor was never seen in training | Add photos of the empty floor to a `my-floors` folder in the Colab notebook | Needs the owner |
| Training here has no graphics card | Run `training/train.ipynb` on a free Colab GPU | Needs the owner |

If the measured naming score is poor, the next step is our own second opinion: a small part recogniser trained on labelled brick photos.
That is a much bigger job, needs a graphics card and a new photo source, and is only worth it once we know which parts go wrong.
