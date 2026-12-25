/** Copies to the clipboard; "failed" when the Clipboard API is missing or refuses. */
export async function tryCopy(text: string): Promise<"copied" | "failed"> {
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}

/** Drops the standing "the text is selected" note: only one selection exists. */
let release = () => {};

/**
 * The same, and when it failed, selects the text so the person can copy it themselves. `target` may first have to show it.
 * `lost` is called once that selection is gone, or another copy starts.
 */
export async function copyOrSelect(text: string, target: () => Node | null | undefined, lost: () => void = () => {}) {
  release();
  const result = await tryCopy(text);
  const node = result === "failed" ? target() : null;
  if (!node) return result;
  release();
  globalThis.getSelection?.()?.selectAllChildren(node);
  if (!globalThis.document) return result;
  const held = String(globalThis.getSelection());
  const changed = () => void (String(globalThis.getSelection()) !== held && release());
  document.addEventListener("selectionchange", changed);
  release = () => {
    release = () => {};
    document.removeEventListener("selectionchange", changed);
    lost();
  };
  return result;
}
