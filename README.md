# Aniwaffle Skills

Official [Agent Skills](https://agentskills.io) for [Aniwaffle](https://aniwaffle.com?utm_source=github&utm_medium=referral&utm_campaign=integration-skills-en) Text to Speech — works with Codex, Claude Code, Cursor, and other compatible coding agents.

## Included Skills

### `aniwaffle` ([`skills/aniwaffle`](skills/aniwaffle))

Unified Aniwaffle Text to Speech skill covering:

- **Expressive script writing & tagging** for Waffle Mono, Mono Flash and Stereo. The [scripting guide](skills/aniwaffle/references/scripting.md) covers tag vocabulary, nesting, validation and English and Japanese examples.
- **CLI usage**: installing `@aniwaffle/cli`, signing in, listing voices, and generating audio files from scripts.
- **API integration**: HTTP `POST /v1/tts`, WebSocket `/v1/tts/stream`, long-form jobs, Waffle Stereo PCM, and OpenAI-compatible speech.

### [Aniwaffle Direct](skills/aniwaffle-direct) (`aniwaffle-direct`)

Write English and Japanese scripts for Waffle Anime 1.0. Direct adds acting notes and sounds while keeping the spoken words intact. It works offline, with an optional checker for Node.js 18 or newer.

```sh
npx skills add NaryaAI/aniwaffle-skills --skill aniwaffle-direct -g
```

> Use $aniwaffle-direct for Waffle Anime 1.0. She tries to sound calm, then laughs with relief. “You made it. I knew you would.”

### [Aniwaffle Game Dubbing Studio](skills/aniwaffle-dubbing-studio) (`aniwaffle-dubbing-studio`)

https://github.com/user-attachments/assets/dd3858ee-06ac-4290-9fbd-caf8c681f570

42 seconds. The player starts muted, so turn the sound on. [Original 1080p MP4 (32 MB)](docs/media/subway-dubbing-demo.mp4)

Listen to Mio deliver the same Japanese line at **0:18** and **0:22**, then hear the selected take in the boss fight at **0:33**.

Install or update Game Dubbing Studio in Codex with Node.js 22 and npm.

```sh
npx -y skills add NaryaAI/aniwaffle-skills --skill aniwaffle-dubbing-studio -a codex -g -y
```

If you previously installed `aniwaffle-voice-studio`, run the command above to install the renamed skill. Your project files, recordings and selections stay in place.

Open your game folder in Codex and paste this prompt. Replace the scene and acting note with your own.

> Use $aniwaffle-dubbing-studio to find the first line of my boss fight. Open it in Studio with the scene and original audio. Make the hero sound fearless.

The agent matches dialogue to characters, recordings and [in-game scenes](skills/aniwaffle-dubbing-studio/references/scenes.md), then opens the local editor. Opening Studio uses no speech credits. Sign in to Aniwaffle and choose a workspace. If needed, **Install CLI and sign in** installs the public `@aniwaffle/cli` privately.

1. Select a **Dub language** and a line. Play the scene with the current audio and edit the dialogue beside the picture.
2. Pick a voice and generate 1–5 takes. Review the text and usage before confirming. You can also import a recording under **Audio tracks**.
3. Play each track against the picture. Star favorites for later or click **Choose** to hear a take in context. Open **Selected audio** to test your choice.
4. For supported web games, click **Playtest** or **Download playable copy**. Otherwise, click **Request playtest**. If your agent is idle, click **Copy for agent** and paste the request into the same Codex chat.
5. When you’re ready, use **Preview game changes** and review the affected files. Approve the replacement separately in Codex.

**Character voices** lets you compare voices and set a default for future takes. Each dub keeps its own script edits, voice assignments, recordings, favorites and selections.

The [project guide](skills/aniwaffle-dubbing-studio/references/projects.md) covers Ren’Py, Yarn, JSON and localization tables, custom engines and optional playtests. The editor supports English, Japanese and Chinese, with Light, Dark and System themes.

You can also launch directly from this repository with Node.js 20.3 or newer. It loads an existing manifest or scans loose audio if none exists. Ask your coding agent to map scripts and capture scenes.

```sh
STUDIO="$PWD/skills/aniwaffle-dubbing-studio/scripts/studio.mjs"
node "$STUDIO" start --dir /path/to/game
```

Voice Design requires support from both the CLI and workspace. See [SKILL.md](skills/aniwaffle-dubbing-studio/SKILL.md) for the manifest format, JSON commands and review workflow.

### `aniwaffle-remotion` ([`skills/aniwaffle-remotion`](skills/aniwaffle-remotion))

Attach three screenshots in Codex and write one line for each. For example

```text
$aniwaffle-remotion Make a 15s demo with Aniwaffle.
1. Describe the voice you want to hear.
2. Pick a pitch and set the pace.
3. Listen to three takes and save your favorite.
```

The skill times the cuts to the actual recordings and exports a 1080p MP4, burned-in captions, a matching SRT and the editable Remotion project. Ask for landscape, portrait or both. You can also add a locally generated backing track.

For Japanese narration with English subtitles, attach Japanese screenshots and ask for **「日本語の画面と Maki のナレーションで、下に英語字幕を入れて」**. You can edit the translation without recording the voice again.

Use Node.js 22.18+, npm, FFmpeg and ffprobe. New speech uses Aniwaffle credits. Re-rendering with matching local Aniwaffle recordings needs no API key. See the [input example and render commands](skills/aniwaffle-remotion/SKILL.md).

### `aniwaffle-screencast` ([`skills/aniwaffle-screencast`](skills/aniwaffle-screencast))

An anime character talks over your video from a round bubble in the corner, like a Loom recording. The lips move with the voice and the face follows what is being said.

![Seven round narrators: Catalina, Vio, Kazama, Aro, Midori, Kaede and Dot](docs/media/screencast-cast.webp)

```sh
npx skills add NaryaAI/aniwaffle-skills --skill aniwaffle-screencast -g
```

Give your agent a screen recording.

> Use $aniwaffle-screencast on demo.mov. Have Catalina talk me through it, casually, in Japanese.

Or let it use your web app and record that. The page waits for the voice, loading times are cut out, and what the page plays can be heard.

> Use $aniwaffle-screencast to record a one-minute Loom of http://localhost:3000. Aro should try the new search.

The agent watches the video through stills, writes the lines, shows them to you and renders an MP4 with an SRT. Ask for changes in plain words. Only changed lines are spoken again. Rehearsals are free, new speech uses Aniwaffle credits. Characters made with [Mezame](https://github.com/NaryaAI/aniwaffle-mezame) can narrate too.

Use Node.js 20.3+ and FFmpeg. Recording a page also needs Chrome, Chromium or Edge. There is nothing else to install. See [SKILL.md](skills/aniwaffle-screencast/SKILL.md) for the script format.

## Installation

### Codex, Claude Code, Cursor, etc. (`npx skills`)

```bash
npx skills add NaryaAI/aniwaffle-skills
```

To install globally for all projects:

```bash
npx skills add NaryaAI/aniwaffle-skills -g
```

### Claude Code Plugin Marketplace

Inside Claude Code:

```text
/plugin marketplace add NaryaAI/aniwaffle-skills
/plugin install aniwaffle@aniwaffle-skills
```

### Manual installation

Copy the desired skill directory from `skills/` into your agent's skills directory, keeping its name. For example

- **Codex:** `~/.agents/skills/aniwaffle/`
- **Claude Code:** `~/.claude/skills/aniwaffle/`

## Developing Aniwaffle Game Dubbing Studio

Edit the TypeScript and React source in [studio/src](studio/src). Run `cd studio && npm ci && npm run build && npm test` with Node.js 22. Commit the regenerated script, UI assets and third-party notices together. Tests check that the skill matches the source and works when copied outside the repository. No game media or account credentials belong in the skill.

## Testing Aniwaffle Screencast

`node --test tests/*.test.mjs` needs FFmpeg and speaks to a local stand-in, so it uses no credits. The recording tests are skipped without Chrome, and also when Chrome cannot use its sandbox. In that case set `CHROME_NO_SANDBOX=1`. If several are installed, set `CHROME_PATH` to Google Chrome: Playwright's headless shell films pages differently.

## Documentation

- LLM entry index: [`https://aniwaffle.com/llms.txt`](https://aniwaffle.com/llms.txt)
- Emotion and sound tags: [English](https://aniwaffle.com/docs/emotion-tags?utm_source=github&utm_medium=referral&utm_campaign=integration-skills-en) · [日本語](https://aniwaffle.com/docs/ja/emotion-tags?utm_source=github&utm_medium=referral&utm_campaign=integration-skills-ja)
- Stereo and positioning: [English](https://aniwaffle.com/docs/stereo?utm_source=github&utm_medium=referral&utm_campaign=integration-skills-en) · [日本語](https://aniwaffle.com/docs/ja/stereo?utm_source=github&utm_medium=referral&utm_campaign=integration-skills-ja)

## License

MIT — see [LICENSE](LICENSE).
