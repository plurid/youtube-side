import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';

import {
    closeMenu,
    findNotInterested,
    findRecommendationCard,
    getCardMenuButton,
    getOpenMenu,
    measureCardThumbnail,
    SHORTS_SURFACES,
    shortsDestination,
} from '~contentscript/feed';

import {
    addCard,
    ENGLISH_MENU,
    type FakeMenu,
    getHomeFeed,
    HOME_PAGE,
    installFakeMenu,
    NOT_INTERESTED_ICON,
    SHARE_ICON,
    SIGNED_OUT_MENU,
} from './feed';

describe('Shorts addresses', () => {
    test('a Short plays as a normal video', () => {
        expect(shortsDestination('/shorts/EnWYabc-_12')).toBe('/watch?v=EnWYabc-_12');
        expect(shortsDestination('/shorts/EnWYabc-_12/')).toBe('/watch?v=EnWYabc-_12');
    });

    test('the Shorts feed leads home and a Shorts tab leads to its channel', () => {
        expect(shortsDestination('/shorts')).toBe('/');
        expect(shortsDestination('/shorts/')).toBe('/');
        expect(shortsDestination('/@NASA/shorts')).toBe('/@NASA');
        expect(shortsDestination('/channel/UCLA_DiR1FfKNvjuUpBHmylQ/shorts/')).toBe(
            '/channel/UCLA_DiR1FfKNvjuUpBHmylQ',
        );
        expect(shortsDestination('/c/NASA/shorts')).toBe('/c/NASA');
        expect(shortsDestination('/user/NASAtelevision/shorts')).toBe('/user/NASAtelevision');
    });

    test('every other address stays', () => {
        for (const pathname of [
            '/',
            '/watch',
            '/@shorts',
            '/@NASA/videos',
            '/results',
            '/shorts/a/b',
            '/shorts/too-short'.slice(0, 12),
            '/feed/subscriptions',
            '/hashtag/shorts',
        ]) {
            expect(shortsDestination(pathname)).toBeNull();
        }
    });

    test('names the guide entries, the channel tab, the shelves and single Shorts', () => {
        const surfaces = SHORTS_SURFACES.join('\n');
        for (const selector of [
            'ytd-mini-guide-entry-renderer:has(a[href^="/shorts"])',
            'ytd-guide-entry-renderer:has(a[title="Shorts"])',
            'yt-tab-shape[tab-title="Shorts"]',
            'ytd-rich-shelf-renderer[is-shorts]',
            'grid-shelf-view-model:has(ytm-shorts-lockup-view-model)',
            'ytd-video-renderer:has(a[href^="/shorts/"])',
            'ytd-shorts',
        ]) {
            expect(surfaces).toContain(selector);
        }
    });
});

describe('recommended videos and their menu', () => {
    let menu: FakeMenu;

    beforeEach(() => {
        document.body.innerHTML = HOME_PAGE;
        menu = installFakeMenu();
    });

    afterEach(() => {
        menu.remove();
    });

    test('finds the card from anything inside it, on the home feed and beside a video', () => {
        const home = addCard(getHomeFeed(), 'homeVideo01');
        expect(findRecommendationCard(home.title)).toBe(home.card);
        expect(findRecommendationCard(home.thumbnail)).toBe(home.card);
        expect(getCardMenuButton(home.card)).toBe(home.menuButton);
        expect(measureCardThumbnail(home.card).height).toBe(180);

        document.body.insertAdjacentHTML(
            'beforeend',
            '<ytd-watch-next-secondary-results-renderer></ytd-watch-next-secondary-results-renderer>',
        );
        const related = addCard(
            document.querySelector('ytd-watch-next-secondary-results-renderer') as Element,
            'nextVideo01',
        );
        expect(findRecommendationCard(related.title)).toBe(related.card);
    });

    test('leaves other pages, cards without a menu and everything that is not an element', () => {
        document.body.insertAdjacentHTML(
            'beforeend',
            '<ytd-browse page-subtype="subscriptions"><div id="feed"></div></ytd-browse>',
        );
        const subscribed = addCard(document.getElementById('feed') as Element, 'subVideo001');
        expect(findRecommendationCard(subscribed.title)).toBeNull();

        const bare = addCard(getHomeFeed(), 'bareVideo01');
        bare.menuButton.remove();
        expect(findRecommendationCard(bare.title)).toBeNull();
        // without a thumbnail the card itself is measured
        bare.thumbnail.remove();
        expect(measureCardThumbnail(bare.card).height).toBe(250);

        expect(findRecommendationCard(null)).toBeNull();
        expect(findRecommendationCard(document)).toBeNull();
        expect(findRecommendationCard(getHomeFeed())).toBeNull();
    });

    test('sees the menu only while it is open and holds entries', () => {
        expect(getOpenMenu()).toBeNull();

        menu.open('homeVideo01');
        expect(getOpenMenu()).toBe(menu.dropdown);

        menu.dropdown.style.display = 'none';
        expect(getOpenMenu()).toBeNull();

        menu.open('homeVideo01', []);
        expect(getOpenMenu()).toBeNull();
    });

    test('tells "Not interested" by its icon in any language, then by its English words', () => {
        menu.open('homeVideo01', ENGLISH_MENU);
        expect(findNotInterested(menu.dropdown)?.textContent).toBe('Not interested');
        expect(findNotInterested(menu.dropdown)?.getAttribute('role')).toBe('menuitem');

        menu.open('homeVideo01', [
            { text: 'Salvează în Vizionează mai târziu', icon: SHARE_ICON },
            { text: 'Nu mă interesează', icon: NOT_INTERESTED_ICON },
        ]);
        expect(findNotInterested(menu.dropdown)?.textContent).toBe('Nu mă interesează');

        // a redrawn icon
        menu.open('homeVideo01', [
            { text: 'Share', icon: SHARE_ICON },
            { text: '  Not   interested ', icon: 'M1 1h22v22H1Z' },
        ]);
        expect(findNotInterested(menu.dropdown)?.textContent?.trim()).toBe('Not   interested');

        menu.open('homeVideo01', SIGNED_OUT_MENU);
        expect(findNotInterested(menu.dropdown)).toBeNull();
    });

    test('clicks the entry itself when YouTube gives it no button', () => {
        menu.open('homeVideo01', ENGLISH_MENU);
        for (const button of menu.dropdown.querySelectorAll('button')) {
            button.replaceWith(...button.childNodes);
        }

        expect(findNotInterested(menu.dropdown)?.tagName).toBe('YT-LIST-ITEM-VIEW-MODEL');
    });

    test('closes the menu the way the Escape key does, from wherever the focus is', () => {
        menu.open('homeVideo01');
        closeMenu();
        expect(menu.escapes).toBe(1);
        expect(menu.isOpen()).toBe(false);

        menu.open('homeVideo01');
        (menu.dropdown.querySelector('button') as HTMLElement).focus();
        closeMenu();
        expect(menu.escapes).toBe(2);
        expect(menu.isOpen()).toBe(false);
    });
});
