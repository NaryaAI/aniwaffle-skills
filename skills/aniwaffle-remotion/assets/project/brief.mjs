// Only project-relative media names are kept in brief.json. No source paths.
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

function label(value, max, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > max ||
      /[\u0000-\u001f<>\[\]]|awp_/i.test(value)) {
    throw Error(`Invalid ${field}. Use 1–${max} plain characters without tags or credentials.`);
  }
  return value.trim();
}

export function checkBrief(input) {
  if (!Array.isArray(input?.shots) || input.shots.length !== 3) {
    throw Error('Supply exactly three shots, each with an image and text.');
  }
  const locale = input.locale ?? 'en';
  if (!['en','ja'].includes(locale)) throw Error('Use en or ja as the interface locale.');
  const voice = input.voice ?? (locale === 'ja' ? 'builtin_voice_051' : 'builtin_voice_053');
  if (typeof voice !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(voice) || /^awp_/i.test(voice)) {
    throw Error('Supply a voice ID, never an API key.');
  }
  const product = label(input.product, 32, 'product');
  const feature = input.feature === undefined || input.feature === '' ? '' : label(input.feature, 36, 'feature');
  const shots = input.shots.map((shot, i) => {
    if (typeof shot?.image !== 'string' || !shot.image) throw Error(`Missing image for shot ${i+1}.`);
    const text = label(shot.text, 116, `text for shot ${i+1}`);
    const subtitle = shot.subtitle === undefined ? undefined : label(shot.subtitle, 130, 'subtitle');
    const title = shot.title ?? (locale === 'ja' ? ['はじめに','使い方','完成'] : ['Discover','Explore','Create'])[i];
    if (typeof title !== 'string' || title.split('\n').length > 2) throw Error('Use one or two title lines.');
    const lines = title.split('\n').map(line => label(line, 22, 'title'));
    const {crop, focus, via} = shot;
    if (via && !focus) throw Error('A pointer waypoint needs a final focus.');
    for (const [v, n] of [[crop,4],[focus,2],[via,2]]) {
      if (v !== undefined && (!Array.isArray(v) || v.length !== n ||
          !v.every(x => Number.isSafeInteger(x) && x >= 0))) throw Error(`Invalid crop or focus on shot ${i+1}.`);
    }
    // Optional phrase boundaries in frames relative to this individual WAV.
    const phrases = shot.phrases;
    if (phrases !== undefined && (!Array.isArray(phrases) || !phrases.length ||
        phrases.some((pair,k) => !Array.isArray(pair) || pair.length !== 2 ||
          !Number.isInteger(pair[0]) || (k ? pair[0] <= phrases[k-1][0] : pair[0] !== 0) ||
          typeof pair[1] !== 'string' || !pair[1].trim()) ||
        ![' ', ''].some(separator => phrases.map(pair => pair[1]).join(separator) === (subtitle ?? text)))) {
      throw Error('Use increasing frame offsets starting at zero. Phrases must reproduce the subtitle or, when absent, the spoken line.');
    }
    return {text, subtitle, image: shot.image, title: lines.join('\n'), crop, focus, via, phrases};
  });
  if (input.logo !== undefined && typeof input.logo !== 'string') throw Error('Invalid logo.');
  return {product, feature, voice, locale, logo: input.logo, shots,
    showPrompt: input.showPrompt === true, music: input.music === true};
}

export function imageSize(path) {
  const file = readFileSync(path);
  const codec = file.subarray(0,8).toString('hex') === '89504e470d0a1a0a' ? 'png'
    : file.subarray(0,3).toString('hex') === 'ffd8ff' ? 'mjpeg' : null;
  if (!codec) throw Error('Supply a PNG or JPEG screenshot.');
  // Decode locally as a single image. Never interpret media input as a playlist or URL.
  const env = {...process.env};
  delete env.ANIWAFFLE_API_KEY;
  const result = spawnSync('ffmpeg', ['-hide_banner','-xerror','-f','image2pipe','-c:v',codec,
    '-i','pipe:0','-frames:v','1','-f','null','-'], {input: file, encoding: 'utf8', env});
  if (result.error) throw Error('Install ffmpeg and make it available on PATH.');
  const match = /Video: [^\n]*?\b(\d+)x(\d+)\b/.exec(result.stderr);
  if (result.status || !match) throw Error('Image is corrupt or cannot be decoded.');
  return {width: +match[1], height: +match[2], ext: codec === 'png' ? 'png' : 'jpg'};
}

export function screen(shot, size) {
  const {width, height} = size;
  const [x,y,w,h] = shot.crop ?? [0,0,width,height];
  if (w < 1 || h < 1 || x+w > width || y+h > height) throw Error('Crop extends outside the screenshot.');
  for (const [fx,fy] of [shot.focus,shot.via].filter(Boolean)) {
    if (fx < x || fx >= x+w || fy < y || fy >= y+h) throw Error('Focus outside the visible crop.');
  }
  return {...shot, width, height, crop: [x,y,w,h]};
}

export function loadBrief() {
  const brief = checkBrief(JSON.parse(readFileSync('brief.json','utf8')));
  function media(name) {
    if (!/^(logo|shot-[123])\.(png|jpg)$/.test(name)) throw Error('Use the local media names from create.mjs.');
    return imageSize('public/' + name);
  }
  if (brief.logo) media(brief.logo);
  brief.shots = brief.shots.map(s => screen(s,media(s.image)));
  return brief;
}
