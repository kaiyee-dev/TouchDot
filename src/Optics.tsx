import { useEffect, useRef } from "react";

// Rounded rectangle signed distance. Only shade the bevel, leaving labels clear.
export default function Optics({ size, radius }: { size: number; radius: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ratio = Math.min(2, devicePixelRatio);
    const n = canvas.width = canvas.height = Math.round(size * ratio);
    const data = ctx.createImageData(n, n);
    const bevel = Math.min(14, radius * .82);
    for (let i = 0; i < n * n; i++) {
      const x = (i % n + .5) / ratio - size / 2;
      const y = (Math.floor(i / n) + .5) / ratio - size / 2;
      const a = Math.abs(x) - size / 2 + radius;
      const b = Math.abs(y) - size / 2 + radius;
      const d = radius - Math.hypot(Math.max(a, 0), Math.max(b, 0)) - Math.min(Math.max(a, b), 0);
      if (d < 0 || d >= bevel) continue;
      const t = d / bevel;
      const slope = 30 * t * t * (1 - t) ** 2 * 6.5 / bevel;
      const angle = Math.atan2(y, x);
      const light = Math.cos(angle + 2.15);
      const glint = Math.exp(-(((slope - .48) / .23) ** 2));
      const outer = Math.exp(-d / 1.45);
      const reflective = t < .5;
      const alpha = reflective ? outer * .63 + glint * .42 : glint * .18;
      const cool = Math.sin(angle * 3 + t * 5);
      data.data.set(reflective
        ? [230 - 22 * cool, 234 + 21 * cool, 255, 255 * alpha * (.66 + .34 * light)]
        : [38, 66, 116, 255 * alpha * (.62 - .38 * light)], i * 4);
    }
    ctx.putImageData(data, 0, 0);
  }, [size, radius]);
  return <canvas ref={ref} className="optics" aria-hidden="true" />;
}
