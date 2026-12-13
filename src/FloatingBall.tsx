import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  currentMonitor,
  getCurrentWindow,
  PhysicalPosition,
  PhysicalSize,
  primaryMonitor,
} from "@tauri-apps/api/window";
import { AnimatePresence, motion } from "framer-motion";
import {
  Camera, ChevronDown, Gamepad2, LockKeyhole, Minus, Monitor, Plus, Power,
  Volume2, VolumeX,
} from "lucide-react";

const windowHandle = getCurrentWindow();
const BALL = 50;
const PANEL = 280;
const IDLE_DELAY = 3000;
const gameModeSupported = navigator.userAgent.includes("Windows");
type Edge = "left" | "right";
type Action = "lock" | "screenshot" | "desktop";
type AudioState = { volume: number; muted: boolean };

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export default function FloatingBall() {
  const [expanded, setExpanded] = useState(false);
  const [idle, setIdle] = useState(false);
  const [audio, setAudio] = useState<AudioState>({ volume: 50, muted: false });
  const [gameMode, setGameMode] = useState(false);
  const [error, setError] = useState("");
  const edge = useRef<Edge>("right");
  const expandedRef = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPointer = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const busy = useRef(false);
  const audioTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function report(cause: unknown) {
    setError(cause instanceof Error ? cause.message : String(cause));
    setTimeout(() => setError(""), 5000);
  }

  async function screen() {
    const monitor = (await currentMonitor()) ?? (await primaryMonitor());
    if (!monitor) throw new Error("无法读取显示器信息");
    const { x, y } = monitor.position;
    return {
      scale: monitor.scaleFactor,
      left: x,
      top: y,
      right: x + monitor.size.width,
      bottom: y + monitor.size.height,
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
    const initialSize = (await windowHandle.outerSize()).width;
    const initialPosition = await windowHandle.outerPosition();
    const finalSize = Math.round(targetLogicalSize * bounds.scale);
    const finalY = clamp(initialPosition.y, bounds.top, bounds.bottom - finalSize);

    // Keep the chosen edge fixed while changing the native window frame.
    for (let step = 1; step <= 12; step++) {
      const progress = step / 12;
      const eased = 1 - Math.pow(1 - progress, 3);
      const size = Math.round(initialSize + (finalSize - initialSize) * eased);
      const x = edge.current === "left" ? bounds.left : bounds.right - size;
      const y = Math.round(initialPosition.y + (finalY - initialPosition.y) * eased);
      await windowHandle.setPosition(new PhysicalPosition(x, y));
      await windowHandle.setSize(new PhysicalSize(size, size));
      await wait(12);
    }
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
      setAudio(await invoke<AudioState>("get_audio_state"));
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
    setExpanded(false);
    try {
      await wait(210);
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

  async function toggleMute() {
    try {
      setAudio(await invoke<AudioState>("toggle_mute"));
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
    setAudio((previous) => ({ ...previous, volume }));
    if (audioTimer.current) clearTimeout(audioTimer.current);
    audioTimer.current = setTimeout(async () => {
      try {
        setAudio(await invoke<AudioState>("set_volume", { volume }));
      } catch (cause) {
        report(cause);
      }
    }, 75);
  }

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let unlistenGameMode: (() => void) | undefined;
    async function init() {
      try {
        const bounds = await screen();
        const size = Math.round(BALL * bounds.scale);
        await windowHandle.setPosition(new PhysicalPosition(
          bounds.right - size,
          Math.round(bounds.top + (bounds.bottom - bounds.top - size) * 0.47),
        ));
        if (!disposed) scheduleIdle();
        unlisten = await windowHandle.onFocusChanged(({ payload: focused }) => {
          if (!focused && expandedRef.current) void closePanel();
        });
        setGameMode(await invoke<boolean>("get_game_mode_state"));
        unlistenGameMode = await listen<boolean>("game-mode-changed", ({ payload }) => {
          setGameMode(payload);
          if (!payload) {
            void placeBall(false).then(scheduleIdle).catch(report);
          }
        });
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
      className="h-full w-full overflow-hidden bg-transparent"
      onPointerDown={(event) => {
        if (expanded && event.target === event.currentTarget) void closePanel();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") void closePanel();
      }}
    >
      <AnimatePresence mode="wait">
        {!expanded ? (
          <motion.button
            key="ball"
            type="button"
            aria-label="打开 TouchDot 快捷面板"
            title="TouchDot · 点击打开，拖动贴边"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: gameMode ? 0.08 : idle ? 0.3 : 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.94 }}
            transition={{ type: "spring", stiffness: 430, damping: 28 }}
            className="glass-ball flex h-[50px] w-[50px] items-center justify-center rounded-full border border-white/80 backdrop-blur-xl"
            onPointerEnter={() => {
              clearIdleTimer();
              if (idle) void placeBall(false).catch(report);
            }}
            onPointerLeave={scheduleIdle}
            onPointerDown={(event) => {
              startPointer.current = { x: event.screenX, y: event.screenY };
              suppressClick.current = false;
            }}
            onPointerMove={async (event) => {
              const start = startPointer.current;
              if (!start || suppressClick.current) return;
              if (Math.hypot(event.screenX - start.x, event.screenY - start.y) < 7) return;
              suppressClick.current = true;
              startPointer.current = null;
              clearIdleTimer();
              try {
                await windowHandle.startDragging();
                await snapToEdge();
              } catch (cause) {
                report(cause);
              }
            }}
            onPointerUp={() => { startPointer.current = null; }}
            onClick={() => {
              if (suppressClick.current) {
                suppressClick.current = false;
                return;
              }
              void openPanel();
            }}
          >
            <span className="h-[21px] w-[21px] rounded-full border border-white/90 bg-white/55 shadow-[inset_0_1px_2px_#fff,0_2px_5px_#426ca955]" />
          </motion.button>
        ) : (
          <motion.section
            key="panel"
            initial={{ opacity: 0, scale: 0.77 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.77 }}
            transition={{ type: "spring", stiffness: 430, damping: 32 }}
            className="glass-panel h-[280px] w-[280px] rounded-[30px] border border-white/75 p-4 text-slate-800 backdrop-blur-2xl"
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) void closePanel();
            }}
          >
            <header className="mb-3 flex items-center justify-between pl-1">
              <div>
                <div className="text-[11px] font-semibold tracking-[.16em] text-blue-700/60">TOUCHDOT</div>
                <div className="text-sm font-semibold">桌面快捷球</div>
              </div>
              <div className="flex gap-1">
                {gameModeSupported && (
                  <button type="button" aria-label="开启游戏模式" title="开启游戏模式；按 Ctrl+Alt+G 退出"
                    onClick={() => void enableGameMode()}
                    className="control-tile flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/80">
                    <Gamepad2 size={17} />
                  </button>
                )}
                <button type="button" aria-label="退出 TouchDot" title="退出 TouchDot"
                  onClick={() => void invoke("quit_app").catch(report)}
                  className="control-tile flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/80">
                  <Power size={16} />
                </button>
                <button type="button" aria-label="收起面板" onClick={() => void closePanel()}
                  className="control-tile flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/80">
                  <ChevronDown size={17} />
                </button>
              </div>
            </header>

            <div className="grid grid-cols-2 gap-2">
              <Control icon={<LockKeyhole size={18} />} label="锁屏" onClick={() => void runAction("lock")} />
              <Control icon={audio.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                label={audio.muted ? "取消静音" : "静音"} onClick={() => void toggleMute()} />
              <Control icon={<Camera size={18} />} label="截图" onClick={() => void runAction("screenshot")} />
              <Control icon={<Monitor size={18} />} label="显示桌面" onClick={() => void runAction("desktop")} />
            </div>

            <div className="control-tile mt-2 rounded-[18px] px-3 py-2.5">
              <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-600">
                <span>系统音量</span><span>{audio.volume}%</span>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" aria-label="音量减" onClick={() => changeVolume(audio.volume - 10)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-white/70"><Minus size={14} /></button>
                <input type="range" min="0" max="100" value={audio.volume}
                  aria-label="系统音量" className="h-5 min-w-0 flex-1 cursor-pointer"
                  onChange={(event) => changeVolume(Number(event.target.value))} />
                <button type="button" aria-label="音量加" onClick={() => changeVolume(audio.volume + 10)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-white/70"><Plus size={14} /></button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
      {error && expanded && (
        <div role="alert" className="absolute bottom-1 left-3 right-3 rounded-lg bg-red-950/90 px-2 py-1 text-xs text-white">{error}</div>
      )}
    </main>
  );
}

function Control({ icon, label, onClick }: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick}
      className="control-tile flex h-[65px] flex-col items-start justify-between rounded-[18px] p-2.5 text-left text-xs font-medium transition-colors hover:bg-white/80 active:scale-[.98]">
      <span className="text-blue-700">{icon}</span><span>{label}</span>
    </button>
  );
}
