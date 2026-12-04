// The version of a recorded session that the edit box starts from: the one the approval covers.

/** @typedef {import("./view-model.js").SessionView} SessionView */
/** @typedef {import("./edit-box.js").Approved} Approved */

/**
 * The approved version of a recorded session, or null if none is covered.
 * @param {SessionView} view
 * @returns {Approved | null}
 */
export function recordedApproval(view) {
  const covered = view.coveredVersion;
  if (covered === null) return null;
  const version = view.versions.find((v) => v.number === covered.number);
  if (version === undefined) return null;
  return {
    base: version.base,
    diff: version.diff,
    hash: version.hash,
    source: `The diff of version ${version.number} of the recorded session above, which the reviewer approved.`,
  };
}
