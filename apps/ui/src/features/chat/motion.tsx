"use client";

import type { ReactNode } from "react";
import { LazyMotion, MotionConfig } from "motion/react";

const features = () => import("./motion-features").then((file) => file.default);

/** Ask is the only page that moves things: the question box, and the sources below an opened one. Reduced motion: nothing travels. */
export function AskMotion({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={features} strict>
      <MotionConfig reducedMotion="user" transition={{ type: "spring", duration: 0.55, bounce: 0.1 }}>
        {children}
      </MotionConfig>
    </LazyMotion>
  );
}
