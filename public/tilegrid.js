/* Desktop video strip layout: how many tiles per row and how big, for n people in a strip avail px wide.
   Everyone fits on one row while tiles stay at least 150 px wide; then two even rows (tiles at least 120 px);
   beyond that, even rows of 120 px tiles and the strip scrolls inside itself after two rows.
   Tiles shrink a little as the meeting grows so the office stays visible under the strip. */
;(function (root) {
  const MAX = 176,
    ONE_ROW_MIN = 150,
    MIN = 120,
    GAP = 10
  function grid(n, avail) {
    if (!n) return { cols: 0, rows: 0, w: MAX, h: 110 }
    const fit = c => Math.min(MAX, Math.floor((avail - GAP * (c - 1)) / c))
    let c = n,
      w = fit(c)
    if (w < ONE_ROW_MIN) {
      c = Math.ceil(n / 2)
      w = fit(c)
    }
    if (w < MIN) {
      w = MIN
      c = Math.max(1, Math.floor((avail + GAP) / (w + GAP)))
      c = Math.ceil(n / Math.ceil(n / c))
    }
    w = Math.min(w, n > 12 ? 156 : n > 6 ? 168 : MAX)
    const cols = Math.min(c, n)
    return { cols, rows: Math.ceil(n / cols), w, h: Math.round((w * 110) / 176) }
  }
  /* Someone talking outside the first row swaps places with the first-row tile that spoke longest ago.
     order excludes you (you are always first, so the first row has cols - 1 slots here); screen sharers keep their place. */
  function promote(order, cols, talking, lastSpoke, sharing) {
    const first = cols - 1
    if (first < 1) return null
    const who = order.findIndex((id, i) => i >= first && talking(id))
    if (who < 0) return null
    let best = -1,
      bt = Infinity
    for (let j = 0; j < first && j < order.length; j++) {
      const o = order[j]
      if (sharing(o)) continue
      const s = lastSpoke(o) || 0
      if (s < bt) {
        bt = s
        best = j
      }
    }
    if (best < 0) return null
    const next = order.slice()
    next[who] = order[best]
    next[best] = order[who]
    return next
  }
  const api = { grid, promote, GAP }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else root.TileGrid = api
})(typeof self !== 'undefined' ? self : this)
