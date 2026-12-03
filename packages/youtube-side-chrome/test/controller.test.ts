import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';

import { YouTubeSideController } from '~contentscript/controller';
import { DEFAULT_OPTIONS, OPTIONS_KEY, OPTIONS_VERSION, type Options } from '~data';

import { type ChromeMock, createChromeMock } from './chrome';
import { addCard, getHomeFeed, HOME_PAGE, movePointer } from './feed';

const flushLayout = () =>
    new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
    });

const settleDebounce = () =>
    new Promise<void>((resolve) => {
        window.setTimeout(resolve, 250);
    });

const pressShortcut = (code: string, target: EventTarget = document) => {
    target.dispatchEvent(
        new KeyboardEvent('keydown', {
            altKey: true,
            code,
            bubbles: true,
        }),
    );
};

class ResizeObserverMock {
    callback: () => void;

    constructor(callback: () => void) {
        this.callback = callback;
        resizeObservers.push(this);
    }

    observe() {}
    unobserve() {}
    disconnect() {}
}

let resizeObservers: ResizeObserverMock[] = [];

describe('YouTubeSideController', () => {
    let mock: ChromeMock;

    beforeEach(() => {
        document.head.innerHTML = '';
        document.body.innerHTML = `
            <ytd-app>
                <div id="below" style="color: red"></div>
                <div id="chat-container"></div>
                <div id="related" style="display: grid"></div>
            </ytd-app>
        `;
        mock = createChromeMock({
            [OPTIONS_KEY]: {
                version: OPTIONS_VERSION,
                values: DEFAULT_OPTIONS,
            },
        });
        window.requestAnimationFrame = (callback) =>
            window.setTimeout(() => callback(performance.now()), 0);
        window.cancelAnimationFrame = (handle) => window.clearTimeout(handle);
        resizeObservers = [];
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            value: ResizeObserverMock,
        });
    });

    test('attaches and removes only extension-owned layout state', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        await controller.start();

        controller.setActive(true);
        await flushLayout();

        const below = document.getElementById('below') as HTMLElement;
        expect(below.dataset.youtubeSideActive).toBe('true');
        expect(below.dataset.youtubeSidePosition).toBe('left');
        expect(below.style.color).toBe('red');

        controller.setActive(false);
        await flushLayout();

        expect(below.dataset.youtubeSideActive).toBeUndefined();
        expect(below.style.color).toBe('red');
        controller.stop();
        controller.stop();
    });

    test('suspends in fullscreen and restores on exit', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        const below = document.getElementById('below') as HTMLElement;
        expect(below.dataset.youtubeSideActive).toBe('true');
        expect(below.dataset.youtubeSideSuspended).toBeUndefined();
        expect(controller.getState().effectiveVisible).toBe(true);

        // Enter fullscreen
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            value: document.body,
        });
        document.dispatchEvent(new Event('fullscreenchange'));
        await flushLayout();

        expect(below.dataset.youtubeSideSuspended).toBe('true');
        expect(controller.getState().effectiveVisible).toBe(false);
        expect(controller.getState().suspendReason).toBe('fullscreen');

        // Exit fullscreen
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            value: null,
        });
        document.dispatchEvent(new Event('fullscreenchange'));
        await flushLayout();

        expect(below.dataset.youtubeSideSuspended).toBeUndefined();
        expect(controller.getState().effectiveVisible).toBe(true);
        expect(controller.getState().suspendReason).toBeNull();

        controller.stop();
    });

    test('keeps the active panel flush with the page edge', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        const styles = document.getElementById('youtube-side-styles')?.textContent ?? '';
        // YouTube's --yt-spec-* tokens no longer exist; colors follow html[dark] instead
        expect(styles).not.toContain('--yt-spec-');
        expect(styles).toContain('html:not([dark]) #below[data-youtube-side-active="true"]');
        expect(styles).toContain('margin: 0 !important;');
        expect(styles).toContain('left: var(--youtube-side-offset-x, 0px) !important;');
        expect(styles).toContain('right: var(--youtube-side-offset-x, 0px) !important;');
        controller.stop();
    });

    test('cancels ancestor offsets that shift the fixed panel', async () => {
        const below = document.getElementById('below') as HTMLElement;
        below.getBoundingClientRect = () =>
            ({
                left: 96,
                top: 80,
                right: 596,
                bottom: 630,
                width: 500,
                height: 550,
            }) as DOMRect;

        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        expect(below.style.getPropertyValue('--youtube-side-offset-x')).toBe('-96px');
        expect(below.style.getPropertyValue('--youtube-side-offset-y')).toBe('-24px');

        controller.setActive(false);
        await flushLayout();
        expect(below.style.getPropertyValue('--youtube-side-offset-x')).toBe('');
        expect(below.style.getPropertyValue('--youtube-side-offset-y')).toBe('');
        controller.stop();
    });

    test('starts with defaults when storage is unavailable', async () => {
        mock.getMock.mockRejectedValueOnce(new Error('storage unavailable'));

        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        const below = document.getElementById('below') as HTMLElement;
        expect(below.dataset.youtubeSidePosition).toBe('left');
        controller.stop();
    });

    test('applies independent blur, opacity, and inversion settings', async () => {
        mock.data[OPTIONS_KEY] = {
            version: OPTIONS_VERSION,
            values: {
                ...DEFAULT_OPTIONS,
                background: 'opaque',
                blur: 8,
                opacity: 40,
                invertText: 'on',
            },
        };

        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        const below = document.getElementById('below') as HTMLElement;
        expect(below.dataset.youtubeSideBackground).toBe('opaque');
        expect(below.dataset.youtubeSideInverted).toBe('true');
        expect(below.style.getPropertyValue('--youtube-side-blur')).toBe('8px');
        expect(below.style.getPropertyValue('--youtube-side-opacity')).toBe('40%');

        controller.setActive(false);
        await flushLayout();
        expect(below.dataset.youtubeSideInverted).toBeUndefined();
        expect(below.style.getPropertyValue('--youtube-side-opacity')).toBe('');
        controller.stop();
    });

    test('auto mode judges the picture Darkview shows, not the raw video', async () => {
        mock.data[OPTIONS_KEY] = {
            version: OPTIONS_VERSION,
            values: { ...DEFAULT_OPTIONS, invertText: 'auto' },
        };

        // a bright video; the sample reads whatever was drawn last over it
        let drawnLevel = 240;
        const fakeContext = {
            canvas: { width: 0, height: 0 },
            drawImage: jest.fn((source: unknown) => {
                drawnLevel = source instanceof HTMLCanvasElement ? 12 : 240;
            }),
            getImageData: jest.fn(() => ({
                data: new Uint8ClampedArray(32 * 32 * 4).fill(drawnLevel),
            })),
        };
        const contextSpy = jest
            .spyOn(HTMLCanvasElement.prototype, 'getContext')
            .mockReturnValue(fakeContext as unknown as RenderingContext);
        const rect = (left: number, top: number, right: number, bottom: number) =>
            ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRect;

        const video = document.createElement('video');
        Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 });
        Object.defineProperty(video, 'videoHeight', { configurable: true, value: 720 });
        Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
        video.getBoundingClientRect = () => rect(0, 0, 800, 450);
        document.querySelector('ytd-app')?.append(video);
        const below = document.getElementById('below') as HTMLElement;
        below.getBoundingClientRect = () => rect(24, 56, 524, 606);

        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();
        const tick = () =>
            (
                controller as unknown as { samplePanelBrightness: () => void }
            ).samplePanelBrightness();

        // no Darkview: the bright video inverts the panel text
        tick();
        tick();
        await flushLayout();
        expect(below.dataset.youtubeSideInverted).toBe('true');

        // Darkview's overlay darkens the area behind the panel
        const overlay = document.createElement('canvas');
        overlay.id = 'youtube-darkview-overlay';
        overlay.width = 1600;
        overlay.height = 900;
        overlay.style.visibility = 'visible';
        overlay.getBoundingClientRect = () => rect(0, 0, 800, 450);
        document.querySelector('ytd-app')?.append(overlay);
        tick();
        tick();
        await flushLayout();
        expect(below.dataset.youtubeSideInverted).toBe('false');
        // the overlay is read in its own (device) pixels for the panel's part of the picture
        const [, sx, sy, sw, sh] = fakeContext.drawImage.mock.calls.at(-1) as number[];
        expect([sx, sy, sw, sh]).toEqual([48, 112, 1000, 788]);

        // Darkview's whole-video filter: bright pixels are shown dark
        overlay.remove();
        video.setAttribute('data-youtube-darkview', 'active');
        video.style.setProperty('--youtube-darkview-intensity', '0.9');
        tick();
        tick();
        await flushLayout();
        expect(below.dataset.youtubeSideInverted).toBe('false');

        controller.stop();
        contextSpy.mockRestore();
    });

    test('auto mode inverts from the brightness behind the panel', async () => {
        mock.data[OPTIONS_KEY] = {
            version: OPTIONS_VERSION,
            values: {
                ...DEFAULT_OPTIONS,
                invertText: 'auto',
            },
        };

        let level = 20;
        const fakeContext = {
            canvas: { width: 0, height: 0 },
            drawImage: jest.fn(),
            getImageData: jest.fn(() => {
                const data = new Uint8ClampedArray(32 * 32 * 4);
                data.fill(level);
                return { data };
            }),
        };
        const contextSpy = jest
            .spyOn(HTMLCanvasElement.prototype, 'getContext')
            .mockReturnValue(fakeContext as unknown as RenderingContext);

        const rect = (left: number, top: number, right: number, bottom: number) =>
            ({
                left,
                top,
                right,
                bottom,
                width: right - left,
                height: bottom - top,
            }) as DOMRect;

        const video = document.createElement('video');
        Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 });
        Object.defineProperty(video, 'videoHeight', { configurable: true, value: 720 });
        Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
        video.getBoundingClientRect = () => rect(0, 0, 800, 450);
        document.querySelector('ytd-app')?.append(video);

        const below = document.getElementById('below') as HTMLElement;
        below.getBoundingClientRect = () => rect(24, 56, 524, 606);

        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        expect(below.dataset.youtubeSideInverted).toBe('false');

        const tick = () =>
            (
                controller as unknown as { samplePanelBrightness: () => void }
            ).samplePanelBrightness();

        level = 240;
        tick();
        tick();
        await flushLayout();
        expect(below.dataset.youtubeSideInverted).toBe('true');

        level = 20;
        tick();
        tick();
        await flushLayout();
        expect(below.dataset.youtubeSideInverted).toBe('false');

        fakeContext.getImageData.mockImplementation(() => {
            throw new Error('tainted');
        });
        tick();
        tick();
        await flushLayout();
        expect(below.dataset.youtubeSideInverted).toBe('false');

        controller.stop();
        contextSpy.mockRestore();
    });

    test('answers popup requests over runtime messaging', async () => {
        const controller = new YouTubeSideController();
        await controller.start();

        await expect(mock.sendMessageMock(7, { type: 'GET_STATE' })).resolves.toMatchObject({
            ok: true,
            status: { active: false, available: true },
        });
        await expect(
            mock.sendMessageMock(7, { type: 'SET_ACTIVE', active: true }),
        ).resolves.toMatchObject({
            ok: true,
            status: { active: true, available: true },
        });
        await expect(
            mock.sendMessageMock(7, {
                type: 'APPLY_CHANNEL_RULE',
                channelKey: '/c/testchannel',
                rule: 'always',
            }),
        ).resolves.toMatchObject({
            ok: true,
            status: { active: true, available: true },
        });
        await expect(
            mock.sendMessageMock(7, {
                type: 'APPLY_CHANNEL_RULE',
                channelKey: '/c/testchannel',
                rule: null,
            }),
        ).resolves.toMatchObject({
            ok: true,
            status: { active: true, available: true },
        });
        await expect(mock.sendMessageMock(7, { type: 'UNRELATED' })).resolves.toBeUndefined();

        controller.stop();
        expect(mock.messageListeners.size).toBe(0);
    });

    test('reconciles a replacement panel after YouTube navigation', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        document.getElementById('below')?.remove();
        document.dispatchEvent(new Event('yt-navigate-finish'));
        await flushLayout();

        const replacement = document.createElement('div');
        replacement.id = 'below';
        document.querySelector('ytd-app')?.append(replacement);
        await flushLayout();
        await flushLayout();

        expect(replacement.dataset.youtubeSideActive).toBe('true');
        controller.stop();
    });

    test('toggles background, side, and study view through shortcuts', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        await flushLayout();

        pressShortcut('KeyB');
        pressShortcut('KeyL');
        pressShortcut('KeyT');
        await flushLayout();
        expect(controller.getState().active).toBe(false);

        pressShortcut('KeyS');
        await flushLayout();
        expect(controller.getState().active).toBe(true);

        const below = document.getElementById('below') as HTMLElement;
        expect(below.dataset.youtubeSideBackground).toBe('opaque');

        pressShortcut('KeyB');
        await flushLayout();
        expect(below.dataset.youtubeSideBackground).toBe('transparent');

        pressShortcut('KeyB');
        pressShortcut('KeyL');
        pressShortcut('KeyT');
        await flushLayout();

        expect(below.dataset.youtubeSideBackground).toBe('opaque');
        expect(below.dataset.youtubeSidePosition).toBe('right');
        expect(below.dataset.youtubeSideView).toBe('transcript');

        controller.stop();
        await flushLayout();
        expect(below.dataset.youtubeSideActive).toBeUndefined();
    });

    test('persists panel drags through the options module', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        const below = document.getElementById('below') as HTMLElement;
        expect(resizeObservers.length).toBeGreaterThanOrEqual(1);

        below.style.width = '800px';
        below.style.height = '700px';
        Object.defineProperty(below, 'offsetWidth', { configurable: true, value: 800 });
        Object.defineProperty(below, 'offsetHeight', { configurable: true, value: 700 });
        for (const observer of resizeObservers) {
            observer.callback();
        }
        await settleDebounce();

        expect(below.style.width).toBe('');
        expect(below.style.getPropertyValue('--youtube-side-width')).toBe('800px');
        expect(mock.data[OPTIONS_KEY]).toEqual({
            version: OPTIONS_VERSION,
            values: {
                ...DEFAULT_OPTIONS,
                width: 800,
                height: 700,
                customSize: true,
            },
        });
        controller.stop();
    });

    test('applies recommendation settings and ignores shortcuts in inputs', async () => {
        const controller = new YouTubeSideController();
        await controller.start();

        pressShortcut('KeyR');
        await flushLayout();
        expect(document.getElementById('related')?.dataset.youtubeSideHidden).toBe('true');

        const input = document.createElement('input');
        document.body.append(input);
        pressShortcut('KeyS', input);
        await flushLayout();

        expect(controller.getState().active).toBe(false);
        controller.stop();
    });

    test('ignores unrelated keys and survives failed writes', async () => {
        const controller = new YouTubeSideController();
        await controller.start();

        pressShortcut('KeyX');
        document.dispatchEvent(
            new KeyboardEvent('keydown', {
                altKey: true,
                ctrlKey: true,
                code: 'KeyS',
                bubbles: true,
            }),
        );
        await flushLayout();
        expect(controller.getState().active).toBe(false);

        mock.setMock.mockRejectedValueOnce(new Error('write denied'));
        pressShortcut('KeyR');
        await flushLayout();

        expect(document.getElementById('related')?.dataset.youtubeSideHidden).toBe('true');
        expect(mock.data[OPTIONS_KEY]).toEqual({
            version: OPTIONS_VERSION,
            values: DEFAULT_OPTIONS,
        });
        controller.stop();
    });

    test('auto-activates on navigation when autoActivate rule matches', async () => {
        window.history.pushState({}, '', '/watch?v=autoVid123');
        mock.data[OPTIONS_KEY] = {
            version: OPTIONS_VERSION,
            values: {
                ...DEFAULT_OPTIONS,
                autoActivate: 'always',
                studyAutoOpen: 'transcript',
            },
        };

        const controller = new YouTubeSideController();
        await controller.start();
        await flushLayout();

        expect(controller.getState().active).toBe(true);
        const below = document.getElementById('below') as HTMLElement;
        expect(below.dataset.youtubeSideView).toBe('transcript');

        controller.stop();
    });

    test('applies player anchor layout and listens to video timeupdate', async () => {
        mock.data[OPTIONS_KEY] = {
            version: OPTIONS_VERSION,
            values: {
                ...DEFAULT_OPTIONS,
                layoutAnchor: 'player',
            },
        };

        const player = document.createElement('div');
        player.id = 'player';
        player.getBoundingClientRect = () =>
            ({
                left: 100,
                top: 70,
                right: 900,
                bottom: 550,
                width: 800,
                height: 480,
            }) as DOMRect;
        document.body.append(player);

        const video = document.createElement('video');
        document.body.append(video);

        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        const below = document.getElementById('below') as HTMLElement;
        expect(below.style.getPropertyValue('--youtube-side-height')).toBe('480px');

        video.dispatchEvent(new Event('timeupdate'));
        controller.stop();
    });

    test('handles deactivation decision and shortcuts when inactive', async () => {
        window.history.pushState({}, '', '/watch?v=deact123');
        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true, true); // Active with manual override = true
        await flushLayout();
        expect(controller.getState().active).toBe(true);

        // Set manual override to false
        controller.setActive(false, true);
        controller.setActive(true); // force active without manual override change
        await flushLayout();

        // Navigation should evaluate auto-activation and deactivate
        document.dispatchEvent(new Event('yt-navigate-finish'));
        await flushLayout();
        expect(controller.getState().active).toBe(false);

        // Shortcuts when inactive should not do anything
        pressShortcut('KeyB');
        pressShortcut('KeyL');
        pressShortcut('KeyT');
        pressShortcut('KeyZ');
        await flushLayout();
        expect(controller.getState().active).toBe(false);

        // YouTube's transcript button never opens the panel by itself
        document.body.insertAdjacentHTML(
            'beforeend',
            '<ytd-video-description-transcript-section-renderer><button>Show transcript</button></ytd-video-description-transcript-section-renderer><button id="other">transcript notes</button>',
        );
        const showTranscript = document.querySelector(
            'ytd-video-description-transcript-section-renderer button',
        ) as HTMLButtonElement;
        showTranscript.click();
        await flushLayout();
        expect(controller.getState().active).toBe(false);

        // while the panel is shown, it brings YouTube's transcript into the study view
        controller.setActive(true, true);
        await flushLayout();
        const below = document.getElementById('below') as HTMLElement;
        (document.getElementById('other') as HTMLButtonElement).click();
        expect(below.dataset.youtubeSideView).toBeUndefined();
        showTranscript.click();
        expect(below.dataset.youtubeSideView).toBe('transcript');

        controller.stop();
    });

    test('restores YouTube content when study mode is turned off in a study view', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        const below = document.getElementById('below') as HTMLElement;
        pressShortcut('KeyT');
        await flushLayout();
        expect(below.dataset.youtubeSideView).toBe('transcript');

        await mock.chrome.storage.local.set({
            [OPTIONS_KEY]: {
                version: OPTIONS_VERSION,
                values: { ...DEFAULT_OPTIONS, studyEnabled: false },
            },
        });
        await flushLayout();

        expect(document.getElementById('youtube-side-study')).toBeNull();
        expect(below.dataset.youtubeSideView).toBeUndefined();

        controller.setActive(false);
        await flushLayout();
        expect(below.dataset.youtubeSideView).toBeUndefined();
        controller.stop();
    });

    test('keeps the study panel across layout passes', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();

        const study = document.getElementById('youtube-side-study');
        expect(study).not.toBeNull();

        for (let pass = 0; pass < 3; pass += 1) {
            window.dispatchEvent(new Event('resize'));
            await flushLayout();
        }

        expect(document.getElementById('youtube-side-study')).toBe(study);
        controller.stop();
    });

    test('waits for YouTube to show the current video before applying channel rules', async () => {
        window.history.pushState({}, '', '/watch?v=chanVideo01');
        mock.data[OPTIONS_KEY] = {
            version: OPTIONS_VERSION,
            values: {
                ...DEFAULT_OPTIONS,
                autoActivate: 'always',
                channelRules: { '/@blocked': 'never' },
            },
        };
        // the metadata still describes the previous video on another channel
        document
            .querySelector('ytd-app')
            ?.insertAdjacentHTML(
                'afterbegin',
                '<ytd-watch-flexy video-id="prevVideo01"><ytd-watch-metadata><ytd-video-owner-renderer><a href="/@other">Other</a></ytd-video-owner-renderer></ytd-watch-metadata></ytd-watch-flexy>',
            );

        const controller = new YouTubeSideController();
        await controller.start();
        await flushLayout();
        expect(controller.getState().active).toBe(false);

        const flexy = document.querySelector('ytd-watch-flexy') as HTMLElement;
        flexy.querySelector('a')?.setAttribute('href', '/@blocked');
        flexy.setAttribute('video-id', 'chanVideo01');
        await flushLayout();
        expect(controller.getState().active).toBe(false);
        expect(controller.getState().context?.channelKey).toBe('/@blocked');

        await mock.sendMessageMock(7, {
            type: 'APPLY_CHANNEL_RULE',
            channelKey: '/@Blocked',
            rule: null,
        });
        await flushLayout();
        expect(controller.getState().active).toBe(true);
        controller.stop();
    });

    test('activates long videos once their own duration is known', async () => {
        window.history.pushState({}, '', '/watch?v=longVideo01');
        mock.data[OPTIONS_KEY] = {
            version: OPTIONS_VERSION,
            values: { ...DEFAULT_OPTIONS, autoActivate: 'long' },
        };

        let duration = Number.NaN;
        document
            .querySelector('ytd-app')
            ?.insertAdjacentHTML(
                'afterbegin',
                '<div id="movie_player" class="html5-video-player"></div>',
            );
        const player = document.getElementById('movie_player') as HTMLElement;
        const video = document.createElement('video');
        Object.defineProperty(video, 'duration', { configurable: true, get: () => duration });
        player.append(video);

        const controller = new YouTubeSideController();
        await controller.start();
        await flushLayout();
        expect(controller.getState().active).toBe(false);

        // a long pre-roll ad must not count as the video's duration
        player.classList.add('ad-showing');
        duration = 1_500;
        video.dispatchEvent(new Event('durationchange'));
        await flushLayout();
        expect(controller.getState().active).toBe(false);

        player.classList.remove('ad-showing');
        video.dispatchEvent(new Event('durationchange'));
        await flushLayout();
        expect(controller.getState().active).toBe(true);

        const removeListener = jest.spyOn(video, 'removeEventListener');
        controller.stop();
        expect(removeListener).toHaveBeenCalledWith('timeupdate', expect.any(Function));
        expect(removeListener).toHaveBeenCalledWith('durationchange', expect.any(Function));
    });

    test('suspends in the miniplayer and reports suspension only while active', async () => {
        const controller = new YouTubeSideController();
        await controller.start();

        const app = document.querySelector('ytd-app') as HTMLElement;
        app.setAttribute('miniplayer-is-active', '');
        await flushLayout();
        await flushLayout();
        expect(controller.getState().suspendReason).toBeNull();

        controller.setActive(true);
        await flushLayout();
        const below = document.getElementById('below') as HTMLElement;
        expect(below.dataset.youtubeSideSuspended).toBe('true');
        expect(controller.getState()).toMatchObject({
            effectiveVisible: false,
            suspendReason: 'miniplayer',
        });

        app.removeAttribute('miniplayer-is-active');
        await flushLayout();
        await flushLayout();
        expect(below.dataset.youtubeSideSuspended).toBeUndefined();
        controller.stop();
    });

    test('accepts shortcuts from focused buttons but not from any text editor', async () => {
        const controller = new YouTubeSideController();
        await controller.start();
        document.body.insertAdjacentHTML(
            'beforeend',
            '<button id="tab">tab</button><div id="editor" contenteditable=""></div><div id="plain" contenteditable="plaintext-only"></div>',
        );

        pressShortcut('KeyS', document.getElementById('editor') as HTMLElement);
        pressShortcut('KeyS', document.getElementById('plain') as HTMLElement);
        expect(controller.getState().active).toBe(false);

        pressShortcut('KeyS', document.getElementById('tab') as HTMLElement);
        expect(controller.getState().active).toBe(true);
        controller.stop();
    });

    test('a player-anchored panel follows page scroll and respects explicit sizes', async () => {
        mock.data[OPTIONS_KEY] = {
            version: OPTIONS_VERSION,
            values: { ...DEFAULT_OPTIONS, layoutAnchor: 'player' },
        };

        let playerTop = 120;
        document
            .querySelector('ytd-app')
            ?.insertAdjacentHTML(
                'afterbegin',
                '<div id="movie_player" class="html5-video-player"></div>',
            );
        (document.getElementById('movie_player') as HTMLElement).getBoundingClientRect = () =>
            ({
                top: playerTop,
                left: 100,
                right: 900,
                bottom: playerTop + 480,
                width: 800,
                height: 480,
            }) as DOMRect;
        const below = document.getElementById('below') as HTMLElement;
        below.getBoundingClientRect = () =>
            ({ top: 56, left: 0, right: 500, bottom: 606, width: 500, height: 550 }) as DOMRect;

        const controller = new YouTubeSideController();
        await controller.start();
        controller.setActive(true);
        await flushLayout();
        expect(below.style.getPropertyValue('--youtube-side-offset-y')).toBe('64px');
        expect(below.style.getPropertyValue('--youtube-side-height')).toBe('480px');

        playerTop = 20;
        window.dispatchEvent(new Event('scroll'));
        await flushLayout();
        expect(below.style.getPropertyValue('--youtube-side-offset-y')).toBe('0px');

        // a size chosen in the popup beats the player-derived height
        await mock.chrome.storage.local.set({
            [OPTIONS_KEY]: {
                version: OPTIONS_VERSION,
                values: {
                    ...DEFAULT_OPTIONS,
                    layoutAnchor: 'player',
                    height: 700,
                    customSize: true,
                },
            },
        });
        await flushLayout();
        expect(below.style.getPropertyValue('--youtube-side-height')).toBe('700px');

        // reset clears the custom size, and the panel follows the player again
        await mock.chrome.storage.local.set({
            [OPTIONS_KEY]: {
                version: OPTIONS_VERSION,
                values: { ...DEFAULT_OPTIONS, layoutAnchor: 'player' },
            },
        });
        await flushLayout();
        expect(below.style.getPropertyValue('--youtube-side-height')).toBe('480px');
        controller.stop();
    });

    test('does not finish starting when stopped while options load', async () => {
        const controller = new YouTubeSideController();
        const starting = controller.start();
        controller.stop();
        await starting;
        await flushLayout();

        controller.setActive(true);
        await flushLayout();
        expect(document.getElementById('youtube-side-study')).toBeNull();
    });

    describe('new in 1.1.0', () => {
        const addPlayer = (duration: number) => {
            document
                .querySelector('ytd-app')
                ?.insertAdjacentHTML(
                    'afterbegin',
                    '<div id="movie_player" class="html5-video-player"><div class="ytp-progress-bar"></div></div>',
                );
            const player = document.getElementById('movie_player') as HTMLElement;
            const video = document.createElement('video');
            Object.defineProperty(video, 'duration', { configurable: true, value: duration });
            Object.defineProperty(video, 'currentTime', {
                configurable: true,
                writable: true,
                value: 42,
            });
            player.append(video);
            return { player, video };
        };

        test('Alt+M bookmarks the moment with the panel closed and shows a toast', async () => {
            window.history.pushState({}, '', '/watch?v=markVideo01');
            const { player } = addPlayer(600);
            const controller = new YouTubeSideController();
            await controller.start();

            pressShortcut('KeyM');
            await settleDebounce();

            expect(controller.getState().active).toBe(false);
            const stored = mock.data['youtubeSideStudy:markVideo01'] as {
                bookmarks: { timeMs: number }[];
            };
            expect(stored.bookmarks.map((bookmark) => bookmark.timeMs)).toEqual([42_000]);
            expect(player.querySelector('.youtube-side-toast')?.textContent).toBe(
                'Bookmarked 0:42',
            );
            // the new bookmark shows on the progress bar
            await flushLayout();
            controller.setActive(true);
            await flushLayout();
            expect(player.querySelectorAll('.youtube-side-markers-tick')).toHaveLength(1);

            // ignored with study mode off, and away from a watch page
            mock.setMock.mockClear();
            await mock.chrome.storage.local.set({
                [OPTIONS_KEY]: {
                    version: OPTIONS_VERSION,
                    values: { ...DEFAULT_OPTIONS, studyEnabled: false },
                },
            });
            mock.setMock.mockClear();
            pressShortcut('KeyM');
            window.history.pushState({}, '', '/feed/subscriptions');
            pressShortcut('KeyM');
            await settleDebounce();
            expect(mock.setMock).not.toHaveBeenCalled();
            controller.stop();
        });

        test('hides the description, comments, and live chat only while the panel is shown', async () => {
            mock.data[OPTIONS_KEY] = {
                version: OPTIONS_VERSION,
                values: {
                    ...DEFAULT_OPTIONS,
                    showDescription: false,
                    showComments: false,
                    showChat: false,
                },
            };
            const controller = new YouTubeSideController();
            await controller.start();
            const below = document.getElementById('below') as HTMLElement;
            const chat = document.getElementById('chat-container') as HTMLElement;

            await flushLayout();
            expect(below.hasAttribute('data-youtube-side-hide')).toBe(false);
            expect(chat.dataset.youtubeSideHidden).toBeUndefined();

            controller.setActive(true);
            await flushLayout();
            expect(below.getAttribute('data-youtube-side-hide')).toBe('description comments');
            expect(chat.dataset.youtubeSideHidden).toBe('true');

            controller.setActive(false);
            await flushLayout();
            expect(below.hasAttribute('data-youtube-side-hide')).toBe(false);
            expect(chat.dataset.youtubeSideHidden).toBeUndefined();
            controller.stop();
        });

        test('closes a panel a rule opened on the next video the rule does not match', async () => {
            window.history.pushState({}, '', '/watch?v=liveVideo01');
            mock.data[OPTIONS_KEY] = {
                version: OPTIONS_VERSION,
                values: { ...DEFAULT_OPTIONS, autoActivate: 'live' },
            };
            const { video } = addPlayer(Number.POSITIVE_INFINITY);
            const controller = new YouTubeSideController();
            await controller.start();
            await flushLayout();
            expect(controller.getState().active).toBe(true);

            // before the next video's kind is known, the panel stays
            window.history.pushState({}, '', '/watch?v=plainVideo1');
            Object.defineProperty(video, 'duration', { configurable: true, value: Number.NaN });
            document.dispatchEvent(new Event('yt-navigate-finish'));
            await flushLayout();
            expect(controller.getState().active).toBe(true);

            Object.defineProperty(video, 'duration', { configurable: true, value: 300 });
            video.dispatchEvent(new Event('durationchange'));
            await flushLayout();
            expect(controller.getState().active).toBe(false);

            // a panel the user opened stays open across videos
            pressShortcut('KeyS');
            window.history.pushState({}, '', '/watch?v=plainVideo2');
            document.dispatchEvent(new Event('yt-navigate-finish'));
            await flushLayout();
            expect(controller.getState().active).toBe(true);
            controller.stop();
        });

        test('keeps a custom size after a reload, and follows the player once reset', async () => {
            mock.data[OPTIONS_KEY] = {
                version: OPTIONS_VERSION,
                values: {
                    ...DEFAULT_OPTIONS,
                    layoutAnchor: 'player',
                    height: 700,
                    customSize: true,
                },
            };
            const { player } = addPlayer(600);
            Object.defineProperty(player, 'getBoundingClientRect', {
                configurable: true,
                value: () => ({
                    top: 80,
                    left: 0,
                    right: 900,
                    bottom: 560,
                    width: 900,
                    height: 480,
                }),
            });
            Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });

            const controller = new YouTubeSideController();
            await controller.start();
            controller.setActive(true);
            await flushLayout();
            const below = document.getElementById('below') as HTMLElement;
            expect(below.style.getPropertyValue('--youtube-side-height')).toBe('700px');

            await mock.chrome.storage.local.set({
                [OPTIONS_KEY]: {
                    version: OPTIONS_VERSION,
                    values: { ...DEFAULT_OPTIONS, layoutAnchor: 'player' },
                },
            });
            await flushLayout();
            expect(below.style.getPropertyValue('--youtube-side-height')).toBe('480px');
            controller.stop();
        });

        test("steps aside from YouTube's open side panel, and reports the layout", async () => {
            Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
            mock.data[OPTIONS_KEY] = {
                version: OPTIONS_VERSION,
                values: { ...DEFAULT_OPTIONS, left: false },
            };
            const below = document.getElementById('below') as HTMLElement;
            below.innerHTML =
                '<ytd-watch-metadata><h1>Title</h1><div id="description"></div></ytd-watch-metadata>';
            document.querySelector('ytd-app')?.insertAdjacentHTML(
                'beforeend',
                `<ytd-watch-flexy><div id="panels">
                    <ytd-engagement-panel-section-list-renderer visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"></ytd-engagement-panel-section-list-renderer>
                </div></ytd-watch-flexy>`,
            );
            const panel = document.querySelector(
                'ytd-engagement-panel-section-list-renderer',
            ) as HTMLElement;
            Object.defineProperty(panel, 'getBoundingClientRect', {
                configurable: true,
                value: () => ({
                    top: 56,
                    left: 1200,
                    right: 1600,
                    bottom: 900,
                    width: 400,
                    height: 844,
                }),
            });

            const controller = new YouTubeSideController();
            await controller.start();
            controller.setActive(true);
            await flushLayout();
            expect(below.dataset.youtubeSidePosition).toBe('right');
            expect(below.dataset.youtubeSideLayout).toBe('classic');
            expect(controller.getState()).toMatchObject({ layout: 'classic', dodged: false });

            panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
            await flushLayout();
            await flushLayout();
            expect(below.dataset.youtubeSidePosition).toBe('left');
            expect(controller.getState().dodged).toBe(true);

            panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
            await flushLayout();
            await flushLayout();
            expect(below.dataset.youtubeSidePosition).toBe('right');

            // YouTube's experimental layout: only the title block stays in #below
            below.querySelector('#description')?.remove();
            window.dispatchEvent(new Event('resize'));
            await flushLayout();
            expect(controller.getState().layout).toBe('panels');
            expect(document.getElementById('youtube-side-study-content')?.textContent).toContain(
                'YouTube shows the description and comments in its own panel',
            );
            controller.stop();
        });
    });

    describe('across YouTube, with or without the panel', () => {
        const storeOptions = (values: Partial<Options>) =>
            mock.chrome.storage.local.set({
                [OPTIONS_KEY]: {
                    version: OPTIONS_VERSION,
                    values: { ...DEFAULT_OPTIONS, ...values },
                },
            });

        const visit = async (address: string) => {
            window.history.pushState({}, '', address);
            document.dispatchEvent(new Event('yt-page-type-changed'));
            await flushLayout();
        };

        afterEach(() => {
            window.history.pushState({}, '', '/');
        });

        test('hides Shorts on every page, whatever the panel does', async () => {
            await storeOptions({ shorts: false });
            const navigate = jest.fn();
            const controller = new YouTubeSideController(navigate);
            await controller.start();
            await flushLayout();

            const root = document.documentElement;
            expect(controller.getState().active).toBe(false);
            expect(root.dataset.youtubeSideShorts).toBe('hidden');
            expect(document.getElementById('youtube-side-styles')?.textContent).toContain(
                'html[data-youtube-side-shorts="hidden"] :is(ytd-mini-guide-entry-renderer:has(a[href^="/shorts"]), ',
            );

            controller.setActive(true);
            await flushLayout();
            expect(root.dataset.youtubeSideShorts).toBe('hidden');
            controller.setActive(false);
            await flushLayout();
            expect(root.dataset.youtubeSideShorts).toBe('hidden');

            // the switch in the popup, from any tab
            await storeOptions({ shorts: true });
            await flushLayout();
            expect(root.dataset.youtubeSideShorts).toBeUndefined();

            await storeOptions({ shorts: false });
            await flushLayout();
            expect(root.dataset.youtubeSideShorts).toBe('hidden');

            controller.stop();
            expect(root.dataset.youtubeSideShorts).toBeUndefined();
            // none of these pages was a Shorts address
            expect(navigate).not.toHaveBeenCalled();
        });

        test("plays a Short's address as a normal video, once for each address", async () => {
            window.history.pushState({}, '', '/shorts/shortVideo1');
            const navigate = jest.fn();
            const controller = new YouTubeSideController(navigate);
            await controller.start();
            await flushLayout();

            // Shorts are shown until the switch is turned off
            expect(navigate).not.toHaveBeenCalled();

            await storeOptions({ shorts: false });
            await flushLayout();
            expect(navigate).toHaveBeenCalledTimes(1);
            expect(navigate).toHaveBeenLastCalledWith('/watch?v=shortVideo1');

            // more passes while the browser replaces the page
            document.dispatchEvent(new Event('yt-navigate-finish'));
            window.dispatchEvent(new Event('resize'));
            await flushLayout();
            expect(navigate).toHaveBeenCalledTimes(1);

            // YouTube moves inside the page: another Short, a channel's Shorts tab, the feed
            await visit('/shorts/shortVideo2');
            expect(navigate).toHaveBeenLastCalledWith('/watch?v=shortVideo2');
            await visit('/@NASA/shorts');
            expect(navigate).toHaveBeenLastCalledWith('/@NASA');
            await visit('/shorts/');
            expect(navigate).toHaveBeenLastCalledWith('/');
            expect(navigate).toHaveBeenCalledTimes(4);

            // an ordinary page between two visits to the same Short
            await visit('/@NASA/videos');
            expect(navigate).toHaveBeenCalledTimes(4);
            await visit('/shorts/shortVideo2');
            expect(navigate).toHaveBeenCalledTimes(5);

            // shown again: the address is left alone
            await storeOptions({ shorts: true });
            await flushLayout();
            await visit('/shorts/shortVideo3');
            expect(navigate).toHaveBeenCalledTimes(5);

            await storeOptions({ shorts: false });
            await flushLayout();
            expect(navigate).toHaveBeenLastCalledWith('/watch?v=shortVideo3');

            controller.stop();
            await visit('/shorts/shortVideo4');
            expect(navigate).toHaveBeenCalledTimes(6);
        });

        test('does not wait for a frame, which a tab that is not shown never draws', async () => {
            // a tab in the background: frames are asked for and never drawn
            window.requestAnimationFrame = () => 1;
            window.history.pushState({}, '', '/shorts/shortVideo1');
            await storeOptions({ shorts: false });
            const navigate = jest.fn();
            const controller = new YouTubeSideController(navigate);
            await controller.start();

            const root = document.documentElement;
            expect(root.dataset.youtubeSideShorts).toBe('hidden');
            expect(navigate).toHaveBeenCalledTimes(1);
            expect(navigate).toHaveBeenLastCalledWith('/watch?v=shortVideo1');

            // YouTube moves inside the page: the early event, and the one every navigation ends with
            window.history.pushState({}, '', '/@NASA/shorts');
            document.dispatchEvent(new Event('yt-page-type-changed'));
            expect(navigate).toHaveBeenLastCalledWith('/@NASA');
            window.history.pushState({}, '', '/shorts/shortVideo2');
            document.dispatchEvent(new Event('yt-navigate-finish'));
            expect(navigate).toHaveBeenLastCalledWith('/watch?v=shortVideo2');
            expect(navigate).toHaveBeenCalledTimes(3);

            // the switch, turned in another tab
            await storeOptions({ shorts: true });
            await flushLayout();
            expect(root.dataset.youtubeSideShorts).toBeUndefined();
            window.history.pushState({}, '', '/shorts/shortVideo3');
            await storeOptions({ shorts: false });
            await flushLayout();
            expect(root.dataset.youtubeSideShorts).toBe('hidden');
            expect(navigate).toHaveBeenLastCalledWith('/watch?v=shortVideo3');
            expect(navigate).toHaveBeenCalledTimes(4);

            controller.stop();
            expect(root.dataset.youtubeSideShorts).toBeUndefined();
        });

        test('offers the Not interested button only while its switch is on', async () => {
            document.body.insertAdjacentHTML('beforeend', HOME_PAGE);
            const card = addCard(getHomeFeed(), 'homeVideo01');
            const getButton = () => document.getElementById('youtube-side-not-interested');

            const controller = new YouTubeSideController();
            await controller.start();
            await flushLayout();
            movePointer(card.thumbnail, 300, 150);
            expect(getButton()).toBeNull();

            await storeOptions({ notInterestedButton: true });
            await flushLayout();
            movePointer(card.thumbnail, 300, 150);
            expect(getButton()?.hidden).toBe(false);
            expect(controller.getState().active).toBe(false);
            expect(document.getElementById('youtube-side-styles')?.textContent).toContain(
                'html[data-youtube-side-quiet-menu="true"] ytd-popup-container tp-yt-iron-dropdown { opacity: 0 !important;',
            );

            await storeOptions({ notInterestedButton: false });
            await flushLayout();
            expect(getButton()).toBeNull();

            await storeOptions({ notInterestedButton: true });
            await flushLayout();
            movePointer(card.thumbnail, 300, 150);
            expect(getButton()?.hidden).toBe(false);

            controller.stop();
            expect(getButton()).toBeNull();
            movePointer(card.thumbnail, 301, 150);
            expect(getButton()).toBeNull();
        });
    });
});
