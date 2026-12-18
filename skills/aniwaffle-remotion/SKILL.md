---
name: aniwaffle-remotion
description: Turn three product screenshots and three short narration lines into a 15-second Remotion product demo with Aniwaffle speech, burned-in captions, an SRT and an editable local project. Use for narrated walkthroughs, bilingual Japanese and English demos and short feature reveals.
---

# Aniwaffle product video

Use Node.js 22.18+ with npm, FFmpeg and ffprobe. Rendering needs Chrome Headless Shell. Remotion can download it on first use or use an installed executable via `CHROME_PATH`. Check [Remotion's license](https://www.remotion.dev/license) for the intended use.

## From a chat prompt

Start with three attached screenshots and one line per image in order. A typical request is **“$aniwaffle-remotion Make a 15s demo with Aniwaffle.”** Build the JSON for the user. Infer product and shot order from the request and images when clear. Ask for missing assets or unresolved order only if needed. Keep the result local unless distribution was requested.

Use Aniwaffle for the company, platform and text-to-speech service in scripts, captions, interface labels and posts. Reserve Waffle for specific model names such as Waffle Mono Flash. Preserve model IDs and original product controls.

## Frame the story

Inspect all three images, including content outside any crop. Use cleared PNG/JPEG files without personal data, secrets or unrelated characters. The editable project retains the originals. Establish a goal, show the control that changes something, then reveal the result. Preserve supplied lines. If writing copy, aim for 7–11 spoken English words per shot and one short title in the same language. Check the selected Aniwaffle voice supports the script.

Write an input JSON file next to the images. Only `product` and three `shots` with `image` and plain `text` are required. Titles can have two lines. Use optional `crop` as [left, top, width, height] and `focus` as a pointer target [x, y], both in original image pixels. Omit crop to show the whole screenshot. Aim the pointer beside the important text. To demonstrate two controls in order, set an initial `via` point before `focus`.

```json
{
  "product": "Aniwaffle",
  "feature": "Voice Design",
  "voice": "builtin_voice_053",
  "shots": [
    {"image":"describe.png","title":"Describe\na voice.","text":"Imagine a calm voice with just a hint of rasp."},
    {"image":"tune.png","title":"Set the\npace.","text":"Choose a lower pitch, then slow the pace."},
    {"image":"results.png","title":"Pick your\nfavorite.","text":"Listen to three previews and save your favorite voice."}
  ]
}
```

Add a top-level `logo` image path if supplied. Resolve image paths relative to the input file. From this skill directory, create a **new** sibling project outside the skill.

```sh
node scripts/create.mjs /path/to/input.json /path/to/film
cd /path/to/film
```

For ordinary demos, show the user's product directly. For a tutorial **about this skill** set `"showPrompt": true` to show the attachments, a re-created Codex prompt with these three lines, and a playback example using the actual voice waveform. This layout displays the complete screenshots as thumbnails. Keep them free of private details even when the final view is cropped. Allow the viewer time to read the command.

Set `"music": true` for the built-in synthesized backing track and interaction sounds. The track is generated locally and ducks during speech. Both options default to false.

## Japanese narration with English subtitles

For a Japanese demo, use Japanese product screenshots and set `"locale": "ja"`. This selects Japanese tutorial labels, a Japanese font and Maki (`builtin_voice_051`) as the default narrator. Set `voice` explicitly to use another voice. The renderer preserves the original images, so choose the correct product locale before capturing them.

Use the requested Japanese script as each shot’s `text`. Write a concise English translation in `subtitle` when requested. Only the spoken `text` is sent to Aniwaffle for synthesis. The lower caption and SRT both use `subtitle` when present. Omitting it displays the spoken script. Check proper names, counts and pauses by ear.

```json
{
  "product": "Aniwaffle",
  "locale": "ja",
  "shots": [
    {"image":"describe.png","title":"声のイメージ","text":"欲しい声を言葉で伝えます。","subtitle":"Describe the voice you want."},
    {"image":"tune.png","title":"話す速さ","text":"少しゆっくり話すように調整します。","subtitle":"Slow the pace a little."},
    {"image":"results.png","title":"試聴","text":"三つの候補から、好きな声を選びます。","subtitle":"Pick your favorite of the three voices."}
  ]
}
```

## Record and render

Review `brief.json`. For a rerender, keep `public/line-*.wav` and their matching `voices/line-*.json` receipts together. They can also be copied into a fresh project with the exact same lines, order, voice and model. Run `node voice.mjs --check` to verify the request fingerprints and WAV hashes locally. A receipt checks consistency, not authorship. Only reuse trusted Aniwaffle takes.

For missing or changed lines, obtain permission to send the copy and spend credits unless already authorized. The English default is Poppy (`builtin_voice_053`). Both locales use Waffle Mono Flash at 24 kHz. In a separate process run `node voice.mjs --synthesize` with `ANIWAFFLE_API_KEY` available to that process only. If authorized to use the existing key in the user's home .env, run `node voice.mjs --synthesize --home-env`. Never source the file, echo the key, or put it in the project. Only the voice, plain text, format and model go to [Aniwaffle TTS](https://aniwaffle.com/docs/api-tts). There is no automatic retry. Resolve errors before retrying. An identical retry may return the service's previous result.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm run render
```

Use `npm run portrait` for a separate 1080 × 1920 layout and `out/vertical.mp4` plus `out/vertical.srt`. Use `npm run render` for 1920 × 1080. Both commands work on the same project and recordings.

The renderer needs no key. It measures PCM samples, rounds each line up to frames and reserves at least six frames before and eight after it. If the takes cannot fit, get shorter copy or shorter takes and rerun the voice step. Never trim a word. Edit `brief.json` for content or `src/index.jsx` for layout. Run `npm run studio` for interactive editing when requested. Regenerate `timeline.json` with `npm run check` after edits.

By default the caption spans its entire WAV. For phrase cuts, listen to the take and add `phrases` to the shot in `brief.json` using [frame offset from the WAV start, text] pairs at 30 fps. For example, `[[0,"Try a lower pitch,"],[42,"then slow the pace."]]` fits the line “Try a lower pitch, then slow the pace.” only if the second phrase starts 1.4 seconds into that take. Start at zero. Join all phrases to reproduce the subtitle exactly, or the script if there is no translation. For Japanese, phrases may join without spaces. Recheck the offsets against the audio after edits. Both the movie and SRT use these same cues.

## Review and deliver

Listen to the encoded audio and inspect frames during each line and across cuts. Check complete words, readable glyphs, pointer placement and caption timing against `timeline.json`. Check `out/product.srt` against the burned-in lines. Correct the crop or copy if needed. Deliver the requested MP4, the matching SRT and the project including source, lockfile, brief, timeline, public assets and receipts. Exclude dependencies, caches and secrets. Report which lines used local audio and which contacted Aniwaffle.
