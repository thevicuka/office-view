/* Office service worker: phone alerts only (Web Push). It never caches anything, so every
   deploy is picked up at once, exactly as without it.
   The alert must ring the moment the push lands: nothing here touches the network first. The icon and
   badge are inline, because Chrome downloads a notification's images before it shows it (close to a
   second on a slow or far link, longer when the Office sits behind a VPN that is waking up). Same pictures as app/icon-192.png and app/badge-96.png. */
const ICON =
  'data:image/png;base64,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'
const BADGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAEoUlEQVR42u2cTYscVRSGn1PdPYnOGJC4EP+BkB/gQkgQxPiRILoJuHPjLgtXiroKiKssko1u3LmMiCEYCQjZiP4CN3Erio7CJGMy6Z5+XfS5WrQ9me6a6Z6p6feBYoqqO7fOved+nHpv3QZjjDHGGGOMMcYYY4wxxhhjjDHGGGPMUSMW/UBJHaA6pPUxjIhtNwv3gH1v9QFERAwlvQQ8BwwPUU8otvwQEd9KqgBFhFrvgKx8gA7wJXDukDfK68AbwDajVqPWOiArv8rnfAW8mgUbAtpn2/cjvyobyg3g9cxzOE8nzNsBVQ47X2fL7wPdg5j8pzUZGAA94HpEnC9laJ0DJHUiYlvSWeCbCZW/kedqaPdaLS8B9/aQl4ATE5zwckTcLGWZRz1159iaqhxuzmShVKuot4DbmWbYoLKeAH7Kv2SezwJ3Gzi12HAa+AJYrdl6BrhZK0urHFDYzEoZACvAlYi4Limajq2SBmOVLOCviPi76VyVNl0BPqjZujnvylmEA8ZDzYcZ5nUl9RsOF70J93ol3G0wFPXSqQ93sb2VDvhfJebEPHOcLYmIkKRJ/6e8R4N8lTYtPDg4rJLA0mAH2AF2QFvZ3uG8VXRpr4h4IsNF8jzcAxajrFbAg3xB6uZxE3iQ99wDdnO6pF7G3rP83yDDzIiILeA1Se9kXPtZTXtSTQSsZngPOJAGeRAOuBcRfUbaUCN9Kc9PlhcuSScjYj1j+ZJme4a5oZ/53DuKDhiODXevSHqckew7SwV9GhF/SnoK+Bx4IXUbgMuSvgPejog/JK0CzzP9wk+nplvVbR3SVnKYQdIljehrb/wu6YKkO7Vr/bF872Sa3/b4rJLnpXpZWiNHF6FN0gngl5rCGDMODXVWxnpVjMnRGmvpw1qUNC2dPIqtm8AzEbGxF/HwQIagjEi2gO+BF7NCOrWj6YJJTBhSxp1R0qzsYdjspO1bZY24NXNAtv5uRGxJupUO2M5CbeUxrWpZ0j22gwo6KX0fuN/gGcfyKLbeyjL0MnBo5SS8VsLIbJGXgU/y2YMpbRwA7wIfZuvsPWKyroCP8zmzPuM94P2arWtHKQoq3G8ypkq6CnyUNmuHRfly72pEbDSYs+7vYvuReBOu8kWpJymmPDqMlhtv1FbXNGExPTLNXUmdafOvLeYsxYvYv4sq0/aATPtQ0gXgZ+Dp2rBWytEDfgUuZNpqxvw145v58mhBtdWqLeAUo4+nNmta0GZeO5VRS8zzU5KlVEOzhQ4jYh04n1LEm3n7Wl5nXvG61dD/nFDl+XqJ/2uVX7Wp8lu3HlAWzSUdA64x+tQRSeeyN/TdAxYwHwDHgbM5CQ/y/Hhbxv2jsCQpRp82lkl4Y15SgR3AI4WzSed2gLED7ABzeMPQEstHg28xI+WC2OFe1NLMmm91EBP5QaihKykt9BvE62URfpI2X/JTgxbRz5e8lUWroYtwwGpNKh4CFyX9CNzOVtd0g0aMXX9SUrfpBg1Jp4GLaU+RtVdbu0vSW5S8SW+5N+l5m6o3arP0G7X9UwUG/1iHf67GGGOMMcYYY4wxxhhjjDHGGGOMMcYYs2T8Aw2wZErDRUJ1AAAAAElFTkSuQmCC'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
/* Alerts for a person who is trying to reach you ring until you act on them: they stay on screen, vibrate in a long
   pattern and sound again when the same alert repeats. (iPhone ignores vibrate and requireInteraction.) */
const RINGS = ['wave', 'walkup', 'knock', 'meeting']
const RING_VIBRATE = [600, 250, 600, 250, 600, 250, 600, 250, 600]
self.addEventListener('push', e => {
  let m = {}
  try {
    m = e.data ? e.data.json() : {}
  } catch {
    m = { title: e.data ? e.data.text() : '' }
  }
  const tag = m.tag || 'office'
  const ring = RINGS.includes(tag)
  e.waitUntil(
    self.registration.showNotification(m.title || 'Office', {
      body: m.body || '',
      tag,
      renotify: true,
      icon: ICON,
      badge: BADGE,
      vibrate: ring ? RING_VIBRATE : [300, 150, 300],
      silent: false,
      requireInteraction: ring,
      timestamp: Date.now(),
      data: { url: self.registration.scope },
    })
  )
})
self.addEventListener('notificationclick', e => {
  e.notification.close()
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const w = list.find(c => c.url.startsWith(self.registration.scope))
      /* the tap on the alert tells the page to join the call it rang about (it counts as the tap the browser wants) */
      if (w) {
        w.postMessage({ t: 'alert' })
        return w.focus()
      }
      return self.clients.openWindow(self.registration.scope + '?alert=1')
    })
  )
})
