/**
 * Asked once a call settled: 'retry' resends the SAME call in the SAME queue slot.
 * `afterOutage`: the call had no connection before the server answered.
 */
export type Hold<T> = (
  outcome: { kind: 'value'; value: T } | { kind: 'thrown' },
  afterOutage?: boolean,
) => Promise<'retry' | 'done'>
