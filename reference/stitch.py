"""Reference for the sweep scan: overlapping shots -> one flat picture. Run: python3 stitch.py shot1.jpg shot2.jpg ...
Needs opencv-python and numpy. Port the method to a Web Worker with opencv.js."""
import sys
import cv2
import numpy as np


def similarity_links(shots):
    """Every pair of shots that plausibly overlaps, strongest first: (inliers, a, b, pts_a, pts_b, a_to_b)."""
    orb, matcher = cv2.ORB_create(4000, fastThreshold=5), cv2.BFMatcher(cv2.NORM_HAMMING)
    feats = [orb.detectAndCompute(cv2.cvtColor(s, cv2.COLOR_BGR2GRAY), None) for s in shots]
    links = []
    for a in range(len(shots)):
        for b in range(a + 1, len(shots)):
            if feats[a][1] is None or feats[b][1] is None:
                continue
            good = [p[0] for p in matcher.knnMatch(feats[a][1], feats[b][1], k=2)
                    if len(p) == 2 and p[0].distance < 0.8 * p[1].distance]
            if len(good) < 12:
                continue
            pa = np.float32([feats[a][0][m.queryIdx].pt for m in good])
            pb = np.float32([feats[b][0][m.trainIdx].pt for m in good])
            # Similarity only (shift, rotate, scale). A full homography drifted wildly in testing.
            m, inlier = cv2.estimateAffinePartial2D(pa, pb, ransacReprojThreshold=4, maxIters=5000)
            if m is None:
                continue
            scale, turn = np.hypot(m[0, 0], m[1, 0]), abs(np.degrees(np.arctan2(m[1, 0], m[0, 0])))
            if inlier.sum() < 15 or not 0.85 < scale < 1.18 or turn > 15:
                continue
            keep = np.flatnonzero(inlier[:, 0])
            links.append((len(keep), a, b, pa[keep], pb[keep], np.vstack([m, [0, 0, 1]])))
    return sorted(links, key=lambda l: -l[0])


def place(shots):
    """Shot index -> 3x3 transform into the first shot's frame. Shots that never link are left out."""
    links = similarity_links(shots)
    move = lambda t, p: p @ t[:2, :2].T + t[:2, 2]
    # 1. Strongest-link spanning tree: a safe first guess even when some links are false.
    pose = {0: np.eye(3)}
    while True:
        link = next((l for l in links if (l[1] in pose) != (l[2] in pose)), None)
        if link is None:
            break
        _, a, b, _, _, m = link
        if a in pose:
            pose[b] = pose[a] @ np.linalg.inv(m)
        else:
            pose[a] = pose[b] @ m
    # 2. Keep links that agree with the tree, then solve all shots together (linear least squares).
    good = [l for l in links if l[1] in pose and l[2] in pose
            and np.median(np.hypot(*(move(pose[l[1]], l[3]) - move(pose[l[2]], l[4])).T)) < 60]
    ids = sorted(pose)
    col = {s: 4 * i for i, s in enumerate(ids)}
    lhs, rhs = [], []
    for _, a, b, pa, pb, _ in good:
        for (px, py), (qx, qy) in zip(pa[:60], pb[:60]):
            for ra, rb in (([px, -py, 1, 0], [-qx, qy, -1, 0]), ([py, px, 0, 1], [-qy, -qx, 0, -1])):
                v = np.zeros(4 * len(ids))
                v[col[a]:col[a] + 4], v[col[b]:col[b] + 4] = ra, rb
                lhs.append(v[4:])
                rhs.append(-v[0])  # first shot is fixed to the identity
    if not lhs:
        return pose
    x = np.r_[1, 0, 0, 0, np.linalg.lstsq(np.array(lhs), np.array(rhs), rcond=None)[0]].reshape(-1, 4)
    return {s: np.array([[p, -q, tx], [q, p, ty], [0, 0, 1]]) for s, (p, q, tx, ty) in zip(ids, x)}


def stitch(shots):
    pose = place(shots)
    corners = np.vstack([cv2.perspectiveTransform(np.float32([[[0, 0], [s.shape[1], 0], [s.shape[1], s.shape[0]],
                         [0, s.shape[0]]]]), pose[i])[0] for i, s in enumerate(shots) if i in pose])
    lo, hi = np.floor(corners.min(0)), np.ceil(corners.max(0))
    w, h = (hi - lo).astype(int)
    shift = np.array([[1, 0, -lo[0]], [0, 1, -lo[1]], [0, 0, 1]])
    out, best = np.zeros((h, w, 3), np.uint8), np.zeros((h, w), np.float32)
    for i, t in pose.items():
        sh, sw = shots[i].shape[:2]
        yy, xx = np.mgrid[:sh, :sw]
        # Each output pixel comes from the shot whose centre it is nearest to. No blending, so no ghosts.
        weight = (np.minimum(np.minimum(xx, sw - 1 - xx) / sw, np.minimum(yy, sh - 1 - yy) / sh) + 1e-3).astype(np.float32)
        img, wgt = (cv2.warpPerspective(v, shift @ t, (int(w), int(h))) for v in (shots[i], weight))
        mask = wgt > best
        out[mask], best[mask] = img[mask], wgt[mask]
    return out, pose


if __name__ == "__main__":
    shots = [cv2.imread(p) for p in sys.argv[1:]]
    if len(shots) < 2 or any(s is None for s in shots):
        sys.exit("give two or more readable image files")
    picture, pose = stitch(shots)
    cv2.imwrite("stitched.jpg", picture)
    print("joined", len(pose), "of", len(shots), "shots -> stitched.jpg", picture.shape)
