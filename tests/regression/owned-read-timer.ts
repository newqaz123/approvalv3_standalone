// The read and the clock are both controlled by the test. Fire the matching
// deadline explicitly so cancelled timers never hold the test process open.
export function makeArm() {
  const armed: Array<{ ms: number; cancelled: boolean; fire(): void }> = []
  function arm(ms: number) {
    let release: () => void
    const fired = new Promise<void>((resolve) => { release = resolve })
    const timer = {
      ms,
      fired,
      cancelled: false,
      cancel() { timer.cancelled = true },
      fire() {
        if (timer.cancelled) throw new Error('timer already cancelled')
        release()
      },
    }
    armed.push(timer)
    return timer
  }
  return { arm, armed }
}
