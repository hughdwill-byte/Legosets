"""Reference for the set matcher. Run: python3 match.py  (downloads ~15 MB of Rebrickable CSVs once).
Tested against the 22 Dec 2026 data. Port the logic, not the language."""
import collections, csv, gzip, io, os, urllib.request

EXCLUDED = {4, 13, 17, 27, 28, 41, 42, 43, 48, 50, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65,
            66, 70, 71, 72, 73, 74, 75, 77, 78}  # see SPEC section 5
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "csv")


def rows(name):
    os.makedirs(HERE, exist_ok=True)
    path = f"{HERE}/{name}.csv.gz"
    if not os.path.exists(path):
        urllib.request.urlretrieve(f"https://cdn.rebrickable.com/media/downloads/{name}.csv.gz", path)
    return csv.DictReader(io.TextIOWrapper(gzip.open(path), "utf8"))


def load():
    category = {p["part_num"]: int(p["part_cat_id"]) for p in rows("parts")}
    real_sets = {s["set_num"] for s in rows("sets")}
    # P = print of, M = mould variant of: both collapse to the parent part
    parent = {r["child_part_num"]: r["parent_part_num"] for r in rows("part_relationships") if r["rel_type"] in "PM"}

    def canonical(part):
        for _ in range(9):  # guards against loops in the data
            if part not in parent:
                break
            part = parent[part]
        return part

    first = {}  # lowest inventory version per set
    for i in rows("inventories"):
        s, v = i["set_num"], int(i["version"])
        if s in real_sets and (s not in first or v < first[s][1]):
            first[s] = (i["id"], v)
    set_of = {inv: s for s, (inv, _) in first.items()}

    need, everything = collections.defaultdict(collections.Counter), collections.Counter()
    for r in rows("inventory_parts"):
        s = set_of.get(r["inventory_id"])
        if s is None or r["is_spare"] == "True":
            continue
        everything[s] += int(r["quantity"])
        if category[r["part_num"]] not in EXCLUDED:
            need[s][canonical(r["part_num"]), int(r["color_id"])] += int(r["quantity"])
    # Without the share rule, a set that is mostly excluded pieces looks falsely easy to build.
    return {s: n for s, n in need.items() if n.total() >= 20 and n.total() / everything[s] >= 0.5}


def by_shape(counter):
    out = collections.Counter()
    for (part, _), q in counter.items():
        out[part] += q
    return out


def completion(own, need):
    """Returns (share with right part AND colour, share with right part in any colour)."""
    total = need.total()
    exact = sum(min(q, own[k]) for k, q in need.items())
    own_s, need_s = by_shape(own), by_shape(need)
    return exact / total, sum(min(q, own_s[p]) for p, q in need_s.items()) / total


if __name__ == "__main__":
    sets = load()
    print("eligible sets", len(sets))
    for owned in (["10696-1"], ["10698-1", "10696-1", "31058-1", "60198-1"]):
        own = sum((sets[s] for s in owned), collections.Counter())
        scores = [completion(own, n) for n in sets.values()]
        exact, shape = sum(e == 1 for e, _ in scores), sum(s == 1 for _, s in scores)
        print(owned, own.total(), "pieces -> complete with colours:", exact, "| ignoring colour:", shape)
        assert exact >= len(owned) and shape >= exact
