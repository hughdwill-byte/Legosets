"""Trains the brick recogniser: which part is this? Makes names.onnx and names.json for public/models/.

    pip install torch torchvision onnx onnxruntime opencv-python-headless
    python train_names.py data.zip [minutes] [floor photos] [tagged.zip] [conveyor folder] [all]

The brick pictures are by Boiński et al., Gdańsk University of Technology, CC BY 4.0:
  data.zip         LEGO bricks for training classification network, https://doi.org/10.34808/rcza-jy08
  tagged.zip       Tagged images with LEGO bricks part 2, version 1.1, https://doi.org/10.34808/dmx2-p304
  conveyor folder  <part>/*.jpeg out of cropped_opencv/ in LDRAW based renders..., version 3.0, https://doi.org/10.34808/xfgk-6f77
Never add photos from test-photos/. The score printed at the end is on photos kept out of training.
With "all", the final version learns from those too, so its score means nothing.
"""
import collections, functools, glob, json, math, os, random, re, sys, time, zipfile
from concurrent.futures import ProcessPoolExecutor
import xml.etree.ElementTree as ET
import cv2, numpy as np, torch, torchvision

ZIP, MINUTES, FLOORS, TAGGED, CONVEYOR, ALL = sys.argv[1:7] + ["", "90", "", "", "", ""][len(sys.argv) - 1:]
MINUTES = float(MINUTES)
MISLABELLED = {"48933", "94161"}   # these photos show 64867 and 30044
SIDE, KEEP, RENDERS, CONVEYORS = 192, 224, 80, 120     # picture side for the model; stored side; computer-made pictures per part from each collection
cv2.setNumThreads(0)

archive = functools.cache(zipfile.ZipFile)   # opened once per process: the list inside is long
def bricks(z, name):
    """Cuts every brick out of a tagged photo, with a little margin."""
    img = cv2.imdecode(np.frombuffer(z.read(name), np.uint8), cv2.IMREAD_COLOR); part = name.split("/")[-2]
    for i, b in enumerate(ET.fromstring(z.read(name[:-3] + "xml")).iter("bndbox")):
        x, y, X, Y = (int(float(b.find(k).text)) for k in ("xmin", "ymin", "xmax", "ymax")); m = int(.04 * max(X - x, Y - y))
        if min(X - x, Y - y) > 40: yield f"tagged/{part}/{i}_{name.split('/')[-1]}", img[max(0, y - m):Y + m, max(0, x - m):X + m]

def prepare(names):
    """Shrinks each picture and works out which pixels are brick, so the background can be swapped."""
    out = []
    z = archive(TAGGED if names[0].startswith("PART_") else ZIP)
    for n, img in (x for n in names for x in (bricks(z, n) if n.startswith("PART_") else
                   [(n, cv2.imread(f"{CONVEYOR}/{n[9:]}") if n.startswith("conveyor/") else cv2.imdecode(np.frombuffer(z.read(n), np.uint8), cv2.IMREAD_COLOR))])):
        if img is None or not img.size: continue
        k = KEEP / max(img.shape[:2]); img = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_LINEAR)
        h, w = img.shape[:2]; mask = None
        if min(h, w) > 24:
            s = .5 if n.startswith(("photos/", "tagged/")) else .36; small = cv2.resize(img, None, fx=s, fy=s); m = np.zeros(small.shape[:2], np.uint8); e = 2
            try:
                cv2.grabCut(small, m, (e, e, small.shape[1] - 2 * e, small.shape[0] - 2 * e), np.zeros((1, 65)), np.zeros((1, 65)), 1, cv2.GC_INIT_WITH_RECT)
                m = (m & 1).astype(np.uint8) * 255; share = m.mean() / 255; ys, xs = np.nonzero(m)
                if .25 < share < .97 and len(xs) and np.ptp(xs) > .75 * m.shape[1] and np.ptp(ys) > .75 * m.shape[0]: mask = cv2.imencode(".png", m)[1]
            except cv2.error: pass
        out.append((n, cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 92])[1], mask))
    return out

class Store:
    """Shrunk pictures on disk, added to as they are made: a crash loses nothing, and memory stays free."""
    def __init__(self, name):
        self.name, self.at = name, {}; open(name + ".bin", "ab").close(); open(name + ".txt", "a").close()
        for l in open(name + ".txt"): n, *v = l.rstrip("\n").split("\t"); self.at[n] = [int(x) for x in v]
        self.ready()
    def ready(self): self.bin = np.memmap(self.name + ".bin", np.uint8, "r") if self.at else None
    def add(self, batch):
        with open(self.name + ".bin", "ab") as b, open(self.name + ".txt", "a") as t:
            for n, jpg, mask in batch:
                mask = np.zeros(0, np.uint8) if mask is None else mask.ravel(); v = [b.tell(), jpg.size, mask.size]; b.write(jpg.tobytes()); b.write(mask.tobytes()); self.at[n] = v
            b.flush(); t.write("".join("\t".join(map(str, (n, *self.at[n]))) + "\n" for n, *_ in batch))
    def __contains__(self, n): return n in self.at
    def __iter__(self): return iter(self.at)
    def __len__(self): return len(self.at)
    def __getitem__(self, n): a, j, m = self.at[n]; d = np.array(self.bin[a:a + j + m]); return d[:j], d[j:] if m else None

taken = lambda n: int(re.findall(r"\d{13}", n)[-1])
def split(photos):
    """Per part: the last photo session is the test if there were several, otherwise the last 15% taken."""
    train, days, late = [], [], []
    by = collections.defaultdict(list)
    for n in photos: by[n.split("/")[1]].append((taken(n), n))
    for l in by.values():
        l.sort(); cuts = [i for i in range(1, len(l)) if l[i][0] - l[i - 1][0] > 20 * 60000]
        if cuts and cuts[-1] >= 5: train += l[:cuts[-1]]; days += l[cuts[-1]:]
        else: c = max(1, int(len(l) * .85)); train += l[:c]; late += l[c:]
    return [[n for _, n in x] for x in (train, days, late)]

def noise(r, cells): return cv2.resize(r.random((cells, cells)).astype(np.float32), (SIDE, SIDE), interpolation=cv2.INTER_CUBIC)[..., None]

def view(r, jpg, mask, floors, train):
    """One square picture as the app would cut it out: a little margin, any angle, any floor."""
    img = cv2.imdecode(jpg, 1); h, w = img.shape[:2]
    if not train:
        k = SIDE / max(h, w); M = np.float32([[k, 0, (SIDE - w * k) / 2], [0, k, (SIDE - h * k) / 2]])
        return cv2.warpAffine(img, M, (SIDE, SIDE), flags=cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE)
    t = r.choice([0, 90, 180, 270]) + r.normal(0, 12); c, s = abs(math.cos(math.radians(t))), abs(math.sin(math.radians(t)))
    k = SIDE / max(w * c + h * s, w * s + h * c) * r.uniform(.82, 1.12)
    M = cv2.getRotationMatrix2D((w / 2, h / 2), t, k); M[:, 2] += [SIDE / 2 - w / 2 + r.normal(0, 5), SIDE / 2 - h / 2 + r.normal(0, 5)]
    out = cv2.warpAffine(img, M, (SIDE, SIDE), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    if mask is not None and r.random() < .8:
        a = cv2.warpAffine(cv2.resize(cv2.imdecode(mask, 0), (w, h)), M, (SIDE, SIDE)).astype(np.float32)[..., None] / 255
        if floors and r.random() < .6:
            f = floors[r.integers(len(floors))]; z = int(r.integers(48, min(f.shape[:2]) + 1)); y, x = r.integers(f.shape[0] - z + 1), r.integers(f.shape[1] - z + 1)
            floor = cv2.resize(f[y:y + z, x:x + z], (SIDE, SIDE)).astype(np.float32)
        else: floor = np.clip(r.uniform(20, 240) + r.normal(0, 25, 3), 0, 255) + r.uniform(0, 70) * (noise(r, int(r.integers(4, 90))) - .5)
        shade = cv2.GaussianBlur(a, (0, 0), r.uniform(2, 9)); shade = np.roll(shade, r.integers(-12, 13, 2), (0, 1))[..., None]
        out = out * a + floor * (1 - r.uniform(0, .6) * shade) * (1 - a)
    if r.random() < .7: # another brick colour: the shape is the lesson, not the colour
        hsv = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV); hsv[..., 0] = (hsv[..., 0].astype(int) + int(r.integers(180))) % 180
        if r.random() < .35: hsv[..., 1] = (hsv[..., 1] * r.uniform(0, .4)).astype(np.uint8)
        out = cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR).astype(np.float32)
    out = ((out - 128) * r.uniform(.7, 1.25) + 128) * r.uniform(.5, 1.7)
    # Each part was photographed under only one or two lamps, so without strong tints the model learns the lamp instead of the part.
    warm = r.normal(0, .2); out = out * np.exp([-warm, r.normal(0, .06), warm])
    if r.random() < .45: out = cv2.GaussianBlur(out, (0, 0), r.uniform(.4, 2.6))
    return np.clip(out + r.normal(0, r.uniform(0, 8), out.shape), 0, 255).astype(np.uint8)   # never mirrored: some parts are left- or right-handed

tensor = lambda im: torch.from_numpy(im[..., ::-1].transpose(2, 0, 1).copy())
class Pictures(torch.utils.data.Dataset):
    def __init__(self, names, item, floors): self.names, self.item, self.floors = names, item, floors
    def __len__(self): return len(self.names)
    def __getitem__(self, i):
        jpg, mask, label = self.item(self.names[i]); return tensor(view(np.random.default_rng(random.getrandbits(48)), jpg, mask, self.floors, True)), label

class ForBrowser(torch.nn.Module):
    """Square RGB picture, 0 to 1, in; how likely each part is out."""
    def __init__(self, m, heat):
        super().__init__(); self.m, self.heat = m, heat
        self.register_buffer("mean", torch.tensor([.485, .456, .406]).view(1, 3, 1, 1)); self.register_buffer("std", torch.tensor([.229, .224, .225]).view(1, 3, 1, 1))
    def forward(self, x): return torch.softmax(self.m((x - self.mean) / self.std) / self.heat, 1)

def main():
    random.seed(0); store = Store("names-cache")
    with zipfile.ZipFile(ZIP) as z: every = [n for n in z.namelist() if n.lower().endswith((".jpg", ".jpeg", ".png"))]
    photos = sorted(n for n in every if n.startswith("photos/") and n.split("/")[1] not in MISLABELLED); made = collections.defaultdict(list); part = lambda n: n.split("/")[1]
    for n in sorted(every):
        if n.startswith("renders/"): made[part(n)].append(n)
    extra = ["conveyor/" + os.path.relpath(f, CONVEYOR) for d in sorted(glob.glob(f"{CONVEYOR}/*/")) for f in sorted(glob.glob(d + "*.jpeg"), key=lambda f: f[-8:])[:CONVEYORS]] if CONVEYOR else []
    wanted = photos + [n for l in made.values() for n in random.sample(l, min(RENDERS, len(l)))] + extra
    labels = sorted({part(n) for n in photos + extra}); index = {l: i for i, l in enumerate(labels)}; has_photos = {part(n) for n in photos}
    groups = [[n for n in wanted if n not in store]]
    if TAGGED: # only photos data.zip doesn't already hold, or test photos would slip into training
        have = {taken(n) for n in photos}
        with zipfile.ZipFile(TAGGED) as z: groups.append([n for n in z.namelist() if n.endswith(".jpg") and n.split("/")[-2] in index and taken(n) not in have])
        done = {taken(n) for n in store if n.startswith("tagged/")}; groups[1] = [n for n in groups[1] if taken(n) not in done]
    with ProcessPoolExecutor() as pool:
        for out in pool.map(prepare, [g[i:i + 100] for g in groups for i in range(0, len(g), 100)]):
            if out: store.add(out)
    store.ready()
    if not MINUTES: return print(len(store), "pictures ready")
    photos = [n for n in photos if n in store]; train, days, late = split(photos); mine = [n for n in store if part(n) in index]
    renders = [n for n in mine if n.startswith(("renders/", "conveyor/"))]; tagged = [n for n in mine if n.startswith("tagged/")]; blind = []
    if ALL: train = photos + tagged
    else:
        until = {}   # nothing from a test session, nor after it
        for l, gap in ((days, 20 * 60000), (late, 0)):
            for n in l: until[part(n)] = min(taken(n) - gap, until.get(part(n), 10**15))
        train += [n for n in tagged if taken(n) < until.get(part(n), 10**15)]
        if CONVEYOR: # some parts learn from computer-made pictures alone, to see how well that works on their real photos
            hide = set(random.sample(sorted((has_photos & {part(n) for n in extra}) - {part(n) for n in days}), 20))
            blind = [n for n in photos if part(n) in hide]; train = [n for n in train if part(n) not in hide]; late = [n for n in late if part(n) not in hide]
            renders = [n for n in renders if part(n) not in hide or n.startswith("conveyor/")]
    item = lambda n: (*store[n], index[part(n)])   # read when needed
    print(len(labels), "parts;", len(train), "photos and", len(renders), "computer-made pictures to train on;", len(days), "photos from another session and", len(late), "later ones to test", flush=True)
    floors = [cv2.imread(f) for f in sorted(glob.glob(f"{FLOORS}/*.jpg"))] if FLOORS else []
    learn = train + renders; count = collections.Counter(map(part, learn))
    device = "cuda" if torch.cuda.is_available() else "cpu"; batch = 64
    model = torchvision.models.mobilenet_v3_large(weights="IMAGENET1K_V2"); model.classifier[3] = torch.nn.Linear(1280, len(labels)); model.to(device, memory_format=torch.channels_last)
    if os.path.exists("names.pt"): # carry on, matching up the parts by name in case some were added
        old = torch.load("names.pt"); known = json.load(open("names.json")); new = model.state_dict()
        for k in ("classifier.3.weight", "classifier.3.bias"):
            for i, l in enumerate(known):
                if l in index: new[k][index[l]] = old[k][i]
            old[k] = new[k]
        model.load_state_dict(old); print("carrying on from names.pt")
    json.dump(labels, open("names.json", "w"))
    mean, std = (torch.tensor(v, device=device).view(1, 3, 1, 1) for v in ([.485, .456, .406], [.229, .224, .225]))
    sampler = torch.utils.data.WeightedRandomSampler([count[part(n)] ** -.5 for n in learn], 10**7)
    loader = torch.utils.data.DataLoader(Pictures(learn, item, floors), batch, sampler=sampler, num_workers=max(1, os.cpu_count() // 2), worker_init_fn=lambda i: random.seed(torch.initial_seed()))
    top = 1.5e-3; opt = torch.optim.AdamW(model.parameters(), lr=top, weight_decay=.02); average = {k: v.detach().clone() for k, v in model.state_dict().items()}
    start, recent = time.time(), []; model.train()
    for step, (px, y) in enumerate(loader):
        done = (time.time() - start) / 60 / MINUTES
        if done >= 1: break
        for g in opt.param_groups: g["lr"] = top * min(1, (step + 1) / 200) * (.01 + .99 * (1 + math.cos(math.pi * done)) / 2)
        loss = torch.nn.functional.cross_entropy(model(((px.to(device).float() / 255 - mean) / std).contiguous(memory_format=torch.channels_last)), y.to(device), label_smoothing=.05)
        opt.zero_grad(); loss.backward(); opt.step(); recent.append(loss.item()); keep = min(.998, step / (step + 20))
        with torch.no_grad():
            for k, v in model.state_dict().items(): average[k].lerp_(v, 1 - keep) if v.dtype.is_floating_point else average[k].copy_(v)
        if step % 100 == 99: print(f"{100 * done:3.0f}%  step {step + 1}  loss {np.mean(recent[-100:]):.3f}", flush=True); torch.save(average, "names.pt")
    model.load_state_dict(average); model.eval().cpu(); torch.save(average, "names.pt")

    def run(names, swap=False):   # swap: the same test photos moved onto real and invented floors
        r = np.random.default_rng(5); logits, ys = [], []
        for i in range(0, len(names), 64):
            items = [item(n) for n in names[i:i + 64]]
            px = torch.stack([tensor(view(r, j, m, floors, swap)) for j, m, _ in items]).float() / 255
            with torch.no_grad(): logits.append(model((px - mean.cpu()) / std.cpu()))
            ys += [y for *_, y in items]
        return torch.cat(logits), torch.tensor(ys)
    random.shuffle(late); random.shuffle(days); fit = run(days[:1500])   # only the heat is fitted on these. Under familiar lamps it would come out far too sure of itself
    heat = min(np.arange(.4, 2.5, .05), key=lambda t: torch.nn.functional.cross_entropy(fit[0] / t, fit[1]).item())
    if ALL and os.path.exists("names-heat.txt"): heat = float(open("names-heat.txt").read())   # it has now seen those photos, so use the heat from the last measured round
    elif not ALL: open("names-heat.txt", "w").write(str(heat))
    for name, l, swap in (("Another session", days[1500:], False), ("Later in the same session", late[:3000], False), ("Another session, floors swapped, turned, dimmed and blurred", days[1500:], True),
                          *([("Parts learned from computer-made pictures only, on their real photos", random.sample(blind, min(len(blind), 2000)), False)] if blind else [])):
        g, y = run(l, swap); p = (g / heat).softmax(1); v, b = p.topk(5); ok = b[:, 0] == y; sure = v[:, 0] >= .9
        print(f"{name}: {len(y)} photos, right first time {100 * ok.float().mean():.1f}%, in the best five {100 * (b == y[:, None]).any(1).float().mean():.1f}%; "
              f"at least 90% sure on {100 * sure.float().mean():.0f}% of them, and {100 * ok[sure].float().mean():.1f}% of those right")
        wrong = collections.Counter((labels[a], labels[c]) for a, c in zip(y[~ok].tolist(), b[~ok, 0].tolist())); print("   most mixed up (real, said):", wrong.most_common(8))
    torch.onnx.export(ForBrowser(model, float(heat)), torch.rand(1, 3, SIDE, SIDE), "names.onnx", input_names=["picture"], output_names=["chance"], dynamic_axes={"picture": {0: "n"}, "chance": {0: "n"}}, opset_version=17, dynamo=False)
    print(f"names.onnx is {os.path.getsize('names.onnx') / 1e6:.1f} MB")

if __name__ == "__main__": main()
