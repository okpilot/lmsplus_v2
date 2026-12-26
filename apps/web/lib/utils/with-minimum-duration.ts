/**
 * Settles with the outcome of `work`, but never earlier than `ms` after the call. Without it a fast
 * path (an unknown account) answers sooner than a slow one (a real account), and the response time
 * shows which one ran.
 */
export async function withMinimumDuration<T>(work: Promise<T>, ms: number): Promise<T> {
  const floor = new Promise<void>((resolve) => setTimeout(resolve, ms))
  try {
    const value = await work
    await floor
    return value
  } catch (error) {
    await floor
    throw error
  }
}
