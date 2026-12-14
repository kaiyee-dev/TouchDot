import {useEffect,useRef,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {Bell,ChevronDown,Settings2,Power,Camera,LockKeyhole,Monitor,Gamepad2,Music2,Play,Volume2,VolumeX,ArrowLeft} from "lucide-react";
import {WakeSlider} from "./bencho/WakeSlider";
import {LiquidToggle} from "./bencho/LiquidToggle";
import {NowPlaying,type Track} from "./bencho/NowPlaying";
import {ToastStack,type Toast} from "./bencho/ToastStack";
import {MagneticSelect} from "./bencho/MagneticSelect";
import "./bencho/bencho.css";

type Props={
  audio:{volume:number;muted:boolean}; changeVolume:(v:number)=>void;
  close:()=>void; game:()=>void; run:(a:"desktop"|"lock"|"screenshot")=>void;
  appearance:number; setAppearance:(n:number)=>void; report:(e:unknown)=>void;
  notices:Toast[]; hide:(id:number)=>void;
};
const windows=navigator.userAgent.includes("Windows");
function Clock({hour12}:{hour12:boolean}){
  const [now,setNow]=useState(new Date());
  useEffect(()=>{const t=setInterval(()=>setNow(new Date()),1000);return ()=>clearInterval(t)},[]);
  return <time><strong>{now.toLocaleTimeString(hour12?"en-US":"en-GB",{hour12,hour:"2-digit",minute:"2-digit",second:"2-digit"})}</strong>
    <small>{now.toLocaleDateString("zh-CN",{year:"numeric",month:"long",day:"numeric",weekday:"short"})}</small></time>;
}

function Player({report}:{report:Props["report"]}){
  const [track,setTrack]=useState<Track|null>(null);
  const [error,setError]=useState("");
  const seq=useRef(0);
  const pending=useRef(false);
  async function sync(action="read"){
    if(pending.current && action==="read")return;
    const id=++seq.current;
    pending.current=true;
    try{
      const next=await invoke<Track|null>("media",{action});
      if(id!==seq.current)return;
      setTrack(next);setError("");
      if(!next && action!=="read")report(windows?"已发送媒体键，请确认播放器已打开":"请先打开音乐或 Spotify");
    }catch(e){if(id===seq.current){setError("媒体服务不可用");if(action!=="read")report(e)}}
    finally{if(id===seq.current)pending.current=false}
  }
  useEffect(()=>{void sync();const t=setInterval(()=>void sync(),2000);return ()=>{clearInterval(t);seq.current++;pending.current=false}},[]);
  return track?<NowPlaying key={track.source+track.title+track.artist} track={track} command={a=>void sync(a)}/>:
    <div className="empty-player lens"><span><Music2/></span><div><b>{error||"暂无播放"}</b><small>{windows?"打开音乐应用后自动识别":"支持音乐和 Spotify"}</small></div>
      <button aria-label="播放" onClick={()=>void sync("toggle")}><Play size={18} fill="currentColor"/></button></div>;
}

export function Hub(p:Props){
  const [page,setPage]=useState<"main"|"settings"|"notifications">("main");
  const [hour12,setHour12]=useState(localStorage.getItem("hour12")==="yes");
  const [enabled,setEnabled]=useState(localStorage.getItem("notices")==="yes");
  const [system,setSystem]=useState<Toast[]>([]);
  const [status,setStatus]=useState("");
  const [detail,setDetail]=useState<Toast|null>(null);
  const [hidden,setHidden]=useState<number[]>([]);
  const [offset,setOffset]=useState(0);
  const [starting,setStarting]=useState(false);
  useEffect(()=>{
    if(!enabled||!windows)return;
    let active=true;
    async function read(){
      try{
        const rows=await invoke<Toast[]|null>("notifications");
        if(active){setSystem((rows||[]).map(t=>({...t,kind:"info"})));setStatus(rows?"":"等待系统授权，请检查 Windows 通知权限")}
      }catch(e){if(active){setSystem([]);setStatus(String(e))}}
    }
    void read();const t=setInterval(read,5000);
    return ()=>{active=false;clearInterval(t)};
  },[enabled,page]);
  async function access(){
    if(enabled){localStorage.removeItem("notices");setEnabled(false);setSystem([]);setStatus("");setDetail(null);return}
    try{await invoke("request_notifications");localStorage.setItem("notices","yes");setEnabled(true)}
    catch(e){setStatus(String(e))}
  }
  const all=[...p.notices,...system].filter(t=>!hidden.includes(t.id));
  const start=Math.min(offset,Math.max(0,Math.floor((all.length-1)/3)*3));
  return <div className="hub" data-stroke="on">
    <header><Clock hour12={hour12}/><nav>
      <button title="通知" aria-label="通知" aria-pressed={page==="notifications"} onClick={()=>{setDetail(null);setPage(page==="notifications"?"main":"notifications")}}><Bell/>{all.length>0&&<i/>}</button>
      <button title="设置" aria-label="设置" aria-pressed={page==="settings"} onClick={()=>setPage(page==="settings"?"main":"settings")}><Settings2/></button>
      <button aria-label="收起面板" onClick={p.close}><ChevronDown/></button>
    </nav></header>
    {page==="main"?<div className="home">
      <Player report={p.report}/>
      <section className="mix lens">
        <div><span>{p.audio.muted?<VolumeX/>:<Volume2/>} 系统音量</span><small>{p.audio.muted?"调整后取消静音":"拖动调节"}</small></div>
        <WakeSlider value={p.audio.volume} setValue={p.changeVolume}/>
      </section>
      {windows&&<div className="game lens"><Gamepad2/><div><b>游戏模式</b><small>Ctrl + Alt + G 退出</small></div>
        <LiquidToggle on={starting} onChange={v=>{if(v&&!starting){setStarting(true);window.setTimeout(p.game,220)}}}/></div>}
      <footer>{([["lock",LockKeyhole,"锁屏"],["screenshot",Camera,"截图"],["desktop",Monitor,"显示桌面"]] as const).map(([a,Icon,name])=><button key={a} className="lens" onClick={()=>p.run(a)}><Icon/>{name}</button>)}</footer>
    </div>:<div className="sub">
      <button className="back" onClick={()=>detail&&page==="notifications"?setDetail(null):setPage("main")}><ArrowLeft/>{page==="settings"?"设置":"通知中心"}</button>
      {page==="settings"?<>
        <div className="setting lens">时间格式<div>{[false,true].map(v=><button key={String(v)} aria-pressed={hour12===v} onClick={()=>{localStorage.setItem("hour12",v?"yes":"no");setHour12(v)}}>{v?12:24} 小时</button>)}</div></div>
        <div className="setting lens"><div>玻璃外观<small>{["跟随背景反色","浅色","深色"][p.appearance]}</small></div><MagneticSelect sel={p.appearance} setSel={p.setAppearance}/></div>
        <button className="quit lens" onClick={()=>void invoke("quit_app").catch(p.report)}><Power/>退出 TouchDot</button>
      </>:detail?<article className="lens"><b>{detail.title}</b><p>{detail.body}</p></article>:<>
        {windows&&<button className="access" onClick={()=>void access()}>{enabled?"停止读取系统通知":"允许读取 Windows 通知"}</button>}
        {status&&<small role="status">{status}</small>}
        {all.length?<ToastStack stack={all.slice(start,start+3)} onRead={setDetail} onDismiss={id=>{setHidden(a=>[...a,id]);p.hide(id)}}/>:<p className="empty">暂无通知</p>}
        {all.length>3&&<div className="pager"><button disabled={!start} onClick={()=>setOffset(start-3)}>上一页</button>{1+start/3} / {Math.ceil(all.length/3)}<button disabled={start+3>=all.length} onClick={()=>setOffset(start+3)}>下一页</button></div>}
      </>}
    </div>}
  </div>
}
