// All frame boundaries are integers. Ends are exclusive in JS, Remotion and SRT.
export const fps = 30;
export const frames = 15 * fps;
const head = 6;
const tail = 8;

export function schedule(brief,takes) {
  const durations = takes.map(t => Math.ceil(t.samples * fps / 24000));
  const spare = frames - durations.reduce((a,b) => a+b,0) - (head+tail)*3;
  if (spare < 0) throw Error('Speech exceeds 15s with required gaps. Shorten the copy. No audio was cut.');
  let from = 0;
  const shots = brief.shots.map((shot,i) => {
    // Divide just the unused time evenly. Each long line retains its entire take.
    const extra = Math.floor((i+1)*spare/3)-Math.floor(i*spare/3);
    const start = from + head + Math.min(16,Math.round(extra*0.32));
    const end = start + durations[i];
    const until = from + head + durations[i] + tail + extra;
    const phrases = shot.phrases ?? [[0,shot.subtitle ?? shot.text]];
    const cues = phrases.map(([frame,text],k) => {
      if (start+frame >= end) throw Error('Caption starts after its recording. Recheck phrase offsets.');
      return {text,start:start+frame,end:k+1<phrases.length ? start+phrases[k+1][0] : end};
    });
    const result = {...shot, ...takes[i], from, start, end, until, cues};
    from = until;
    return result;
  });
  return {...brief, shots, fps, frames};
}

function stamp(frame) {
  const ms = Math.round(frame*1000/fps);
  return new Date(ms).toISOString().slice(11,23).replace('.',',');
}

export function captions({shots}) {
  return shots.flatMap(shot => shot.cues).map(({start,end,text},i) =>
    `${i+1}\n${stamp(start)} --> ${stamp(end)}\n${text}\n`).join('\n');
}
