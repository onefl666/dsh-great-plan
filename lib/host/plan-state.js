/**
 * Shared plan-state reads for the Host half.
 *
 * The session projection service changed its read API across DSH releases:
 * 0.2.2-rc.3 exposes `snapshot(subject, keys)` (deprecated afterwards), while
 * 0.3.0-rc.1 exposes `getProjections(subject, keys)`. Both return the same
 * `{ values }` snapshot, so one compatibility reader keeps the prompt gate and
 * the compaction command on the same source without pinning one release.
 */

/**
 * Whether a projection service exposes either plan-state read API.
 *
 * @param {object | undefined} projections the Host `sessionProjections` service, if any.
 * @returns {boolean} true when a plan projection can be read.
 */
export function supportsPlanProjection(projections) {
  return projections !== null && typeof projections === 'object'
    && (typeof projections.getProjections === 'function' || typeof projections.snapshot === 'function');
}

/**
 * Read the shared `plan` projection's cropped `{ active, pending }` view.
 *
 * A missing service, a missing session, or a snapshot without a boolean
 * `active` returns `undefined`; a read that throws propagates so each caller
 * can report or swallow the failure with its own policy.
 *
 * @param {object | undefined} projections the Host `sessionProjections` service, if any.
 * @param {object | undefined} session the Session whose plan state is read.
 * @returns {{ active: boolean, pending?: boolean } | undefined} the cropped plan view.
 */
export function readPlanProjection(projections, session) {
  if (!supportsPlanProjection(projections)) return undefined;
  if (session === undefined || session === null) return undefined;
  const snapshot = typeof projections.getProjections === 'function'
    ? projections.getProjections(session, ['plan'])
    : projections.snapshot(session, ['plan']);
  const state = snapshot?.values?.plan;
  if (state === null || typeof state !== 'object' || typeof state.active !== 'boolean') return undefined;
  return state;
}
