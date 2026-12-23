'use client';

import { useReducedMotion } from 'motion/react';
import { useEffect, useEffectEvent, useRef } from 'react';

/**
 * Drives one animation from 0 to 1. Pausing keeps its position, a hidden tab
 * does not skip ahead, and Reduce Motion goes straight to the finished frame.
 */
export function useTimeline(
  duration: number,
  paused: boolean,
  onFrame: (progress: number) => void,
) {
  const reduced = useReducedMotion();
  const elapsed = useRef(0);
  const frame = useEffectEvent(onFrame);
  useEffect(() => {
    if (reduced) {
      frame(1);
      return;
    }
    if (paused || elapsed.current >= duration) return;
    let previous: number | undefined;
    let handle = requestAnimationFrame(function tick(now) {
      elapsed.current += Math.min(now - (previous ?? now), 100);
      previous = now;
      const progress = Math.min(elapsed.current / duration, 1);
      if (progress < 1) handle = requestAnimationFrame(tick);
      frame(progress);
    });
    return () => cancelAnimationFrame(handle);
  }, [duration, paused, reduced]);
}
