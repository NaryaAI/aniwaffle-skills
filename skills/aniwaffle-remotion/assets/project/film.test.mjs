import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkBrief,screen} from './brief.mjs';
import {captions,schedule} from './timeline.mjs';
import {measure,voices,wav} from './voice.mjs';

const input = {product:'Demo', shots:['Open.','Tune.','Save.'].map(text => ({image:'x.png',text}))};
const brief = checkBrief(input);
const takes = (...samples) => samples.map(n => ({samples:n}));
const signal = Buffer.alloc(48000,10);

test('minimal project survives the create and load round trip', () => {
  const reloaded = checkBrief(JSON.parse(JSON.stringify(brief)));
  assert.equal(reloaded.feature,'');
  assert.deepEqual(reloaded.shots,brief.shots);
});

test('three complete plain lines, local framing and focus', () => {
  assert.throws(() => checkBrief({...input,shots:input.shots.slice(1)}));
  for (const text of ['  ','<tag>','a'.repeat(117),'awp_example']) {
    assert.throws(() => checkBrief({...input,shots:[...input.shots.slice(1),{text,image:'x.png'}]}));
  }
  assert.throws(() => checkBrief({...input,voice:'awp_example'}));
  const size={width:200,height:100};
  assert.deepEqual(screen({},size).crop,[0,0,200,100]);
  assert.throws(() => screen({crop:[0,80,120,50]},size));
  assert.throws(() => screen({crop:[100,5,90,40],focus:[60,20]},size));
});

test('all samples fit, including a long line and fractional last frames', () => {
  const audio = takes(153601,47003,45722);
  const film = schedule(brief,audio);
  let frame=0;
  for (const [i,s] of film.shots.entries()) {
    assert.equal(s.from,frame);
    assert.ok(s.start>=frame+6 && s.until>=s.end+8);
    assert.equal(s.end-s.start,Math.ceil(audio[i].samples/800));
    frame=s.until;
  }
  assert.equal(frame,450);
  assert.ok(film.shots[0].until>150);
  assert.equal(schedule(brief,takes(136*800,136*800,136*800)).shots[2].until,450);
  assert.throws(() => schedule(brief,takes(136*800+1,136*800,136*800)),/exceeds/);
});

test('external captions use the same frame intervals, rounded to milliseconds', () => {
  const film=schedule(brief,takes(72000,72000,72000));
  const blocks=captions(film).trim().split('\n\n');
  assert.equal(blocks.length,3);
  for (const [i,shot] of film.shots.entries()) {
    const [number,timing,line]=blocks[i].split('\n');
    assert.equal(+number,i+1);
    assert.equal(line,shot.text);
    const times=timing.split(' --> ').map(s => Date.parse('1970-01-01T'+s.replace(',','.')+'Z'));
    assert.deepEqual(times,[shot.start,shot.end].map(f=>Math.round(f*1000/30)));
  }
});

test('silence, invalid headers and partial PCM fail closed', () => {
  assert.throws(() => wav(Buffer.alloc(11)));
  assert.throws(() => measure(wav(Buffer.alloc(48000))),/Silent/);
  assert.throws(() => measure(wav(signal).subarray(0,36000)),/Invalid/);
  assert.equal(measure(wav(signal)).seconds,1);
});

test('local cache, invalidation and API errors without network or real credentials', async t => {
  const cwd=process.cwd(), dir=mkdtempSync(join(tmpdir(),'film-test-'));
  const original=process.env.ANIWAFFLE_API_KEY;
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir,{recursive:true,force:true});
    if (original===undefined) delete process.env.ANIWAFFLE_API_KEY;
    else process.env.ANIWAFFLE_API_KEY=original;
  });
  process.chdir(dir);
  mkdirSync('public');
  delete process.env.ANIWAFFLE_API_KEY;
  const mock=t.mock.method(globalThis,'fetch',async (url,opts) => {
    assert.equal(url,'https://aniwaffle.com/v1/tts');
    assert.equal(opts.redirect,'error');
    assert.deepEqual(Object.keys(JSON.parse(opts.body)).sort(),['model','output_format','text','voice_id']);
    return new Response(signal,{headers:{'content-type':'audio/pcm;rate=24000;channels=1'}});
  });
  await assert.rejects(voices(brief),/Missing or stale/);
  await assert.rejects(voices(brief,true),/Missing ANIWAFFLE/);
  assert.equal(mock.mock.callCount(),0);
  process.env.ANIWAFFLE_API_KEY='dummy-for-offline-test';
  await voices(brief,true);
  assert.equal(mock.mock.callCount(),3);
  assert.ok(!readFileSync('voices/line-1.json','utf8').includes(process.env.ANIWAFFLE_API_KEY));
  delete process.env.ANIWAFFLE_API_KEY;
  await voices(brief,true);
  const translated=structuredClone(brief);
  translated.shots[0].subtitle='開きます。';
  await voices(checkBrief(translated),true);
  assert.equal(mock.mock.callCount(),3);
  await assert.rejects(voices({...brief,voice:'different'}),/stale/);
  const edit=structuredClone(brief);
  edit.shots[1].text='Edit.';
  await assert.rejects(voices(edit),/stale/);
  assert.equal(mock.mock.callCount(),3);
  process.env.ANIWAFFLE_API_KEY='dummy-for-offline-test';
  mock.mock.mockImplementationOnce(async () => new Response('private detail',{status:429}));
  await assert.rejects(voices(edit,true),{message:'Aniwaffle HTTP 429 on line 2. Stopped without retrying.'});
  assert.equal(mock.mock.callCount(),4);
  await voices(edit,true);
  assert.equal(mock.mock.callCount(),5);
  writeFileSync('public/line-1.wav',Buffer.from('broken'));
  await assert.rejects(voices(brief,true),/integrity/);
  assert.equal(mock.mock.callCount(),5);
});

test('opt-in tutorial and music survive editing, ordinary demos stay unbranded', () => {
  assert.equal(brief.showPrompt,false);
  assert.equal(brief.music,false);
  const custom=checkBrief({...input,showPrompt:true,music:true});
  assert.deepEqual(checkBrief(JSON.parse(JSON.stringify(custom))),custom);
});

test('phrase cuts follow the WAV start, preserve every word and feed the SRT', () => {
  const example=structuredClone(input);
  const shot=example.shots[1];
  shot.text='Watch this turn into speech.';
  shot.phrases=[[0,'Watch this'],[42,'turn into speech.']];
  const timing=schedule(checkBrief(example),takes(72000,72000,72000));
  const {start,end,cues}=timing.shots[1];
  assert.deepEqual(cues,[{text:'Watch this',start,end:start+42},
    {text:'turn into speech.',start:start+42,end}]);
  assert.equal(captions(timing).trim().split('\n\n').length,4);
  assert.throws(()=>schedule(checkBrief(example),takes(72000,33600,72000)),/Caption/);
  for (const bad of [[[0,'Watch this']],[[0,'Watch this'],[0,'turn into speech.']],[[1,shot.text]]]) {
    shot.phrases=bad;
    assert.throws(()=>checkBrief(example),/Phrases/);
  }
});

test('local music is a repeatable stereo 48 kHz track with the full picture duration',async () => {
  const {score}=await import('./score.mjs');
  const timing=schedule(brief,takes(70000,64001,85001));
  const music=score(timing);
  assert.equal(music.readUInt16LE(22),2);
  assert.equal(music.readUInt32LE(24),48000);
  assert.equal(music.length,44+48000*15*4);
  assert.ok(music.subarray(44).some(byte=>byte!==0));
  assert.ok(music.equals(score(timing)));
});

test('Japanese prompt and English captions can be edited independently of the recording', async () => {
  const {request}=await import('./voice.mjs');
  const example=structuredClone(input);
  example.locale='ja';
  example.showPrompt=true;
  Object.assign(example.shots[0],{text:'画像を三枚、用意します。',subtitle:'Start with three screenshots.',
    phrases:[[0,'Start with'],[32,'three screenshots.']]});
  Object.assign(example.shots[1],{text:'声を選びます。',subtitle:'Pick a voice.'});
  Object.assign(example.shots[2],{text:'これで完成です。',phrases:[[0,'これで'],[22,'完成です。']]});
  const b=checkBrief(example);
  assert.equal(b.voice,'builtin_voice_051');
  assert.equal(brief.voice,'builtin_voice_053');
  assert.equal(b.locale,'ja');
  assert.deepEqual(checkBrief(JSON.parse(JSON.stringify(b))),b);
  const timed=schedule(b,takes(72000,72000,72000));
  assert.equal(timed.shots[0].cues[1].start,timed.shots[0].start+32);
  assert.equal(timed.shots[0].text,example.shots[0].text);
  assert.equal(timed.shots[1].cues[0].text,'Pick a voice.');
  assert.match(captions(timed),/three screenshots\./);
  assert.doesNotMatch(captions(timed),/画像|選び/);
  assert.equal(request(b.voice,b.shots[0].text).text,example.shots[0].text);
  assert.throws(()=>checkBrief({...example,locale:'xx'}),/locale/);
  for (const subtitle of ['','<something>','Incorrect translation.','awp_example']) {
    example.shots[0].subtitle=subtitle;
    assert.throws(()=>checkBrief(example),/subtitle/);
  }
});
