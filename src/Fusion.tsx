import { useEffect, useState, type ReactNode } from "react";
import {
  motion,
  useReducedMotion,
  useSpring,
  useTransform,
  type MotionValue,
} from "framer-motion";

type Option = {
  name: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
  selected?: boolean;
  disabled?: boolean;
  badge?: boolean;
};

export function MercuryFilter() {
  return (
    <svg width="0" height="0" aria-hidden style={{ position: "absolute" }}>
      <defs>
        <filter
          id="mercury"
          x="-60%"
          y="-100%"
          width="220%"
          height="300%"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="10" />
          <feColorMatrix
            type="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"
          />
        </filter>
      </defs>
    </svg>
  );
}

// Only the moving drop connects to nearby stops. The neck narrows on departure.
function Neck({
  x,
  stop,
  r,
}: {
  x: MotionValue<number>;
  stop: number;
  r: number;
}) {
  const width = useTransform(x, (v) => {
    const d = Math.abs(v - stop);
    return d >= 60 ? 0 : Math.min(r * 1.75, (60 - d) * 0.85);
  });
  const drop = useTransform(
    x,
    (v) => r * Math.min(1, Math.max(0, (60 - Math.abs(v - stop)) / 32)),
  );
  return (
    <>
      <motion.circle cx={stop} cy={r} r={drop} />
      <motion.line
        x1={stop}
        x2={x}
        y1={r}
        y2={r}
        stroke="currentColor"
        strokeWidth={width}
      />
    </>
  );
}

export function Fusion({
  items,
  size = 42,
  gap = 12,
  labels = false,
  name,
}: {
  items: Option[];
  size?: number;
  gap?: number;
  labels?: boolean;
  name: string;
}) {
  const r = size / 2,
    step = size + gap;
  const selected = items.findIndex((o) => o.selected);
  const [hover, setHover] = useState(-1);
  const active = hover < 0 ? selected : hover;
  const reduced = useReducedMotion();
  const x = useSpring(r + Math.max(0, selected) * step, {
    stiffness: 390,
    damping: 28,
    mass: 0.85,
  });
  useEffect(() => {
    if (hover < 0 && selected >= 0) {
      if (reduced) x.jump(r + selected * step);
      else x.set(r + selected * step);
    }
  }, [selected, hover, r, step, reduced, x]);
  const move = (i: number) => {
    setHover(i);
    const target = i < 0 ? selected : i;
    if (target < 0) return;
    const dest = r + target * step;
    if (reduced || active < 0) x.jump(dest);
    else x.set(dest);
  };
  return (
    <div
      className="fusion"
      role="group"
      aria-label={name}
      style={{ gap }}
      onPointerLeave={() => move(-1)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) move(-1);
      }}
    >
      <svg
        aria-hidden
        width={items.length * step - gap}
        height={size}
        style={{ opacity: active < 0 ? 0 : 1 }}
      >
        <g fill="currentColor" filter="url(#mercury)">
          {items.map((_, i) => (
            <Neck key={i} x={x} stop={r + i * step} r={r} />
          ))}
          <motion.circle cx={x} cy={r} r={r + 3} />
        </g>
      </svg>
      {items.map((o, i) => (
        <button
          key={i}
          aria-label={o.name}
          title={o.hint || o.name}
          aria-pressed={o.selected}
          disabled={o.disabled}
          data-active={i === active || undefined}
          style={{ width: size }}
          onPointerEnter={() => move(i)}
          onFocus={() => move(i)}
          onClick={() => {
            move(i);
            o.run();
          }}
        >
          <span style={{ height: size }}>
            {o.icon}
            {o.badge && <i />}
          </span>
          {labels && <small>{o.name}</small>}
        </button>
      ))}
    </div>
  );
}
