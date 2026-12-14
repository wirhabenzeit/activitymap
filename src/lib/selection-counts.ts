/**
 * One visibility rule for the Map and List selection bars. `visibleIDs` is the
 * ordinary filter projection (not the transient header-search narrowing), so a
 * selected activity that has not streamed in yet is counted exactly once as
 * hidden instead of disappearing from the List total.
 */
export function hiddenSelectionCount(
  selected: readonly number[],
  visibleIDs: readonly number[],
) {
  const visible = new Set(visibleIDs);
  let hidden = 0;
  for (const id of new Set(selected)) if (!visible.has(id)) hidden++;
  return hidden;
}
