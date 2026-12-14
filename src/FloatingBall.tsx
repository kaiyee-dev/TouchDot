import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import Optics from "./Optics";
import {
  currentMonitor,
  getCurrentWindow,
  PhysicalPosition,
  PhysicalSize,
  primaryMonitor,
} from "@tauri-apps/api/window";
import { motion, useReducedMotion } from "framer-motion";
import { Hub } from "./Hub";
import type { Toast } from "./bencho/ToastStack";

const windowHandle = getCurrentWindow();
const BALL = 50;
const PANEL = 336;
const HEIGHT = 432;
const IDLE_DELAY = 3000;
type Edge = "left" | "right";
type Action = "lock" | "screenshot" | "desktop";
type AudioState = { volume: number; muted: boolean };

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export default function FloatingBall() {
  const [appearance,setAppearance]=useState(()=>Number(localStorage.getItem("glass"))||0);
  const [notices,setNotices]=useState<Toast[]>([]);
  function notify(title:string,body:string,kind:Toast["kind"]="info"){
    setNotices(list=>[{id:-Date.now(),title,body,kind},...list].slice(0,30));
  }
  const reduced = useReducedMotion();
  const [dark, setDark] = useState(!matchMedia("(prefers-color-scheme: dark)").matches);
  const [origin, setOrigin] = useState("right center");
  const [expanded, setExpanded] = useState(false);
  const [idle, setIdle] = useState(false);
  const [audio, setAudio] = useState<AudioState>({ volume: 50, muted: false });
  const [gameMode, setGameMode] = useState(false);
  const [error, setError] = useState("");
  const edge = useRef<Edge>("right");
  const dockY = useRef(0);
  const expandedRef = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPointer = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const busy = useRef(false);
  const audioRevision = useRef(0);
  const audioQueue = useRef(Promise.resolve());
  const audioTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function report(cause: unknown) {
    notify("TouchDot",String(cause),"error");
    setError(cause instanceof Error ? cause.message : String(cause));
    setTimeout(() => setError(""), 5000);
  }

  async function screen() {
    const monitor = (await currentMonitor()) ?? (await primaryMonitor());
    if (!monitor) throw new Error("无法读取显示器信息");
    const { position: { x, y }, size } = monitor.workArea;
    return {
      scale: monitor.scaleFactor,
      left: x,
      top: y,
      right: x + size.width,
      bottom: y + size.height,
    };
  }

  function clearIdleTimer() {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = null;
  }

  async function placeBall(hidden: boolean) {
    if (hidden && (expandedRef.current || busy.current)) return;
    const bounds = await screen();
    const size = Math.round(BALL * bounds.scale);
    const position = await windowHandle.outerPosition();
    if (hidden && (expandedRef.current || busy.current)) return;
    const inset = hidden ? Math.round(size / 2) : 0;
    const x = edge.current === "left"
      ? bounds.left - inset
      : bounds.right - size + inset;
    const y = clamp(position.y, bounds.top, bounds.bottom - size);
    await windowHandle.setPosition(new PhysicalPosition(x, y));
    setIdle(hidden);
  }

  function scheduleIdle() {
    clearIdleTimer();
    if (expandedRef.current || busy.current) return;
    idleTimer.current = setTimeout(() => {
      if (expandedRef.current || busy.current) return;
      void placeBall(true).catch(report);
    }, IDLE_DELAY);
  }

  async function snapToEdge() {
    const bounds = await screen();
    const position = await windowHandle.outerPosition();
    edge.current = position.x + BALL * bounds.scale / 2 <
      (bounds.left + bounds.right) / 2 ? "left" : "right";
    await placeBall(false);
    scheduleIdle();
  }

  async function animateWindow(targetLogicalSize: number) {
    const bounds = await screen();
    const initial = await windowHandle.outerPosition();
    const size = Math.round(targetLogicalSize * bounds.scale);
    const x = edge.current === "left" ? bounds.left : bounds.right - size;
    if (targetLogicalSize === PANEL) dockY.current = initial.y;
    const height=Math.round((targetLogicalSize===PANEL?HEIGHT:BALL)*bounds.scale);
    const y = clamp(dockY.current, bounds.top, bounds.bottom - height);
    if (targetLogicalSize === PANEL) {
      const anchor = (initial.y - y) / bounds.scale + BALL / 2;
      setOrigin((edge.current === "left" ? "25px " :  "311px ") + anchor + "px");
      await windowHandle.setPosition(new PhysicalPosition(x, y));
    }
    await windowHandle.setSize(new PhysicalSize(size, height));
    if (targetLogicalSize === BALL) await windowHandle.setPosition(new PhysicalPosition(x, y));
  }

  async function openPanel() {
    if (busy.current || expandedRef.current) return;
    busy.current = true;
    clearIdleTimer();
    try {
      await placeBall(false);
      await animateWindow(PANEL);
      expandedRef.current = true;
      clearIdleTimer();
      setExpanded(true);
      const revision = audioRevision.current;
      if (!audioTimer.current) void audioQueue.current.then(async () => {
        const current = await invoke<AudioState>("get_audio_state");
        if (revision === audioRevision.current) setAudio(current);
      }).catch(report);
    } catch (cause) {
      report(cause);
    } finally {
      busy.current = false;
    }
  }

  async function closePanel() {
    if (busy.current || !expandedRef.current) return;
    busy.current = true;
    expandedRef.current = false;
    try {
      const panel = document.querySelector(".glass-panel");
      if (!reduced && panel) await panel.animate(
        [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(.18)" }],
        { duration: 155, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" }
      ).finished.catch(() => {});
      setExpanded(false);
      await animateWindow(BALL);
      await placeBall(false);
    } catch (cause) {
      report(cause);
    } finally {
      busy.current = false;
      scheduleIdle();
    }
  }

  async function runAction(action: Action) {
    try {
      await closePanel();
      await invoke("system_action", { action });
    } catch (cause) {
      report(cause);
    }
  }

  async function enableGameMode() {
    try {
      await closePanel();
      const enabled = await invoke<boolean>("set_game_mode", { enabled: true });
      setGameMode(enabled);
      if (enabled) {
        clearIdleTimer();
        await placeBall(true);
      }
    } catch (cause) {
      report(cause);
      await openPanel();
    }
  }

  function changeVolume(value: number) {
    const volume = clamp(value, 0, 100);
    const revision = ++audioRevision.current;
    setAudio(previous => ({volume, muted: volume === 0 && previous.muted}));
    if (audioTimer.current) clearTimeout(audioTimer.current);
    audioTimer.current = setTimeout(() => {
      audioTimer.current = null;
      audioQueue.current = audioQueue.current.then(async () => {
        if (revision !== audioRevision.current) return;
        const result = await invoke<AudioState>("set_volume", {volume});
        if (revision === audioRevision.current) setAudio(result);
      }).catch(report);
    }, 45);
  }

  useEffect(() => {
    if (!expanded) return;
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") void closePanel();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [expanded, reduced]);

  useEffect(() => {
    if (gameMode || appearance!==0) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      if (!document.hidden && !busy.current && !startPointer.current) {
        const light = await invoke<number | null>("ambient_light").catch(() => null);
        if (stopped) return;
        setDark(old => light == null ? !matchMedia("(prefers-color-scheme: dark)").matches
          : light > 148 ? true : light < 110 ? false : old);
      }
      timer = setTimeout(update, expanded ? 850 : 1250);
    }
    void update();
    return () => { stopped = true; clearTimeout(timer); };
  }, [expanded, gameMode, appearance]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let unlistenGameMode: (() => void) | undefined;
    async function init() {
      try {
        const bounds = await screen();
        if (disposed) return;
        const size = Math.round(BALL * bounds.scale);
        await windowHandle.setPosition(new PhysicalPosition(
          bounds.right - size,
          Math.round(bounds.top + (bounds.bottom - bounds.top - size) * 0.47),
        ));
        if (disposed) return;
        scheduleIdle();
        unlisten = await windowHandle.onFocusChanged(({ payload: focused }) => {
          if (!focused && expandedRef.current) void closePanel();
        });
        if (disposed) return unlisten();
        setGameMode(await invoke<boolean>("get_game_mode_state"));
        unlistenGameMode = await listen<boolean>("game-mode-changed", ({ payload }) => {
          setGameMode(payload);
          notify("游戏模式",payload?"已开启 · Ctrl + Alt + G 退出":"已退出，桌面操作已恢复");
          if (!payload) {
            void placeBall(false).then(scheduleIdle).catch(report);
          }
        });
        if (disposed) unlistenGameMode();
      } catch (cause) {
        if (!disposed) report(cause);
      }
    }
    void init();
    return () => {
      disposed = true;
      clearIdleTimer();
      if (audioTimer.current) clearTimeout(audioTimer.current);
      unlisten?.();
      unlistenGameMode?.();
    };
    // Window setup is intentionally performed once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main
      data-tone={(appearance===0?dark:appearance===2) ? "dark" : "light"}
      style={{ transformOrigin: origin }}
      onPointerMove={event => {
        if (reduced) return;
        const el = event.currentTarget;
        el.style.setProperty("--x", event.clientX + "px");
        el.style.setProperty("--y", event.clientY + "px");
        const tile = (event.target as Element).closest("button");
        if (tile) {
          const box = tile.getBoundingClientRect();
          tile.style.setProperty("--tx", event.clientX - box.left + "px");
          tile.style.setProperty("--ty", event.clientY - box.top + "px");
        }
      }}
      onPointerDown={(event) => {
        if (expanded && event.target === event.currentTarget) void closePanel();
      }}
    >

        {!expanded ? (
          <motion.button
            key="ball"
            type="button"
            aria-label="打开 TouchDot 快捷面板"
            title="TouchDot · 点击打开，拖动贴边"
            initial={{ opacity: 0, scale: reduced ? 1 : 0.86 }}
            animate={{ opacity: gameMode ? 0.08 : idle ? 0.3 : 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 420, damping: 31 }}
            className="glass-ball"
            onPointerEnter={() => {
              clearIdleTimer();
              if (idle) void placeBall(false).catch(report);
            }}
            onPointerLeave={() => { if (!suppressClick.current) scheduleIdle(); }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              startPointer.current = { x: event.screenX, y: event.screenY };
              suppressClick.current = false;
            }}
            onPointerMove={async (event) => {
              const start = startPointer.current;
              if (!start || suppressClick.current) return;
              if (Math.hypot(event.screenX - start.x, event.screenY - start.y) < 7) return;
              suppressClick.current = true;
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
              startPointer.current = null;
              clearIdleTimer();
              try {
                await windowHandle.startDragging();
                await snapToEdge();
              } catch (cause) {
                report(cause);
              }
            }}
            onPointerCancel={() => { startPointer.current = null; }}
            onPointerUp={() => { startPointer.current = null; }}
            onClick={() => {
              if (suppressClick.current) {
                suppressClick.current = false;
                return;
              }
              void openPanel();
            }}
          >
            <Optics size={BALL} radius={25} />
            <span className="pearl" />
          </motion.button>
        ) : (
          <motion.section
            key="panel"
            style={{ transformOrigin: origin }}
            initial={{ opacity: 0, scale: reduced ? 1 : BALL / PANEL }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 385, damping: 36, opacity: { duration: 0.12 } }}
            className="glass-panel"
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) void closePanel();
            }}
          >
            <Optics size={PANEL} height={HEIGHT} radius={34} />
            <Hub audio={audio} changeVolume={changeVolume} close={()=>void closePanel()}
              game={()=>void enableGameMode()} run={a=>void runAction(a)} report={report}
              appearance={appearance} setAppearance={n=>{localStorage.setItem("glass",String(n));setAppearance(n)}}
              notices={notices} hide={id=>setNotices(list=>list.filter(n=>n.id!==id))}/>
          </motion.section>
        )}

      {error && expanded && (
        <div role="alert" className="absolute z-50 bottom-1 left-3 right-3 rounded-lg bg-red-950/90 px-2 py-1 text-xs text-white">{error}</div>
      )}
    </main>
  );
}
