# Aniwaffle Skills

Official [Agent Skills](https://agentskills.io) for [Aniwaffle](https://aniwaffle.com) Text to Speech — works with Codex, Claude Code, Cursor, and other compatible coding agents.

## Included Skills

### `aniwaffle` ([`skills/aniwaffle`](skills/aniwaffle))

Unified Aniwaffle Text to Speech skill covering:

- **Expressive script writing & tagging** ([`references/scripting.md`](skills/aniwaffle/references/scripting.md)): complete Waffle tag vocabulary (emotions, whispering/shouting delivery, human sounds/interjections, stereo positioning), nesting & validation rules, punctuation craft, Japanese & English examples, and pre-output checks.
- **CLI usage**: installing `@aniwaffle/cli`, signing in, listing voices, and generating audio files from scripts.
- **API integration**: HTTP `POST /v1/tts`, WebSocket `/v1/tts/stream`, long-form jobs, Waffle Stereo PCM, and OpenAI-compatible speech.

### `aniwaffle-voice-studio` ([`skills/aniwaffle-voice-studio`](skills/aniwaffle-voice-studio))

Ask your coding agent to “open Aniwaffle Voice Studio for this game or visual novel and match each line to its scene.” Choose Light, Dark or System in the header. Studio remembers this setting on your computer across restarts. The skill includes a local editor, an agent CLI and the [scene mapping guide](skills/aniwaffle-voice-studio/references/scenes.md). Use English, Japanese or Chinese to edit dialogue, preview frames and animations, import a performance and compare takes. Open **Casting** to compare voices on a character’s own lines, design a voice when available, or set a default. Switch to **Recording** to reuse that audition, override a single line, bring in audio, or preview a batch of untouched lines before generating. Compare 3–5 voices on the same line or 3–5 readings by one voice. Star favorites, replay a round and switch back to earlier choices in this project. A new default leaves recorded and chosen performances in place. Browse by character, scene or script order. The [project guide](skills/aniwaffle-voice-studio/references/projects.md) covers engine discovery, Ren’Py and Yarn, JSON and localization tables, optional web playtests, and a request and reply workflow with the current coding agent for other game engines.

Install just Voice Studio in Codex with Node.js 22 and npm.

```sh
npx -y skills add NaryaAI/aniwaffle-skills --skill aniwaffle-voice-studio -a codex -g -y
```

For a direct launch from this repository, use Node.js 20.3 or newer.

```sh
STUDIO="$PWD/skills/aniwaffle-voice-studio/scripts/studio.mjs"
node "$STUDIO" start --dir /path/to/game
```

Studio checks Aniwaffle sign-in on open. If needed, click **Install CLI and sign in** to install the public `@aniwaffle/cli` privately, authorize in the browser and select a workspace. Voices load without restarting. Use **Continue offline** or `start --offline` for local review. No speech is generated on sign-in.

The library covers spoken dialogue and narration. The agent can trace opaque filenames back to the script. Music and effects stay out of the library. Choose a take to hear it with the scene, or click the picture to play or pause. Voice Design requires support from both the CLI and workspace. See [SKILL.md](skills/aniwaffle-voice-studio/SKILL.md) for the Ren’Py importer, manifest format, JSON commands and review workflow.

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
