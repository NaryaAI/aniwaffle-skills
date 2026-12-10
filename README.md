# Aniwaffle Skills

Official [Agent Skills](https://agentskills.io) for [Aniwaffle](https://aniwaffle.com) Text to Speech — works with Codex, Claude Code, Cursor, and other compatible coding agents.

## Included Skills

### `aniwaffle` ([`skills/aniwaffle`](skills/aniwaffle))

Unified Aniwaffle Text to Speech skill covering:

- **Expressive script writing & tagging** ([`references/scripting.md`](skills/aniwaffle/references/scripting.md)): complete Waffle tag vocabulary (emotions, whispering/shouting delivery, human sounds/interjections, stereo positioning), nesting & validation rules, punctuation craft, Japanese & English examples, and pre-output checks.
- **CLI usage**: installing `@aniwaffle/cli`, signing in, listing voices, and generating audio files from scripts.
- **API integration**: HTTP `POST /v1/tts`, WebSocket `/v1/tts/stream`, long-form jobs, Waffle Stereo PCM, and OpenAI-compatible speech.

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

Copy `skills/aniwaffle` into your agent's skills directory:

- **Codex:** `~/.agents/skills/aniwaffle/`
- **Claude Code:** `~/.claude/skills/aniwaffle/`

## Documentation

- LLM entry index: [`https://aniwaffle.com/llms.txt`](https://aniwaffle.com/llms.txt)
- Emotion and sound tags: [English](https://aniwaffle.com/docs/emotion-tags) · [日本語](https://aniwaffle.com/docs/ja/emotion-tags)
- Stereo and positioning: [English](https://aniwaffle.com/docs/stereo) · [日本語](https://aniwaffle.com/docs/ja/stereo)

## License

MIT — see [LICENSE](LICENSE).
