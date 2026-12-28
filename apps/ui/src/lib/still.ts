const REDUCED = "(prefers-reduced-motion: reduce)";
/** The person asked for less motion: whatever a script moves jumps instead. */
export const isStill = () => window.matchMedia(REDUCED).matches;
export const subscribeStill = (listener: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};
