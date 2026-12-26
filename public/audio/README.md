# Game sound effects

These one-shots were generated locally with Stable Audio 3 Medium (MLX) at
eight sampling steps. The original set used seeds 4101–4113. Softer versions
of the common ball and score cues and dedicated gift, bee, and slime effects
used seeds 5201–5210. The prompts described isolated, warm arcade sports
effects without music or voices. Each output was trimmed to its useful sound,
faded at the edges, peak-normalized, and encoded as mono Ogg Vorbis.

`bump`, `clack`, and `thud` cover ball play. The serve has no separate movement
sound. `perfect`, `counter`,
`rescue`, and `miss` cover special moves. `point` and `lose` signal scoring.
`button`, `rearm`, and `executer` cover hazards.
`gift`, `bee`, and `slime` give the newer power-ups and hazards their own cues.

## Event pack 01

The first extended event pack adds ten stereo sounds generated with the local
Stable Audio 3 Medium MLX model, SAME-L decoder, and eight sampling steps.
The sounds retain their developed body and natural decay. Quiet, decorrelated
room reflections add a little width and space without a prominent echo.
Sources are aligned to their audible onset, faded gently, level-matched, and
encoded as stereo Ogg Vorbis at 44.1 kHz with peak headroom.

| File | Trigger |
| --- | --- |
| `charge.ogg` | A human player starts charging a rally flip; fades on release, cancellation, full charge, pause, or leaving play. |
| `charged.ogg` | The held flip reaches full charge, once per press. |
| `swing.ogg` | A flip is accepted, with volume following its power. |
| `swing-ready.ogg` | A human player's flip cooldown reaches zero. |
| `dive.ogg` | A dive starts successfully. |
| `slide.ogg` | A slide starts successfully. |
| `serve-warning.ogg` | Each of the last three seconds while a human holds the serve; gently rises in pitch. |
| `power-end.ogg` | An active power expires naturally, excluding replacements and resets. |
| `match-win.ogg` | The human wins a solo match, or a local or CPU match ends. |
| `match-lose.ogg` | The human loses a solo match. |

Only the held charge is interrupted; other event sounds keep their spatial
tails. Player cues are panned slightly toward their side of the court.
The pre-existing ball, point, and hazard cues keep their original files.
Prompts, seeds, processing details, and measured durations are recorded in
`event-pack-01.json`. Raw sources and a listening reel are kept locally in
the ignored `output/audio-pack-01/` directory.

## Music

`music/` holds eight two-minute MP3s made from the 29–42 second loops in the
repository's `music/` folder. The number in a file name is the loop's.
`scripts/extend-music.py` splits a loop into drums, bass and the rest, cuts it on
its bar lines and lays it out as a filtered intro, a long body, a breakdown, the
body again and an outro. The last 4.5 seconds are echoes only; `src/audio/music.ts`
starts the next track as they begin, so two tempos never overlap. Tracks are
levelled to -16 LUFS.

To add a loop:

1. Put a 44.1 kHz WAV whose name ends in a number in `music/`.
2. Add its tempo and its four-bar blocks to `TRACKS` in `scripts/extend-music.py`.
3. Run `uv run scripts/extend-music.py <number>`. It needs uv and ffmpeg, and
   downloads the separation model the first time.
4. Add `jungle-<number>` to `TRACKS` in `src/audio/music.ts`.
