# Chrome Web Store listing

Everything the developer dashboard asks for when publishing YouTube Side 1.1.0. Paste the text blocks as they are; each paragraph is one line, and the store keeps the line breaks.

## Package

Upload `packages/youtube-side-chrome/distribution-zip/youtube-side-v1.1.0.zip`, built with `pnpm package`. The store currently has 1.0.5, so 1.1.0 is a valid update. Permissions compared with 1.0.5: `unlimitedStorage` is added, so notes are never limited by Chrome's 10 MB extension storage quota; it has no permission warning, so it does not prompt. The content script now matches only `https://www.youtube.com/*` instead of every youtube.com subdomain (YouTube Music and Studio have no watch page for it to work on); a narrower host permission never prompts either. Existing users get the update without a permission prompt. The package built on 15 November does not hold the Shorts switch and the Not interested button; run `pnpm package` again before uploading.

## Summary

The store shows the manifest `description` as the summary (119 of 132 characters):

```text
Read YouTube descriptions, comments, and live chat beside the video, with a searchable transcript, chapters, and notes.
```

## Description

```text
YouTube Side shows a video's description, comments, and live chat beside the video instead of below it, so you can read along without scrolling away from the picture. It keeps YouTube's own content and only moves it.

Shortcuts (Alt on Windows and Linux, Option on Mac):
• Alt+S: show or hide the side panel
• Alt+B: switch between a transparent and a tinted, blurred background
• Alt+L: move the panel to the left or right edge
• Alt+R: show or hide the recommendations column
• Alt+T: switch between the Side, Transcript, Chapters, and Notes views
• Alt+M: bookmark the moment, even with the panel closed (in a note, it inserts the current time)

Study mode
• Transcript: search it, follow along as the video plays, and click any line to jump there
• Chapters: see the video's chapters with the current one highlighted, and jump to any of them
• Notes: bookmark moments with one click, add labels and notes, insert timestamps that jump back to the moment, and export them as Markdown
• Quote: add a transcript line to your notes with its time
• Bookmarks appear as marks on YouTube's progress bar
• Notes library: every video you took notes on in one page, searchable, with Markdown export and backup files you can restore anywhere

Layout
• Resize the panel by dragging its corner; the size is remembered
• Anchor the panel to the edge of the window or to the video player
• Steps aside in fullscreen and the miniplayer, and comes back when you return
• Optionally opens by itself for live streams, long videos, or channels you choose, and closes again on videos that don't match
• Moves out of the way of YouTube's own side panels
• Show or hide the description, comments, and live chat in the panel
• Can invert its text automatically when the video behind a transparent panel is bright
• Follows YouTube's light and dark themes

Across YouTube (two switches; nothing changes until you use them)
• Hide Shorts: no Shorts in the guide, on the home page, in subscriptions, in search, or on channels; a link to a Short opens it as a normal video
• Not interested in one click: a button on the recommended video under your pointer does what "Not interested" in its menu does, and YouTube's Undo still works

Privacy
YouTube Side has no analytics and sends nothing to its developer. Your settings, bookmarks, and notes stay in your browser's extension storage, and backups are files you save yourself. Transcripts come from YouTube itself, only when you open the Transcript view, and are never saved; only lines you quote into your notes are kept. The Not interested button chooses YouTube's own menu entry, so the choice goes to YouTube exactly as when you make it yourself.

More for YouTube from the same developer: https://watch.plurid.com
```

## Homepage

In the listing's homepage field: `https://watch.plurid.com/side`. The last line of the description points to the other extensions; it is the only way these users hear of them.

## Screenshots

Upload in this order from `about/images/store/` (1280×800 PNG, regenerate with `pnpm screenshots`):

1. `1-side-panel.png`: the description and comments beside the video
2. `2-transcript-search.png`: transcript search with highlighted matches
3. `3-chapters.png`: chapters with the current one highlighted
4. `4-notes.png`: bookmarks with labels and notes, ready to export
5. `5-theater-anchor.png`: theater mode with the panel anchored to the player
6. `6-light-right.png`: light theme, panel on the right, recommendations hidden

## Promo tiles

Refreshed, in `about/images/`: `promo-1.png` (small promo tile, 440×280) and `promo-2.png` (marquee promo tile, 1400×560).

## Privacy practices tab

**Single purpose:**

```text
YouTube Side makes a YouTube video's supporting information easier to use while watching: it shows the description, comments, live chat, transcript, chapters, and the user's own notes in a panel beside the video, and keeps those notes in a local library.
```

Review risk, for the owner to decide before uploading: the Shorts switch and the Not interested button act outside the watch page and are not "supporting information", so a reviewer can read them as a second purpose and ask for them to be removed or moved to another extension. The statement above is left as published. If the two stay in this extension, this wording covers them:

```text
YouTube Side lets the viewer arrange YouTube around the video they chose to watch: it shows the description, comments, live chat, transcript, chapters, and the user's own notes in a panel beside the video, keeps those notes in a local library, and, when asked, hides Shorts and adds a one-click "Not interested" to recommended videos.
```

**Permission justification, `storage`:**

```text
Saves the user's settings (panel size, side, background, and study options) and the bookmarks and notes they write, locally in the browser.
```

**Permission justification, `unlimitedStorage`:**

```text
Bookmarks and notes are kept per video, locally, for as many videos as the user studies. This lifts the browser's 10 MB extension storage quota so older notes are never lost to it. Nothing leaves the browser.
```

**Host permission justification (content script on `https://www.youtube.com/*`):**

```text
The extension rearranges the YouTube watch page to show the video's details beside the player and adds the study panel. With two optional switches it also hides Shorts on YouTube's pages and adds a one-click "Not interested" button to recommended videos, which clicks YouTube's own menu entry. It runs only on www.youtube.com and reads only what YouTube shows there.
```

**Remote code:** No. All code ships in the package; the extension loads no remote scripts.

**Data usage:** the current declaration ("will not collect or use your data") stays accurate. Nothing is sent to the developer or any third party. Settings, bookmarks, notes, and the video titles and channel names saved with them stay in local extension storage; backups are files the user saves. Transcripts are read from YouTube's own page while the user has the Transcript view open, kept in memory for at most three videos, and never stored or transmitted, except lines the user quotes into their own notes. The Not interested button clicks YouTube's own menu entry in the user's page; YouTube receives that choice as it does when the user makes it by hand, and the extension neither reads nor keeps it. Keep the three certifications checked: not sold to third parties, not used for purposes unrelated to the item's single purpose, and not used to determine creditworthiness.

## Before submitting

Run through the signed-in release checklist in `docs/ARCHITECTURE.md` (Building, testing, and releasing). The Not interested button has been run only signed out, where YouTube offers no such entry: click it once on the home page while signed in and use YouTube's Undo.
