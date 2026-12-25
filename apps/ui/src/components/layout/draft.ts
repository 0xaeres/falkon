/** A question asked from the command menu, held in memory until that Product's Ask takes it into its box, once. */
export function createDraft() {
  let held: { productId: string; text: string } | undefined;
  let listener: { productId: string; fill: (text: string) => void } | undefined;
  const hand = () => {
    if (!held || held.productId !== listener?.productId) return;
    const { text } = held;
    held = undefined;
    listener.fill(text);
  };
  return {
    put(productId: string, text: string) {
      held = { productId, text };
      hand();
    },
    /** Takes what is waiting now, and whatever is asked while this Ask is on screen. */
    listen(productId: string, fill: (text: string) => void) {
      const mine = (listener = { productId, fill });
      hand();
      return () => {
        if (listener === mine) listener = undefined;
      };
    },
  };
}
export const draft = createDraft();
