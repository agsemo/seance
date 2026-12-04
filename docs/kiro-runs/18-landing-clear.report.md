# Run 18: landing page, clear at first sight and animated

## Files written

- `web/index.html`
  - **Hero.** The `h1` claim is unchanged. Under it is a plain sentence: "Your coding agent got its
    change approved, then kept editing. Séance ties the approval to the exact bytes the reviewer saw,
    so Kiro refuses to push anything else." The ghost-approval sentence is explained in the sentence
    itself. The buttons are "Watch it happen", "Try it yourself" and "Code on GitHub". The terminal
    and Void stamp are kept, with a plainer caption.
  - **Watch it happen** (new, right under the hero). Four beats, each a list item with a numbered
    caption and a diff card built from version 2 of the recording: three real diff lines, the short
    hash, the Approved stamp, the edited word "upper case" → "uppercase" with hash `b6dedfd3`, the
    Void stamp with both hashes, and the terminal line
    `Push blocked. Approval covers 2cc08a8e; you are pushing b6dedfd3.` The step buttons and the
    Pause button are in a panel marked `hidden`, which only the script removes.
  - Section titles now read: Watch it happen, What happens, The whole session, as recorded, Try it
    yourself, How Kiro built it, Run it yourself, What this does not prove. The three steps have
    plain titles. "relay" is explained where it is used.
- `web/js/story.js` (new). It exports `mountStory(root, reduce)`. Without a reduced-motion
  preference it adds `.story--live`, which stacks the beats in one cell and shows one at a time.
  Beats last 2.6, 2.8, 3.4 and 5.2 s, then there is a 1.8 s pause and the loop starts again. The
  terminal lines type one character every 28 ms, and the untyped rest keeps its space, so nothing
  reflows.
  - The loop runs only while the story is at least 30% in view and the tab is visible.
  - The step buttons jump to a beat and pause. Pause and Play toggles. Both are native `<button>`s.
  - A visually hidden `aria-live="polite"` line announces a step only when the visitor picks one,
    so the loop does not talk over a screen reader.
  - If the reduced-motion setting changes while the page is open, the story switches between live
    mode and the static strip.
- `web/js/landing.js`. It mounts the story and adds a one-time reveal: a fade and a 1 rem rise as
  each section title, lede, card, step, fact and list enters the viewport, through
  IntersectionObserver. With reduced motion, or without IntersectionObserver, it marks nothing.
  The "Try it yourself" section is left out.
- `web/css/site.css`. All changes are in the "Landing page only" section: a `.hero__plain` rule (it
  replaces `.hero__sub`, which is no longer used), then the story, live mode and motion rules.
  - Animations: the hero stamp lands in 450 ms after a 300 ms delay. The story stamp lands in 350 ms.
    The card and terminal rise in 400 ms. The hash rises in 300 ms. The edited word's tint fades in
    over 600 ms. All use ease-out and scale or translate only, with no overshoot.
  - The three steps reveal 150 ms apart.
  - Every hiding rule (`opacity: 0`, `visibility: hidden`) requires `body.motion` or `.story--live`,
    which a script adds. The motion rules sit in `@media (prefers-reduced-motion: no-preference)`.
- `test/landing.test.ts`. The existing tests are unchanged. Three new tests:
  - The story checks the four captions and the step buttons. It checks that every card line is a
    line of the approved version's diff, apart from the one edited word. It checks the hashes from
    `data/recorded-session.json`, the refusal line and the hidden controls panel.
  - The plain sentence comes after the `h1`, and the section titles are in order.
  - The CSS hides nothing without a script class. Animation and transition times are 150 to 600 ms
    and ease-out. The story and the reveal do not start under reduced motion.

## Commands run

- `node --test test/landing.test.ts test/pages.test.ts test/site-css.test.ts`: 32 pass, 0 fail.
- `npx tsc -p tsconfig.check.json`: clean.
- `PORT=8798 npm start` in the background. I drove headless Chrome over the DevTools protocol at 320,
  375 and 1440 px, in light and dark, with and without reduced motion, and took frames of the story
  at 0.5, 3, 6, 9.5 and 12 s. Then I stopped the relay.
  - `scrollWidth` equalled the viewport width in every case. No element went past the viewport
    outside the scroll boxes.
  - In the live story, the beats changed and the terminal typed.
  - With reduced motion, the story was a static strip of four numbered beats and no element had the
    reveal class.
- The screenshots showed two problems, which I fixed:
  - The newlines between the diff-line spans rendered as blank lines. The spans are now adjacent.
  - In the strip, the cards did not line up under captions of different heights. Each beat now spans
    three subgrid rows, and the card content sits at the top.
- `npm run build`: passes. `npm run check`: 216 pass, 0 fail.

## Departures and choices

- **Hero stays as the first screen.** At 1440×900 the story starts just below the fold, "right
  under" the first screen. I kept the hero's terminal and Void stamp because `test/landing.test.ts`
  checks them there, and the task asks for the hero stamp to keep its stamp-down.
- **"Try it yourself".** Only the heading text changed (from "Edit this diff", still one line), plus
  the nav label. The lede, textarea, stamp and CSS of that section are unchanged, and it gets no
  reveal. Its offset from the top of the page is larger now, because the story section sits above
  it. A capture that scrolls to `#editbox-heading` will find it as before. A capture recorded at a
  fixed scroll position will not.
- **Beat 3 changes three things** (the word, the hash and the stamp), because the task's own beat 3
  names all three.
- **The story card shows three diff lines and no `diff --git` header.** `test/http.test.ts` requires
  the served HTML to hold no diff header.
- **Reveal code lives in `landing.js`**, because the task allowed only `story.js` as a new file.
- **The step list replaces separate previous and next buttons.** The four numbered steps are buttons
  that jump to a beat. In live mode the beat captions are visually hidden, because the step list
  shows the same words.

## For the reviewer

- `session.html` and every shared rule are untouched. Every new selector uses a class that only
  `index.html` uses (`story*`, `beat*`, `scard*`, `hero__plain`, `reveal`, `motion`).
- There is no new dependency, no inline script or style, and no URL in the scripts.
