# Aniwaffle Skills

Official [Agent Skills](https://agentskills.io) for [Aniwaffle](https://aniwaffle.com) Text to Speech — works with Codex, Claude Code, Cursor, and other compatible coding agents.

## Included Skills

### `aniwaffle` ([`skills/aniwaffle`](skills/aniwaffle))

Unified Aniwaffle Text to Speech skill covering:

- **Expressive script writing & tagging** ([`references/scripting.md`](skills/aniwaffle/references/scripting.md)): complete Waffle tag vocabulary (emotions, whispering/shouting delivery, human sounds/interjections, stereo positioning), nesting & validation rules, punctuation craft, Japanese & English examples, and pre-output checks.
- **CLI usage**: installing `@aniwaffle/cli`, signing in, listing voices, and generating audio files from scripts.
- **API integration**: HTTP `POST /v1/tts`, WebSocket `/v1/tts/stream`, long-form jobs, Waffle Stereo PCM, and OpenAI-compatible speech.

### `aniwaffle-voice-studio` ([`skills/aniwaffle-voice-studio`](skills/aniwaffle-voice-studio))

In the game repository, ask your coding agent **“Use $aniwaffle-voice-studio to help me dub this game.”** The agent maps dialogue and narration to speakers, original recordings and [in-game scenes](skills/aniwaffle-voice-studio/references/scenes.md), then opens the local editor. It reports any gaps. Opening Studio costs no credits and leaves the game source unchanged.

1. In **Dialogue**, play the original with its scene. Edit the words or switch between translations found in the game.
2. Click **Re-dub line** or **Add voice** for a silent line. Pick a voice and generate one take or 3–5 variations. You can also **Import audio** offline.
3. Compare recordings, star favorites and click **Choose** to add a take to **Review**. Original audio stays available. To compare voices or set a character default for future takes, open **Character voices**.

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

Studio checks Aniwaffle sign-in on open. If needed, click **Install CLI and sign in** to install the public `@aniwaffle/cli` privately, authorize in the browser and select a workspace. Voices load without restarting. Use **Continue offline** or `start --offline` for local review. No speech is generated on sign-in.

Voice Design requires support from both the CLI and workspace. See [SKILL.md](skills/aniwaffle-voice-studio/SKILL.md) for the manifest format, JSON commands and review workflow.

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
