---
name: aniwaffle-screencast
description: Have an anime character talk over a video from a round bubble in its corner, like a Loom recording, with Aniwaffle speech, moving lips and changing expressions. Works on a video the user has, or records a web page while using it. Use for screen recordings, app walkthroughs, demos, clips and update videos that need a narrator, for "narrate this video", "record a Loom of my app", 動画にキャラの解説をつけて or 给这个视频配个角色讲解.
---

# Aniwaffle Screencast

A character sits in the corner of a video and talks about what is on screen, the way a friend would. Everything runs on this computer except the speech, which comes from Aniwaffle.

Set `TELL` to the absolute path of **scripts/tell.mjs beside this SKILL.md**. It needs Node.js 20.3+, FFmpeg and ffprobe, and has no packages to install. Recording a web page also needs Chrome, Chromium or Edge. Work in a folder next to the user's video or project, never inside this skill.

## Which way

- **The user has a video** → [Narrate a video](#narrate-a-video).
- **The user wants to show a website or a local web app** → [Record a page](#record-a-page). You use the page yourself, and the page waits for the voice.
- **Native apps, games, phones** → ask the user to record the screen, then narrate that video.

## Narrate a video

1. **Watch it.** `node "$TELL" look clip.mp4` lists every change in the picture with its time and draws sheets of stills. Open **all** the sheets. The yellow number on a still is its time in seconds.
2. **Write `clip.json`** next to the video.

```json
{
  "video": "clip.mp4",
  "narrator": "catalina",
  "lines": [
    {"at": 0, "say": "<happy>Hey, look at this!</happy> I got the new page working."},
    {"at": 6.4, "say": "So you press this one, and..."},
    {"at": 9.3, "say": "<surprised>Oh! It changes the whole color!</surprised>"}
  ]
}
```

3. **Check it.** `node "$TELL" check clip.json` is free. It estimates which lines are too long for their scene and counts the characters.
4. **Show the user the lines and the character count** and get an OK, unless they already said to go ahead without a review. Speech uses their workspace credits.
5. **Make it.** `node "$TELL" make clip.json` writes `clip-told.mp4` and `clip-told.srt`. Finished lines are kept in `voice/`, so a second run only speaks what changed.
6. **Look at the result.** Run `look` on the new video and check that no line comes before the thing it talks about and that the narrator hides nothing that matters. `picture_waits` lists places where the picture had to stop for a long line; shorten those lines if it happens often.

Then let the user ask for changes in plain words and edit the JSON.

`at` is the time in the **original** video. Take it from `look`: a line about a change starts at that change, or just before it when the line announces it. Never guess times.

The narrator sits in the lower left and **stays there** for the whole video, and in every video of a series. Set `corner` (`bottom-right`, `top-left` or `top-right`) only when the lower left hides what the video is about; `corners` in `look` says how busy each one is.

Optional: `size` (share of the shorter side, 0.3), `original` (loudness of the video's own sound from 0 to 1, 0.8; it gets quieter while the narrator speaks), `voice` (any Aniwaffle voice id), `out`, `full` (keep more than 1920 pixels). `voice` on one line changes the voice of that line only. Give every line a `sub` in another language to get a second subtitle file, `clip-told.sub.srt`.

## Record a page

Write a script with `url` and `steps` instead of `video` and `lines`.

```json
{
  "url": "http://localhost:3000",
  "narrator": "catalina",
  "steps": [
    {"say": "<happy>Okay, look at this!</happy> This is my little recipe app."},
    {"do": "click", "on": "text=Surprise me", "say": "I never know what to cook, so I press this..."},
    {"until": ".recipe", "say": "<surprised>Pancakes? For dinner?</surprised>"},
    {"do": "scroll", "on": "#steps", "say": "And it tells you how, step by step."}
  ]
}
```

| `do` | Needs |
| --- | --- |
| `click`, `hover` | `on` |
| `type` | `on`, `text`. Replaces what is in the field |
| `press` | `key`, such as `Enter`, `Escape` or `ArrowDown` |
| `scroll` | `on`, or `by` in screens (`0.8`, `-1`) |
| `open` | `url` |

`on` is a CSS selector, or `text=` and words that are visible on the page. The voice starts together with the action, so say "I press this" on the click and react in the **next** step, which has only a `say`. `until` waits for something to appear; long waits are cut out of the video. `wait` adds seconds at the end of a step.

**Sound.** What the page plays is recorded too. Give the click that starts a sound `"listen": true` and no `say`: the narrator keeps quiet until it is over, and reacts in the next step. `page_sounds` in the result says when each one played.

Steps under `before` run first and are not in the video: use them to close a cookie banner. Also possible: `window` (`[1280, 720]`; `[390, 844]` looks like a phone) and `lang`.

1. `node "$TELL" check tour.json` does every step without recording and draws a numbered still of each result, free of charge. Open the sheet. If a target is missing, the error lists what the page offers. `covered_by` means something such as a cookie banner took the click, `behind_narrator` that the viewer cannot see it: scroll it higher first, or make `window` larger.
2. Show the user the lines and get an OK, as above.
3. `node "$TELL" make tour.json` speaks, records and renders `tour-told.mp4`. To change only words later, edit `tour.recorded.json` and make that; the page is not recorded again. If a line gets much longer, make `tour.json` instead.

**`check` and `make` really do every step.** Do not click anything that sends, publishes, buys or deletes, and use a test account when a step creates something.

If the page needs a sign-in, add `"profile": ".browser"` to the script and run `node "$TELL" signin URL --profile .browser`. A window opens, the user signs in and closes it. Never ask for a password. Keep that folder out of git and delete it when you are done.

Sound is recorded from audio and video on the page, not from the Web Audio API, streams or calls. Content inside an `<iframe>` cannot be a target.

## Write like a Loom, not like an ad

- Talk to one friend. Short sentences, one thought per line. It does not have to sell or explain everything.
- React. Be curious before a click and surprised, amused or annoyed after it. A small opinion beats a feature list.
- Say what the picture does **not** say. Do not read buttons and headlines aloud.
- Leave gaps. Three quiet seconds are fine. In English about 14 characters take a second, in Japanese about 6.
- Only talk about what is really on screen. Do not make up features, numbers or names.
- Stay in character. `node "$TELL" cast` lists the narrators with a line about each.

Tags in `say` steer the voice **and the face**.

| Tag | Face |
| --- | --- |
| `<happy>…</happy>`, `[laughing]` | smiles |
| `<surprised>…</surprised>`, `[gasping]` | eyes wide |
| `<embarrassed>…</embarrassed>` | blushes |
| `<sad>…</sad>`, `<afraid>…</afraid>`, `[sighing]` | looks down |

Wrap the words that carry the feeling and leave about half of the lines plain, otherwise no feeling stands out. A sound such as `[laughing]` goes next to spoken words, once or twice in a video. Do not also spell the laugh out. Other tags of the [Aniwaffle tag list](https://aniwaffle.com/docs/emotion-tags.md) work as well but do not change the face.

## The user's own character

Characters made with [Mezame](https://github.com/NaryaAI/aniwaffle-mezame) on this computer can narrate. With Mezame running, use the address of the character's page:

```sh
node "$TELL" add http://localhost:8790/c/abc123 --id hana
```

Then set `"narrator": "hana"`. Give `--ja` and `--en` to choose another voice for a language. Only use characters the user may use, and no photos of real people.

## Sign in to Aniwaffle

Speech goes through the signed-in CLI, or through `ANIWAFFLE_API_KEY` if it is set.

```sh
npm install -g @aniwaffle/cli
aniwaffle login
```

Let the user sign in themselves. Never print a key or write it into a script.

## If something is wrong

- **"This Chrome cannot use its sandbox"**: common with downloaded Chromium on Linux. Installing Google Chrome fixes it. `CHROME_NO_SANDBOX=1` works too, but only use it for pages the user trusts.
- **A name is read wrong**: write it the way it sounds in `say`. The subtitles use the same text, so fix them in the `.srt`.
- **The mouth or face looks off on an own character**: the picture is missing expressions. Finish the character in Mezame and add it again.

Stills, recordings and voice files stay in the folder of the script. A recording can show private data, so look at it before the user shares it.
