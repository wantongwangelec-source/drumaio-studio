"""Structural-consensus core: noise-tolerant groove clustering + per-cell
cluster consensus.

ADT-RETROSPECTIVE §11 proved that song structure (bars repeating the same
groove) is the only validated precision lever: information that separates a
true onset from a hallucination lives in the redundancy BETWEEN repeated
bars, not in any single bar's acoustics and not in bigger models. This
module turns that finding into the backbone of deterministic repair:

  1. `cluster_bars`     — group bars into "same groove" clusters by JACCARD
                          similarity of their kick+snare backbone. Exact
                          matching (group_by_pattern) shatters under
                          detection noise (Rumbling: 37% coverage); fuzzy
                          matching merges the noisy variants of one beat
                          back together AND lets consensus repair the
                          backbone itself.
  2. `consensus_marks`  — per (cluster × drum × cell) firing rate, split
                          three ways: high-consensus ON (fill everywhere),
                          high-consensus OFF (prune everywhere), and the
                          CONTESTED middle — the only cells eligible for
                          conservative downstream repair (one decision per
                          cluster, broadcast to every member bar).

Crash/Tom rows never participate: they are sparse one-off accents/fills
(§11 — voting would delete real hits), so they pass through verbatim.
"""

from __future__ import annotations

from dataclasses import dataclass, field


# Rows eligible for consensus. Crash 1/2 and Tom 1/2/3 stay verbatim.
GROOVE_DRUMS = {"Kick", "Snare", "Hi-Hat Open", "Hi-Hat Closed", "Ride"}
# Backbone rows used for clustering (the most reliable hybrid output).
BACKBONE_DRUMS = ("Kick", "Snare")


def _row_cells(grid: list[list[int]], di: int, b: int, cpb: int) -> frozenset[int]:
    base = b * cpb
    return frozenset(c for c in range(cpb) if grid[di][base + c])


def _jaccard(a: frozenset, b: frozenset) -> float:
    if not a and not b:
        return 1.0
    u = len(a | b)
    return len(a & b) / u if u else 1.0


@dataclass
class Cluster:
    bars: list[int] = field(default_factory=list)
    kick: frozenset[int] = frozenset()
    snare: frozenset[int] = frozenset()


def cluster_bars(
    grid: list[list[int]],
    drums: list[str],
    cpb: int,
    bars: int,
    *,
    jaccard_thr: float = 0.7,
    min_cluster: int = 3,
) -> tuple[list[list[int]], dict]:
    """Greedy noise-tolerant clustering of bars by kick+snare backbone.

    A bar joins the best existing cluster whose centroid kick AND snare
    sets both clear `jaccard_thr`; otherwise it starts a new cluster.
    Centroids are majority cells, recomputed incrementally, so a cluster's
    identity converges on the TRUE groove even when individual bars carry
    detection noise. Returns (clusters_of_size>=min_cluster, diag); bars
    outside those clusters (fills, transitions, one-offs) are left alone
    by everything downstream.
    """
    ki = drums.index("Kick") if "Kick" in drums else -1
    si = drums.index("Snare") if "Snare" in drums else -1
    if ki < 0 or si < 0 or bars <= 0:
        return [], {"coverage": 0.0, "n_clusters": 0}

    clusters: list[Cluster] = []
    members_cells: list[list[tuple[frozenset, frozenset]]] = []

    def centroid(cells_list: list[frozenset]) -> frozenset:
        n = len(cells_list)
        counts: dict[int, int] = {}
        for cs in cells_list:
            for c in cs:
                counts[c] = counts.get(c, 0) + 1
        return frozenset(c for c, k in counts.items() if k * 2 >= n)

    for b in range(bars):
        kk = _row_cells(grid, ki, b, cpb)
        ss = _row_cells(grid, si, b, cpb)
        # empty bars (no backbone at all) never cluster — they're rests/breaks
        if not kk and not ss:
            continue
        best_i, best_sim = -1, -1.0
        for i, cl in enumerate(clusters):
            sim_k = _jaccard(kk, cl.kick)
            sim_s = _jaccard(ss, cl.snare)
            sim = min(sim_k, sim_s)
            if sim >= jaccard_thr and sim > best_sim:
                best_i, best_sim = i, sim
        if best_i >= 0:
            cl = clusters[best_i]
            cl.bars.append(b)
            members_cells[best_i].append((kk, ss))
            cl.kick = centroid([m[0] for m in members_cells[best_i]])
            cl.snare = centroid([m[1] for m in members_cells[best_i]])
        else:
            clusters.append(Cluster(bars=[b], kick=kk, snare=ss))
            members_cells.append([(kk, ss)])

    big = [cl.bars for cl in clusters if len(cl.bars) >= min_cluster]
    covered = sum(len(c) for c in big)
    diag = {
        "n_clusters": len(big),
        "n_raw_clusters": len(clusters),
        "coverage": round(covered / bars, 3) if bars else 0.0,
        "cluster_sizes": sorted((len(c) for c in big), reverse=True),
    }
    return big, diag


@dataclass
class ConsensusMarks:
    """Per-cluster consensus decision for the groove rows.

    fill[(ci, di, cell)]      -> set ON in every member bar (freq >= hi)
    prune[(ci, di, cell)]     -> set OFF in every member bar (freq <= lo,
                                 only where some member had it on)
    contested[(ci, di, cell)] -> freq in the open middle; needs adjudication
    """

    fill: dict[tuple[int, int, int], float] = field(default_factory=dict)
    prune: dict[tuple[int, int, int], float] = field(default_factory=dict)
    contested: dict[tuple[int, int, int], float] = field(default_factory=dict)


def consensus_marks(
    grid: list[list[int]],
    drums: list[str],
    cpb: int,
    clusters: list[list[int]],
    *,
    hi: float = 0.75,
    lo: float = 0.2,
) -> ConsensusMarks:
    marks = ConsensusMarks()
    for ci, cl in enumerate(clusters):
        n = len(cl)
        if n == 0:
            continue
        for di, drum in enumerate(drums):
            if drum not in GROOVE_DRUMS:
                continue
            for c in range(cpb):
                on = sum(1 for b in cl if grid[di][b * cpb + c])
                if on == 0:
                    continue  # silent everywhere — nothing to decide
                freq = on / n
                key = (ci, di, c)
                if freq >= hi:
                    if on < n:
                        marks.fill[key] = freq
                elif freq <= lo:
                    marks.prune[key] = freq
                else:
                    marks.contested[key] = freq
    return marks


def apply_consensus(
    grid: list[list[int]],
    cpb: int,
    clusters: list[list[int]],
    marks: ConsensusMarks,
    *,
    decisions: dict[tuple[int, int, int], str] | None = None,
) -> tuple[list[list[int]], dict]:
    """Broadcast consensus (and optional adjudication `decisions` for the
    contested cells) onto a copy of `grid`.

    A decision is one of:
      "all"  — real groove note → fill the cell in every member bar
      "none" — transcription noise → clear it in every member bar
      "keep" — real recurring VARIATION (e.g. open hat every 4th bar) →
               leave exactly as detected (no broadcast either way)

    The adjudicator may only touch cells `marks` flagged as contested.
    Hat exclusivity is NOT handled here — run `resolve_hat_conflicts`
    after. Returns (new_grid, change_counts)."""
    out = [row[:] for row in grid]
    filled = pruned = adj_filled = adj_pruned = 0
    for (ci, di, c), _f in marks.fill.items():
        for b in clusters[ci]:
            if not out[di][b * cpb + c]:
                out[di][b * cpb + c] = 1
                filled += 1
    for (ci, di, c), _f in marks.prune.items():
        for b in clusters[ci]:
            if out[di][b * cpb + c]:
                out[di][b * cpb + c] = 0
                pruned += 1
    for key, verdict in (decisions or {}).items():
        if key not in marks.contested:
            continue  # adjudicator may only touch contested cells
        ci, di, c = key
        if verdict == "keep":
            continue
        for b in clusters[ci]:
            cur = out[di][b * cpb + c]
            if verdict == "all" and not cur:
                out[di][b * cpb + c] = 1
                adj_filled += 1
            elif verdict == "none" and cur:
                out[di][b * cpb + c] = 0
                adj_pruned += 1
    return out, {"filled": filled, "pruned": pruned,
                 "adj_filled": adj_filled, "adj_pruned": adj_pruned}


def resolve_hat_conflicts(
    grid: list[list[int]], drums: list[str], cpb: int
) -> int:
    """A cell can't be open AND closed hi-hat. Keep the variant with more
    same-row neighbours (mirrors pipeline._apply_physical_cleanup without
    importing the heavy pipeline module)."""
    try:
        oi = drums.index("Hi-Hat Open")
        ci = drums.index("Hi-Hat Closed")
    except ValueError:
        return 0
    o_row, c_row = grid[oi], grid[ci]
    n = len(o_row)

    def support(row: list[int], i: int) -> int:
        return sum(
            1 for d in (-2, -1, 1, 2) if 0 <= i + d < n and row[i + d]
        )

    fixed = 0
    for i in range(n):
        if o_row[i] and c_row[i]:
            if support(o_row, i) >= support(c_row, i):
                c_row[i] = 0
            else:
                o_row[i] = 0
            fixed += 1
    return fixed


def resolve_hand_overflow(
    grid: list[list[int]], drums: list[str], cpb: int
) -> int:
    """A drummer has two hands: at most TWO hand instruments per 16th cell
    (kick is a foot, exempt). Cells with 3+ hand hits are physically
    impossible — almost always cross-stem bleed (crash+hat+snare stacks).
    Keep the two hits with the strongest same-row neighbour support (the
    ones that belong to a run), drop the rest. Deterministic: physical
    impossibility is a hard constraint.
    """
    hand_idx = [i for i, d in enumerate(drums) if d != "Kick"]
    if not grid or not grid[0]:
        return 0
    n = len(grid[0])

    def support(row: list[int], i: int) -> int:
        s = 0
        for d in (-2, -1, 1, 2):
            j = i + d
            if 0 <= j < n and row[j]:
                s += 1
        return s

    dropped = 0
    for i in range(n):
        active = [di for di in hand_idx if grid[di][i]]
        if len(active) <= 2:
            continue
        # rank by neighbour support (desc); tie-break: prefer keeping the
        # time-keeping voice (hats/ride/snare) over crashes
        crash_like = {di for di, d in enumerate(drums) if d.startswith("Crash")}
        ranked = sorted(
            active,
            key=lambda di: (support(grid[di], i), di not in crash_like),
            reverse=True,
        )
        for di in ranked[2:]:
            grid[di][i] = 0
            dropped += 1
    return dropped


def consensus_review(
    grid: list[list[int]],
    drums: list[str],
    cpb: int,
    bars: int,
    *,
    hi: float = 0.75,
    lo: float = 0.1,
    jaccard_thr: float = 0.7,
) -> dict:
    """One-call review payload for the studio editor.

    Empirical bound (consensus_eval.py --oracle, 2026-06-12): even PERFECT
    cluster-broadcast decisions gain only +0.013~0.020 F1 — hybrid's
    residual errors are systematic within clusters, so consensus cannot
    auto-fix them. What consensus IS uniquely good at: pointing a human at
    the ~20-50 cells per song where the transcription is internally
    inconsistent, instead of having them audit every cell. This function
    returns exactly that: deterministic fill/prune suggestions plus the
    contested cells with their firing-bar evidence.
    """
    clusters, cdiag = cluster_bars(grid, drums, cpb, bars,
                                   jaccard_thr=jaccard_thr)
    marks = consensus_marks(grid, drums, cpb, clusters, hi=hi, lo=lo)

    def cells_of(key_freq: dict) -> list[dict]:
        out = []
        for (ci, di, c), f in sorted(key_freq.items()):
            fired = [b + 1 for b in clusters[ci] if grid[di][b * cpb + c]]
            out.append({
                "cluster": ci,
                "drum": drums[di],
                "drumIndex": di,
                "cell": c,
                "freq": round(f, 3),
                "bars": [b + 1 for b in clusters[ci]],
                "firedBars": fired,
            })
        return out

    return {
        "clusters": [[b + 1 for b in cl] for cl in clusters],
        "clusterDiag": cdiag,
        "fill": cells_of(marks.fill),
        "prune": cells_of(marks.prune),
        "contested": cells_of(marks.contested),
    }


def consensus_arrangement(
    candidate: dict,
    *,
    hi: float = 0.75,
    lo: float = 0.1,
    jaccard_thr: float = 0.7,
    decisions: dict | None = None,
) -> tuple[dict, dict]:
    """Deterministic consensus pass over a flat candidate
    ({grid, drums, bars, ...}). Returns (new_candidate, diag). Safe by
    construction: only near-unanimous fill/prune inside groove clusters,
    crash/tom and out-of-cluster bars untouched."""
    grid = candidate.get("grid") or []
    drums = candidate.get("drums") or []
    bars = int(candidate.get("bars") or 0)
    if not grid or not grid[0] or bars <= 0:
        return candidate, {"notes": "empty candidate; no-op"}
    cpb = len(grid[0]) // bars
    clusters, cdiag = cluster_bars(grid, drums, cpb, bars,
                                   jaccard_thr=jaccard_thr)
    marks = consensus_marks(grid, drums, cpb, clusters, hi=hi, lo=lo)
    new_grid, changes = apply_consensus(grid, cpb, clusters, marks,
                                        decisions=decisions)
    hat_fixed = resolve_hat_conflicts(new_grid, drums, cpb)
    hands_fixed = resolve_hand_overflow(new_grid, drums, cpb)
    out = dict(candidate)
    out["grid"] = new_grid
    diag = {**cdiag, **changes, "hat_fixed": hat_fixed,
            "hands_fixed": hands_fixed,
            "contested": len(marks.contested)}
    return out, diag


def safe_consensus_arrangement(
    candidate: dict,
    *,
    hi: float = 0.75,
    lo: float = 0.1,
    evidence: dict | None = None,
    recovery_mask: dict | None = None,
    jaccard_thr: float = 0.7,
) -> tuple[dict, dict]:
    """Apply consensus only when its internal evidence is self-consistent.

    Near-unanimous fill/prune marks are the automatic evidence; middle-frequency
    marks are unresolved uncertainty.  If uncertainty outnumbers automatic
    decisions, broadcasting a cluster pattern is more likely to flatten a real
    variation than remove transcription noise, so this production wrapper
    returns the input unchanged.  The gate is derived only from the candidate —
    it never consults a song name or reference annotation.
    """
    grid = candidate.get("grid") or []
    drums = candidate.get("drums") or []
    bars = int(candidate.get("bars") or 0)
    if not grid or not grid[0] or bars <= 0:
        return candidate, {
            "applied": False,
            "reason": "empty candidate; no-op",
            "automatic": 0,
            "contested": 0,
        }
    cpb = len(grid[0]) // bars
    clusters, cluster_diag = cluster_bars(
        grid, drums, cpb, bars, jaccard_thr=jaccard_thr
    )
    marks = consensus_marks(grid, drums, cpb, clusters, hi=hi, lo=lo)
    # Count actual cells that a near-unanimous decision would repair, not just
    # the number of cluster-position decisions.  A single reliable groove mark
    # may correct dozens of repeated bars; that is the redundancy advantage the
    # gate is measuring against unresolved pattern positions.
    automatic = 0
    for ci, di, cell in marks.fill:
        automatic += sum(
            1 for bar in clusters[ci] if not grid[di][bar * cpb + cell]
        )
    for ci, di, cell in marks.prune:
        automatic += sum(
            1 for bar in clusters[ci] if grid[di][bar * cpb + cell]
        )
    contested = len(marks.contested)
    gate_diag = {
        **cluster_diag,
        "automatic": automatic,
        "contested": contested,
    }
    if automatic == 0 or contested > automatic:
        return candidate, {
            **gate_diag,
            "applied": False,
            "reason": "contested marks exceed automatic decisions",
        }
    if evidence is not None:
        # In production, repetition proposes locations only. Preserve actual
        # detections and reject additions in rests, fills and occupied hands.
        # An empty evidence map means the acoustic pass was unavailable.
        result = [row[:] for row in grid]
        filled = 0
        for ci, di, cell in marks.fill:
            drum = drums[di]
            key = "HH" if drum.startswith("Hi-Hat") else drum
            confidence = evidence.get(key)
            allowed = (recovery_mask or {}).get(key)
            if confidence is None or key not in {"Kick", "Snare", "HH"}:
                continue
            for bar in clusters[ci]:
                start = bar * cpb
                idx = start + cell
                if grid[di][idx] or idx >= len(confidence) or confidence[idx] < 0.25:
                    continue
                if allowed is not None and not allowed[idx]:
                    continue
                occupied = {d for d, row in zip(drums, result) if row[idx]}
                if (any(d.startswith(("Tom", "Crash")) for d in occupied)
                        or (drum != "Kick" and len(occupied - {"Kick"}) >= 2)):
                    continue
                if key == "HH":
                    if any(d.startswith("Hi-Hat") for d in occupied):
                        continue
                    if not any(grid[di][start:start + cpb]) and confidence[idx] < 0.7:
                        continue
                if not any(any(row[start:start + cpb]) for row in grid):
                    continue
                result[di][idx] = 1
                filled += 1
        return {**candidate, "grid": result}, {
            **gate_diag, "applied": filled > 0, "filled": filled, "pruned": 0,
            "withheld": automatic - filled,
        }
    out, diag = consensus_arrangement(
        candidate,
        hi=hi,
        lo=lo,
        jaccard_thr=jaccard_thr,
    )
    return out, {**diag, **gate_diag, "applied": True}


def confidence_map(
    grid: list[list[int]],
    drums: list[str],
    cpb: int,
    bars: int,
    clusters: list[list[int]],
    marks: ConsensusMarks,
) -> list[list[float]]:
    """Per-cell confidence in [0,1] for editor heatmaps / downstream gating.

    Cells inside a cluster get their consensus agreement (freq for ON
    cells, 1-freq for OFF cells — i.e. how unanimously the cluster backs
    what this bar shows); contested cells get the raw middle freq, which
    is by construction far from 0/1. Bars outside any cluster (fills,
    one-offs) get a flat 0.5 on active cells — unverifiable either way.
    """
    conf = [[1.0] * (bars * cpb) for _ in drums]
    in_cluster: dict[int, int] = {}
    for ci, cl in enumerate(clusters):
        for b in cl:
            in_cluster[b] = ci

    freq: dict[tuple[int, int, int], float] = {}
    freq.update(marks.fill)
    freq.update(marks.prune)
    freq.update(marks.contested)

    for di, drum in enumerate(drums):
        for b in range(bars):
            ci = in_cluster.get(b)
            for c in range(cpb):
                idx = b * cpb + c
                on = bool(grid[di][idx])
                if drum not in GROOVE_DRUMS:
                    conf[di][idx] = 0.5 if on else 1.0
                    continue
                if ci is None:
                    conf[di][idx] = 0.5 if on else 1.0
                    continue
                f = freq.get((ci, di, c))
                if f is None:
                    # silent across the whole cluster
                    conf[di][idx] = 1.0 if not on else 0.5
                else:
                    conf[di][idx] = f if on else 1.0 - f
    return conf
