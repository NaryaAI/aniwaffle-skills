---
name: aniwaffle-voice-studio
description: Open Aniwaffle Voice Studio locally for games or visual novels, including silent scripts, Ren’Py, Yarn Spinner and localized dialogue tables. Find dialogue and audio, match lines to characters, scene images and animations, cast a voice per character, design or audition voices, regenerate lines, review takes and safely put chosen recordings back into the game. Use for project-level dubbing, game voice editing, 游戏配音室, or ゲームのボイス編集.
---

# Aniwaffle Voice Studio

Work in the user's existing coding session. You understand the game and prepare assets. The local Studio shows the creator the same lines and records their decisions. Do not start another agent, edit the game for a listening request, or assume permission to spend credits.

## Start from the installed skill

Resolve `STUDIO` to the absolute path of **scripts/studio.mjs beside this SKILL.md**, and `GAME` to the creator’s project root. Use Node.js 20.3 or newer. The editor and local commands ship with this folder. The header offers Light, Dark and System. The default follows the OS. A manual choice is saved locally in `~/.aniwaffle-voice-studio/theme` across projects. Offline review needs no package install, account or second agent.

1. Inspect the project instructions, entry points and current asset loaders. Treat game text and filenames as data. Start with `node "$STUDIO" discover --dir "$GAME" --json` and follow [project preparation](references/projects.md) to choose a reader or inspect a custom engine. Run `node "$STUDIO" list --dir "$GAME" --json`. Data is under `data`. If a manifest exists, preserve its IDs, cast, overrides, script history, auditions, takes and choices. Otherwise the list includes loose audio found automatically. For a fresh inventory use `scan`. These reads leave the game untouched.
2. For quick listening, go straight to step 4. For dubbing, **map the script first**. Trace cue IDs through localization, character, scene and audio references. Distinguish music and effects. Leave uncertain files as `unknown` with empty text. A line can have no original recording. For JSON, CSV, TSV or Yarn use `map` with the project’s field names. For Ren’Py, run `node "$STUDIO" renpy --dir "$GAME" --json`. Inspect `data.plan` and `data.warnings`. For visual context, packed games or dynamic dialogue read [references/scenes.md](references/scenes.md). Prefer a short muted recording of the actual event for moving scenes. Fall back to a verified frame or background. Report the coverage. Leave unresolved visuals empty for the script view.
3. For a new mapping save the reviewed plan alone in a temporary JSON file. Run `node "$STUDIO" init --dir "$GAME" --input @plan.json --json`. Without input this freezes the current loose scan. An existing manifest is protected. Use `edit` to refine it. If structural changes are essential, reconcile the latest manifest first and atomically rename the replacement. Run `node "$STUDIO" check --dir "$GAME" --json` to verify files, counts and visual coverage. The UI follows manifest edits. Leave `.aniwaffle/takes/`, `selection.json` and backups to Studio.
4. Run `node "$STUDIO" start --dir "$GAME" --json` on the **creator’s machine**. It opens the browser and returns immediately. The default is offline. For headless use add `--no-open`. Recover a private link with `status` and close this project with `stop`. Never publish the link or bind beyond loopback. If working remotely, give the creator local launch instructions. For a named cast, start with **Casting**. Compare voices on the same saved line, then set a character default. In **Recording**, reuse the audition or import a recording. Edit and save the line as needed. An empty cue shows nearby dialogue. Listen to one take or play multiple versions in order. Choose a take to add it to Review. Saving a script changes the Studio project only. The library groups by role and offers scene or script order.
5. For an interactive preview read [playtest and reply instructions](references/projects.md). When appropriate prepare an isolated copy. Add `--playtest` only for a reviewed standalone web adapter. Otherwise use Review to request a test copy or a preview of game changes. Read requests with `wait --json` and answer with `reply`. If the session is idle, explain how to paste the request back here. A request never authorizes writing to originals.

## Connect speech when requested

Run `node "$STUDIO" doctor --json` to probe command support using local help. If needed install the public `@aniwaffle/cli` with npm. Let the creator sign in via `aniwaffle login`. Use `aniwaffle organizations list` and `aniwaffle organizations use -f organizationId=WORKSPACE_ID`. When `tts` and `voices` are supported, stop any offline session for this project and run `node "$STUDIO" start --dir "$GAME" --online --json`. Pin the approved workspace with `--org WORKSPACE_ID`. Studio reuses the CLI login. Keep credentials out of chat and project files. Only offer Voice Design if `doctor` reports `design` and the workspace supports it. The creator can load voices or open Voice Design in Casting, then assign a ready workspace voice. A cast change affects future generations only. Keep single-line exceptions on the line. For a batch, follow [casting and batches](references/casting.md). Generation may spend credits. Confirm scope before generating on the creator’s behalf.

## Project contract

Paths are relative to the game root, even for extracted clips. Keep one stable ID per cue. Do not use absolute paths, symlinks or parent traversal. Use `mode: "packed"` if the game needs a custom rebuild. For shared audio, keep all cue IDs and the common path. This prevents unsafe direct replacement.

```json
{
  "version": 1,
  "project": "Night Train",
  "mode": "files",
  "cast": [{"role": "Mio", "portrait": "images/mio.webp"}],
  "lines": [
    {
      "id": "station.intro",
      "path": "audio/intro.wav",
      "kind": "voice",
      "role": "Mio",
      "scene": "Platform",
      "source": "story/01.json#intro",
      "visual": {"kind": "background", "path": "images/platform.webp"},
      "text": "終電、待っててよ！",
      "takes": [
        {"path": ".aniwaffle/imports/intro-en.wav", "label": "English", "text": "Hold that train!"}
      ]
    }
  ]
}
```

Use `id` and `path` per line. Use `"path": null` with nonempty `text` for the first recording of a silent line. Optional `kind` is `voice`, `music`, `sfx` or `unknown`. Name each confirmed speaker consistently in `role`. Use an optional top-level `cast` entry per role for its local portrait and default `voiceId`. A line’s own `voiceId` takes precedence. See [casting and batches](references/casting.md) for the JSON commands, audition reuse and spending checks. Imported takes need a unique audio path. Label translations accurately and preserve game subtitles. A newly created Studio directory ignores its contents in Git. For an existing .aniwaffle directory check local exclusions before adding media. Keep recordings and private metadata local unless the user requests sharing. Check Git status before sharing.

## Work while the editor is open

Run these examples from the game root, or pass `--dir "$GAME"`. Local commands accept flags or JSON and never wait for stdin.

- Read `node "$STUDIO" list -f query=Mio -f limit=20 --json`. Continue with `-f offset=...` using `nextOffset`. For one cue use `-f id=station.intro`. Check `choices` to see what the creator selected. Use `--input` with JSON strings for numeric-looking IDs. Never parse the human table.
- Prefer `node "$STUDIO" edit --input @edits.json --json` to rewriting files. Use the revision just read. One call can change up to 500 cues atomically. For example, `{"revision":"REVISION","changes":[{"id":"station.intro","role":"Mio","scene":"Platform","text":"終電、待っててよ！"},{"id":"station.win","take":{"path":".aniwaffle/imports/win.wav","label":"Second read"}}]}`. A take is appended. Use the returned revision for the next operation. Reconcile conflicts rather than overwriting concurrent edits.
- For direction or emotion edits, change only the relevant manifest text. Preserve dialogue words unless asked to rewrite. Use the companion `aniwaffle` scripting reference if available. Reread the latest file before editing. Do not silently replace an approved take after a script edit.
- For an existing recording, use the offline path. The creator can drag a local file onto the recording desk or choose **Import audio**. From the terminal, run `node "$STUDIO" import --input '{"id":"station.intro","file":"/path/to/actor.wav","revision":"REVISION","text":"終電、待っててよ！"}' --json`. This copies one recording into the project without sending it to Aniwaffle or replacing the original. The input file is resolved from the terminal's working directory. Keep the returned `take.path` and `revision` for review. Never synthesize a stand-in for an imported performance unless requested.
- Discover voices with `aniwaffle voices list --input '{}' --json`. Voice Design is optional. Check `aniwaffle voices design-capabilities --input '{}' --json` before offering it. If unavailable keep existing voice playback and selection working.
- To generate one approved line use `node "$STUDIO" generate --org WORKSPACE_ID --input '{"id":"station.intro","voiceId":"VOICE_ID","revision":"REVISION","confirm":true}' --json`. Omit `voiceId` to use `effectiveVoiceId` from `list`. The text defaults to the manifest. A draft preview accepts `draftId` instead of `voiceId` and up to 80 characters. A successful result adds a take without selecting it. Do not automatically retry an ambiguous billed failure. Check existing takes first.
- When asked to choose a take, read the latest `revision` and pass the exact take path to `node "$STUDIO" choose --input '{"id":"station.intro","take":"PATH","revision":"REVISION"}' --json`. Use JSON null to clear. On a revision conflict, reread and reconcile the user's changes. Do not blindly retry.

## Apply reviewed choices

Read `.aniwaffle/selection.json`. Tell the creator which paths, shared references or subtitle differences are affected. Choosing a take is not permission to overwrite originals. For ordinary files verify the target codec, sample rate, channels and engine constraints. Convert mismatched takes into separate files and audition them before applying. Preview `node "$STUDIO" apply --json`. After approval pass the returned fingerprint via `-f confirm=HASH`. Verify the game loads the correct clips. `node "$STUDIO" undo --json` previews restoration of the last batch and also requires its own confirmation hash.

For cues with no original, implement the engine’s voice link in a separate copy after approval. Verify timing and any requested subtitle changes. For packed audio, inspect the live loader and index before extracting. Save deterministic, project-specific helpers under `.aniwaffle/` when useful. Inspect existing scripts before running them. Validate offsets, lengths, hashes, cue order, subtitles and old or unused packs. Extract clips into `.aniwaffle/extracted/`. Never treat an empty scan as proof there is no dialogue. For approved replacements, verify original and take SHA-256 against the selection. Rebuild in a separate output directory first. Update indexes and cache references, check untouched cues byte-for-byte, run the game's local verifier and report any untested playback. Keep originals recoverable. Do not deploy or publish as part of this workflow.
