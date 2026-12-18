// Original 15-second cue, stereo PCM16. All positions are relative to the edit.
export function score({shots, fps = 30, frames = 450}) {
  const rate = 48000, count = Math.round(frames * rate / fps);
  const left = new Float32Array(count), right = new Float32Array(count);
  const tau = Math.PI * 2, sec = frame => frame / fps;
  const end = sec(frames - 60), beat = end / 28;
  let seed = 13629;
  const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741824 - 1;

  function mix(at, duration, level, sample, pan = 0) {
    const start = Math.round(at * rate);
    const n = Math.min(Math.round(duration * rate), count - start);
    for (let i = 0; i < n; i++) {
      const y = sample(i / rate, i / n) * level * Math.min(1, (n - i) / 400);
      if (start + i < 0) continue;
      left[start + i] += y * (1 - pan);
      right[start + i] += y * (1 + pan);
    }
  }
  function tone(at, midi, level, duration, pan = 0, soft = false) {
    const hz = 440 * 2 ** ((midi - 69) / 12);
    mix(at, duration, level, (t, p) => {
      const a = tau * hz * t;
      const amp = (1 - Math.exp(-t * (soft ? 18 : 400))) * Math.exp(-p * (soft ? 2 : 5));
      return amp * (Math.sin(a) + .35 * Math.sin(a * 1.003)
        + (.4 * Math.sin(2 * a) + .17 * Math.sin(3.005 * a)) * Math.exp(-12 * t));
    }, pan);
  }
  function kick(at, level = 1) {
    mix(at, .36, level, t => Math.sin(tau * (51 * t + 2.8 * (1 - Math.exp(-57 * t))))
      * (1 - Math.exp(-900*t)) * Math.exp(-14*t));
  }
  function air(at, duration, level, cutoff, pan = 0, swell = false) {
    let low = 0, high = 0;
    mix(at, duration, level, (t,p) => {
      const k = cutoff * (swell ? .25 + p : 1);
      low += k * (noise() - low);
      high += k * .48 * (low - high);
      return (low - high) * (swell ? Math.sin(Math.PI * p) ** 2 : Math.exp(-6*p));
    }, pan);
  }
  function tap(at, level, pan) {
    const hz = 380 + 110 * noise();
    mix(at, .082, level, t => Math.sin(tau*hz*t) * Math.exp(-86*t),pan);
    air(at, .048, level * 1.5, .7, pan);
    air(at + .017, .057, level * .63, .38, pan);
  }

  // Seven bars of suspended electric keys. Resolve on the signature frame.
  const chords = [
    [38,54,57,61,64], [37,52,56,59,64], [35,50,54,57,61], [40,52,56,61,66],
    [38,54,57,61,64], [30,52,57,61,68], [35,50,54,59,64], [33,52,56,59,61]
  ];
  chords.forEach(([root,...notes], bar) => {
    const time = bar * beat * 4;
    notes.forEach((note,i) => tone(time + .008 * i,note,.105,2.35,(i-1.5)*.28,true));
    tone(time,root,.4,1.46);
    kick(time,.85);
    if (bar === 7) return;
    tone(time + beat*1.75,root+12,.17,.53);
    tone(time + beat*2.5,root,.29,1.02);
    kick(time + beat*(bar % 2 ? 2.5 : 2),.58);
    for (const back of [1,3]) {
      const at = time + beat * back;
      air(at,.14,.65,.32);
      air(at+.012,.18,.39,.55,.27);
      tone(at,55,.13,.18);
    }
    for (const off of [.51,1.52,2.51,3.53]) air(time + off*beat,.09,.14,.85,noise()*.57);
    if (bar % 2) {
      tone(time + .75*beat,notes[1]+12,.12,.88,-.2);
      tone(time + 1.5*beat,notes[3]+12,.084,.91,.35);
      tone(time + 2.75*beat,notes[2]+12,.13,1.02,.12);
    }
  });

  // Three picture drops, keyboard, send, reveal and a reprise of the opening triad.
  [4,10,16].forEach((f,i) => {
    tap(sec(f),.21,(i-1)*.36);
    tone(sec(f),[69,73,76][i],.21,.78,(i-1)*.28);
    tone(end+i*.17,[69,73,76][i],.24,1.68,(i-1)*.25);
  });
  // Badge lands with a short, buoyant pitch drop.
  mix(sec(56),.155,.25,t => Math.sin(tau*(294*t + 4*(1-Math.exp(-68*t)))) * Math.exp(-29*t));
  const prompt = shots[1].from, send = shots[1].until - 10, result = shots[2].from + 8;
  air(sec(prompt)-.28,.36,.32,.14,-.24,true);
  for (const f of [5,7,10,12,15,19,22,24,27,30]) {
    tap(sec(prompt+f),.13+.035*noise(),noise()*.22);
  }
  tap(sec(send),.29,.14);
  air(sec(send)-.05,sec(result-send)+.06,.305,.16,.23,true);
  tone(sec(result),64,.26,.68,-.28);
  tone(sec(result)+.08,73,.21,1.1,.25);
  air(end-.24,.34,.25,.16,.13,true);

  // Short cross-channel echoes and smooth voice ducking applied after the reverb.
  const gain = new Float32Array(count).fill(1);
  for (const {start,end} of shots) {
    const a = sec(start), b = sec(end);
    for (let i=Math.max(0,Math.floor((a-.1)*rate)); i<Math.min(count,(b+.24)*rate); i++) {
      const p = Math.min(1, Math.max(0, (a-i/rate)/.1, (i/rate-b)/.24));
      gain[i] = Math.min(gain[i], .57 + .43 * p*p*(3-2*p));
    }
  }
  const wav = Buffer.alloc(44 + 4 * count);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8,4); wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(2,22);
  wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*4,28);
  wav.writeUInt16LE(4,32); wav.writeUInt16LE(16,34);
  wav.write('data',36); wav.writeUInt32LE(count*4,40);
  for (let i=0; i<count; i++) {
    if (i>=7248) left[i] += .18*right[i-7248];
    if (i>=8976) right[i] += .17*left[i-8976];
    const volume = gain[i] * .26 * Math.min(1, (count-i)/14500);
    wav.writeInt16LE(Math.round(32767*.235*Math.tanh(left[i]*volume/.235)),44+4*i);
    wav.writeInt16LE(Math.round(32767*.235*Math.tanh(right[i]*volume/.235)),46+4*i);
  }
  return wav;
}
