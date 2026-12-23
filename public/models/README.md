`detector.onnx` finds the pieces. `training/train.ipynb` makes it; replace the file to use a better one. Scores are in SPEC section 11.

Trained on *Tagged images with LEGO bricks* by Zawora, Zaraziński, Śledź and Łobacz, CC BY 4.0,
https://doi.org/10.34808/anq4-rn44, starting from torchvision's COCO weights (BSD licence).

`names.onnx` is our own part recogniser, a second opinion beside Brickognize, and `names.json` lists its parts in order.
`training/train_names.py` makes both. Scores are in `ACCURACY.md`.

Trained on three collections from Gdańsk University of Technology, all CC BY 4.0: https://doi.org/10.34808/rcza-jy08,
https://doi.org/10.34808/dmx2-p304 and https://doi.org/10.34808/xfgk-6f77, starting from torchvision's ImageNet weights (BSD licence).
