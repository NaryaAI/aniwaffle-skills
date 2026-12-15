# Link dialogue to what the player sees

Work inside the creator's project. Prioritize the active script and target language. Check whether a stable dialogue ID, translation key or voice reference identifies a line. A filename, cast name or similar phrase on its own is weak evidence.

## Ren’Py

Run `node "$STUDIO" renpy --dir "$GAME" --json` before initializing. This is a read-only proposal. It reads literal .rpy files, skips the translation tree under tl/, and recognizes simple labels, Character declarations, double-quoted dialogue or narration, explicit IDs, voice paths, scene backgrounds, image declarations and simple Movie(play="...") bindings. Look for `data.warnings`. The parser never evaluates Python. Inspect dynamic expressions, layered characters, branches, interpolation, auto_voice, ATL, localization and packed files manually. Paths with no resolved recording use JSON null. Check for an existing mapping before treating them as silent. Replace source-line IDs with durable script IDs where possible.

Inspect the proposed lines and only pass `data.plan` to init. For example, after reviewing a saved proposal, extract it with Node.

```sh
node -e 'const fs=require("node:fs"); const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); fs.writeFileSync(process.argv[2],JSON.stringify(r.data.plan,null,2),{flag:"wx"})' proposal.json plan.json
node "$STUDIO" init --dir "$GAME" --input @plan.json --json
node "$STUDIO" check --dir "$GAME" --json
```

## Per-cue evidence

1. Follow each spoken cue at its call site. In a visual novel track the current background and speaker across scene changes. In a game trace the dialogue table, animation events, sound bank or decoded audio to the active scene. Record a useful script location or event key in `source` and the readable location in `scene`.
2. For moving scenes prioritize actual event playback or an existing animation verified against the cue. Trim lead-in so the first frame matches voice onset. Use a still for a static scene or when no safe capture is available. Use `background` for scenery only, `frame` for an actual composite and `animation` for motion. Never infer a whole screen from a background. If the same cue plays in several places, keep distinct IDs with the common audio path and actual scene evidence.
3. When local playback is available and safe, use the project's normal test or replay flow. Capture from a disposable run. Observe the active cue ID, subtitle event or hash of the decoded input at playback. Match it to the recorded source and capture the first visible frame or a short muted clip starting there. Exclude account information and debug overlays. Verify each claimed animation decodes, has visible content and contains motion beyond the UI alone when possible. Compare a sample against the actual triggers for wrong scenes and drift. Disclose scripted captures and reused or unresolved footage. Avoid reusing arbitrary nearby captures or uploading assets. Keep extracted media under `.aniwaffle/scenes/`. Use simple stable filenames independent of untrusted dialogue.
4. Use project-relative PNG, WebP, JPEG, GIF, AVIF, MP4 or WebM up to 32 MiB per visual. Use `animation` for video. Browser codec support varies. No remote links, SVG, scripts, symbolic links or traversal. If uncertain, omit `visual` or clear it with JSON null. The editor shows adjacent dialogue when media is absent or fails to decode.
5. Check the recording desk. Choose a take and replay the scene. The chosen recording and picture should start, pause and seek together. Compare another version via its waveform and verify the scene follows that recording. The source video stays muted to avoid doubled speech or music. With no chosen version, the player uses the original, then the latest take, then a matching assigned audition. A cue without any recording is labeled as picture only.
6. Send the latest revision and up to 500 changes at a time via `edit --input @edits.json`. Verify `check` counts, then sample the first cue, a changed scene, a repeated cue and an unresolved line. Report unique files and covered lines separately. A scene change alone never requires regenerating a performance.

```json
{
  "revision": "FROM_LIST",
  "changes": [
    {"id": "platform.departure", "scene": "Platform", "source": "game/script.rpy:23",
     "visual": {"kind": "animation", "path": ".aniwaffle/scenes/departure.webm"}}
  ]
}
```

## Other engines and archives

Inspect the project's own loaders and build inputs before extracting. Trace JSON event tables, animation markers, timeline keys or resource indexes. Check the active version against the running build. Work only with assets the creator can access. Use a project-specific extractor if necessary. Keep its provenance and checks beside the extracted files. Do not execute unreviewed game scripts or bypass access controls. Use packed mode whenever replacement needs a rebuild. Preserve all originals. Validate offsets, hashes and cue counts before previewing a rebuilt copy.
