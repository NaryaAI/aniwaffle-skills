// Run this separately from npm, the bundler and the browser. No npm dependencies.
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {loadBrief} from './brief.mjs';

const rate = 24000;
const sha = data => createHash('sha256').update(data).digest('hex');

export function request(voice, text) {
  return {voice_id: voice, text, output_format: 'pcm_24000', model: 'waffle:0.1-flash-preview'};
}

export function wav(pcm) {
  if (pcm.length < rate / 5 || pcm.length % 2) throw Error('Truncated or empty Aniwaffle audio.');
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(pcm.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate*2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header,pcm]);
}

export function measure(bytes) {
  const pcm = bytes.subarray(44);
  if (!wav(pcm).subarray(0,44).equals(bytes.subarray(0,44))) throw Error('Invalid Aniwaffle WAV.');
  let peak = 0;
  const envelope = [];
  for (let i=0; i<pcm.length; i+=2) {
    const sample = Math.abs(pcm.readInt16LE(i)) / 32768;
    peak = Math.max(peak, sample);
    const frame = Math.floor(i / 1600); // 800 samples per video frame at 30 fps
    envelope[frame] = Math.max(envelope[frame] ?? 0, sample);
  }
  if (peak < 0.005) throw Error('Silent narration. Inspect the Aniwaffle take.');
  return {samples: pcm.length/2, seconds: pcm.length/(rate*2),
    envelope: envelope.map(n => Number((n/peak).toFixed(3)))};
}

function save(path, data) {
  writeFileSync(path+'.tmp',data,{mode:0o600});
  renameSync(path+'.tmp',path);
}

export async function voices(brief, synthesize = false, home = false) {
  const takes = [];
  for (const [index,shot] of brief.shots.entries()) {
    const line = index+1;
    const body = JSON.stringify(request(brief.voice, shot.text));
    const fingerprint = sha(body);
    const file = `line-${line}.wav`;
    const path = 'public/'+file;
    const record = `voices/line-${line}.json`;
    const meta = existsSync(record) ? JSON.parse(readFileSync(record,'utf8')) : null;
    let bytes;
    if (meta?.fingerprint === fingerprint) {
      if (!existsSync(path) || sha(bytes = readFileSync(path)) !== meta.sha256) {
        throw Error(`Line ${line} failed the cache integrity check. Restore the WAV and receipt together.`);
      }
      console.log(`Line ${line} · local Aniwaffle cache · SHA-256 verified`);
    } else {
      if (!synthesize) throw Error(`Missing or stale Aniwaffle take for line ${line}. Review the script before synthesis.`);
      const key = home ? parseEnv(readFileSync(join(homedir(),'.env'),'utf8')).ANIWAFFLE_API_KEY
        : process.env.ANIWAFFLE_API_KEY;
      if (!key?.trim()) throw Error('Missing ANIWAFFLE_API_KEY.');
      const response = await fetch('https://aniwaffle.com/v1/tts', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
        headers: {'Content-Type':'application/json', Authorization: 'Bearer '+key.trim(),
          'Idempotency-Key': 'remotion-'+fingerprint}, body,
      }).catch(() => {throw Error(`Aniwaffle connection failed on line ${line}. No automatic retry.`);});
      if (!response.ok) throw Error(`Aniwaffle HTTP ${response.status} on line ${line}. Stopped without retrying.`);
      const type = response.headers.get('content-type')?.replaceAll(' ','').toLowerCase();
      if (!type?.startsWith('audio/pcm;') || !type.split(';').includes('rate=24000') ||
          !type.split(';').includes('channels=1')) throw Error('Unexpected Aniwaffle response format.');
      bytes = wav(Buffer.from(await response.arrayBuffer()));
      const {samples} = measure(bytes);
      const ms = response.headers.get('x-audio-duration-ms');
      if (ms && Math.abs(samples/24 - Number(ms)) > 2) throw Error('Aniwaffle duration mismatch.');
      mkdirSync('voices',{recursive:true});
      save(path,bytes);
      save(record,JSON.stringify({provider:'Aniwaffle /v1/tts', model:request(brief.voice,shot.text).model,
        voice: brief.voice, received: new Date().toISOString(), fingerprint, sha256: sha(bytes), samples},null,2)+'\n');
      console.log(`Line ${line} · Aniwaffle API · ${samples/rate}s received`);
    }
    const take = measure(bytes);
    takes.push({...take,file});
    if (takes.reduce((total,t) => total + t.envelope.length,0) > 408) {
      throw Error('Speech exceeds 15s with required gaps. Shorten the copy. No audio was cut.');
    }
  }
  return takes;
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (!['--synthesize','--synthesize --home-env','--check'].includes(args.join(' '))) {
      throw Error('Use node voice.mjs --check or --synthesize [--home-env].');
    }
    await voices(loadBrief(),args.includes('--synthesize'),args.includes('--home-env'));
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid JSON. Check brief and receipts.' : error.message);
    process.exitCode = 1;
  }
}
