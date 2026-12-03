// Runs the built extension in the installed Chrome against live YouTube.
// Needs `pnpm build` first (the `test:live` script does it) and network access.
import {
    CHAPTERED_VIDEO,
    dismissConsent,
    LECTURE_VIDEO,
    launchWithExtension,
    navigateInPage,
    openPage,
    openVideo,
    panelState,
    pressShortcut,
    setOptions,
    skipAds,
    sleep,
    waitFor,
} from './browser.mjs';

// a channel's Shorts tab always lists Shorts; a search answers with a Shorts shelf and
// single Shorts among the videos only in some sessions
const SHORTS_TAB_PATH = '/@NASA/shorts';
const SHORTS_TAB = `https://www.youtube.com${SHORTS_TAB_PATH}`;
const SHORTS_SEARCH = 'https://www.youtube.com/results?search_query=how+to+fold+a+paper+plane';

const results = [];
const check = (name, ok, detail = '') => {
    results.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const clickStudy = (page, selector) =>
    page.evaluate((selector) => document.querySelector(selector)?.click(), selector);
const clickStudyButton = (page, text) =>
    page.evaluate(
        (text) =>
            [...document.querySelectorAll('#youtube-side-study button')]
                .find((button) => button.textContent === text)
                ?.click(),
        text,
    );

const session = await launchWithExtension();
const page = await openPage(session);
const errors = [];
page.on('pageerror', (error) => {
    errors.push(String(error));
});
const cdp = await page.createCDPSession();
await cdp.send('Runtime.enable');
cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    if (/contentscript|youtube-side/i.test(JSON.stringify(exceptionDetails))) {
        errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
});

try {
    console.log(`Lecture ${LECTURE_VIDEO}, chaptered ${CHAPTERED_VIDEO}`);
    await openVideo(page, LECTURE_VIDEO);
    await page.click('body').catch(() => undefined);

    // activation and the Side view
    await pressShortcut(page, 'KeyS');
    await sleep(800);
    let state = await panelState(page);
    check(
        'Alt+S opens the panel flush under the masthead',
        state.active === 'true' && state.rect?.left === 0 && state.rect?.top === 56,
        JSON.stringify(state.rect),
    );
    check(
        'the Side view shows YouTube content under the study header',
        state.study && !state.view && state.descriptionVisible,
    );

    // transcript through YouTube's own panel
    await pressShortcut(page, 'KeyT');
    const rowCount = await waitFor(
        page,
        () => document.querySelectorAll('.youtube-side-transcript-row').length || null,
        20_000,
    );
    state = await panelState(page);
    check('Alt+T opens the Transcript view', state.view === 'transcript');
    check('the transcript loads', (rowCount ?? 0) > 100, `${rowCount} rows`);
    check(
        "YouTube's transcript panel is closed again",
        state.youtubePanel !== 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED',
        state.youtubePanel,
    );
    check("YouTube's own content is hidden in a study view", !state.descriptionVisible);

    await page.evaluate(() =>
        document.querySelectorAll('.youtube-side-transcript-row')[50]?.click(),
    );
    await sleep(500);
    const expectedTime = await page.evaluate(
        () =>
            Number(document.querySelectorAll('.youtube-side-transcript-row')[50]?.dataset.seek) /
            1000,
    );
    state = await panelState(page);
    check(
        'clicking a line seeks the video',
        Math.abs(state.time - expectedTime) < 1.5,
        `${state.time} vs ${expectedTime}`,
    );

    // search, typed without triggering YouTube's single-key shortcuts
    const pausedBeforeTyping = state.paused;
    await page.focus('#youtube-side-study input[type="search"]');
    await page.keyboard.type('matrix');
    await sleep(400);
    const search = await page.evaluate(() => ({
        rows: document.querySelectorAll('.youtube-side-transcript-row').length,
        marks: document.querySelectorAll('.youtube-side-transcript-row mark').length,
    }));
    state = await panelState(page);
    check(
        'search filters and highlights matches',
        search.rows > 0 && search.rows === search.marks && search.rows < rowCount,
        JSON.stringify(search),
    );
    check(
        'typing in the search box leaves playback and the page alone',
        state.paused === pausedBeforeTyping && state.active === 'true',
    );
    await page.keyboard.press('Escape');
    await sleep(300);

    // tab arrow keys stay inside the panel
    await page.focus('#youtube-side-tab-transcript');
    const timeBeforeArrow = (await panelState(page)).time;
    await page.keyboard.press('ArrowRight');
    await sleep(400);
    state = await panelState(page);
    check('arrow keys move between the study tabs', state.view === 'chapters');
    check(
        'arrow keys in the tabs do not seek the video',
        Math.abs(state.time - timeBeforeArrow) < 3,
        `${timeBeforeArrow} -> ${state.time}`,
    );
    check(
        'a video without chapters says so',
        /No chapters available/.test(state.content),
        state.content,
    );

    // Space on a focused row activates the row only
    await clickStudy(page, '#youtube-side-tab-transcript');
    await sleep(300);
    await page.evaluate(() =>
        document.querySelectorAll('.youtube-side-transcript-row')[10]?.focus(),
    );
    const pausedBeforeSpace = (await panelState(page)).paused;
    await page.keyboard.press('Space');
    await sleep(500);
    state = await panelState(page);
    check(
        'Space on a focused line seeks without toggling playback',
        state.paused === pausedBeforeSpace,
        `paused ${pausedBeforeSpace} -> ${state.paused}`,
    );

    // notes, and focus surviving layout passes
    await clickStudy(page, '#youtube-side-tab-notes');
    await sleep(300);
    await clickStudyButton(page, '+ Bookmark');
    await sleep(800);
    state = await panelState(page);
    check('a captured bookmark shows up in Notes', /Bookmarks \(1\)/.test(state.content));

    await page.focus('#youtube-side-study textarea');
    await page.keyboard.type('note for the lecture');
    await page.setViewport({ width: 1500, height: 950 });
    await sleep(600);
    check(
        'resizing the window keeps focus and typed notes',
        await page.evaluate(
            () =>
                document.activeElement?.tagName === 'TEXTAREA' &&
                document.activeElement.value === 'note for the lecture',
        ),
    );
    await page.setViewport({ width: 1600, height: 1000 });

    // Alt+M inside the note inserts the current time there, not a bookmark
    await skipAds(page);
    await page.evaluate(() => {
        const textarea = document.querySelector('#youtube-side-study textarea');
        textarea?.focus();
        textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
    });
    await pressShortcut(page, 'KeyM');
    await sleep(700);
    const timed = await page.evaluate(() => ({
        value: document.querySelector('#youtube-side-study textarea')?.value ?? '',
        jumps: document.querySelectorAll('.youtube-side-jump').length,
        oneBookmark: /Bookmarks \(1\)/.test(
            document.getElementById('youtube-side-study-content')?.textContent ?? '',
        ),
    }));
    check(
        'Alt+M in the note inserts the time, without a bookmark, and lists it as a jump',
        /^note for the lecture \[\d+:\d\d\] $/.test(timed.value) &&
            timed.jumps === 1 &&
            timed.oneBookmark,
        JSON.stringify(timed),
    );

    // Alt+M with the panel closed: a bookmark, a status line, and a mark on the progress bar
    // (shortcuts are ignored while typing, so leave the note first)
    await page.evaluate(() => document.activeElement?.blur());
    await pressShortcut(page, 'KeyS');
    await sleep(600);
    const mutedBefore = await page.evaluate(
        () => document.querySelector('#movie_player video')?.muted,
    );
    await pressShortcut(page, 'KeyM');
    await sleep(900);
    const marked = await page.evaluate(() => ({
        toast: document.querySelector('#movie_player .youtube-side-toast')?.textContent ?? '',
        ticks: document.querySelectorAll(
            '#movie_player .ytp-progress-bar .youtube-side-markers-tick',
        ).length,
        muted: document.querySelector('#movie_player video')?.muted,
        active: document.querySelector('#below')?.getAttribute('data-youtube-side-active'),
    }));
    check(
        'Alt+M with the panel closed bookmarks the moment and marks the progress bar',
        /^Bookmarked \d+:\d\d$/.test(marked.toast) && marked.ticks === 2 && !marked.active,
        JSON.stringify(marked),
    );
    check("Alt+M leaves YouTube's mute alone", marked.muted === mutedBefore);
    await pressShortcut(page, 'KeyS');
    await sleep(600);

    // turning study mode off from a study view
    await setOptions(session, { studyEnabled: false });
    await sleep(800);
    state = await panelState(page);
    check(
        'turning study mode off restores YouTube content',
        !state.study && !state.view && state.descriptionVisible,
    );
    await setOptions(session, { studyEnabled: true });
    await sleep(800);

    // player anchor in theater mode
    await setOptions(session, { layoutAnchor: 'player' });
    await page.click('#movie_player').catch(() => undefined);
    await page.keyboard.press('t');
    await sleep(1_500);
    const theater = await page.evaluate(() => ({
        theater: document.querySelector('ytd-watch-flexy')?.hasAttribute('theater'),
        player: document.querySelector('#movie_player')?.getBoundingClientRect().toJSON(),
        below: document.querySelector('#below')?.getBoundingClientRect().toJSON(),
        viewport: window.innerHeight,
    }));
    check(
        'the player anchor follows the theater player',
        theater.theater &&
            Math.abs(theater.below.top - Math.max(56, theater.player.top)) < 2 &&
            Math.abs(
                theater.below.height -
                    Math.min(theater.player.height, theater.viewport - theater.below.top),
            ) < 2,
        JSON.stringify({ player: theater.player, below: theater.below }),
    );
    await page.keyboard.press('t');
    await sleep(800);
    await setOptions(session, { layoutAnchor: 'viewport' });

    // chapters, notes, and transcript after in-page navigation
    await navigateInPage(page, CHAPTERED_VIDEO);
    await clickStudy(page, '#youtube-side-tab-chapters');
    await waitFor(
        page,
        () => document.querySelectorAll('.youtube-side-chapter-row').length || null,
        10_000,
    );
    const chapterTitles = await page.evaluate(() =>
        [...document.querySelectorAll('.youtube-side-chapter-row .youtube-side-text')].map(
            (node) => node.textContent,
        ),
    );
    check(
        'chapters load for the new video',
        chapterTitles.length >= 2 && new Set(chapterTitles).size === chapterTitles.length,
        chapterTitles.join(' | '),
    );

    await clickStudy(page, '#youtube-side-tab-notes');
    await sleep(500);
    state = await panelState(page);
    check('notes are kept per video', /Bookmarks \(0\)/.test(state.content));

    await clickStudy(page, '#youtube-side-tab-transcript');
    const outcome = await waitFor(
        page,
        () =>
            document.querySelectorAll('.youtube-side-transcript-row').length ||
            (/Couldn't load the transcript/.test(
                document.getElementById('youtube-side-study-content')?.textContent ?? '',
            )
                ? 'failed'
                : null),
        20_000,
    );
    const youtubeRendered = await page.evaluate(
        () =>
            document.querySelectorAll(
                'transcript-segment-view-model, ytd-transcript-segment-renderer',
            ).length,
    );
    // logged out, YouTube's own panel sometimes cannot load; the view must then offer a retry
    check(
        'the transcript belongs to the new video, or the view reports that YouTube could not load it',
        (typeof outcome === 'number' && outcome > 20) || (outcome === 'failed' && !youtubeRendered),
        String(outcome),
    );
    state = await panelState(page);
    check(
        "YouTube's transcript panel is closed afterwards",
        state.youtubePanel !== 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED',
        state.youtubePanel,
    );

    // the watch layout YouTube served this session
    const layout = await page.evaluate(() =>
        document.querySelector('#below')?.getAttribute('data-youtube-side-layout'),
    );
    check('the watch layout is detected', layout === 'classic' || layout === 'panels', layout);

    // quoting a transcript line into the note
    if (typeof outcome === 'number') {
        // Shift+click quotes a line instead of seeking
        const row = await page.$('.youtube-side-transcript-row:nth-child(4)');
        await page.keyboard.down('Shift');
        await row?.click();
        await page.keyboard.up('Shift');
        await sleep(600);
        await clickStudy(page, '#youtube-side-tab-notes');
        await sleep(600);
        const quoted = await page.evaluate(
            () => document.querySelector('#youtube-side-study textarea')?.value ?? '',
        );
        check(
            'Shift+click quotes a transcript line into the note',
            /^> \[\d+:\d\d\] \S/m.test(quoted),
            quoted.slice(0, 80),
        );
    } else {
        console.log(
            'SKIP  Quote puts the current line into the note  (no transcript this session)',
        );
        await clickStudy(page, '#youtube-side-tab-notes');
        await sleep(600);
    }

    // hiding a section of the panel
    await clickStudy(page, '#youtube-side-tab-side');
    await setOptions(session, { showComments: false });
    await sleep(800);
    const commentsHeight = () =>
        page.evaluate(
            () =>
                document.querySelector('#below ytd-comments#comments')?.getBoundingClientRect()
                    .height ?? -1,
        );
    check('comments can be hidden in the panel', (await commentsHeight()) === 0);
    await setOptions(session, { showComments: true });
    await sleep(800);

    // during an ad, Alt+M refuses instead of bookmarking the ad's time
    const adPlaying = await page.evaluate(() =>
        document.querySelector('#movie_player')?.classList.contains('ad-showing'),
    );
    if (adPlaying) {
        await page.click('body').catch(() => undefined);
        await pressShortcut(page, 'KeyM');
        await sleep(600);
        const refused = await page.evaluate(() => ({
            toast: document.querySelector('#movie_player .youtube-side-toast')?.textContent ?? '',
            ticks: document.querySelectorAll(
                '#movie_player .ytp-progress-bar .youtube-side-markers-tick',
            ).length,
        }));
        check(
            'Alt+M during an ad says so and bookmarks nothing',
            refused.toast === 'Bookmarks are unavailable while an ad plays' && refused.ticks === 0,
            JSON.stringify(refused),
        );
    } else {
        console.log('SKIP  Alt+M during an ad says so and bookmarks nothing  (no ad this session)');
    }

    // keeping off YouTube's own side panel
    await setOptions(session, { left: false });
    await page.evaluate(() => document.activeElement?.blur());
    if (!(await panelState(page)).active) {
        await pressShortcut(page, 'KeyS');
    }
    await sleep(600);
    await page.evaluate(() =>
        document.querySelector('ytd-video-description-transcript-section-renderer button')?.click(),
    );
    const dodged = await waitFor(
        page,
        () =>
            document.querySelector(
                'ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]',
            ) &&
            document.querySelector('#below')?.getAttribute('data-youtube-side-position') === 'left',
        8_000,
    );
    check("a right-side panel steps aside while YouTube's own panel is open", Boolean(dodged));
    // YouTube's panel stays open when its close button is clicked in the moment it opens
    // (5 of 8 tries on 2026-12-03, with or without an ad; none of 6 half a second later)
    await sleep(800);
    // close every open YouTube panel, the way its close buttons do
    await page.evaluate(() => {
        for (const button of document.querySelectorAll(
            'ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"] #visibility-button button',
        )) {
            button.click();
        }
    });
    const returned = await waitFor(
        page,
        () =>
            document.querySelector('#below')?.getAttribute('data-youtube-side-position') ===
            'right',
        8_000,
    );
    const afterClose = await page.evaluate(() => ({
        position: document.querySelector('#below')?.getAttribute('data-youtube-side-position'),
        open: [
            ...document.querySelectorAll(
                'ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]',
            ),
        ].map((panel) => panel.getAttribute('target-id')),
        ad: document.querySelector('#movie_player')?.classList.contains('ad-showing'),
    }));
    check("it returns once YouTube's panel closes", Boolean(returned), JSON.stringify(afterClose));
    await setOptions(session, { left: true });
    await clickStudy(page, '#youtube-side-tab-side');
    await sleep(600);

    // the notes library
    const library = await session.browser.newPage();
    await library.goto(`chrome-extension://${session.extensionId}/library.html`);
    const listed = await waitFor(
        library,
        () => {
            const titles = [...document.querySelectorAll('li h2')].map((node) => node.textContent);
            return titles.length >= 2 ? titles : null;
        },
        8_000,
    );
    check(
        'the notes library lists both videos by title',
        listed?.length === 2 && listed.every((title) => title && title.length > 11),
        (listed ?? []).join(' | '),
    );
    await library.close();

    // miniplayer suspension
    await page.click('#movie_player').catch(() => undefined);
    await page.keyboard.press('i');
    await sleep(2_000);
    state = await panelState(page);
    const miniplayer = await page.evaluate(() =>
        document.querySelector('ytd-app')?.hasAttribute('miniplayer-is-active'),
    );
    check('the miniplayer suspends the panel', miniplayer && state.suspended === 'true');
    await page.keyboard.press('i');
    await sleep(2_500);
    state = await panelState(page);
    check('leaving the miniplayer restores the panel', state.active === 'true' && !state.suspended);

    // deactivation
    await page.click('body').catch(() => undefined);
    await pressShortcut(page, 'KeyS');
    await sleep(600);
    state = await panelState(page);
    check('Alt+S again restores the original page', !state.active && !state.view && !state.study);

    // across YouTube, with the panel off: Shorts
    const visit = async (address) => {
        await page
            .goto(address, { waitUntil: 'networkidle2', timeout: 60_000 })
            .catch(() => undefined);
        await sleep(2_500);
        await dismissConsent(page);
    };
    // every page from here on can say what it shows of Shorts, and what it only holds
    await page.evaluateOnNewDocument(() => {
        window.youtubeSideReadShorts = () => {
            const all = (selector) => [...document.querySelectorAll(selector)];
            const shown = (selector) =>
                all(selector).filter((element) => element.getBoundingClientRect().height > 0)
                    .length;
            const link = document.querySelector('a[href^="/shorts/"]')?.getAttribute('href');
            return {
                path: location.pathname,
                attribute: document.documentElement.getAttribute('data-youtube-side-shorts'),
                panel: document.querySelector('#below')?.getAttribute('data-youtube-side-active'),
                held: all('ytm-shorts-lockup-view-model').length,
                shorts: shown('ytm-shorts-lockup-view-model, a[href^="/shorts"]'),
                shelves: shown('grid-shelf-view-model, ytd-rich-shelf-renderer[is-shorts]'),
                guide: shown(
                    'ytd-guide-entry-renderer:has(a[title="Shorts"]), ytd-mini-guide-entry-renderer:has(a[href^="/shorts"])',
                ),
                shortsTab: shown('yt-tab-shape[tab-title="Shorts"]'),
                tabs: shown('yt-tab-shape'),
                videos: shown('ytd-video-renderer, yt-lockup-view-model'),
                shortId: /\/shorts\/([\w-]{6,20})/.exec(link ?? '')?.[1] ?? null,
            };
        };
    });
    const readShorts = () => page.evaluate(() => window.youtubeSideReadShorts());

    await visit(SHORTS_TAB);
    let shorts = await readShorts();
    const shortId = shorts.shortId;
    check(
        'Shorts show until their switch is turned off',
        shorts.attribute === null &&
            shorts.path === SHORTS_TAB_PATH &&
            shorts.shorts > 1 &&
            shorts.shortsTab === 1 &&
            shorts.guide > 0 &&
            shortId,
        JSON.stringify(shorts),
    );

    // on a Shorts tab the switch hides the Shorts and then leaves the tab, so the page
    // reports what it shows at the moment the switch arrives
    let atSwitch = null;
    await page.exposeFunction('youtubeSideReport', (report) => {
        atSwitch = JSON.parse(report);
    });
    await page.evaluate(() => {
        new MutationObserver(() => {
            window.youtubeSideReport(JSON.stringify(window.youtubeSideReadShorts()));
        }).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-youtube-side-shorts'],
        });
    });
    await setOptions(session, { shorts: false });
    const channelPath = await waitFor(page, () => location.pathname === '/@NASA', 15_000);
    check(
        'the switch removes Shorts, their tab and their guide entry with the panel off',
        atSwitch?.attribute === 'hidden' &&
            !atSwitch.panel &&
            atSwitch.held > 1 &&
            atSwitch.shorts === 0 &&
            atSwitch.shortsTab === 0 &&
            atSwitch.guide === 0 &&
            atSwitch.tabs > 2,
        JSON.stringify(atSwitch),
    );
    check("a channel's Shorts tab leads to the channel", channelPath, page.url());

    await visit(`https://www.youtube.com${SHORTS_TAB_PATH}`);
    shorts = await readShorts();
    check(
        "the tab's address leads there too, and the channel keeps its other tabs",
        shorts.path === '/@NASA' && shorts.shortsTab === 0 && shorts.tabs > 2 && shorts.videos > 0,
        JSON.stringify(shorts),
    );

    if (shortId) {
        await visit(`https://www.youtube.com/shorts/${shortId}`);
        const played = await waitFor(
            page,
            (id) =>
                location.pathname === '/watch' &&
                document.querySelector('ytd-watch-flexy')?.getAttribute('video-id') === id,
            15_000,
            shortId,
        );
        const landed = await page.evaluate(() => ({
            path: `${location.pathname}${location.search}`,
            shown: document.visibilityState,
            attribute: document.documentElement.getAttribute('data-youtube-side-shorts'),
            script: Boolean(document.getElementById('youtube-side-styles')),
        }));
        check("a Short's address plays as a normal video", played, JSON.stringify(landed));

        // a tab that is not shown draws no frames; the address must not wait for one
        const background = await openPage(session);
        await page.bringToFront();
        await background
            .goto(`https://www.youtube.com/shorts/${shortId}`, {
                waitUntil: 'domcontentloaded',
                timeout: 60_000,
            })
            .catch(() => undefined);
        const replaced = await waitFor(
            background,
            () => location.pathname === '/watch' && document.visibilityState === 'hidden',
            15_000,
        );
        check(
            "a Short's address opened in a tab that is not shown is replaced there",
            replaced,
            background.url(),
        );
        await background.close();
        await page.bringToFront();
    }

    // a search holds a Shorts shelf and single Shorts only in some sessions
    await visit(SHORTS_SEARCH);
    await page.evaluate(() => window.scrollBy(0, 1_200));
    await sleep(1_500);
    shorts = await readShorts();
    if (shorts.held > 0) {
        check(
            'a search shows its videos without the Shorts it holds',
            shorts.shorts === 0 && shorts.shelves === 0 && shorts.videos > 0,
            JSON.stringify(shorts),
        );
    } else {
        console.log('SKIP  a search shows its videos without the Shorts it holds  (none served)');
    }

    await setOptions(session, { shorts: true });
    await visit(SHORTS_TAB);
    shorts = await readShorts();
    check(
        'Shorts return with the switch',
        shorts.attribute === null &&
            shorts.path === SHORTS_TAB_PATH &&
            shorts.shorts > 1 &&
            shorts.shortsTab === 1 &&
            shorts.guide > 0,
        JSON.stringify(shorts),
    );

    // across YouTube: the Not interested button on a recommendation beside a video
    await setOptions(session, { notInterestedButton: true });
    await openVideo(page, CHAPTERED_VIDEO);
    await sleep(1_500);
    const thumbnail = await page.evaluate(() => {
        const card = [
            ...document.querySelectorAll(
                'ytd-watch-next-secondary-results-renderer yt-lockup-view-model',
            ),
        ].find((element) => {
            const rect = element.getBoundingClientRect();
            return rect.top > 120 && rect.bottom < window.innerHeight - 60;
        });
        return card?.querySelector('yt-thumbnail-view-model')?.getBoundingClientRect().toJSON();
    });
    const notInterestedButton = () =>
        page.evaluate(() => {
            const button = document.getElementById('youtube-side-not-interested');
            if (!button || button.hidden) {
                return null;
            }
            const rect = button.getBoundingClientRect();
            const top = document.elementFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2,
            );
            return { x: rect.x, y: rect.y, size: rect.width, onTop: button.contains(top) };
        });

    if (thumbnail) {
        await page.mouse.move(
            thumbnail.x + thumbnail.width / 2,
            thumbnail.y + thumbnail.height / 2,
            { steps: 6 },
        );
        await sleep(400);
    }
    let button = await notInterestedButton();
    check(
        'the Not interested button sits on the thumbnail under the pointer',
        thumbnail &&
            button?.onTop &&
            Math.abs(button.x - thumbnail.x - 8) <= 1 &&
            Math.abs(button.y - thumbnail.y - 8) <= 1,
        JSON.stringify({ thumbnail, button }),
    );

    if (button) {
        await page.mouse.move(button.x + button.size / 2, button.y + button.size / 2, {
            steps: 6,
        });
        // through the time YouTube takes to start its hover preview
        await sleep(2_500);
        button = await notInterestedButton();
        check('it stays under the pointer', button?.onTop, JSON.stringify(button));

        // signed out, YouTube's menu has no "Not interested": the menu is opened, read and
        // closed without showing, and the reader is told
        await page.evaluate(() => {
            window.youtubeSideSeen = [];
            window.youtubeSideSampler = setInterval(() => {
                const menu = [
                    ...document.querySelectorAll('ytd-popup-container tp-yt-iron-dropdown'),
                ].find((element) => getComputedStyle(element).display !== 'none');
                window.youtubeSideSeen.push({
                    opened: Boolean(menu),
                    visible: Boolean(menu) && getComputedStyle(menu).opacity !== '0',
                    toast: document.querySelector('.youtube-side-toast-page')?.textContent,
                });
            }, 20);
        });
        await page.mouse.down();
        await page.mouse.up();
        await sleep(1_200);
        const choice = await page.evaluate(() => {
            clearInterval(window.youtubeSideSampler);
            const seen = window.youtubeSideSeen;
            return {
                opened: seen.some((sample) => sample.opened),
                visible: seen.some((sample) => sample.visible),
                toast: seen.findLast((sample) => sample.toast)?.toast ?? null,
                quiet: document.documentElement.hasAttribute('data-youtube-side-quiet-menu'),
                menuOpen: [
                    ...document.querySelectorAll('ytd-popup-container tp-yt-iron-dropdown'),
                ].some((element) => getComputedStyle(element).display !== 'none'),
                path: location.pathname,
            };
        });
        check(
            "a click reads YouTube's menu without showing it, and says what it found",
            choice.opened &&
                !choice.visible &&
                !choice.quiet &&
                !choice.menuOpen &&
                choice.path === '/watch' &&
                choice.toast === 'YouTube offers no "Not interested" for this video',
            JSON.stringify(choice),
        );
    }

    // the choice itself is a click on a menu entry; Share, offered signed out, shows that
    // YouTube's entries accept one from a script
    const shared = await page.evaluate(async () => {
        const wait = (ms) =>
            new Promise((resolve) => {
                setTimeout(resolve, ms);
            });
        document
            .querySelector(
                'ytd-watch-next-secondary-results-renderer yt-lockup-view-model .ytLockupMetadataViewModelMenuButton button',
            )
            ?.click();
        await wait(400);
        const entry = [
            ...document.querySelectorAll(
                'ytd-popup-container tp-yt-iron-dropdown yt-list-item-view-model',
            ),
        ].find((item) => item.textContent.trim() === 'Share');
        entry?.querySelector('button[role="menuitem"]')?.click();
        await wait(1_500);
        const panel = document.querySelector('yt-unified-share-panel-renderer');
        const opened = Boolean(panel?.getBoundingClientRect().height);
        document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                code: 'Escape',
                keyCode: 27,
                bubbles: true,
                composed: true,
            }),
        );
        await wait(500);
        return { entry: Boolean(entry), opened };
    });
    check(
        "YouTube's menu entries act on a click from a script",
        shared.opened,
        JSON.stringify(shared),
    );

    await setOptions(session, { notInterestedButton: false });
    await sleep(600);
    check(
        'the button leaves with its switch',
        (await page.evaluate(() => document.getElementById('youtube-side-not-interested'))) ===
            null,
    );

    check('no content-script errors', errors.length === 0, errors.join(' | ').slice(0, 300));
} finally {
    await session.browser.close();
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length > 0 ? 1 : 0;
