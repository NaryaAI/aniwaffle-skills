import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {checkBrief, imageSize, screen} from '../assets/project/brief.mjs';

try {
  const [file, out] = process.argv.slice(2);
  if (!file || !out || process.argv.length !== 4) throw Error('Usage: node create.mjs INPUT.json NEW_DIRECTORY');
  const brief = checkBrief(JSON.parse(readFileSync(file,'utf8')));
  const files = [];
  function prepare(path, name, shot) {
    const source = resolve(dirname(file),path);
    const size = imageSize(source);
    if (shot) screen(shot,size);
    const target = name+'.'+size.ext;
    files.push({source,target});
    return target;
  }
  if (brief.logo) brief.logo = prepare(brief.logo,'logo');
  brief.shots.forEach((shot,i) => {shot.image = prepare(shot.image,'shot-'+(i+1),shot);});
  mkdirSync(out);
  // A local install may also contain .env, node_modules or past renders.
  mkdirSync(join(out,'src'));
  for (const file of ['brief.mjs','voice.mjs','timeline.mjs','film.mjs','film.test.mjs',
    'package.json','package-lock.json','src/index.jsx','score.mjs']) {
    copyFileSync(new URL('../assets/project/'+file,import.meta.url),join(out,file));
  }
  mkdirSync(join(out,'public'));
  for (const {source,target} of files) copyFileSync(source,join(out,'public',target));
  writeFileSync(join(out,'brief.json'), JSON.stringify(brief,null,2)+'\n');
  console.log('Created editable project. Review brief.json before requesting speech.');
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid input JSON.' : error.code === 'EEXIST'
    ? 'Choose a new output directory. Existing files were left untouched.' : error.message);
  process.exitCode = 1;
}
