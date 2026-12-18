import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {score} from './score.mjs';
import {loadBrief} from './brief.mjs';
import {voices} from './voice.mjs';
import {schedule, captions} from './timeline.mjs';

export function finish(timeline,portrait=false) {
  const target = portrait ? 'vertical' : 'product';
  const pending = 'out/'+target+'.pending.mp4';
  const checked = 'out/'+target+'.checked.mp4';
  // At 48 kHz the final partial AAC packet starts at 14.9973s and ends after
  // the last video frame. Keep whole packets only, inside the silent tail.
  const packetSeconds = 1024/48000;
  const cutoff = Math.floor(15/packetSeconds)*packetSeconds;
  const mux = spawnSync('ffmpeg',['-v','error','-y','-i',pending,
    '-map','0:v:0','-map','0:a:0','-c','copy','-t',cutoff.toFixed(6),
    '-movflags','+faststart',checked],{stdio:'inherit'});
  if (mux.status !== 0) throw Error('Cannot package the Remotion output with ffmpeg.');
  const probe = spawnSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',checked],{encoding:'utf8'});
  if (probe.status !== 0) throw Error('Install ffprobe and check out/checked.mp4.');
  const {streams,format} = JSON.parse(probe.stdout);
  const v = streams.find(s => s.codec_type === 'video');
  const a = streams.find(s => s.codec_type === 'audio');
  // ffprobe reports full-range 8-bit 4:2:0 as yuvj420p on some builds.
  if (v?.codec_name !== 'h264' || v.width !== (portrait ? 1080:1920) || v.height !== (portrait ? 1920:1080) ||
      !['yuv420p','yuvj420p'].includes(v.pix_fmt) || +v.nb_frames !== 450 ||
      +v.duration !== 15 || +format.duration !== 15 || a?.codec_name !== 'aac' ||
      +a.sample_rate !== 48000 || !(+a.duration <= 15 && +a.duration >= 15-packetSeconds)) {
    throw Error('Render failed the 15s, 1080p, H.264 and AAC check. Inspect the checked MP4 in out/.');
  }
  renameSync(checked,'out/'+target+'.mp4');
  writeFileSync('out/'+target+'.srt',captions(timeline));
  rmSync(pending);
  console.log('Verified out/'+target+'.mp4 · H.264/AAC · 450 frames · out/'+target+'.srt');
}

async function main() {
  const portrait = process.argv[2] === 'portrait';
  const mode = portrait ? 'render' : process.argv[2];
  if (!['render','studio','check'].includes(mode)) throw Error('Use npm run check, render or studio.');
  delete process.env.ANIWAFFLE_API_KEY;
  if (existsSync('.env')) throw Error('Keep .env outside the project. Remotion may load it into the browser.');
  const brief = loadBrief();
  const timeline = schedule(brief,await voices(brief));
  if (timeline.music) writeFileSync('public/score.wav',score(timeline));
  writeFileSync('timeline.json',JSON.stringify(timeline,null,2)+'\n');
  for (const {from,until,start,end,seconds} of timeline.shots) {
    console.log(`Shot [${from}, ${until}) · voice and caption [${start}, ${end}) · ${seconds}s`);
  }
  if (mode === 'check') return;
  const cli = 'node_modules/@remotion/cli/remotion-cli.js';
  if (!existsSync(cli)) throw Error('Run npm ci first.');
  const args = [cli,mode,'src/index.jsx'];
  if (mode === 'render') {
    mkdirSync('out',{recursive:true});
    args.push(portrait ? 'VerticalShort' : 'ProductShort',
      portrait ? 'out/vertical.pending.mp4' : 'out/product.pending.mp4','--codec=h264','--audio-codec=aac','--sample-rate=48000','--crf=16',
      '--pixel-format=yuv420p','--concurrency=4','--overwrite','--rspack');
    if (process.env.CHROME_PATH) args.push('--browser-executable='+process.env.CHROME_PATH);
  }
  const result = spawnSync(process.execPath,args,{stdio:'inherit'});
  if (result.status !== 0) throw Error('Remotion failed. Check the dependencies, Chrome and font support.');
  if (mode === 'render') finish(timeline,portrait);
}

if (import.meta.main) main().catch(error => {
  console.error(error instanceof SyntaxError ? 'Invalid JSON. Check the project files.' : error.message);
  process.exitCode = 1;
});
