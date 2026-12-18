import React, {useLayoutEffect, useRef, useState} from 'react';
import {
  AbsoluteFill, Audio, Composition, Easing, Img, Sequence, cancelRender, continueRender,
  delayRender, interpolate, registerRoot, staticFile, useCurrentFrame, useVideoConfig,
} from 'remotion';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/noto-sans-jp';
import film from '../timeline.json';

const ja=film.locale==='ja';
const japaneseFont='800 48px "Noto Sans JP Variable"';
const typeface='"DM Sans Variable", "Noto Sans JP Variable", sans-serif';

// Each page renders frames out of order. Wait for Japanese glyphs on that page
// before the first capture, including the UI labels outside measured text boxes.
function JapaneseFonts() {
  const [handle]=useState(()=>delayRender('Load Japanese interface type'));
  useLayoutEffect(()=>{
    const labels='枚のスクショ本紹介動画秒でにつき行声を作ってプレビューナレーション字幕編集用プロジェクト画像';
    const script=film.shots.map(s=>s.text+s.title+(s.subtitle??'')).join('');
    document.fonts.load(japaneseFont,labels+script+film.product+film.feature)
      .then(()=>continueRender(handle)).catch(cancelRender);
  },[handle]);
  return null;
}

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'};
const ease = (f, from, to) => interpolate(f,[from,to],[0,1],{...clamp,easing:Easing.out(Easing.cubic)});

// Measure the loaded font in Chromium, including fallback glyphs. Reject overflow
// rather than truncating a word or spilling into the adjacent product artwork.
function Fit({children,width,height,size,min,wrap=false,style}) {
  const ref = useRef(null);
  const [handle] = useState(() => delayRender('Measure type'));
  useLayoutEffect(() => {
    let active = true;
    async function fit() {
      const el = ref.current;
      await document.fonts.load('700 48px "DM Sans Variable"');
      if (ja) await document.fonts.load(japaneseFont,String(children));
      if (!active) return;
      for (let px=size; px>=min; px-=2) {
        el.style.fontSize=px+'px';
        if (el.scrollWidth<=width && el.scrollHeight<=height) return continueRender(handle);
      }
      cancelRender(new Error('Text does not fit safely. Shorten the title, product name or caption.'));
    }
    fit().catch(cancelRender);
    return () => {active=false;};
  },[children,handle,width,height,size,min]);
  return <div ref={ref} style={{width,lineHeight:1.12,whiteSpace:wrap?'normal':'pre',
    overflowWrap:wrap?'anywhere':'normal',fontSize:size,...style}}>{children}</div>;
}

const paper='#fffcf1', black='#101019', blue='#3046f5', lime='#dcff55', peach='#ff956f';
const pos=(left,top,width,height)=>({position:'absolute',left,top,width,height});
const flex={display:'flex',alignItems:'center',justifyContent:'center'};
const mono={fontFamily:'"Liberation Mono", "Courier New", monospace',fontWeight:700};
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=(f,a,b)=>interpolate(f,[a,b],[0,1],{...clamp,easing:Easing.inOut(Easing.cubic)});
const pop=(f,d=13)=>{
  const t=Math.min(Math.max(f/d,0),1)-1;
  return 1+2.5*t*t*t+1.5*t*t;
};

function Brand({dark=false}) {
  const {width}=useVideoConfig();
  return <div style={{...pos(width===1080?68:85,width===1080?105:51,width-155,64),
    display:'flex',gap:14,alignItems:'center',color:dark?paper:black}}>
    {film.logo && <Img src={staticFile(film.logo)} style={{width:64,height:64,objectFit:'contain'}}/>}
    <Fit width={width===1080?780:1000} height={68} size={48} min={24}
      style={{letterSpacing:'-.055em',fontWeight:850}}>{film.product}</Fit>
  </div>;
}

function Burst({size,text,angle=0,background=lime}) {
  const points=Array.from({length:36},(_,i)=>{
    const r=i%2 ? 44:50;
    return [50+r*Math.cos(i*Math.PI/18),50+r*Math.sin(i*Math.PI/18)].join(',');
  }).join(' ');
  return <div style={{...flex,width:size,height:size,transform:`rotate(${angle}deg)`,position:'relative'}}>
    <svg style={pos(0,0,size,size)} viewBox="0 0 100 100"><polygon points={points} fill={background}/></svg>
    <div style={{position:'relative',fontSize:size*(ja ? .263 : .305),fontWeight:960,letterSpacing:'-.08em',
      color:black,transform:'rotate(-10deg)'}}>{text}</div>
  </div>;
}

function Screen({shot,w,h,point=null,full=false}) {
  const [x,y,cw,ch]=full?[0,0,shot.width,shot.height]:shot.crop;
  const r=Math.min(w/cw,h/ch);
  return <div style={{width:cw*r,height:ch*r,position:'relative',overflow:'hidden'}}>
    <Img src={staticFile(shot.image)} style={pos(-x*r,-y*r,shot.width*r,shot.height*r)}/>
    {point && <svg style={{...pos((point[0]-x)*r-4,(point[1]-y)*r-4,54,62),
      filter:'drop-shadow(0 3px 3px #15132255)'}} viewBox="0 0 54 62">
      <path d="M5 5L48 33L28 35L19 54Z" stroke="white" strokeWidth="4" strokeLinejoin="round" fill={black}/>
    </svg>}
  </div>;
}

function Arrow({size=44,color=black,up=false}) {
  return <svg width={size} height={size} viewBox="0 0 40 40" style={{transform:up?'rotate(-90deg)':undefined}}>
    <path d="M5 20H34 M22 7L35 20L22 33" fill="none" stroke={color} strokeWidth="4" strokeLinecap="round"/>
  </svg>;
}

// One continuous move from loose image files to a filmstrip, then into the prompt.
function Hook({f,n,v,W}) {
  const join=smooth(f,43,61), away=smooth(f,n-16,n);
  const y=v?930:580;
  const gap=v?314:506;
  const w=v?324:504;
  return <AbsoluteFill style={{background:blue,color:paper,overflow:'hidden'}}>
    <Brand dark/>
    <div style={{...pos(0,v?280:125,W,v?280:185),...flex,
      transform:`translateY(${-180*away}px)`,opacity:1-away}}>
      {(ja?['3枚のスクショ','1本の紹介動画']:['3 screenshots','1 product demo']).map((s,i)=>{
        const k=smooth(f,44+i*2,56+i*2);
        return <div key={s} style={{position:'absolute',fontSize:ja?(v?128:137):v?(i?116:138):(i?162:172),
          whiteSpace:'nowrap',fontWeight:ja?900:850,letterSpacing:ja?'-.046em':'-.075em',lineHeight:1,
          transform:`translateY(${i?150*(1-k):-140*k}px) scale(${i?.88+.12*k:1+f*.00065})`,
          opacity:i?k:1-k}}>{s}</div>;
      })}
    </div>
    <div style={{...pos(-500,y-w*.43-50,W+1000,w*.86+100),background:black,opacity:join,
      transform:`rotate(-4deg) scaleY(${join}) translateY(${-1000*away}px)`}}>
      {[12,w*.86+52].map(top=><div key={top} style={{...pos(-f*1.6,top,W+1600,27),
        background:'repeating-linear-gradient(90deg,#fff9ed 0 37px,transparent 37px 74px)'}}/>)}
    </div>
    {film.shots.map((shot,i)=>{
      const enter=pop(f-4-i*6);
      const angle=(i-1)*(v?11:8);
      const x=(i-1)*gap*(1+.08*join);
      const lift=(i===1?-1:1)*(v?65:30)*(1-join);
      const cy=y+lift-join*x*.07+7*Math.sin(i+f/13);
      const a=angle*(1-join)-join*4;
      return <div key={i} style={{...pos(W/2+x-w/2,cy-w*.4,w,w*.8),background:'white',
        borderRadius:24,boxShadow:'0 22px 50px -16px #09093277',overflow:'hidden',
        transform:`perspective(1700px) translateY(${(1-enter)*105-(800+i*100)*away}px) rotate(${a+(1-enter)*6}deg) scale(${.83+.17*enter-.2*away})`,
        opacity:.60+.4*enter}}>
        <div style={{...pos(0,0,w,w*.66),...flex,background:'#edeeff'}}>
          <Screen shot={shot} w={w} h={w*.66} full/>
        </div>
        <div style={{...pos(0,w*.66,w,w*.14),...flex,justifyContent:'flex-start',paddingLeft:30,
          ...mono,fontSize:v?26:29,color:black,gap:15}}>
          <div style={{background:[peach,blue,'#9b6dff'][i],width:18,height:18,borderRadius:'50%'}}/>
          0{i+1}.png
        </div>
      </div>;
    })}
    <div style={{...pos(v?630:1450,v?1050:595),transform:`rotate(${-19+pop(f-52)*30}deg) scale(${pop(f-52)*(1-away)})`}}>
      <Burst size={v?312:310} text={ja?'15秒':'15s'} angle={f*.06-4}/>
    </div>
    {v && <div style={{...pos(70,580,940),textAlign:'center',fontSize:42,...mono,
       opacity:1-away}}>$aniwaffle-remotion</div>}
  </AbsoluteFill>;
}

function Prompt({f,n,v,W}) {
  const send=pop(f-n+12,9);
  const close=smooth(f,n-9,n);
  const scale=1.08-.08*ease(f,0,25)+.05*smooth(f,80,n);
  const w=v?964:1550, h=v?1020:644;
  const command='$aniwaffle-remotion';
  const typed=Math.min(command.length,Math.floor(ease(f,1,32)*command.length));
  const cmdFont=v?61:68;
  return <AbsoluteFill style={{background:paper,color:black,overflow:'hidden'}}>
    <div style={{...pos(0,v?155:52,W),...flex,fontWeight:840,letterSpacing:'-.07em',
      fontSize:v?104:92,transform:`translateY(${-120*(1-ease(f,0,12))}px)`}}>
      <span>{ja?'Codexで':'In Codex'}</span><span style={{color:blue,margin:'0 30px'}}>↘</span>
      <span style={{fontSize:v?40:42,fontWeight:650,letterSpacing:'-.04em'}}>{ja?'1枚につき1行':'One line per shot'}</span>
    </div>
    <div style={{...pos((W-w)/2,v?366:203,w,h),background:'white',borderRadius:52,
      boxShadow:'0 50px 100px -50px #13142552,0 0 0 3px #14151f17',transformOrigin:'50% 55%',
      transform:`perspective(2800px) translateY(${75*(1-ease(f,0,13))}px) rotateX(${-9*(1-ease(f,0,21))}deg) scale(${scale})`}}>
      <div style={{...pos(v?44:64,44),...mono,color:blue,fontSize:cmdFont,
        letterSpacing:'-.066em',display:'flex',alignItems:'center'}}>
        {command.slice(0,typed)}
        {typed<command.length && <div style={{background:blue,width:8,height:cmdFont}}/>}
      </div>
      <div style={{...pos(v?44:66,v?129:136),fontSize:ja?(v?43:53):v?48:55,letterSpacing:'-.05em',
        fontWeight:660,opacity:ease(f,16,24)}}>{ja?'Aniwaffleの声で15秒の紹介動画を作って。':'Make a 15s demo with Aniwaffle.'}</div>
      {film.shots.map((shot,i)=>{
        const p=pop(f-24-i*7), t=ease(f,55+i*10,68+i*10);
        const top=(v?235:229)+i*(v?205:103);
        const key=i===2?smooth(f,99,107):0;
        return <div key={i} style={{...pos(v?32:45,top,w-(v?64:90),v?192:96),
          display:'flex',alignItems:'center',gap:v?21:34,background:key?`rgba(216,255,78,${key})`:'#f3f4f8',
          borderRadius:22,paddingLeft:v?18:23,opacity:Math.min(p,1),
          transform:`translateX(${(1-p)*124}px)`}}>
          <div style={{...flex,width:v?120:114,height:72,background:'white',borderRadius:8,overflow:'hidden'}}>
            <Screen shot={shot} w={114} h={72} full/>
          </div>
          <span style={{...mono,fontSize:v?27:29,color:'#474b5b'}}>0{i+1}</span>
          <div style={{clipPath:`inset(0 ${100*(1-t)}% 0 0)`}}>
            <Fit width={v?600:1140} height={v?167:90} size={ja?(v?43:39):v?43:42} min={v?30:26} wrap
              style={{fontWeight:ja?650:590,letterSpacing:'-.033em',lineHeight:ja?1.26:1.12,lineBreak:'strict',textWrap:ja?'balance':'wrap'}}>{shot.text}</Fit>
          </div>
        </div>;
      })}
      <div style={{...pos(v?58:65,h-(v?114:89)),fontSize:v?65:56,lineHeight:1}}>+</div>
      <div style={{...pos(w-132,h-(v?138:99),v?98:78,v?98:78),...flex,background:blue,
        borderRadius:100,transform:`scale(${1+send*.15})`}}><Arrow color="white" up size={50}/></div>
    </div>
    <div style={{...pos(W/2+w*.43-180,(v?1286:786)-180,360,360),borderRadius:500,
      background:blue,transform:`scale(${close*11})`}}/>
  </AbsoluteFill>;
}

function Wave({shot,frame,w,h}) {
  const bars=shot.envelope;
  const offset=frame-shot.start;
  return <div style={{...flex,width:w,height:h,position:'relative',justifyContent:'space-between'}}>
    {bars.map((peak,i)=><div key={i} style={{width:w/bars.length*.65,borderRadius:6,
      height:Math.max(5,Math.sqrt(peak)*h*.84),background:i<=offset?lime:'#6471a1'}}/>)}
    <div style={{...pos(w*Math.max(0,Math.min(1,offset/bars.length)),-3,4,h+6),background:'white'}}/>
  </div>;
}

function Result({f,n,v,W,shot,frame}) {
  const entering=pop(f,13), zoom=smooth(f,39,58);
  const exit=smooth(f,n-65,n-52);
  const w=v?925:1470,h=v?1090:675;
  return <AbsoluteFill style={{background:blue,color:paper}}>
    <div style={{...pos((W-w)/2,v?241:112,w,h),background:black,borderRadius:46,overflow:'hidden',
      boxShadow:'0 48px 104px -40px #09031699',transform:`translateY(${(1-entering)*120-850*exit}px) scale(${.86+.14*entering+zoom*.035})`,opacity:1-exit}}>
      <div style={{...pos(0,0,w,100),...flex,gap:20,...(ja?{fontWeight:750}:mono),fontSize:v?36:32}}>
        <div style={{width:21,height:21,borderRadius:22,background:lime}}/>{ja?'プレビュー':'product.mp4'}
      </div>
      <div style={{...pos(30,99,w-60,v?625:355),background:'#e7eaff',borderRadius:26,...flex,overflow:'hidden'}}>
        <div style={{...pos(-70,-280,w+120,1100),background:'radial-gradient(ellipse,#95afff,#eff0ff 68%)'}}/>
        {film.shots.map((s,i)=>{
          const side=i-1;
          const posX=side*(v?344:426);
          const active=i===2;
          const entered=ease(f,i*4,12+i*4);
          return <div key={i} style={{position:'absolute',background:'white',padding:14,
            borderRadius:26,boxShadow:'0 20px 50px #1c1e5d30',zIndex:active?3:i,
            transform:`translateX(${mix(posX,active?0:posX-680,zoom)}px) translateY(${(1-entered)*300}px)
            rotate(${side*6*(1-zoom)}deg) scale(${active?1+zoom*.11:1-zoom*.14})`,
            opacity:active?1:1-zoom}}>
            <Screen shot={s} w={ja&&active?(v?664:780):v?540:470} h={v?432:266}/>
          </div>;
        })}
      </div>
      <div style={{...pos(55,v?789:487,w-110),display:'flex',alignItems:'center',justifyContent:'space-between'}}>
        <span style={{fontSize:ja&&v?36:v?46:39,fontWeight:760,letterSpacing:'-.04em'}}>{ja?'ナレーション　Aniwaffle'+(film.voice==='builtin_voice_051'?' / Maki':''):'Aniwaffle voiceover'}</span>
        <span style={{...mono,fontSize:28,color:lime}}>{(frame/30).toFixed(2)} / 15.00</span>
      </div>
      <div style={pos(55,v?891:555)}><Wave w={w-110} h={v?122:72} frame={frame} shot={shot}/></div>
    </div>
    <div style={{...pos(0,v?325:118,W,v?980:636),...flex,flexDirection:'column',
      transform:`scale(${.91+.09*pop(f-n+63)}) translateY(${140*(1-exit)}px)`,opacity:exit}}>
      {film.logo && <Img src={staticFile(film.logo)} style={{width:v?218:170,height:v?218:170,
        objectFit:'contain',marginBottom:v?45:25,transform:`rotate(${-12*(1-pop(f-n+51))}deg)`}}/>}
      <div style={{fontSize:v?94:158,fontWeight:830,letterSpacing:'-.072em',lineHeight:1.2}}>$aniwaffle-remotion</div>
      <div style={{display:'flex',gap:v?16:25,marginTop:v?70:43}}>
        {(ja?['動画 MP4','字幕 SRT','編集用プロジェクト']:['MP4','SRT','Editable project']).map((s,i)=>
          <div key={s} style={{...flex,background:i===2?lime:paper,color:black,borderRadius:99,
            fontSize:ja?(v?36:50):v?40:50,letterSpacing:'-.035em',fontWeight:720,padding:v?'17px 29px':'17px 41px',
            transform:`scale(${pop(f-n+53-3*i)})`}}>{s}</div>)}
      </div>
    </div>
  </AbsoluteFill>;
}

// Normal product films leave out the skill tutorial and keep the user's own brand.
function Product({shot,index,f,n,v,W}) {
  const front=index!==1, dark=index===2;
  const p=ease(f,0,15),leave=smooth(f,n-8,n);
  const [x,y,w,h]=shot.crop;
  const maxW=v?882:1010, maxH=v?600:630;
  const scale=Math.min(maxW/w,maxH/h);
  const cam=1-.075*(1-p)+.04*f/n;
  const move=smooth(f,n*.32,n*.58);
  const point=shot.focus?.map((t,i)=>mix((shot.via??shot.focus)[i],t,move));
  const tx=front?93:1180;
  return <AbsoluteFill style={{background:[paper,lime,blue][index],color:dark?paper:black,overflow:'hidden'}}>
    <Brand dark={dark}/>
    {film.feature && <div style={pos(v?65:1090,v?185:62)}>
      <Fit width={v?930:738} height={70} size={39} min={24}
        style={{fontWeight:660,textAlign:v?'left':'right'}}>{film.feature}</Fit>
    </div>}
    <div style={{...pos(v?70:tx,v?291:258,v?940:654,v?389:421),display:'flex',
      flexDirection:'column',justifyContent:'center',transform:`translateY(${67*(1-p)-50*leave}px)`}}>
      <div style={{...mono,fontSize:34,marginBottom:24,color:dark?lime:blue}}>0{index+1} / 03</div>
      <Fit width={v?940:646} height={v?313:355} size={v?135:146} min={44}
        style={{fontWeight:880,lineHeight:1.01,letterSpacing:'-.065em'}}>{shot.title}</Fit>
    </div>
    <div style={{...pos((v?W/2:front?1315:590)-w*scale/2,(v?1050:498)-h*scale/2,w*scale,h*scale),
      transform:`translateX(${(1-p)*90-leave*130}px) rotate(${(front?1:-1)*(1-p)*5}deg) scale(${cam})`}}>
      <div style={{position:'absolute',inset:-22,background:'white',borderRadius:36,
        boxShadow:'0 40px 100px -28px #11122a44,0 0 0 2px #11122a12'}}/>
      <Screen shot={shot} w={maxW} h={maxH} point={f>12 && f<n*.83?point:null}/>
    </div>
  </AbsoluteFill>;
}

function Subtitle({shot,frame,v,W}) {
  const cue=shot.cues.find(c=>frame>=c.start && frame<c.end);
  if (!cue) return null;
  const w=W-(v?204:230);
  return <div style={{...pos(0,v?1455:866,W,v?253:162),...flex}}>
    <div style={{padding:v?'15px 27px':'13px 31px',background:black,borderRadius:24,color:'#fff'}}>
      <Fit key={cue.start} width={w} height={v?207:130} size={v?68:64} min={v?32:36} wrap
        style={{maxWidth:w,width:'fit-content',fontWeight:660,letterSpacing:'-.035em',
          lineHeight:1.09,textAlign:'center',textWrap:'balance'}}>{cue.text}</Fit>
    </div>
  </div>;
}

function Film() {
  const {width:W}=useVideoConfig();
  const v=W===1080;
  const frame=useCurrentFrame();
  const index=film.shots.findIndex(s=>frame>=s.from && frame<s.until);
  const shot=film.shots[index];
  const scene={v,W,index,shot,frame,f:frame-shot.from,n:shot.until-shot.from};
  const Layer=film.showPrompt?[Hook,Prompt,Result][index]:Product;
  return <AbsoluteFill lang={ja?'ja':'en'} style={{fontFamily:typeface,background:paper}}>
    {ja && <JapaneseFonts/>}
    <Layer {...scene} key={index}/>
    <Subtitle shot={shot} frame={frame} v={v} W={W}/>
    {film.music && <Audio src={staticFile('score.wav')}/>}
    {film.shots.map(s=><Sequence key={s.start} from={s.start} durationInFrames={s.end-s.start} layout="none">
      <Audio src={staticFile(s.file)}/>
    </Sequence>)}
  </AbsoluteFill>;
}

function Root() {
  const props={component:Film,durationInFrames:film.frames,fps:film.fps};
  return <>
    <Composition {...props} id="ProductShort" width={1920} height={1080}/>
    <Composition {...props} id="VerticalShort" width={1080} height={1920}/>
  </>;
}
registerRoot(Root);
