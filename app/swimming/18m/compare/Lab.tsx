'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { decodeSwm5, sampleSwm5AtMediaTime, MUSCLE_GROUPS_V5, type Swm5Sample, type Swm5Stream } from '../../sessionV5'
import { constrainWall, applyEdits, parseEdits, type Edit } from '../editor'
import { atPoolPace } from '../../poolPace'
import PoseEditor from '../PoseEditor'

const Rig = dynamic(() => import('../../SwimmerWebGL'), { ssr: false })
const options = {
  smooth: '18 m · constrained',
  shoulder: 'Adaptive shoulders · trial',
  guided: 'Physics-guided timing',
  adaptive: 'Learned timing · experimental',
  residual: '18 m · original correction',
  prior: '18 m · initial estimate',
  N: 'LEON-NPU · V5.21',
  pace: 'Camera + split',
  blind: 'Camera only',
}
type Model = keyof typeof options
const modes = ['overlay','skeleton','difference','anatomy'] as const
const info = {
  smooth:'Offline smoothing and wall constraint on the 18 m correction.',
  shoulder:'Featured trial · lap 40 had the smallest shoulder-relative wrist gap of the three laps for this model. Elbow flexion is preserved.',
  guided:'Uses Physics to retime each arm separately. This visual aid cannot measure independent accuracy.',
  adaptive:'Rejected for release. Learned timing increased elbow error on these laps.',
  residual:'Original 18 m correction before smoothing or wall constraints.',
  prior:'Initial reconstruction from detections, split timing and physical assumptions.',
  N:'V5.21 with an 18 m pace adjustment. Align the pelvis to isolate posture.',
  pace:'Recorded keypoints, visibility, crop information and split pace.',
  blind:'Recorded keypoints, visibility and crop information only.',
}
const storeKey='leon.pose.v1'
const bones=[[0,1],[0,2],[1,3],[2,4],[5,6],[5,11],[6,12],[11,12],[5,7],[7,9],[9,17],[6,8],[8,10],[10,18],[11,13],[13,15],[15,19],[12,14],[14,16],[16,20]]
function Fallback({a,b}:{a:Swm5Sample;b:Swm5Sample}) {
  const x=(a.points3d[33]+a.points3d[36]+b.points3d[33]+b.points3d[36])/4
  return <svg viewBox="-2.5 -1.35 5 2.7" aria-label="Side view of joint positions">
    {[a,b].map(({points3d:p},i)=><g key={i} stroke={i?'#27d6b2':'#ffb35a'} strokeWidth={i ? .018 : .034} strokeLinecap="round">
      {bones.map(([j,k])=><line key={k+'-'+j} x1={p[3*j]-x} x2={p[3*k]-x} y1={p[3*j+1]-.2} y2={p[3*k+1]-.2}/>)}
    </g>)}
  </svg>
}
function sample(stream:Swm5Stream,frame:number,cycle:boolean) {
  return sampleSwm5AtMediaTime(stream,(frame+(cycle?Number(stream.header.sourceFrames)+1:0))/15)
}
function distance(a:Swm5Sample,b:Swm5Sample,j:number,relative=false) {
  const p=a.points3d,q=b.points3d,k=3*j
  const shoulder=3*(j%2===1?5:6)
  const gap=(axis:number)=>p[k+axis]-q[k+axis]-(relative?p[shoulder+axis]-q[shoulder+axis]:0)
  return 100*Math.hypot(gap(0),gap(1),gap(2))
}
function pair(streams:Swm5Stream[],frame:number,cycle:boolean,align:boolean,edits:Edit[],loop:number,model:Model){
  const a=sample(streams[0],frame,cycle),b=sample(streams[1],frame,cycle)
  if(!cycle) applyEdits(b,edits,loop,model,frame)
  constrainWall(b,model)
  if(align)for(let k=0;k<3;k++){
    const p=a.points3d,q=b.points3d
    const dx=(p[33+k]+p[36+k]-q[33+k]-q[36+k])/2
    for(let i=k;i<63;i+=3)q[i]+=dx
  }
  return {a,b}
}
export default function Lab(){
  const [ready,setReady]=useState(false)
  const [loop,setLoop]=useState(40)
  const [model,setModel]=useState<Model>('shoulder')
  const [mode,setMode]=useState<typeof modes[number]>('overlay')
  const [relative,setRelative]=useState(false)
  const [align,setAlign]=useState(true)
  const [cycle,setCycle]=useState(false)
  const [playing,setPlaying]=useState(false)
  const [speed,setSpeed]=useState(1)
  const [frame,setFrame]=useState(0)
  const [fallback,setFallback]=useState(false)
  const [edits,setEdits]=useState<Edit[]>([])
  const [storageError,setStorageError]=useState(false)
  const [loaded,setLoaded]=useState<{key:string;streams:Swm5Stream[]}>()
  const [error,setError]=useState(false)
  const [retry,setRetry]=useState(0)
  const key=loop+'-'+model
  const streams=loaded?.key===key ? loaded.streams : null
  const frames=streams?Number(streams[0].header[cycle?'cycleFrames':'sourceFrames']):1
  const current=useRef(0)
  function move(f:number){ current.current=f;setFrame(f) }
  function seek(f:number){ setPlaying(false);move(Math.max(0,Math.min(frames-1,Math.round(f)))) }
  useEffect(()=>{
    const params=new URLSearchParams(location.search)
    const choice=params.get('model')
    const lap=Number(params.get('lap'))
    if(choice && Object.prototype.hasOwnProperty.call(options,choice))setModel(choice as Model)
    if([36,39,40].includes(lap))setLoop(lap)
    setCycle(params.get('cycle')==='1')
    setAlign(params.has('align') ? params.get('align')==='1' : !choice)
    const view=modes.find(m=>m===params.get('view'))
    if(view)setMode(view)
    setReady(true)
    try { setEdits(parseEdits(JSON.parse(localStorage.getItem(storeKey)??'[]'))) }
    catch { setStorageError(true) }
    const hide=()=>{if(document.hidden)setPlaying(false)}
    document.addEventListener('visibilitychange',hide)
    return ()=>document.removeEventListener('visibilitychange',hide)
  },[])
  useEffect(()=>{
    if(!ready)return
    const url=new URL(location.href)
    for(const [k,v] of Object.entries({model,lap:String(loop),cycle:cycle?'1':'',align:align?'1':'0',view:mode})){
      if(v)url.searchParams.set(k,v)
      else url.searchParams.delete(k)
    }
    history.replaceState(history.state,'',url)
  },[ready,model,loop,cycle,align,mode])
  useEffect(()=>{
    if(!ready)return
    const controller=new AbortController()
    setError(false)
    Promise.all(['ref',model].map(async name=>{
      const r=await fetch('/swimming/18m/motion/'+loop+'-'+name+'.bin',{signal:controller.signal})
      if(!r.ok)throw Error('Missing replay')
      const stream=decodeSwm5(await r.arrayBuffer())
      return name==='N' ? atPoolPace(stream, loop) : stream
    })).then(data=>{
      if(controller.signal.aborted)return
      const [a,b]=data
      const fields=['sourceFrames','cycleFrames','cycleStart','cycleRoll','nFrames']
      if(fields.some(field=>!Number.isInteger(a.header[field])||a.header[field]!==b.header[field]) ||
        Number(a.header.sourceFrames)+Number(a.header.cycleFrames)+3!==a.header.nFrames ||
        a.timestampsMedia.some((t,i)=>t!==b.timestampsMedia[i]||Math.abs(t-i/15)>.0001||
        a.segmentIds[i]!==b.segmentIds[i]||a.segmentIds[i]!==loop+(i<Number(a.header.sourceFrames)?0:100)))throw Error('Unmatched replay')
      setLoaded({key,streams:data})
    }).catch(()=>{if(!controller.signal.aborted)setError(true)})
    return ()=>controller.abort()
  },[ready,key,loop,model,retry])
  useEffect(()=>{
    if(!playing||!streams)return
    const start=performance.now(),at=current.current
    let id=0
    function tick(now:number){
      const f=at+Math.max(0,now-start)*.015*speed
      if(!cycle&&f>=frames-1){move(frames-1);setPlaying(false);return}
      move(f%frames)
      id=requestAnimationFrame(tick)
    }
    id=requestAnimationFrame(tick)
    return ()=>cancelAnimationFrame(id)
  },[playing,streams,frames,cycle,speed])
  const poses=useMemo(()=>streams&&pair(streams,frame,cycle,align,edits,loop,model),[streams,frame,cycle,align,edits,loop,model])
  const modified=!cycle&&edits.some(x=>x.model===model&&x.loop===loop)
  function worst(){
    if(!streams)return
    let peak=-1,idx=0
    for(let i=0;i<frames;i++){
      const {a,b}=pair(streams,i,cycle,align,edits,loop,model)
      const gap=Math.max(distance(a,b,9,relative),distance(a,b,10,relative))
      if(gap>peak){peak=gap;idx=i}
    }
    seek(idx)
  }
  return <>
    <div className="lab-row">
      <label>Lap <select value={loop} onChange={e=>{seek(0);setLoop(+e.target.value)}}>
        {[36,39,40].map(n=><option key={n}>{n}</option>)}</select></label>
      <label>Model <select value={model} onChange={e=>{setPlaying(false);setModel(e.target.value as Model)}}>
        {Object.entries(options).map(([v,n])=><option value={v} key={v}>{n}</option>)}</select></label>
      <label><input type="checkbox" checked={align} onChange={e=>setAlign(e.target.checked)}/> Align pelvis</label>
    </div>
    <p>{info[model]} {modified&&<strong>Local edits active.</strong>}</p>
    <div className="lab-row" role="group" aria-label="View">
      {!fallback&&modes.map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}>{m}</button>)}
      <span>{fallback?'WebGL unavailable · side view':mode==='difference'?'Green ≤5 cm · yellow ≤15 cm · red >15 cm':mode==='anatomy'?'Selected anatomy only':'Orange · Physics 18 m'}</span>
    </div>
    {error?<button onClick={()=>setRetry(x=>x+1)}>Reload unavailable replay</button>:!poses?<p role="status">Loading both poses…</p>:<>
      <div className="lab-stage">
        {fallback?<Fallback {...poses}/>:<Rig wallAssist={false} sample={poses.b} isPlaying={playing}
          neutralMuscles={modified || model==='guided'} strokeLoop={cycle} comparisonMode={mode} getReference={()=>poses.a} onUnavailable={()=>setFallback(true)}/>}
      </div>
      <div className="lab-row">
        <button className="play" onClick={()=>{if(!playing&&!cycle&&frame>=frames-1)move(0);setPlaying(!playing)}}>{playing?'Pause':'Play'}</button>
        <input aria-label="Frame" type="range" min={0} step="any" max={frames-1} value={Math.min(frame,frames-1)} onChange={e=>seek(+e.target.value)}/>
        <output>{(frame/15).toFixed(2)} s</output>
        <select aria-label="Speed" value={speed} onChange={e=>setSpeed(+e.target.value)}>{[.25,.5,1].map(n=><option key={n} value={n}>{n}×</option>)}</select>
      </div>
      <div className="lab-row">
        <button onClick={()=>seek(frame-1)} aria-label="Previous frame">−1</button>
        <button onClick={()=>seek(frame+1)} aria-label="Next frame">+1</button>
        <button onClick={worst}>Largest wrist gap</button>
        <label><input type="checkbox" checked={cycle} onChange={e=>{seek(0);setCycle(e.target.checked)}}/> Stroke loop</label>
      </div>
      <p>{cycle?'Illustrative stroke in place. The seam blends nine frames. Local edits are suspended.':'Full clip stops at the end. Drag to orbit and scroll to zoom.'}</p>
      <div className="lab-row"><label>Distances <select value={relative?'shoulder':'scene'} onChange={e=>setRelative(e.target.value==='shoulder')}>
        <option value="scene">{align?'Pelvis aligned':'Pool coordinates'}</option>
        <option value="shoulder">Relative to each shoulder</option></select></label>
        {mode==='difference'&&<span>Colors use the displayed 3D positions.</span>}
      </div>
      <div className="lab-metrics">{[9,10,7,8,17,18].map((j,i)=><div key={j}>{['Left wrist','Right wrist','Left elbow','Right elbow','Left hand tip','Right hand tip'][i]}
        <strong>{distance(poses.a,poses.b,j,relative).toFixed(1)} cm</strong></div>)}</div>
      {!cycle&&<details onToggle={e=>{if(e.currentTarget.open)seek(frame)}}>
        <summary>Edit arm poses</summary>
        {storageError&&<p>Browser storage unavailable. Export your edits before leaving.</p>}
        <PoseEditor loop={loop} model={model} frame={frame} edits={edits} pause={()=>seek(frame)} seek={seek}
          onChange={next=>{setEdits(next);try{localStorage.setItem(storeKey,JSON.stringify(next))}catch{setStorageError(true)}}}/>
      </details>}
      {modified || model==='guided' ? <p>Neutral anatomy · muscle and power estimates are hidden because the pose or timing has changed.</p> : <>
      <details open><summary>Estimated muscle activation</summary>
        <p>Left and right percentages · Physics first, selected replay second. Constrained and learned arm variants inherit activation from the original correction.</p>
        <div className="lab-muscles">{MUSCLE_GROUPS_V5.map(({label},j)=><div key={j}>{label}
          {[0,1].map(s=>{const values=[poses.a,poses.b].map(x=>Math.round(x.muscles20[2*j+s]*100))
            return <div key={s}>{s?'R':'L'} {values.join(' / ')}%{values.map((v,k)=><i key={k} style={{width:v+'%'}}/>)}</div>})}
        </div>)}</div>
      </details>
      <p>Estimated mechanical power · {Math.round(poses.a.powerW)} / {Math.round(poses.b.powerW)} W. These simulations do not measure actual muscle recruitment. No heart rate or uncertainty data are shown.</p>
      </>}
    </>}
  </>
}
