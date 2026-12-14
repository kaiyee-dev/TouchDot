import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Bell,
  ChevronDown,
  Settings,
  Power,
  Camera,
  LockKeyhole,
  Monitor,
  Gamepad2,
  Music2,
  Play,
  Volume2,
  VolumeX,
  ArrowLeft,
  Pause,
  ChevronUp,
  SkipBack,
  SkipForward,
  Heart,
  Sun,
  Moon,
  Contrast,
} from "lucide-react";
import { WakeSlider } from "./bencho/WakeSlider";
import { Fusion, MercuryFilter } from "./Fusion";
import { type Track } from "./bencho/NowPlaying";
import { ToastStack, type Toast } from "./bencho/ToastStack";

import "./bencho/bencho.css";

type Props = {
  audio: { volume: number; muted: boolean };
  changeVolume: (v: number) => void;
  close: () => void;
  game: () => void;
  run: (a: "desktop" | "lock" | "screenshot") => void;
  appearance: number;
  setAppearance: (n: number) => void;
  report: (e: unknown) => void;
  notices: Toast[];
  hide: (id: number) => void;
};
const windows = navigator.userAgent.includes("Windows");
function Clock({ hour12 }: { hour12: boolean }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <time>
      <strong>
        {now.toLocaleTimeString(hour12 ? "en-US" : "en-GB", {
          hour12,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })}
      </strong>
      <small>
        {now.toLocaleDateString("zh-CN", {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: "short",
        })}
      </small>
    </time>
  );
}

function Player({
  report,
  open,
  expand,
}: {
  report: Props["report"];
  open: boolean;
  expand: () => void;
}) {
  const [track, setTrack] = useState<Track | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const sending = useRef(false);
  const reading = useRef(false);
  const holdUntil = useRef(0);
  const refresh = useRef<number | undefined>(undefined);
  async function sync(action = "read") {
    const read = action === "read";
    if (
      sending.current ||
      (read && (reading.current || Date.now() < holdUntil.current))
    )
      return;
    const id = ++seq.current;
    if (read) reading.current = true;
    else {
      sending.current = true;
      setBusy(true);
      clearTimeout(refresh.current);
    }
    try {
      const next = await invoke<Track | null>("media", {
        action,
        source: read ? null : (track?.source ?? null),
      });
      if (id !== seq.current) return;
      if (read) {
        setTrack(next);
        setError("");
      } else if (next) {
        setTrack({
          ...next,
          playing:
            action === "play"
              ? true
              : action === "pause"
                ? false
                : next.playing,
        });
      } else setError("请先打开播放器");
    } catch (e) {
      if (id === seq.current) {
        setError("媒体服务不可用");
        if (!read) report(e);
      }
    } finally {
      if (read) reading.current = false;
      else if (id === seq.current) {
        sending.current = false;
        setBusy(false);
        holdUntil.current = Date.now() + 300;
        refresh.current = window.setTimeout(() => void sync(), 350);
      }
    }
  }
  useEffect(() => {
    void sync();
    const t = setInterval(() => void sync(), 1800);
    return () => {
      clearInterval(t);
      clearTimeout(refresh.current);
      seq.current++;
      reading.current = false;
    };
  }, []);
  const playing = track?.playing;
  const toggle = {
    name: playing ? "暂停" : "播放",
    icon: playing ? (
      <Pause fill="currentColor" />
    ) : (
      <Play fill="currentColor" />
    ),
    run: () => void sync(!track ? "toggle" : playing ? "pause" : "play"),
    disabled: busy,
    selected: true,
  };
  const favKey =
    track &&
    "touchdot.favorite." +
      track.source +
      "|" +
      track.artist +
      "|" +
      track.title;
  const [fav, setFav] = useState(false);
  useEffect(
    () => setFav(!!favKey && localStorage.getItem(favKey) === "1"),
    [favKey],
  );
  const time = (v: number) =>
    Math.floor(v / 60) + ":" + String(Math.floor(v % 60)).padStart(2, "0");
  const total = Math.max(0, track?.duration || 0);
  const pos = Math.min(total, Math.max(0, track?.position || 0));
  return (
    <section className="music" data-open={open}>
      <div className="song">
        <button
          className="title"
          aria-label={open ? "收起歌曲" : "展开歌曲"}
          aria-expanded={open}
          onClick={expand}
        >
          <span className="cover">
            {track?.cover ? <img src={track.cover} alt="" /> : <Music2 />}
          </span>
          <span className="metadata">
            <b>{track?.title || track?.source || error || "暂无播放"}</b>
            <small>
              {track?.artist || track?.source || "打开音乐应用后自动识别"}
            </small>
          </span>
          {open ? <ChevronUp /> : null}
        </button>
        {!open && <Fusion name="音乐" items={[toggle]} size={46} />}
      </div>
      {open && (
        <>
          <div className="timeline">
            <progress value={pos} max={total || 1} />
            <div>
              {time(pos)}
              <span>{total ? time(total) : "–:––"}</span>
            </div>
          </div>
          <Fusion
            name="播放控制"
            size={47}
            gap={17}
            items={[
              {
                name: "上一首",
                icon: <SkipBack />,
                run: () => void sync("previous"),
                disabled: busy || !track,
              },
              toggle,
              {
                name: "下一首",
                icon: <SkipForward />,
                run: () => void sync("next"),
                disabled: busy || !track,
              },
              {
                name: "收藏",
                icon: <Heart fill={fav ? "currentColor" : "none"} />,
                disabled: !track,
                run: () => {
                  if (favKey) {
                    localStorage.setItem(favKey, fav ? "0" : "1");
                    setFav(!fav);
                  }
                },
              },
            ]}
          />
        </>
      )}
    </section>
  );
}

function Volume({
  audio,
  changeVolume,
}: Pick<Props, "audio" | "changeVolume">) {
  const panel = useRef<HTMLElement>(null);
  const current = useRef(audio.volume);
  const write = useRef(changeVolume);
  current.current = audio.volume;
  write.current = changeVolume;
  useEffect(() => {
    const el = panel.current!;
    let remainder = 0;
    function wheel(e: WheelEvent) {
      if (
        e.ctrlKey ||
        e.metaKey ||
        !e.deltaY ||
        Math.abs(e.deltaX) > Math.abs(e.deltaY)
      )
        return;
      e.preventDefault();
      if (Math.sign(remainder) !== Math.sign(e.deltaY)) remainder = 0;
      remainder += e.deltaMode ? Math.sign(e.deltaY) * 100 : e.deltaY;
      const steps = Math.trunc(remainder / 50);
      remainder -= steps * 50;
      const next = Math.max(
        0,
        Math.min(100, current.current - Math.max(-6, Math.min(6, steps))),
      );
      if (next !== current.current) {
        current.current = next;
        write.current(next);
      }
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  return (
    <section ref={panel} className="mix" title="滚轮或拖动调节音量">
      {audio.muted || !audio.volume ? <VolumeX /> : <Volume2 />}
      <WakeSlider value={audio.volume} setValue={changeVolume} bars={27} />
    </section>
  );
}

export function Hub(p: Props) {
  const [page, setPage] = useState<"main" | "settings" | "notifications">(
    "main",
  );
  const [hour12, setHour12] = useState(
    localStorage.getItem("hour12") === "yes",
  );
  const [enabled, setEnabled] = useState(
    localStorage.getItem("notices") === "yes",
  );
  const [system, setSystem] = useState<Toast[]>([]);
  const [status, setStatus] = useState("");
  const [detail, setDetail] = useState<Toast | null>(null);
  const [hidden, setHidden] = useState<number[]>([]);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (!enabled || !windows) return;
    let active = true;
    async function read() {
      try {
        const rows = await invoke<Toast[] | null>("notifications");
        if (active) {
          setSystem((rows || []).map((t) => ({ ...t, kind: "info" })));
          setStatus(rows ? "" : "等待系统授权，请检查 Windows 通知权限");
        }
      } catch (e) {
        if (active) {
          setSystem([]);
          setStatus(String(e));
        }
      }
    }
    void read();
    const t = setInterval(read, 5000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [enabled, page]);
  async function access() {
    if (enabled) {
      localStorage.removeItem("notices");
      setEnabled(false);
      setSystem([]);
      setStatus("");
      setDetail(null);
      return;
    }
    try {
      await invoke("request_notifications");
      localStorage.setItem("notices", "yes");
      setEnabled(true);
    } catch (e) {
      setStatus(String(e));
    }
  }
  const all = [...p.notices, ...system].filter((t) => !hidden.includes(t.id));
  const start = Math.min(
    offset,
    Math.max(0, Math.floor((all.length - 1) / 3) * 3),
  );
  return (
    <div className="hub" data-stroke="on">
      <MercuryFilter />
      <header>
        <Clock hour12={hour12} />
        <Fusion
          name="导航"
          size={38}
          gap={10}
          items={[
            {
              name: "通知",
              icon: <Bell />,
              selected: page === "notifications",
              badge: all.length > 0,
              run: () => {
                setDetail(null);
                setPage(page === "notifications" ? "main" : "notifications");
              },
            },
            {
              name: "设置",
              icon: <Settings />,
              selected: page === "settings",
              run: () => setPage(page === "settings" ? "main" : "settings"),
            },
            { name: "收起面板", icon: <ChevronDown />, run: p.close },
          ]}
        />
      </header>
      {page === "main" ? (
        <div className="home">
          <Player
            report={p.report}
            open={open}
            expand={() => setOpen((v) => !v)}
          />
          <Volume audio={p.audio} changeVolume={p.changeVolume} />
          {!open && (
            <Fusion
              name="快捷操作"
              labels
              size={54}
              gap={windows ? 22 : 38}
              items={[
                ...(windows
                  ? [
                      {
                        name: "游戏模式",
                        hint: "游戏模式 · Ctrl + Alt + G 退出",
                        icon: <Gamepad2 />,
                        selected: starting,
                        run: () => {
                          if (!starting) {
                            setStarting(true);
                            window.setTimeout(p.game, 220);
                          }
                        },
                      },
                    ]
                  : []),
                {
                  name: "截图",
                  icon: <Camera />,
                  run: () => p.run("screenshot"),
                },
                {
                  name: "桌面",
                  icon: <Monitor />,
                  run: () => p.run("desktop"),
                },
                {
                  name: "锁屏",
                  icon: <LockKeyhole />,
                  run: () => p.run("lock"),
                },
              ]}
            />
          )}
        </div>
      ) : (
        <div className="sub">
          <div className="back">
            <Fusion
              name="返回导航"
              size={36}
              items={[
                {
                  name: "返回",
                  icon: <ArrowLeft />,
                  run: () =>
                    detail && page === "notifications"
                      ? setDetail(null)
                      : setPage("main"),
                },
              ]}
            />
            {page === "settings" ? "设置" : "通知中心"}
          </div>
          {page === "settings" ? (
            <>
              <div className="setting">
                时间格式
                <Fusion
                  name="时间格式"
                  size={48}
                  gap={18}
                  items={[false, true].map((v) => ({
                    name: (v ? "12" : "24") + " 小时",
                    icon: v ? "12h" : "24h",
                    selected: hour12 === v,
                    run: () => {
                      localStorage.setItem("hour12", v ? "yes" : "no");
                      setHour12(v);
                    },
                  }))}
                />
              </div>
              <div className="setting">
                <div>
                  玻璃外观
                  <small>
                    {["跟随背景反色", "浅色", "深色"][p.appearance]}
                  </small>
                </div>
                <Fusion
                  name="玻璃外观"
                  size={48}
                  gap={18}
                  items={["自动", "浅色", "深色"].map((name, i) => ({
                    name,
                    icon: [<Contrast />, <Sun />, <Moon />][i],
                    selected: p.appearance === i,
                    run: () => p.setAppearance(i),
                  }))}
                />
              </div>
              <div className="setting">
                退出 TouchDot
                <Fusion
                  name="应用"
                  size={44}
                  items={[
                    {
                      name: "退出 TouchDot",
                      icon: <Power />,
                      run: () => void invoke("quit_app").catch(p.report),
                    },
                  ]}
                />
              </div>
            </>
          ) : detail ? (
            <article className="lens">
              <b>{detail.title}</b>
              <p>{detail.body}</p>
            </article>
          ) : (
            <>
              {windows && (
                <div className="pager">
                  {enabled ? "停止读取系统通知" : "允许读取 Windows 通知"}
                  <Fusion
                    name="通知权限"
                    size={38}
                    items={[
                      {
                        name: "系统通知",
                        icon: <Bell />,
                        selected: enabled,
                        run: () => void access(),
                      },
                    ]}
                  />
                </div>
              )}
              {status && <small role="status">{status}</small>}
              {all.length ? (
                <ToastStack
                  stack={all.slice(start, start + 3)}
                  onRead={setDetail}
                  onDismiss={(id) => {
                    setHidden((a) => [...a, id]);
                    p.hide(id);
                  }}
                />
              ) : (
                <p className="empty">暂无通知</p>
              )}
              {all.length > 3 && (
                <div className="pager">
                  {1 + start / 3} / {Math.ceil(all.length / 3)}
                  <Fusion
                    name="翻页"
                    size={38}
                    items={[
                      {
                        name: "上一页",
                        icon: <ChevronUp />,
                        disabled: !start,
                        run: () => setOffset(start - 3),
                      },
                      {
                        name: "下一页",
                        icon: <ChevronDown />,
                        disabled: start + 3 >= all.length,
                        run: () => setOffset(start + 3),
                      },
                    ]}
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
