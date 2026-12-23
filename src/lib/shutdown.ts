// Runs save hooks before the process stops on SIGTERM (docker stop, deploys, kill) or SIGINT
// (Ctrl-C), then exits. Without this, a change still waiting in a debounce timer is lost.
export const flushOnShutdown = (
  flush: () => void | Promise<void>,
  exit: (code: number) => void = process.exit
) => {
  let done = false
  const stop = async (signal: NodeJS.Signals) => {
    if (done) return
    done = true
    try {
      await flush()
    } catch (err) {
      console.error(`could not save before ${signal}`, err)
    }
    exit(0)
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  return () => {
    process.off('SIGTERM', stop)
    process.off('SIGINT', stop)
  }
}
