/** A question asked from the command menu, held in memory until that Product's Ask takes it, once. Empty text only asks for a new question. */
export function createDraft() {
  let held: { productId: string; text: string } | undefined;
  let listener: { productId: string; take: (text: string) => unknown } | undefined;
  const hand = () => {
    if (!held || held.productId !== listener?.productId) return;
    const mine = held;
    held = undefined;
    // Refused: the conversation on screen is taken, and the new one that replaces it gets the question.
    if (listener.take(mine.text) === false) held = mine;
  };
  return {
    put(productId: string, text: string) {
      held = { productId, text };
      hand();
    },
    /** Takes what is waiting now, and whatever is asked while this Ask is on screen. */
    listen(productId: string, take: (text: string) => unknown) {
      const mine = (listener = { productId, take });
      hand();
      return () => {
        if (listener === mine) listener = undefined;
      };
    },
  };
}
export const draft = createDraft();
