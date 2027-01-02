# Hellfire edition

Hellfire is a second version of the game. It keeps the dolls, maps, traps, power
bats, controls and first-to-10 match of Classic and changes how a rally is won
and how everything looks and sounds. Every tuning number lives in
[`src/hellfire/rules.ts`](../src/hellfire/rules.ts).

## Rules

**Rally heat.** Each time the ball changes sides the rally gets hotter. A kick
adds 1 more, and a super or a clash of two flips adds 3 more.

| Stage | Heat | Point is worth | Match speed |
| --- | --- | --- | --- |
| Cold | 0 | 1 | 100% |
| Ember | 2 | 1 | 104% |
| Blaze | 5 | 2 | 108% |
| Hellfire | 9 | 3 | 112% |

**Fury.** Touches fill a bar; dives, slides, kicks, clashes and lost points fill
it faster. A full bar buys one super: hold the serve key near the ball to full
charge and release. If the kick misses the ball, the fury is kept.

- Player 1 sends a burning ball straight down with *Meteor*. Stopping it with an arm
  or a hand costs that arm until the next round.
- Player 2 sends three balls across the net with *Phantom*. Only one is real.

**Spikes.** An ordinary flip kick sends the ball flat and fast. Holding toward
the net lands it deep, holding away from the net drops it short. Flips come back
after 5 seconds.

**Knockdowns.** Kicking the opponent floors them for a moment. The same doll
cannot be floored again for 5 seconds.

**Blasts.** Every point explodes where the ball died and throws the doll that
lost it; the hotter the rally, the bigger the blast. The last point of a match
takes the loser apart. Dolls are whole again next round.

**Clutch.** From Blaze up, time slows for a heartbeat when a falling ball is
about to be saved or lost.

**Bats** bring powers about twice as often.

## How it is built

`src/edition.ts` names the two versions and remembers the choice. Everything
else is in `src/hellfire/`, which is loaded on demand, so Classic never downloads
its code, styles or fonts.

| File | Role |
| --- | --- |
| `rules.ts` | Tuning numbers and the events the picture and sound react to |
| `world.ts` | `HellfireWorld`, a subclass of the classic `GameWorld` |
| `view/` | Renderer: camera, layers, particles, heat field, shaders |
| `hud.ts`, `hellfire.css` | Scores, fury bars, announcer, menu styling |
| `audio.ts` | Synthesised effects, and the soundtrack's mix: louder with heat, muffled in slow motion. A synthesised score stands in if no track loads |

`HellfireWorld` changes behaviour only by overriding small hooks in `src/sim/`,
such as `pointValue()` or `stepSeconds()`. Their defaults reproduce Classic, so a
change to a default is a change to Classic.

The renderer draws ink layers on 2D canvases. The red, green and blue channels
of the heat field carry Player 1's fire, Player 2's ghostfire and white light.
WebGL 2 then lights the scene, burns the
field and adds bloom and lens effects. Without WebGL 2 the layers are stacked
flat and the field is drawn in plain colours; the game plays the same.
The camera shows the whole court and holds still through a rally. It leans in
only for a super or a scored point, and only the biggest blows shake it. The
scenery is kept dim, soft and nearly still, so the ball and the dolls stand out.
[`view/intensity.ts`](../src/hellfire/view/intensity.ts) holds one number per
kind of effect (sparks, flames, shake, flash and so on): start there to make the
picture louder or calmer.

Resolution drops automatically when frames run late. With reduced motion there
is no camera movement, shake, flash or speed line.
