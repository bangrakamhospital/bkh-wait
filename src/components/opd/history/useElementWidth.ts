"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/** Width of the referenced element (min 320), tracked with ResizeObserver. */
export function useElementWidth(dep: number): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.max(Math.floor(el.clientWidth), 320));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [dep]);
  return [ref, width];
}
