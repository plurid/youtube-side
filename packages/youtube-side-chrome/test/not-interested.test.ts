import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';

import { MENU_UNREACHABLE, NOT_OFFERED, NotInterestedButton } from '~contentscript/notInterested';
import { showToast } from '~contentscript/toast';

import {
    addCard,
    type Card,
    type FakeMenu,
    type FakeMenuSettings,
    getHomeFeed,
    HOME_PAGE,
    installFakeMenu,
    movePointer,
    NOT_INTERESTED_ICON,
    placeAt,
    SIGNED_OUT_MENU,
} from './feed';

const getButton = () => document.getElementById('youtube-side-not-interested') as HTMLElement;
const isShown = () => Boolean(getButton()) && !getButton().hidden;
const isQuiet = () => document.documentElement.hasAttribute('data-youtube-side-quiet-menu');
const getToast = () => document.querySelector('.youtube-side-toast-page')?.textContent ?? null;

describe('NotInterestedButton', () => {
    let feature: NotInterestedButton;
    let menu: FakeMenu;
    let first: Card;
    let second: Card;

    const useMenu = (settings: FakeMenuSettings) => {
        menu.remove();
        menu.dropdown.remove();
        menu = installFakeMenu(settings);
    };

    /** The pointer on the first card's thumbnail, then a click on the button. */
    const clickOn = (card: Card) => {
        movePointer(card.thumbnail, 300, 150);
        getButton().click();
    };

    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = HOME_PAGE;
        first = addCard(getHomeFeed(), 'firstVideo1', 200, 100);
        second = addCard(getHomeFeed(), 'secondVideo', 600, 100);
        menu = installFakeMenu();
        feature = new NotInterestedButton();
        feature.setEnabled(true);
    });

    afterEach(() => {
        feature.destroy();
        menu.remove();
        jest.useRealTimers();
    });

    test('puts one button on the thumbnail of the recommendation under the pointer', () => {
        expect(getButton()).toBeNull();

        movePointer(first.thumbnail, 300, 150);
        const button = getButton();
        expect(isShown()).toBe(true);
        expect(button.parentElement).toBe(document.body);
        expect(button.getAttribute('aria-label')).toBe('Not interested');
        expect(button.title).toBe('Not interested');
        expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
        expect(button.style.top).toBe('108px');
        expect(button.style.left).toBe('208px');

        // the title row belongs to the same card
        movePointer(first.title, 300, 300);
        expect(button.style.left).toBe('208px');

        movePointer(second.thumbnail, 700, 150);
        expect(document.querySelectorAll('#youtube-side-not-interested')).toHaveLength(1);
        expect(button.style.left).toBe('608px');

        movePointer(getHomeFeed(), 560, 150);
        expect(isShown()).toBe(false);
    });

    test('stays while the pointer is on the button or on what YouTube lays over the card', () => {
        document.body.insertAdjacentHTML('beforeend', '<ytd-video-preview></ytd-video-preview>');
        const preview = document.querySelector('ytd-video-preview') as HTMLElement;

        movePointer(first.thumbnail, 300, 150);
        movePointer(preview, 310, 160);
        expect(isShown()).toBe(true);
        movePointer(preview, 320, 170);
        expect(isShown()).toBe(true);
        movePointer(getButton(), 220, 120);
        expect(isShown()).toBe(true);

        // the same cover, away from the card
        movePointer(preview, 900, 600);
        expect(isShown()).toBe(false);
        movePointer(preview, 310, 160);
        expect(isShown()).toBe(false);

        // a card YouTube has taken out of the page holds nothing
        movePointer(first.thumbnail, 300, 150);
        first.card.remove();
        movePointer(preview, 310, 160);
        expect(isShown()).toBe(false);
    });

    test('keeps to the part of a thumbnail that shows under the masthead', () => {
        placeAt(first.thumbnail, 200, 20, 320, 180);
        movePointer(first.thumbnail, 300, 150);
        expect(getButton().style.top).toBe('64px');

        // too little of it shows, or it has no size at all
        placeAt(first.thumbnail, 200, -110, 320, 180);
        movePointer(first.title, 300, 150);
        expect(isShown()).toBe(false);
        placeAt(second.thumbnail, 600, 100, 0, 0);
        movePointer(second.thumbnail, 700, 150);
        expect(isShown()).toBe(false);
    });

    test('hides when the page scrolls, resizes or navigates, until the pointer moves', () => {
        // a list that scrolls by itself elsewhere on the page, as a followed transcript does
        document.body.insertAdjacentHTML('beforeend', '<div id="transcript"></div>');
        movePointer(first.thumbnail, 300, 150);
        document.getElementById('transcript')?.dispatchEvent(new Event('scroll'));
        expect(isShown()).toBe(true);

        for (const leave of [
            () => document.dispatchEvent(new Event('scroll')),
            () => getHomeFeed().dispatchEvent(new Event('scroll')),
            () => window.dispatchEvent(new Event('resize')),
            () => document.dispatchEvent(new Event('yt-navigate-start')),
        ]) {
            movePointer(first.thumbnail, 300, 150);
            expect(isShown()).toBe(true);
            leave();
            expect(isShown()).toBe(false);
        }

        // the same element under the pointer is read again
        movePointer(first.thumbnail, 300, 150);
        expect(isShown()).toBe(true);
    });

    test("a click chooses YouTube's own entry for that video, unseen", async () => {
        const clicked: (EventTarget | null)[] = [];
        const record = (event: Event) => {
            clicked.push(event.target);
        };
        document.addEventListener('click', record);
        clickOn(second);
        document.removeEventListener('click', record);

        // the click on the button stays with the extension; the page hears only the one on
        // the card's own menu button
        expect(clicked).toHaveLength(1);
        expect(clicked[0]).toBe(second.menuButton);
        expect(isShown()).toBe(false);
        expect(isQuiet()).toBe(true);
        expect(menu.isOpen()).toBe(true);
        expect(menu.chosen).toEqual([]);

        await jest.advanceTimersByTimeAsync(50);
        expect(menu.chosen).toEqual(['secondVideo: Not interested']);
        expect(isQuiet()).toBe(true);

        await jest.advanceTimersByTimeAsync(50);
        expect(isQuiet()).toBe(false);
        expect(menu.isOpen()).toBe(false);
        expect(menu.escapes).toBe(0);
        expect(getToast()).toBeNull();

        // ready for the next one
        clickOn(first);
        await jest.advanceTimersByTimeAsync(100);
        expect(menu.chosen).toEqual(['secondVideo: Not interested', 'firstVideo1: Not interested']);
    });

    test('ignores the pointer and further clicks while a choice is under way', async () => {
        clickOn(first);
        movePointer(second.thumbnail, 700, 150);
        expect(isShown()).toBe(false);
        getButton().click();

        await jest.advanceTimersByTimeAsync(100);
        expect(menu.chosen).toEqual(['firstVideo1: Not interested']);
    });

    test('works in another language', async () => {
        useMenu({
            entries: [
                { text: 'Adaugă în coadă', icon: 'M2 2.864v6.277Z' },
                { text: 'Nu mă interesează', icon: NOT_INTERESTED_ICON },
            ],
        });

        clickOn(first);
        await jest.advanceTimersByTimeAsync(100);
        expect(menu.chosen).toEqual(['firstVideo1: Nu mă interesează']);
    });

    test('closes the menu itself when YouTube leaves it open after the choice', async () => {
        useMenu({ closesOnChoice: false });

        clickOn(first);
        await jest.advanceTimersByTimeAsync(50);
        expect(menu.chosen).toEqual(['firstVideo1: Not interested']);

        await jest.advanceTimersByTimeAsync(600);
        expect(menu.escapes).toBe(1);
        expect(menu.isOpen()).toBe(false);
        expect(isQuiet()).toBe(false);
        expect(getToast()).toBeNull();
    });

    test('says so when YouTube does not offer the entry, and closes the menu', async () => {
        useMenu({ entries: SIGNED_OUT_MENU });

        clickOn(first);
        await jest.advanceTimersByTimeAsync(100);
        expect(getToast()).toBeNull();

        await jest.advanceTimersByTimeAsync(50);
        expect(menu.chosen).toEqual([]);
        expect(menu.escapes).toBe(1);
        expect(menu.isOpen()).toBe(false);
        expect(isQuiet()).toBe(false);
        expect(getToast()).toBe(NOT_OFFERED);

        // the card is still there, so the button returns with the pointer
        movePointer(first.thumbnail, 301, 150);
        expect(isShown()).toBe(true);
    });

    test("says so when YouTube's menu never opens", async () => {
        useMenu({ opens: false });

        clickOn(first);
        await jest.advanceTimersByTimeAsync(1_450);
        expect(isQuiet()).toBe(true);

        await jest.advanceTimersByTimeAsync(50);
        expect(isQuiet()).toBe(false);
        expect(menu.escapes).toBe(0);
        expect(getToast()).toBe(MENU_UNREACHABLE);
    });

    test("closes a menu left open first, so another video's entry is never chosen", async () => {
        menu.open('otherVideo1');

        clickOn(first);
        expect(menu.escapes).toBe(1);
        expect(menu.chosen).toEqual([]);

        await jest.advanceTimersByTimeAsync(100);
        expect(menu.chosen).toEqual(['firstVideo1: Not interested']);
    });

    test('gives up when a menu left open stays open', async () => {
        useMenu({ closesOnEscape: false });
        menu.open('otherVideo1');

        clickOn(first);
        await jest.advanceTimersByTimeAsync(600);

        expect(menu.chosen).toEqual([]);
        expect(isQuiet()).toBe(false);
        expect(getToast()).toBe(MENU_UNREACHABLE);
    });

    test('a card that lost its menu button does nothing', async () => {
        movePointer(first.thumbnail, 300, 150);
        first.menuButton.remove();
        getButton().click();

        await jest.advanceTimersByTimeAsync(100);
        expect(isQuiet()).toBe(false);
        expect(menu.isOpen()).toBe(false);
        expect(getToast()).toBeNull();
    });

    test('stops with the feature, and leaves no menu open behind it', async () => {
        useMenu({ entries: SIGNED_OUT_MENU });

        clickOn(first);
        await jest.advanceTimersByTimeAsync(50);
        expect(menu.isOpen()).toBe(true);

        feature.setEnabled(false);
        feature.setEnabled(false);
        await jest.advanceTimersByTimeAsync(0);

        expect(menu.escapes).toBe(1);
        expect(menu.isOpen()).toBe(false);
        expect(isQuiet()).toBe(false);
        expect(getToast()).toBeNull();
        expect(getButton()).toBeNull();
        expect(jest.getTimerCount()).toBe(0);

        movePointer(first.thumbnail, 300, 150);
        expect(getButton()).toBeNull();

        // and starts again
        feature.setEnabled(true);
        movePointer(first.thumbnail, 300, 150);
        expect(isShown()).toBe(true);
    });

    test('stops while it waits for a menu left open to close', async () => {
        useMenu({ closesOnEscape: false });
        menu.open('otherVideo1');

        clickOn(first);
        await jest.advanceTimersByTimeAsync(50);
        feature.destroy();
        await jest.advanceTimersByTimeAsync(0);

        expect(menu.chosen).toEqual([]);
        expect(isQuiet()).toBe(false);
        expect(getToast()).toBeNull();
    });
});

describe('showToast', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('a page line sits in the page, replaces the last one and leaves by itself', () => {
        showToast('over the player');
        expect(document.querySelector('.youtube-side-toast')).toBeNull();

        showToast('first', 'page');
        showToast('second', 'page');
        const toasts = document.querySelectorAll('.youtube-side-toast');
        expect(toasts).toHaveLength(1);
        expect(toasts[0]?.parentElement).toBe(document.body);
        expect(toasts[0]?.className).toBe('youtube-side-toast youtube-side-toast-page');
        expect(toasts[0]?.getAttribute('role')).toBe('status');
        expect(toasts[0]?.textContent).toBe('second');

        jest.advanceTimersByTime(1_800);
        expect(document.querySelector('.youtube-side-toast')).toBeNull();
    });
});
