# Aniwaffle Skills

Official [Agent Skills](https://agentskills.io) for [Aniwaffle](https://aniwaffle.com) Text to Speech — works with Codex, Claude Code, Cursor, and other compatible coding agents.

## Included Skills

### `aniwaffle` ([`skills/aniwaffle`](skills/aniwaffle))

Unified Aniwaffle Text to Speech skill covering:

- **Expressive script writing & tagging** ([`references/scripting.md`](skills/aniwaffle/references/scripting.md)): complete Aniwaffle tag vocabulary (emotions, whispering/shouting delivery, human sounds/interjections, stereo positioning), nesting & validation rules, punctuation craft, Japanese & English examples, and pre-output checks.
- **CLI usage**: installing `@aniwaffle/cli`, signing in, listing voices, and generating audio files from scripts.
- **API integration**: HTTP `POST /v1/tts`, WebSocket `/v1/tts/stream`, long-form jobs, Waffle Stereo PCM, and OpenAI-compatible speech.

### [Aniwaffle Game Dubbing Studio](skills/aniwaffle-dubbing-studio) (`aniwaffle-dubbing-studio`)

[![Watch Mio’s boss fight demo in Aniwaffle Game Dubbing Studio](docs/media/subway-dubbing-demo.png)](https://raw.githubusercontent.com/NaryaAI/aniwaffle-skills/main/docs/media/subway-dubbing-demo.mp4)

**[Watch the 42-second Subway demo](https://raw.githubusercontent.com/NaryaAI/aniwaffle-skills/main/docs/media/subway-dubbing-demo.mp4)** · [MP4 file](docs/media/subway-dubbing-demo.mp4)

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

## Documentation

- LLM entry index: [`https://aniwaffle.com/llms.txt`](https://aniwaffle.com/llms.txt)
- Emotion and sound tags: [English](https://aniwaffle.com/docs/emotion-tags) · [日本語](https://aniwaffle.com/docs/ja/emotion-tags)
- Stereo and positioning: [English](https://aniwaffle.com/docs/stereo) · [日本語](https://aniwaffle.com/docs/ja/stereo)

## License

MIT — see [LICENSE](LICENSE).
