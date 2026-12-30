---
name: aniwaffle-direct
description: Write or direct English and Japanese scripts for Aniwaffle TTS’s Waffle Anime 1.0. Use for acting directions, changes in delivery and sounds made by the speaker. Other Waffle models use different tags.
metadata:
  version: "1.2.0"
---

# Aniwaffle Direct

Write a ready-to-paste script for Waffle Anime 1.0 (`waffle:1.0-anime`). This skill runs offline and produces text only. It uses no Aniwaffle credits. To hear the result, select Waffle Anime 1.0 in the Playground before pasting. Generating speech uses your workspace allowance.

```text
<Holding back anger, in a low, tight voice, stressing each word>Say that again. What did you just call me?
<怒りを押し殺して、低く張りつめた声で、一語ずつ噛みしめるように>もう一度言って。今、私のことなんて呼んだ？
```

Use `<direction>` before the words to direct and `[sound]` where the sound is heard. Both are optional. The phrases above give the feeling, the sound of the voice and the stress. A label like `angry` alone leaves the actor guessing.

## Direct the scene

<!-- direct:begin -->
Read the scene first. What does the speaker want the listener to hear? What are they holding back? Keep every word, punctuation mark, space and line break of the dialogue. Write cues in the language of the dialogue.

A direction is silent. Place it where the delivery changes, even within a sentence. It lasts until the next direction, across pauses and sentences. A small shift in emphasis rarely needs a new one. When an intense delivery ends, say how the voice settles.

Write a short phrase an actor can play. Combine two or three details you can hear together. Give the feeling or attitude a specific sound through vocal strength, texture, pace, pitch or stress. A whisper uses breath alone. A soft voice still has a tone. Leave out backstory, lists of emotions and sequences of actions.

A sound takes time and can stand alone. Laughter in the words belongs in a direction. A laugh that interrupts the words gets a sound cue where it happens. Name it briefly, adding intensity, length or texture only when it matters. If the dialogue spells out the sound, keep those letters exactly once and put the cue immediately before them.

Use one cue at the start of a continuous sound. Split it only when it stops and starts again, changes kind or speech intervenes. Keep replies and hesitations as words. Only cue sounds from the speaker’s mouth, nose or throat. Skip accidental clicks and ordinary breaths taken to speak, even in a rush. Mark a breath only when it is a distinct action or reaction. Many lines need no sound.
<!-- direct:end -->

Read the [English](references/english.md) or [Japanese](references/japanese.md) guide for the language of the script. Adapt its phrases to the scene or write your own. For a new script, let a sound cue stand on its own. For example, use `[a short laugh]` without adding “ha ha” after it.

## Check and return

1. For a new script, write the dialogue first. For supplied lines, change the words only when asked. Keep existing cues unless the user requests replacement or conversion from another model.
2. Keep each cue on one line. Avoid closing tags, nesting, braces and stereo positions. Escape a literal `<`, `[` or `\` with a backslash. In JSON, let the JSON writer handle the additional escaping.
3. Run the checker from this skill’s folder. Pass both texts through standard input so no copy of the script needs to be saved. Keep all spaces and line breaks.

```bash
node scripts/check.mjs --stdin <<'END_OF_SCRIPT'
Are you leaving already?
--- directed ---
<Soft and thoughtful, with a little breath escaping at the end>Are you leaving already?
END_OF_SCRIPT
```

For a new script, add `--new` and pass only the directed text. For existing files, use `--original FILE --script FILE`. Use `--replace-cues` only for requested cue changes. If timing is fixed, leave sounds in place, add directions only and pass both texts with `--timed`.

Resolve every `FIX` and review each `LOOK`. Without Node.js, compare the dialogue with cues removed against the original yourself and mention the manual check. Return the ready script in one code block. Write to the user’s files only when asked.
