# YouTube Side: how it works

YouTube Side is a Manifest V3 Chrome extension that lifts the YouTube watch page's details panel (description, comments, and live chat) beside the video, so it can be read without scrolling away from the picture. On top of that it adds a **study mode** (transcript, chapters, bookmarks, and notes inside the same panel, bookmark ticks on the progress bar, and a notes library page) and an **adaptive layout** (player-anchored geometry, automatic suspension in fullscreen and the miniplayer, opt-in activation rules, and stepping aside from YouTube's own side panels). Two more settings act **across YouTube**, on every page and without the panel: one hides Shorts, the other adds a one-click "Not interested" button to recommended videos.

YouTube stays the data source. The extension repositions and annotates YouTube's own content; it does not host or re-render it.

User-facing behavior and shortcuts are described in the [README](../README.md). This document is for working on the code.

## Design rules

These are binding for changes to the extension:

1. **The content script is dependency-free.** React, styled-components, and Plurid UI exist only in the popup. The content script is plain TypeScript and DOM APIs, held to a bundle budget.
2. **Restyle in place, never move YouTube's nodes.** The panel is YouTube's own `#below` element, changed only through `data-youtube-side-*` attributes, CSS custom properties, and one injected stylesheet. Reparenting `#below` would break YouTube's styles scoped under `ytd-watch-flexy`. Turning the panel off removes every attribute and property the panel added (hiding recommendations is a separate setting and stays as chosen). What the extension adds of its own is a few elements it owns: the study panel, the bookmark ticks, the status line, and the one Not interested button, which sits in `<body>` and never inside a card.
3. **User-controlled behavior.** Nothing activates unless the user asks: automatic activation is opt-in (`never` by default), and closing the panel by hand wins for the rest of that video. Shorts are shown and the Not interested button is absent until the user turns their switches. The extension itself makes a network request only when the user opens the Transcript view; the Not interested button clicks YouTube's own menu entry, and YouTube then sends what it sends for that choice.
4. **Selectors live in adapters.** YouTube markup is undocumented and changes. Page and player selectors belong in `contentscript/page.ts`; Shorts, video cards, and a card's menu belong in `contentscript/feed.ts`; transcript and chapter markup belong in `study/transcript.ts` and `study/chapters.ts`. Adapters return `null` on any mismatch, and the feature shows an empty state instead of failing.
5. **Bounded observation.** Observers watch specific attributes on specific elements; the one subtree observer (late discovery of `#below` and `#related`) stops itself after 10 seconds. Timers and listeners stop with the feature that started them. Nothing observes YouTube's feeds: Shorts are hidden by a style rule, and the Not interested button follows the pointer.
6. **Text only, never HTML.** Page- and user-controlled strings are rendered with `textContent` or text nodes. YouTube enforces Trusted Types, so `innerHTML` would also throw.
7. **Validate everything read from storage.** Options and study data are normalized on every read and write; dimensions, counts, and string lengths are clamped so a corrupted value can never break the layout or grow storage without bound.
8. **Writing style.** No em dashes in documentation or UI text, and no manual line breaks inside paragraphs in documentation.

## Repository layout

```text
README.md                         user documentation
docs/ARCHITECTURE.md              this document
about/                            logo, promo art, store listing text and screenshots
packages/youtube-side-chrome/
  source/
    manifest.json                 MV3 manifest (storage and unlimitedStorage only)
    contentscript/
      index.ts                    entry: starts the controller
      controller.ts               lifecycle, layout pass, shortcuts, messaging, activation
      page.ts                     YouTube page adapter (selectors, player, metadata freshness)
      feed.ts                     YouTube feed adapter (Shorts surfaces and addresses, video cards, a card's menu)
      notInterested.ts            the one-click Not interested button on recommended videos
      player.ts                   pure layout, activation, and preset resolution; context derivation
      styles.ts                   the injected stylesheet and attribute and property names
      toast.ts                    the status line, over the player (Alt+M) or under the masthead
      study/
        studyPanel.ts             study UI (tabs, transcript, chapters, notes, quotes, export)
        markers.ts                bookmark ticks on YouTube's progress bar
        transcript.ts             transcript sources, parsing, search, cache
        chapters.ts               chapter sources and parsing
    data/                         shared by the content script, the popup, and the library
      options.ts                  options schema, defaults, normalization, migrations, write queue
      study.ts                    study record schema, normalization, merging, backups, Markdown
      studyStore.ts               one key per video: queued reads and writes, change subscriptions
      messages.ts                 popup <-> page protocol and validators
      context.ts                  PlayerContext and related types
    popup/                        React popup (settings, side toggle, channel rule, library link)
    library/                      React notes library page (library.html)
    common/                       logging, error boundary, active-tab helper
  test/                           Jest + jsdom tests, Chrome API mock
  scripts/                        clean, package (zip), verify-build (allowlist and budgets)
    live/                         live YouTube checks and store screenshots (real Chrome)
```

## Runtime overview

```text
 popup (React)  -- chrome.tabs.sendMessage -->  content script (one per YouTube tab)
       |      \                                         |
       |       chrome.tabs.create --> library.html      |
       |                                 |              |
       +-------- chrome.storage.local <--+--------------+
                 youtubeSideOptions             settings, shared by all tabs
                 youtubeSideStudy:<videoId>     one video's bookmarks and notes
```

There is no background worker. Shortcuts are handled inside each page, so a tab can only change itself; settings and notes changes reach every page through `chrome.storage.onChanged`. The popup and the library share one `shared.js` chunk (React and styled-components); the content script is always a single dependency-free file.

### The layout pass

All visual state is applied in one `requestAnimationFrame`-coalesced pass, `YouTubeSideController.applyLayout`, scheduled by navigation events, window resize, player resize, page-mode attribute changes, settings changes, and (for a player-anchored panel) page scroll:

1. `watchPage()` binds observers and video listeners to whichever `ytd-watch-flexy`, `ytd-app`, `#movie_player`, and `<video>` exist now.
2. `derivePlayerContext()` reads the page into a `PlayerContext`: video id, channel key, player mode (`default`, `theater`, `fullscreen`, `miniplayer`, `pip`), video kind (`standard`, `live`, `premiere`, `unknown`), duration, and the player's rectangle.
3. `resolveOptions()` overlays the `standard`, `live`, and `theater` presets on the stored options.
4. `resolveLayout()`, a pure function, decides visibility and geometry. Fullscreen and the miniplayer suspend the panel (state is kept, so leaving restores it exactly). The viewport anchor sits under the 56 px masthead. The player anchor aligns to the player and takes its height unless the user chose a size (by dragging or in the popup). A size derived from the player is only ever written to CSS variables, never to storage.
5. The controller writes attributes and CSS variables to `#below`, then measures the rendered panel and cancels any offset its ancestors introduce (`--youtube-side-offset-x` and `-y`), so it sits flush with the chosen edge.
6. The study panel is mounted (idempotently) or unmounted, and the bookmark markers follow the progress bar.

The two settings that act across YouTube are applied at the start of the same pass, before anything about the panel, so they hold on pages that have no `#below` at all; hiding Shorts is also applied without waiting for a pass (see [Across YouTube](#across-youtube)).

Before the geometry is resolved, `resolveSide()` checks YouTube's own side panels (`ytd-engagement-panel-section-list-renderer` expanded: its transcript, chapters, comments, or description panel). When the panel would cover one and the other edge is free, it takes the other edge until YouTube's panel closes; the stored side does not change. An observer on `#panels` watches only their `visibility` attribute. A transcript panel the extension opens briefly to read is ignored, and so is the ad companion panel YouTube opens by itself while an ad plays (`target-id="engagement-panel-ads"`).

`detectWatchLayout()` reports `classic` when `#below` holds the description or the comments and `panels` when only the title block is there (YouTube's experimental layout). The layout is written to `data-youtube-side-layout`, reported to the popup, and in `panels` the Side view explains where the description and comments went.

Other pieces of the pass: the right-side panel uses `direction: rtl` so the native resize handle faces the page; the live chat container is positioned against the panel; the description, the comments, and the live chat can each be hidden while the panel is shown (`data-youtube-side-hide` and the chat's `data-youtube-side-hidden`), and the recommendations column can be hidden at any time; and in **auto invert** mode a sampler draws the video region behind the panel into a 32×32 canvas every 700 ms and inverts the panel's colors above 0.6 luminance, reverting below 0.45 after two agreeing samples. When YouTube Darkview is active, the sampler judges what the viewer sees: it lays Darkview's overlay canvas (`#youtube-darkview-overlay`, which draws only the pixels it inverts) over the sample, and with Darkview's whole-video filter (`video[data-youtube-darkview="active"]`) it uses `(1 - luminance) × intensity`. Dragging the panel's resize handle is committed to the width and height options after 200 ms, together with `customSize`, so a player-anchored panel keeps that size across reloads; reset clears it.

Colors come from the panel's own light and dark palettes, chosen by YouTube's `html[dark]` attribute; YouTube no longer exposes its `--yt-spec-*` color variables on the page.

### Navigation and fresh page data

YouTube navigates in-page. Measured on live pages:

- The URL and the new video's `durationchange` arrive **before** `yt-navigate-finish`.
- The channel link, chapter markers, transcript panel, and inline player response still describe the **previous** video at both `yt-navigate-finish` and `yt-page-data-updated`. They all switch about half a second later, together with `ytd-watch-flexy[video-id]`.

`isPageDataCurrent(videoId)` in `page.ts` compares that attribute with the URL. Channel rules, chapter extraction, and reading YouTube's transcript panel wait for it; the controller re-runs them when the attribute changes.

### Activation

`resolveActivation()` decides, in order of precedence:

1. a **manual override** for this video (Alt+S or the popup switch; remembered in memory for the 100 most recent videos, never stored),
2. a **channel rule** (`always` or `never`, keyed by the channel URL path),
3. the global **auto-activate** setting (`never`, `live`, `long` for videos of 20 minutes or more, `always`),
4. otherwise leave the panel as it is.

It runs on navigation, when page data becomes current, on `durationchange`, and on settings changes. While a pre-roll ad plays (`#movie_player.ad-showing`) the video's duration is treated as unknown, so an ad never counts as a long video. A panel that a rule opened closes again on a video the rule does not match, once that video's kind is known; a panel the user opened stays open.

### Study mode

The study UI is an extension-owned `#youtube-side-study` element prepended to `#below`. Its header has four tabs, **Side** (YouTube's own content, unchanged), **Transcript**, **Chapters**, and **Notes**, plus a bookmark button. Selecting a study view sets `data-youtube-side-view` on `#below`, and the stylesheet hides YouTube's children while it is set. Mounting is idempotent, so layout passes never rebuild the UI or disturb focus, scroll, or typed text; unmounting removes the container and the view attribute.

**Transcript.** Tried in order, only after the user opens the Transcript view:

1. the in-memory cache (three most recently used videos; nothing is stored),
2. a caption file from the player response embedded in the page, but only for tracks that belong to this video and are not bound to a proof-of-origin token (`exp=xpe`, which YouTube answers with an empty body),
3. YouTube's transcript panel, if it is already open for this video,
4. opening YouTube's transcript panel ("Show transcript"), waiting up to 10 seconds for its rows to stop changing, reading them, and closing the panel again if the extension opened it.

If none works the view says so; if YouTube's own panel failed, it offers a retry. Search is case- and accent-insensitive, with highlight ranges mapped back to the original text. Following highlights the current line and scrolls only the list; wheel, touch, scrollbar, or keyboard scrolling pauses it until the user resumes. While the panel is open with study mode on, clicking YouTube's own "Show transcript" button routes that transcript into the view (the extension ignores its own programmatic clicks on that button).

**Chapters** come from YouTube's chapter markers, preferring the chapters panel copy and de-duplicating by start time, with timestamped description lines (at least two, strictly increasing) as a fallback.

**Bookmarks and notes** are stored one key per video (`youtubeSideStudy:<videoId>`) through a serialized write queue, with the video's title and channel once the page shows them. A bookmark's `createdAt` is its id. The video note and bookmark fields save 500 ms after typing stops, bound to the video they were typed on, so an edit survives autoplay moving to the next video. Alt/Option+M bookmarks the moment from anywhere on the page, with the panel open or closed, and shows a status line over the player; inside the note it inserts `[m:ss]` at the caret instead. The note's timestamps are listed under it as buttons that seek. In the Transcript view, Quote appends the current line to the note as `> [m:ss] text`, and Shift+click quotes any line. Each page tags its writes, so a Notes view redraws for changes from another tab or the library but never for its own saves, and never while focus is inside it. Exports flush pending edits first and contain only user-authored data; bracketed note timestamps become links. A rejected storage write shows a notice in the panel; a full video says so instead of dropping a bookmark.

**Bookmark markers** (`markers.ts`) draw a 3 px tick per bookmark inside `#movie_player .ytp-progress-bar`, above YouTube's chapters and below its scrubber, ignoring the pointer. They follow the current video's storage key, and are hidden while an ad plays and for live streams. PluriSpeed draws its speaker strip under the bar, so the two do not overlap.

**The notes library** (`library.html`, opened from the popup) lists every stored video newest first, with search over titles, channels, notes, and bookmarks (case- and accent-insensitive). It exports the shown videos as one Markdown file, backs everything up as JSON (`{ format: "youtube-side-notes", version: 2, exportedAt, videos }`), and restores a backup by merging: bookmarks are joined, and a note is kept, replaced by a longer one that contains it, or appended, so restoring the same file twice changes nothing. Deleting takes a second click. It reloads when any page saves notes.

**Keyboard.** Tabs follow the ARIA tabs pattern (arrow keys, Home, End, roving `tabindex`). YouTube's player shortcuts listen on the page, so the panel keeps Space, Enter, the arrow keys, Page Up and Page Down, Home, and End from leaving its focused buttons; Alt shortcuts and other keys pass through. Changes are announced through a polite live region.

### Across YouTube

Two options act on every YouTube page and are independent of the panel: neither reads `active`, a preset, or a channel rule.

**Shorts** (`shorts`, shown by default). Turning it off sets `data-youtube-side-shorts="hidden"` on `<html>`, and one rule in the stylesheet hides every place a Short is offered: the Shorts entry of the narrow and the wide guide, a channel's Shorts tab, the Shorts shelves of the home feed, the subscriptions feed, and search results, single Shorts among other videos, and the Shorts player. The list of places is `SHORTS_SURFACES` in `feed.ts`. Because it is a style rule with `:has()`, it applies to whatever YouTube adds to a feed later, and nothing has to watch the feeds. A Shorts address is replaced as well (`shortsDestination()`): `/shorts/<id>` becomes `/watch?v=<id>`, where YouTube plays the same Short as a normal video; `/shorts/` leads home; a channel's `/shorts` tab leads to the channel. The replacement uses `location.replace`, so the Back button does not return to the Short, and each address is replaced once. Unlike the layout, the attribute and the replacement do not wait for an animation frame: they are applied at once when the content script starts, when the switch changes, and when YouTube changes the address in place (`yt-page-type-changed` fires as soon as an in-page navigation changes the address, about a second before `yt-navigate-finish`). A tab that is not shown draws no frames, so a Short opened in a background tab would otherwise keep its Shorts page until the tab is looked at. The content script itself starts at `document_idle`, one to four seconds into a fresh load of a Short's address in the loads recorded, and the Shorts page shows until then.

**The Not interested button** (`notInterestedButton`, off by default) is `NotInterestedButton` in `notInterested.ts`. It is one `<button id="youtube-side-not-interested">` in `<body>`, placed with `position: fixed` on the thumbnail of the recommended video under the pointer: a `yt-lockup-view-model` card of the home feed or of the column beside a video that has YouTube's "More actions" button. It is one element and not one per card for two reasons. YouTube re-creates its cards when a feed is drawn again (recorded: a node added to a card was gone after a tab change), so buttons inside cards would need an observer on every feed. And the element YouTube plays its hover preview in, `ytd-video-preview`, is not inside the cards (recorded) but laid over the card it plays for, where it would cover a button inside the card. For the second reason the button is above the page and stays while the pointer is inside the card's rectangle, whatever element is under it. It hides until the pointer moves again when its card moves or is about to go: on a scroll of the page or of a list the card is in (a list that scrolls elsewhere, as a followed transcript does, leaves it alone), on a resize, and on `yt-navigate-start`. A thumbnail partly under the masthead keeps the button on the part that shows.

A click runs YouTube's own menu: the page root gets `data-youtube-side-quiet-menu`, which makes YouTube's menu transparent and deaf to the pointer; the card's "More actions" button is clicked; the open menu is read every 50 ms, never at once, for the "Not interested" entry; the entry is clicked; and the attribute is removed once the menu has closed. The entry is told by its icon (the stroke of the crossed circle), because the menu's words follow the reader's language, and by the English words as a second chance. YouTube keeps one menu for every card, so a menu that is already open is closed first and must have closed before the card's own is opened: another video's entry is never chosen. When the menu has no such entry (signed out, for one), or does not open within 1.5 seconds, the menu is closed and a status line under the masthead says so. Because the choice is YouTube's own entry, YouTube replaces the card with its notice and its Undo as usual. Turning the option off in the middle of a choice ends it at the next look and leaves no menu open.

### Popup and messaging

The popup reads and writes options directly through `data/options.ts` (debounced for sliders and dimension fields) and talks to the active tab with three validated messages:

| Request | Effect |
| --- | --- |
| `GET_STATE` | returns the tab's status |
| `SET_ACTIVE { active }` | toggles the panel as a manual override |
| `APPLY_CHANNEL_RULE { channelKey, rule }` | stores the rule and re-evaluates the open video |

The status is `{ active, available, effectiveVisible, suspendReason, context }`. `active` is the user's intent and `effectiveVisible` is what is rendered, so the popup can explain a suspension. When no YouTube tab answers, the popup hides the tab-specific controls; if the tab stops answering after the popup opened, the popup stores a channel rule itself.

### Storage formats

**`youtubeSideOptions`**, stored as `{ version: 3, values }`:

| Field | Default | Bounds and values |
| --- | --- | --- |
| `background` | `opaque` | `transparent`, `opaque` |
| `blur` | 10 | 0 to 20 px |
| `opacity` | 70 | 0 to 100 % |
| `invertText` | `off` | `off`, `auto`, `on` |
| `width`, `height` | 500, 550 | 320 to 1200, 240 to 1200 px |
| `left` | `true` | panel side |
| `recommendations` | `true` | show the recommendations column |
| `layoutAnchor` | `viewport` | `viewport`, `player` |
| `autoActivate` | `never` | `never`, `live`, `long`, `always` |
| `presets` | `{}` | `standard`, `live`, `theater` partial overlays, clamped like the base values |
| `channelRules` | `{}` | channel path to `always` or `never`, at most 100 |
| `customSize` | `false` | the user sized the panel; a player-anchored panel keeps that height |
| `showDescription`, `showComments`, `showChat` | `true` | panel sections, applied while the panel is shown |
| `studyEnabled` | `true` | show the study header |
| `studyFollow` | `true` | follow the transcript by default |
| `studyAutoOpen` | `off` | `off`, `transcript`, `chapters` when auto-activation opens the panel |
| `bookmarkMarkers` | `true` | bookmark ticks on the progress bar |
| `shorts` | `true` | show Shorts; `false` hides them on every page |
| `notInterestedButton` | `false` | the one-click Not interested button on recommended videos |

Older shapes are migrated on read: unversioned values and version 1 (boolean `blurred` becomes blur 5 or 0, boolean `invertText` becomes `on`), and version 2 (all version 3 fields are additions with defaults). `shorts` and `notInterestedButton` joined version 3 later, again as additions with defaults, so the version did not change. Downgrading to a build that predates version 3 resets settings to defaults.

**`youtubeSideStudy:<videoId>`**, one key per video, stored as `{ version: 2, bookmarks, note, title, channel, updatedAt, writer }`. There is no limit on the number of videos: each save writes only its own video, and the `unlimitedStorage` permission lifts Chrome's 10 MB quota for extension storage (it shows no install warning). Per video: 1,000 bookmarks, labels up to 200 characters, bookmark notes up to 5,000, the video note up to 100,000, title 300, channel 200. A video whose note and bookmarks are all cleared is removed. `writer` identifies the page that saved it, so a page can tell its own changes from others'.

## YouTube facts the code relies on

Verified on live watch pages on 2026-11-10; the rows about Shorts, video cards, and their menu were recorded on 2026-12-03, signed in and signed out. When something breaks after a YouTube update, check these first; each lives in one adapter. `pnpm test:live` exercises most of them.

| Fact | Used for | Where |
| --- | --- | --- |
| `#below`, `#chat-container`, `#related` | the panel, live chat, recommendations | `styles.ts` |
| `ytd-watch-flexy[video-id]` flips when metadata switches to the new video | fresh-data gate | `page.ts` |
| `ytd-watch-flexy[theater]`; the player moves to `#full-bleed-container` and `#player` measures 0×0 | theater mode, player geometry (measure `#movie_player`) | `page.ts` |
| `ytd-app[miniplayer-is-active]` (the flexy gets `hidden`) | miniplayer suspension | `page.ts` |
| `#movie_player.ad-showing`; ads play in the main `<video>` | ignore ad durations, block seek and bookmark | `page.ts` |
| `#movie_player .ytp-live` | live detection (sidebar badges must be ignored) | `page.ts` |
| `ytd-watch-metadata ytd-video-owner-renderer a[href]` | channel key | `page.ts` |
| `ytd-watch-metadata #channel-name a` text | channel name for the library | `page.ts` |
| `#below ytd-watch-metadata #description` and `#below ytd-comments#comments` | panel sections; the classic layout | `styles.ts`, `page.ts` |
| `ytd-watch-flexy #panels` holds `ytd-engagement-panel-section-list-renderer[visibility]`; an ad expands `engagement-panel-ads` | stepping aside from YouTube's side panels | `page.ts` |
| some videos open a transcript panel with no `target-id` (it holds the transcript rows); its close button is `#visibility-button button` | closing exactly the panels the extension opened | `transcript.ts` |
| `#movie_player .ytp-progress-bar` holds `.ytp-chapters-container` and `.ytp-scrubber-container` | bookmark markers | `page.ts`, `styles.ts` |
| caption `baseUrl`s carry `exp=xpe` and need a player-minted `pot` token | skip token-bound caption files | `transcript.ts` |
| `ytd-video-description-transcript-section-renderer button` opens the transcript | transcript source 4 | `transcript.ts` |
| `transcript-segment-view-model` rows with `.ytwTranscriptSegmentViewModelTimestamp` and `.ytAttributedStringHost` (legacy `ytd-transcript-segment-renderer` still read) | reading the transcript panel | `transcript.ts` |
| `ytd-macro-markers-list-item-renderer` with `#time` and `h3.macro-markers[title]`, rendered up to three times | chapters | `chapters.ts` |
| YouTube's player shortcuts listen on the page, not only on the player | keeping panel keys local | `studyPanel.ts` |
| the theme is `html[dark]`; YouTube's `--yt-spec-*` color variables no longer exist on the page | the panel's own light and dark palettes | `styles.ts` |
| Trusted Types are enforced | text-only rendering | everywhere |
| YouTube Darkview's `#youtube-darkview-overlay` canvas and `video[data-youtube-darkview]` filter (with `--youtube-darkview-intensity`) | auto invert judging the darkened picture | `page.ts` |
| the narrow guide's Shorts entry is `ytd-mini-guide-entry-renderer` with `a[href="/shorts/"]`; the wide guide's is `ytd-guide-entry-renderer` with `a[title="Shorts"]` and an empty `href` | hiding the guide entry | `feed.ts` |
| a channel's Shorts tab is `yt-tab-shape[tab-title="Shorts"]` | hiding the tab | `feed.ts` |
| Shorts shelves: `ytd-rich-section-renderer` holding `ytd-rich-shelf-renderer[is-shorts]` in the home and subscriptions feeds, `grid-shelf-view-model` in search results | hiding the shelves | `feed.ts` |
| a Short is `ytm-shorts-lockup-view-model` inside `ytm-shorts-lockup-view-model-v2`, linking to `/shorts/<id>`; among search results it is a `ytd-video-renderer` whose links start with `/shorts/` | hiding single Shorts | `feed.ts` |
| the Shorts player is `ytd-shorts` at `/shorts/<id>`, and `/watch?v=<id>` plays the same Short on the watch page | replacing a Short's address | `feed.ts` |
| on an in-page navigation `yt-navigate-start` fires with the old address, `yt-page-type-changed` about 0.1 s later with the new one, and `yt-navigate-finish` about a second after that | replacing the address early; hiding the button | `controller.ts`, `notInterested.ts` |
| a recommended video is a `yt-lockup-view-model` card, under `ytd-browse[page-subtype="home"]` and under `ytd-watch-next-secondary-results-renderer`, with its picture in `yt-thumbnail-view-model` and its menu button in `.ytLockupMetadataViewModelMenuButton` | finding the card and placing the button | `feed.ts` |
| YouTube re-creates the cards when it draws a feed again (a node added to a card is lost), and its hover preview element, `ytd-video-preview`, sits in a container of its own outside the cards | one button in `<body>`, kept by the pointer's position | `notInterested.ts` |
| one `ytd-popup-container tp-yt-iron-dropdown` serves every card's menu; closed, it is `display: none`; its entries are `yt-list-item-view-model` with a `button[role="menuitem"]`; it closes on an Escape `keydown`; entries act on a click from a script | driving the menu | `feed.ts`, `notInterested.ts` |
| the icon of "Not interested" is a crossed circle whose path contains `L4.755 6.661`; signed out, the menu has no such entry | telling the entry in any language; the "not offered" line | `feed.ts` |
| the masthead's `z-index` is 2020 | the button (2018) and the page status line (2030) | `styles.ts` |
| a tab that is not shown runs no `requestAnimationFrame` callback: with the replacement in the layout pass, a Short's address opened in such a tab stayed (3 of 3 tries) and was replaced 0.2 s after the tab was shown | applying Shorts at once, outside the layout pass | `controller.ts` |

## Building, testing, and releasing

```sh
cd packages/youtube-side-chrome
pnpm install --frozen-lockfile
pnpm check        # peers, Biome, strict tsc, Jest with coverage, production package and verification
pnpm test:live    # builds, then runs the extension in installed Chrome against live YouTube
pnpm screenshots  # builds, then writes 1280x800 store screenshots to about/images/store
```

- **Unit tests** run in Jest + jsdom with a Chrome API mock (`test/chrome.ts`). Global coverage must stay at or above 85 % for statements, branches, functions, and lines. Parsers are tested against markup recorded from live pages, not against YouTube itself.
- **Live checks** (`scripts/live/`) load the built extension into the installed Google Chrome with Puppeteer and walk through activation, transcript, search, keyboard handling, notes, theater, chapters after navigation, the miniplayer, and deactivation on real watch pages, then through Shorts shown and hidden on a channel's Shorts tab, that tab's address and a Short's address (in the shown tab and in one that is not shown), a search (when YouTube serves Shorts in it, which it does only in some sessions), and the Not interested button beside a video. The browser is signed out, where YouTube's menu has no "Not interested": the checks cover the button, the unseen menu, and the "not offered" line, and that a menu entry acts on a click from a script; the choice itself is in the release checklist. They need network access, depend on YouTube's current markup and on which ads play, and are not part of `pnpm check`. Set `CHROME_PATH` to use another Chrome binary, `HEADFUL=1` to watch the run, and `LIVE_LECTURE_VIDEO` or `LIVE_CHAPTERED_VIDEO` to test other videos.
- **Store screenshots** (`pnpm screenshots`) render six 1280×800 scenes from the built extension. Each attempt uses a fresh profile; a scene is retried when an ad or player error shows, when the frame is not at the requested moment, or when YouTube serves its experimental layout. Ads, sponsored cards, the merch shelf, and off-topic recommendations are hidden. `SCREENSHOTS_ONLY=2,4` regenerates only the named scenes.
- **Budgets** (`scripts/verify-build.mjs`): `contentscript.js` at most 78 KB raw and 24 KB gzip; `shared.js` (React and styled-components, loaded by the popup and the library) 260 KB and 85 KB; `popup.js` 300 KB and 90 KB; `library.js` 60 KB and 20 KB; archive at most 220 KB. The content script is about 74 KB and 22 KB, so there is still hotfix room; the stylesheet text is the first place to trim if more is needed. The font is bundled under `source/assets/fonts/`, so extension pages make no network requests.
- **Versions:** the manifest `version` is the Chrome Web Store lineage and must strictly increase on every upload; it is independent of the npm package version.
- **Local testing:** `pnpm build`, then load `distribution/` with **Load unpacked** in `chrome://extensions`.
- **Store listing:** the description, permission justifications, and privacy answers live in `about/store-listing.md`; upload `distribution-zip/youtube-side-v<version>.zip`.

Release checklist on real YouTube, signed in, in a normal Chrome profile (the automated checks cannot cover these):

- a lecture over an hour: transcript loads, search, follow for a few minutes without visible jank, and clicking lines far ahead and behind while the video plays (playback must continue from the clicked line);
- a chaptered video's transcript (in a logged-out automated browser YouTube's own panel failed to load for one), an ASR-only video, a video without captions, a live stream, and a premiere;
- theater on and off repeatedly, fullscreen and the miniplayer with the panel open, picture-in-picture;
- auto-activation rules and a channel `never` rule over a global `always`;
- a screen-reader pass through the study tabs and bookmarks;
- Alt+M in fullscreen (the status line shows inside the player) and the bookmark marks with PluriSpeed's speaker strip enabled on the same video;
- the notes library: a backup saved in one profile and restored in another, then restored again (nothing doubles);
- Shorts off: the home page, the subscriptions feed, a search, a channel, and the column beside a video show no Short and no gap where one was; a link to a Short opens the watch page; Shorts on brings everything back;
- the Not interested button, on the home page and beside a video: one click replaces the video with YouTube's notice, its Undo works, the menu never shows, the button stays usable while the hover preview plays, and a Mix or playlist card either works or says that YouTube offers no entry;
- the store build and a local build installed together.

## Known limitations

- Transcripts depend on YouTube: most caption files need a token only the player can create, so the transcript usually comes from YouTube's own panel, which opens briefly while it is read. If YouTube cannot load it, the Transcript view offers a retry.
- Chapters exist only where YouTube shows chapter markers or the description lists timestamps.
- YouTube is testing a watch layout (seen in some fresh visitor sessions in November 2026) that moves the description and comments out of `#below` into its own panel beside the video, with Description and Comments buttons in a rail on the right. Its markup has not been recorded yet: nine fresh sessions probed on 2026-11-15 all served the classic layout. The extension prepares for it without depending on its markup: `detectWatchLayout()` reports `panels` when `#below` holds only the title block, the Side view then says where the description and comments went and points to the study views, and the panel steps aside from YouTube's side panel when that panel is one of its engagement panels. If the layout hides the description in place rather than moving it, detection stays `classic`, which is today's behavior. When the layout is next seen, record its markup into a test fixture, confirm the detection and the dodge, and consider restyling YouTube's own panel in place as the Side view there.
- In automated, logged-out browsers YouTube does not stream ranges past the initial buffer, so seeking far ahead stalls there for YouTube's own controls and the extension alike; the live checks avoid long seeks, and the release checklist covers seeking during real playback.
- The panel cannot appear inside fullscreen: only the fullscreen element's subtree is rendered, so the panel suspends instead.
- Two Shorts places are told by the word "Shorts" in their markup: the entry of the wide guide and a channel's tab. In an interface language that names Shorts differently they would stay; every other place is told by its element or its `/shorts/` link. Shorts are hidden where they were recorded (see the facts table); a place YouTube adds later shows until its selector joins `SHORTS_SURFACES`. On a fresh page load the rule applies once the options have been read from storage; in five loads recorded on 2026-12-03 that was before any Short was drawn, but a slow read could show Shorts for a moment.
- The Not interested button exists only for `yt-lockup-view-model` cards on the home page and beside a video, and only for a signed-in reader does YouTube's menu hold the entry. The choice itself has not been run by the automated checks, because it changes an account's recommendations, and neither has the button under a playing hover preview, which needs a signed-in home feed; both are in the release checklist. If YouTube redraws the icon, the entry is still found in English and, in other languages, reported as not offered until `NOT_INTERESTED_ICON` is updated.

## Possible next steps

Not implemented; listed so the ideas are not lost.

1. **Custom shortcuts** through `chrome.commands`, with a small worker relaying commands to the active YouTube tab.
2. **Docking layouts:** overlay and push-content layouts next to today's floating panel.
3. **Cross-device settings:** `chrome.storage.sync` as a second storage adapter, with local fallback and an explicit migration.
4. **Accessible in-page control:** an optional keyboard-accessible handle with status announcements and reduced-motion behavior.
