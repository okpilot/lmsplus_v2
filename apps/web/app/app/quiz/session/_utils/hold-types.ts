/**
 * Asked once a call settled: 'retry' resends the SAME call in the SAME queue slot.
 * `afterOutage`: the call had no connection before it settled, and it did not end without an answer.
 */
export type Hold<T> = (
  outcome: { kind: 'value'; value: T } | { kind: 'thrown' },
  afterOutage?: boolean,
) => Promise<'retry' | 'done'>
