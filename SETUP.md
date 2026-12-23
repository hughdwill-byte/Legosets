# What you need to do yourself

Claude Code will tell you when each one is needed. You can do 1 and 2 now.

1. **GitHub account** (free), signed in on your computer.
2. **Rebrickable account and key** (free). Sign up at rebrickable.com, then Account > Settings > API and create a key.
   Keep it private. You will paste it into GitHub's secret settings, never into the code or a chat.
3. **Test photos: already included.** `test-photos` has 26 real photos with every brick marked.
   Before milestone 5, please add two slow videos of your own floors, about a square metre each. Before milestone 7, add about
   5 photos of loose pieces and 3 of the empty floor, for each floor, in a folder called `my-floor-photos`. Check that nothing private is in view.
   You'll also need a free Google account at milestone 3, to press "Run all" on the training notebook in Google Colab.
4. **Two GitHub repositories**, when asked:
   - `lego-scanner`, **public**. Free GitHub web hosting needs this. It holds only the app.
   - `lego-data`, **private**. It holds your piece list and scan pictures.
5. **One access key for syncing**, when asked. On GitHub: Settings > Developer settings > Fine-grained tokens.
   Allow only the `lego-data` repository, with only "Contents: read and write". Paste it into the app's Settings
   screen on each device. It expires, so put a reminder in your calendar.
6. **Add to your home screen.** iPhone: open the site in Safari, Share > Add to Home Screen.
   Android: open it in Chrome, menu > Add to Home screen.

## Putting the app online

1. **Key** (recommended): in this repository, Settings > Secrets and variables > Actions > New repository secret. Name it
   `REBRICKABLE_KEY` and paste your Rebrickable key. Without it, rarer colours and some part numbers can't be translated.
2. **Web page**: Settings > Pages > Build and deployment > Source: **GitHub Actions**.
3. The site builds each time the `main` branch changes, and every Monday. To start it by hand: Actions > Build and deploy > Run workflow.
   The address is shown on Settings > Pages.

## Training the piece finder

1. Go to colab.research.google.com, choose File > Open notebook > GitHub, paste this repository's address and open `training/train.ipynb`.
2. Follow the three steps at the top of the notebook. It takes about two hours, mostly waiting.
3. After you upload `detector.onnx`, open Actions > the newest run > finder-test to see how it scored on the test photos.

## Good scans
- Loose pieces only, spread out so each one is visible. Gaps between them help.
- Do about a square metre per section, then add another section for the rest.
- White and clear pieces vanish on pale floors, and black ones on dark floors. Scan those on something contrasting.
- Leave the pieces where they are until you have finished picking. The outlines show where each piece was when scanned.
