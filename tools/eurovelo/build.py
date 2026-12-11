#!/usr/bin/env python3
"""Itinéraires EuroVelo pour la page Carte de Sillage, tirés d'OpenStreetMap (Overpass).

    python3 tools/eurovelo/build.py [dossier de sortie, par défaut data/eurovelo]

Pour chaque itinéraire (relations route=bicycle, network=icn, ref EV1 … EV19, avec leurs sous-relations) :
tronçons recollés bout à bout, simplifiés, puis écrits en deux niveaux de détail :
  - overview.json : toute l'Europe, tracé grossier (vue de loin) ;
  - cells/<lat>_<lon>.json : tracé fin, découpé en carrés de 2° (lus seulement pour la zone affichée) ;
  - index.json : date, liste des itinéraires (km, carrés) et des carrés disponibles.
Les tracés sont des « polylines encodées » (précision 5), le format compact habituel.
Un itinéraire dont la demande échoue est repris de la sortie précédente, s'il y en a une.
Données © OpenStreetMap contributors (ODbL).
"""
import json, math, os, sys, time, urllib.parse, urllib.request, datetime

SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
           "https://overpass.kumi.systems/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]
UA = "Sillage/1.0 (https://app.sillage-ride.eu/; hello@sillage-ride.eu)"
REFS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 19]
CELL = 2            # carrés de 2° × 2°
TOL_FINE = 12.0     # m : écart toléré du tracé fin
TOL_OVER = 900.0    # m : écart toléré de la vue de loin
MIN_OVER = 3000.0   # m : tronçons plus courts absents de la vue de loin


def query(ref):
    # l'itinéraire et trois niveaux de sous-relations (pays, régions, étapes), puis leurs chemins avec leur géométrie
    return f"""[out:json][timeout:300][maxsize:1500000000];
relation["route"="bicycle"]["network"="icn"]["ref"~"^(EV|EuroVelo) ?{ref}$",i]->.a;
(.a; rel(r.a);)->.b; (.b; rel(r.b);)->.c; (.c; rel(r.c);)->.d;
way(r.d);
out ids geom qt;"""


def overpass(q, log):
    last = None
    for attempt in range(6):
        for url in SERVERS:
            try:
                req = urllib.request.Request(url, data=urllib.parse.urlencode({"data": q}).encode(), headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=420) as r:
                    j = json.loads(r.read().decode("utf-8"))
                rem = str(j.get("remark", ""))
                if "error" in rem.lower() or "timed out" in rem.lower():
                    raise RuntimeError(rem[:120])
                return j.get("elements", [])
            except Exception as e:  # serveur saturé, limite par adresse, délai : on essaie le suivant
                last = f"{urllib.parse.urlparse(url).netloc}: {type(e).__name__} {str(e)[:100]}"
                log(f"    … {last}")
                time.sleep(4)
        time.sleep(30 + 30 * attempt)
    raise RuntimeError(last or "overpass")


def dist(a, b):  # mètres, approximation plane (suffit à ces échelles)
    kx = math.cos(math.radians((a[0] + b[0]) / 2)) * 111320.0
    return math.hypot((a[0] - b[0]) * 110540.0, (a[1] - b[1]) * kx)


def length(line):
    return sum(dist(line[i], line[i + 1]) for i in range(len(line) - 1))


def stitch(ways):
    """Recolle les chemins qui se touchent par leurs extrémités en lignes continues."""
    key = lambda p: (round(p[0], 6), round(p[1], 6))
    left = {i: w for i, w in enumerate(ways) if len(w) > 1}
    ends = {}
    for i, w in left.items():
        for k in (key(w[0]), key(w[-1])):
            ends.setdefault(k, set()).add(i)
    lines = []
    while left:
        i, line = next(iter(left.items()))
        line = list(line)
        def take(j):
            w = left.pop(j)
            for k in (key(w[0]), key(w[-1])):
                ends[k].discard(j)
            return w
        take(i)
        for at_end in (True, False):
            while True:
                k = key(line[-1] if at_end else line[0])
                cand = [j for j in ends.get(k, ()) if j in left]
                if len(cand) != 1:   # bout de ligne, ou embranchement : on s'arrête là
                    break
                w = take(cand[0])
                if at_end:
                    line += (w if key(w[0]) == k else w[::-1])[1:]
                else:
                    line = (w if key(w[-1]) == k else w[::-1])[:-1] + line
        lines.append(line)
    return lines


def simplify(line, tol):
    """Douglas-Peucker (sans récursion), écart en mètres."""
    n = len(line)
    if n < 3:
        return list(line)
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        A, B = line[a], line[b]
        kx = math.cos(math.radians((A[0] + B[0]) / 2)) * 111320.0
        ax, ay, bx, by = A[1] * kx, A[0] * 110540.0, B[1] * kx, B[0] * 110540.0
        dx, dy = bx - ax, by - ay
        d2 = dx * dx + dy * dy
        best, bi = -1.0, -1
        for i in range(a + 1, b):
            px, py = line[i][1] * kx, line[i][0] * 110540.0
            if d2 == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / d2))
                d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > best:
                best, bi = d, i
        if best > tol:
            keep[bi] = True
            stack.append((a, bi))
            stack.append((bi, b))
    return [p for p, k in zip(line, keep) if k]


def encode(line):
    out, pl, pn = [], 0, 0
    for lat, lon in line:
        for v, prev in ((int(round(lat * 1e5)), pl), (int(round(lon * 1e5)), pn)):
            d = v - prev
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20:
                out.append(chr((0x20 | (d & 0x1F)) + 63))
                d >>= 5
            out.append(chr(d + 63))
        pl, pn = int(round(lat * 1e5)), int(round(lon * 1e5))
    return "".join(out)


def cell_of(p):
    return (int(math.floor(p[0] / CELL)) * CELL, int(math.floor(p[1] / CELL)) * CELL)


def split_cells(line):
    """Découpe une ligne aux changements de carré ; le point de passage est gardé des deux côtés (pas de trou)."""
    parts, cur, c = [], [line[0]], cell_of(line[0])
    for p in line[1:]:
        cur.append(p)
        cp = cell_of(p)
        if cp != c:
            parts.append((c, cur))
            cur, c = [cur[-2], p], cp
    parts.append((c, cur))
    return [(c, l) for c, l in parts if len(l) > 1]


def build_route(ref, elements):
    seen, ways = set(), []
    for e in elements:
        if e.get("type") != "way" or e["id"] in seen or not e.get("geometry"):
            continue
        seen.add(e["id"])
        ways.append([(g["lat"], g["lon"]) for g in e["geometry"] if g])
    lines = stitch(ways)
    fine = [simplify(l, TOL_FINE) for l in lines]
    km = sum(length(l) for l in fine) / 1000.0
    over = [simplify(l, TOL_OVER) for l in lines if length(l) >= MIN_OVER]
    cells = {}
    for l in fine:
        for c, part in split_cells(l):
            cells.setdefault(c, []).append(encode(part))
    return {"ref": f"EV{ref}", "km": round(km), "ways": len(ways), "lines": len(lines), "points": sum(len(l) for l in fine),
            "over": [encode(l) for l in over], "cells": cells}


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "data/eurovelo"
    os.makedirs(os.path.join(out, "cells"), exist_ok=True)
    logf = open(os.path.join(out, "build.log"), "w", encoding="utf-8")
    def log(m):
        print(m, flush=True); logf.write(m + "\n"); logf.flush()
    old_over = {}
    try:
        old_over = {r["ref"]: r for r in json.load(open(os.path.join(out, "overview.json"), encoding="utf-8"))["routes"]}
    except Exception:
        pass
    old_cells = {}  # (lat, lon) -> {ref: [lignes]} de la sortie précédente
    for f in os.listdir(os.path.join(out, "cells")):
        try:
            la, lo = f[:-5].split("_")
            old_cells[(int(la), int(lo))] = json.load(open(os.path.join(out, "cells", f), encoding="utf-8"))
        except Exception:
            pass
    today = datetime.date.today().isoformat()
    routes, cells, failed = [], {}, []
    for ref in REFS:
        name = f"EV{ref}"
        log(f"{name} …")
        try:
            r = build_route(ref, overpass(query(ref), log))
            if r["km"] < 50:
                raise RuntimeError(f"réponse vide ({r['ways']} chemins)")
            log(f"  {r['ways']} chemins → {r['lines']} lignes, {r['km']} km, {r['points']} points, {len(r['cells'])} carrés")
            routes.append({"ref": name, "km": r["km"], "at": today, "lines": r["over"]})
            for c, ls in r["cells"].items():
                cells.setdefault(c, {})[name] = ls
        except Exception as e:
            failed.append(name)
            log(f"  ÉCHEC : {e}")
            if name in old_over:  # on garde l'ancien tracé de cet itinéraire
                routes.append(old_over[name])
                for c, d in old_cells.items():
                    if name in d:
                        cells.setdefault(c, {})[name] = d[name]
                log("  → tracé précédent gardé")
        time.sleep(8)
    if not routes:
        log("Aucun itinéraire : rien n'est écrit.")
        sys.exit(1)
    dump = lambda o, p: json.dump(o, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    for f in os.listdir(os.path.join(out, "cells")):
        os.remove(os.path.join(out, "cells", f))
    for (la, lo), d in cells.items():
        dump(d, os.path.join(out, "cells", f"{la}_{lo}.json"))
    dump({"v": 1, "at": today, "routes": routes}, os.path.join(out, "overview.json"))
    dump({"v": 1, "at": today, "cell": CELL, "source": "© OpenStreetMap contributors (ODbL)",
          "routes": [{"ref": r["ref"], "km": r["km"], "at": r.get("at", today)} for r in routes],
          "cells": sorted(f"{la}_{lo}" for la, lo in cells), "failed": failed}, os.path.join(out, "index.json"))
    size = sum(os.path.getsize(os.path.join(out, "cells", f)) for f in os.listdir(os.path.join(out, "cells")))
    log(f"{len(routes)} itinéraires, {sum(r['km'] for r in routes)} km, {len(cells)} carrés ({size // 1024} Ko), vue de loin {os.path.getsize(os.path.join(out, 'overview.json')) // 1024} Ko"
        + (f" ; échecs : {', '.join(failed)}" if failed else ""))


if __name__ == "__main__":
    main()
