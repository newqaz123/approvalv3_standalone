// Refresh immediately on return, then at the usual cadence. A hidden tab
// or desktop-only widget on a phone should not keep a polling timer alive.
export function pollWhileVisible(refresh: () => void, media?: MediaQueryList) {
  let timer: number | undefined
  function sync() {
    const active = !document.hidden && (!media || media.matches)
    if (active && timer === undefined) {
      timer = window.setInterval(refresh, 30_000)
      refresh()
    } else if (!active) {
      window.clearInterval(timer)
      timer = undefined
    }
  }

  document.addEventListener('visibilitychange', sync)
  media?.addEventListener('change', sync)
  sync()
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', sync)
    media?.removeEventListener('change', sync)
  }
}
