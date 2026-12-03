// YouTube's markup outside the player: where Shorts are offered, the cards of recommended
// videos and the menu of a card. Recorded on live pages on 2026-12-03, signed in and signed
// out; every selector for them lives here, so drift stays in one place.

/**
 * Every place a Short is offered. One style rule hides them all (see `styles.ts`), so nothing
 * has to watch the feeds while YouTube adds to them.
 */
export const SHORTS_SURFACES: readonly string[] = [
    // the guide: the narrow one links to /shorts/, the wide one only names it
    'ytd-mini-guide-entry-renderer:has(a[href^="/shorts"])',
    'ytd-guide-entry-renderer:has(a[title="Shorts"])',
    // the Shorts tab of a channel
    'yt-tab-shape[tab-title="Shorts"]',
    // shelves: in the home and subscriptions feeds, in search results, and the older shelf
    // (not seen on 2026-12-03)
    'ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts], ytm-shorts-lockup-view-model)',
    'grid-shelf-view-model:has(ytm-shorts-lockup-view-model)',
    'ytd-reel-shelf-renderer',
    // single Shorts among other videos
    'ytd-rich-item-renderer:has(ytm-shorts-lockup-view-model, a[href^="/shorts/"])',
    'ytd-video-renderer:has(a[href^="/shorts/"])',
    'yt-lockup-view-model:has(a[href^="/shorts/"])',
    'ytm-shorts-lockup-view-model-v2',
    'ytm-shorts-lockup-view-model',
    // the Shorts player, for the moment before its address is replaced
    'ytd-shorts',
];

const SHORT_ADDRESS = /^\/shorts\/([\w-]{6,20})\/?$/;
const SHORTS_FEED = /^\/shorts\/?$/;
const CHANNEL_SHORTS_TAB = /^(\/(?:@[^/]+|(?:channel|c|user)\/[^/]+))\/shorts\/?$/;

/**
 * Where a Shorts address leads while Shorts are hidden, or null for every other address. A
 * Short plays as a normal video, because YouTube serves every Short on the watch page too;
 * the Shorts feed leads home; a channel's Shorts tab leads to the channel.
 */
export const shortsDestination = (pathname: string): string | null => {
    const short = SHORT_ADDRESS.exec(pathname);
    if (short?.[1]) {
        return `/watch?v=${short[1]}`;
    }

    if (SHORTS_FEED.test(pathname)) {
        return '/';
    }

    return CHANNEL_SHORTS_TAB.exec(pathname)?.[1] ?? null;
};

// a recommended video is a `yt-lockup-view-model` card, in the home feed and beside a video
const RECOMMENDATION_CARD = [
    'ytd-browse[page-subtype="home"] yt-lockup-view-model',
    'ytd-watch-next-secondary-results-renderer yt-lockup-view-model',
].join(', ');
const CARD_THUMBNAIL = 'yt-thumbnail-view-model';
const CARD_MENU_BUTTON = '.ytLockupMetadataViewModelMenuButton button';

/** The "More actions" button of a card; its label follows the reader's language. */
export const getCardMenuButton = (card: Element): HTMLElement | null =>
    card.querySelector<HTMLElement>(CARD_MENU_BUTTON);

/** The card of the recommended video that holds this element, when YouTube gives it a menu. */
export const findRecommendationCard = (target: EventTarget | null): HTMLElement | null => {
    if (!(target instanceof Element)) {
        return null;
    }

    const card = target.closest<HTMLElement>(RECOMMENDATION_CARD);
    return card && getCardMenuButton(card) ? card : null;
};

/** The picture of a card, or the whole card when YouTube draws it another way. */
export const measureCardThumbnail = (card: Element): DOMRect =>
    (card.querySelector(CARD_THUMBNAIL) ?? card).getBoundingClientRect();

/** Every menu YouTube opens from a card or from its masthead is one of these. */
export const MENU = 'ytd-popup-container tp-yt-iron-dropdown';
const MENU_ENTRY = 'yt-list-item-view-model';
const MENU_ENTRY_BUTTON = 'button[role="menuitem"]';

/** A card's menu while it is open; YouTube keeps a closed menu in the page, not displayed. */
export const getOpenMenu = (root: Document = document): HTMLElement | null => {
    for (const menu of root.querySelectorAll<HTMLElement>(MENU)) {
        if (menu.querySelector(MENU_ENTRY) && getComputedStyle(menu).display !== 'none') {
            return menu;
        }
    }

    return null;
};

// "Not interested" is told apart by its icon, a crossed circle, because the menu's words
// follow the reader's language; this is the stroke of the cross. The English words are a
// second chance for the day YouTube redraws the icon.
const NOT_INTERESTED_ICON = 'L4.755 6.661';
const NOT_INTERESTED_WORDS = 'not interested';

const drawsNotInterested = (entry: Element): boolean =>
    [...entry.querySelectorAll('svg path')].some((path) =>
        (path.getAttribute('d') ?? '').includes(NOT_INTERESTED_ICON),
    );

const saysNotInterested = (entry: Element): boolean =>
    (entry.textContent ?? '').trim().replace(/\s+/g, ' ').toLowerCase() === NOT_INTERESTED_WORDS;

/** What to click for "Not interested" in an open menu, or null when the menu does not offer it. */
export const findNotInterested = (menu: Element): HTMLElement | null => {
    const entries = [...menu.querySelectorAll<HTMLElement>(MENU_ENTRY)];
    const entry = entries.find(drawsNotInterested) ?? entries.find(saysNotInterested);

    return entry ? (entry.querySelector<HTMLElement>(MENU_ENTRY_BUTTON) ?? entry) : null;
};

/** Closes YouTube's open menu the way the Escape key does. */
export const closeMenu = (root: Document = document): void => {
    (root.activeElement ?? root.body).dispatchEvent(
        new KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'Escape',
            keyCode: 27,
            bubbles: true,
            composed: true,
        }),
    );
};
