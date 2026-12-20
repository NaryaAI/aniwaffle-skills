# Aniwaffle Skills

Official [Agent Skills](https://agentskills.io) for [Aniwaffle](https://aniwaffle.com) Text to Speech — works with Codex, Claude Code, Cursor, and other compatible coding agents.

## Choose a skill

| What you want to do | Preview on skills.sh | Install in your project |
| --- | --- | --- |
| Write expressive dialogue or connect the speech API | [Aniwaffle](https://skills.sh/naryaai/aniwaffle-skills/aniwaffle) | `npx skills add NaryaAI/aniwaffle-skills --skill aniwaffle` |
| Dub a game or visual novel and compare takes in context | [Voice Studio](https://skills.sh/naryaai/aniwaffle-skills/aniwaffle-voice-studio) | `npx skills add NaryaAI/aniwaffle-skills --skill aniwaffle-voice-studio` |

You can tag scripts without an API key. Voice Studio requires an Aniwaffle sign-in and workspace. Opening the editor uses no credits.

## Included Skills

### `aniwaffle` ([`skills/aniwaffle`](skills/aniwaffle))

Unified Aniwaffle Text to Speech skill covering:

- **Expressive script writing & tagging** ([`references/scripting.md`](skills/aniwaffle/references/scripting.md)): complete Aniwaffle tag vocabulary (emotions, whispering/shouting delivery, human sounds/interjections, stereo positioning), nesting & validation rules, punctuation craft, Japanese & English examples, and pre-output checks.
- **CLI usage**: installing `@aniwaffle/cli`, signing in, listing voices, and generating audio files from scripts.
- **API integration**: HTTP `POST /v1/tts`, WebSocket `/v1/tts/stream`, long-form jobs, Waffle Stereo PCM, and OpenAI-compatible speech.

### `aniwaffle-voice-studio` ([`skills/aniwaffle-voice-studio`](skills/aniwaffle-voice-studio))

In the game repository, ask your coding agent **“Use $aniwaffle-voice-studio to help me dub this game.”** The agent maps dialogue and narration to speakers, original recordings and [in-game scenes](skills/aniwaffle-voice-studio/references/scenes.md), then opens the local editor. It reports any gaps. Opening Studio costs no credits and leaves the game source unchanged.

1. Select a **Dub language** and a line. Play the scene with the current audio and edit the dialogue beside the picture.
2. Pick a voice and generate 1–5 takes. Review the text and usage before confirming. You can also import a recording under **Audio tracks**.
3. Play each track against the picture. Star favorites for later or click **Choose** to hear a take in context. Open **Selected audio** to test the changes. Games with a self-contained web adapter also support **Download playable copy**.

**Character voices** lets you compare voices and set a default for future takes. Each dub keeps its own script edits, voice assignments, recordings, favorites and selections.

The [project guide](skills/aniwaffle-voice-studio/references/projects.md) covers Ren’Py, Yarn, JSON and localization tables, custom engines and optional playtests. The editor supports English, Japanese and Chinese, with Light, Dark and System themes.

Install or update Voice Studio in Codex with Node.js 22 and npm.

```sh
npx -y skills add NaryaAI/aniwaffle-skills --skill aniwaffle-voice-studio -a codex -g -y
```

You can also launch directly from this repository with Node.js 20.3 or newer. It loads an existing manifest or scans loose audio if none exists. Ask your coding agent to map scripts and capture scenes.

```sh
STUDIO="$PWD/skills/aniwaffle-voice-studio/scripts/studio.mjs"
node "$STUDIO" start --dir /path/to/game
```

Sign in to Aniwaffle and choose a workspace to enter Studio. Ask your coding agent to sign you in on the same machine or follow the sign-in screen. If needed, **Install CLI and sign in** installs the public `@aniwaffle/cli` privately. Signing in uses no speech credits.

Voice Design requires support from both the CLI and workspace. See [SKILL.md](skills/aniwaffle-voice-studio/SKILL.md) for the manifest format, JSON commands and review workflow.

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

## Developing Aniwaffle Voice Studio

Edit the TypeScript and React source in [studio/src](studio/src). Run `cd studio && npm ci && npm run build && npm test` with Node.js 22. Commit the regenerated script, UI assets and third-party notices together. Tests check that the skill matches the source and works when copied outside the repository. No game media or account credentials belong in the skill.

## Documentation

- LLM entry index: [`https://aniwaffle.com/llms.txt`](https://aniwaffle.com/llms.txt)
- Emotion and sound tags: [English](https://aniwaffle.com/docs/emotion-tags) · [日本語](https://aniwaffle.com/docs/ja/emotion-tags)
- Stereo and positioning: [English](https://aniwaffle.com/docs/stereo) · [日本語](https://aniwaffle.com/docs/ja/stereo)

## License

MIT — see [LICENSE](LICENSE).
