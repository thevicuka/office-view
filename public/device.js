/* Which device is this? A phone gets the phone layout (meetings list, read-only map, Join); everything else keeps the full Office.
   "Desktop site" in a phone browser reports a viewport of about 980 px, so the page width cannot tell a phone from a laptop.
   The physical screen does not change with Desktop site, and neither does touch: a touch screen whose short side is 500 px or
   less is a phone. A tablet or a touch laptop is bigger and keeps the full layout. ?phone=1 forces the phone layout, ?phone=0 forces the full one.
   Block comments only: a line comment after code swallows the rest of the line. */
;(function (root) {
  const SHORT_SIDE = 500
  function isPhone(env) {
    const m = /[?&]phone=([01])\b/.exec(env.search || '')
    if (m) return m[1] === '1'
    if (env.narrowTouch) return true /* the old rule: a narrow touch viewport */
    const w = Number(env.screenW) || 0,
      h = Number(env.screenH) || 0
    if (!w || !h || Math.min(w, h) > SHORT_SIDE) return false
    return !!env.touch /* the user agent is no help: Desktop site swaps it for a desktop one and clears the mobile hint */
  }
  /* Desktop site gives a page about 980 px wide. Without a fix the phone layout is drawn 980 px wide and shrunk to the screen. */
  function fitScale(env) {
    const w = Number(env.screenW) || 0,
      h = Number(env.screenH) || 0,
      vw = Number(env.innerW) || 0
    const sw = env.landscape
      ? Math.max(w, h)
      : Math.min(
          w,
          h
        ) /* the width the screen has now: its long side held sideways. A phone held sideways is not "Desktop site" */
    return sw && vw > sw * 1.3 ? vw / sw : 1
  }
  function read() {
    const mq = q => {
      try {
        return matchMedia(q).matches
      } catch {
        return false
      }
    }
    return {
      search: location.search,
      narrowTouch: mq(
        '(max-width: 700px) and (pointer: coarse), (max-height: 500px) and (max-width: 950px) and (pointer: coarse)'
      ),
      screenW: screen.width,
      screenH: screen.height,
      innerW: window.innerWidth,
      landscape: mq('(orientation: landscape)'),
      touch: mq('(pointer: coarse)') || navigator.maxTouchPoints > 0,
    }
  }
  const api = { isPhone, fitScale, read }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else root.OfficeDevice = api
})(typeof self !== 'undefined' ? self : this)
