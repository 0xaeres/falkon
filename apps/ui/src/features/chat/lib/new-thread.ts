/** Creates the thread a first question goes to, one at a time, so that Stop can end it before anything was sent. */
export function createThreadMaker({
  create,
  discard,
}: {
  create: () => Promise<{ id: string }>;
  /** Removes a thread that was created and is not wanted any more. */
  discard: (id: string) => void;
}) {
  let current: object | undefined;
  return {
    making: () => !!current,
    /** True when it ended a creation: whatever still arrives for it is discarded. */
    cancel() {
      const was = !!current;
      current = undefined;
      return was;
    },
    /** The thread to send to; undefined when it was cancelled or `claim` said no. Throws when it could not be created. */
    async make(claim: () => Promise<boolean> = async () => true) {
      const mine = (current = {});
      try {
        const { id } = await create();
        if (current === mine && (await claim()) && current === mine) return id;
        discard(id);
      } catch (error) {
        if (current === mine) throw error;
      } finally {
        if (current === mine) current = undefined;
      }
    },
  };
}
