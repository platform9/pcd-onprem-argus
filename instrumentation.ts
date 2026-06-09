export async function register() {
  // Only run in Node.js runtime, not Edge
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  const { startPoller } = await import('./lib/background-poller')
  startPoller()
}
