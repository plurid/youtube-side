import { log } from '~common/utilities';
import type { SuspendReason } from '~data/context';
import { isSideRequest, type SideResponse, type SideStatus } from '~data/messages';
import type { LayoutAnchor, Options, OptionsUpdate } from '~data/options';
import {
    DEFAULT_OPTIONS,
    loadOptions,
    normalizeOptions,
    subscribeOptions,
    updateOptions,
} from '~data/options';
import { shortsDestination } from './feed';
import { NotInterestedButton } from './notInterested';
import {
    APP_MODE_ATTRIBUTES,
    darkviewFilterIntensity,
    detectWatchLayout,
    getApp,
    getDarkviewOverlay,
    getEngagementPanels,
    getMainVideo,
    getMoviePlayer,
    getWatchFlexy,
    getWatchVideoId,
    isAdShowing,
    isPageDataCurrent,
    measureYouTubePanel,
    PAGE_MODE_ATTRIBUTES,
    type WatchLayout,
} from './page';
import {
    derivePlayerContext,
    type LayoutDecision,
    resolveActivation,
    resolveLayout,
    resolveOptions,
    resolveSide,
} from './player';
import { BookmarkMarkers } from './study/markers';
import { isMarkShortcut, StudyPanel } from './study/studyPanel';
import { isReadingYouTubePanel, isTranscriptButton } from './study/transcript';
import {
    ACTIVE_ATTRIBUTE,
    BACKGROUND_ATTRIBUTE,
    BELOW_ID,
    BLUR_PROPERTY,
    CHAT_ID,
    CHAT_TOP_PROPERTY,
    HEIGHT_PROPERTY,
    HIDDEN_SECTIONS_ATTRIBUTE,
    INVERTED_ATTRIBUTE,
    LAYOUT_ATTRIBUTE,
    MASTHEAD_HEIGHT,
    OFFSET_X_PROPERTY,
    OFFSET_Y_PROPERTY,
    OPACITY_PROPERTY,
    POSITION_ATTRIBUTE,
    RELATED_HIDDEN_ATTRIBUTE,
    RELATED_ID,
    SHORTS_ATTRIBUTE,
    STYLE_ID,
    STYLES,
    SUSPENDED_ATTRIBUTE,
    WIDTH_PROPERTY,
} from './styles';
import { showToast } from './toast';

const OBSERVER_LIFETIME = 10_000;
const RESIZE_COMMIT_DELAY = 200;
const MAX_MANUAL_OVERRIDES = 100;

// automatic inversion samples the video region behind the panel
const SAMPLE_INTERVAL = 700;
const SAMPLE_SIZE = 32;
const SAMPLE_MIN_OVERLAP = 48;
const SAMPLE_AGREEMENT = 2;
const AUTO_INVERT_ABOVE = 0.6;
const AUTO_REVERT_BELOW = 0.45;

const isEditableTarget = (target: EventTarget | null) =>
    target instanceof Element &&
    (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !==
        null ||
        (target instanceof HTMLElement && target.isContentEditable));

const getElement = (id: string) => document.getElementById(id) as HTMLElement | null;

/** Replaces the page's address without a new entry in the history; tests pass their own. */
type Navigate = (address: string) => void;

const replaceAddress: Navigate = (address) => {
    window.location.replace(address);
};

export class YouTubeSideController {
    private readonly navigate: Navigate;
    private active = false;
    private options: Options = { ...DEFAULT_OPTIONS };
    private started = false;
    private frame: number | undefined;

    private observer: MutationObserver | undefined;
    private observerTimer: number | undefined;

    private flexy: HTMLElement | null = null;
    private flexyObserver: MutationObserver | undefined;
    private app: HTMLElement | null = null;
    private appObserver: MutationObserver | undefined;
    private player: HTMLElement | null = null;
    private playerResizeObserver: ResizeObserver | undefined;
    private panels: HTMLElement | null = null;
    private panelsObserver: MutationObserver | undefined;
    private layout: WatchLayout = 'unknown';
    private dodged = false;
    private video: HTMLVideoElement | null = null;

    private resizeObserver: ResizeObserver | undefined;
    private resizeTarget: HTMLElement | undefined;
    private resizeTimer: number | undefined;

    private autoInverted = false;
    private sampleVotes = 0;
    private samplerTimer: number | undefined;
    private samplerBroken = false;
    private samplerContext: CanvasRenderingContext2D | null | undefined;

    private unsubscribeOptions: (() => void) | undefined;
    private studyPanel: StudyPanel | null = null;
    private markers: BookmarkMarkers | null = null;
    private notInterested: NotInterestedButton | null = null;
    /** the Shorts address that was last replaced, so one address is replaced once */
    private leftShortsAt: string | null = null;
    private videoId: string | null = null;
    private readonly manualOverrides = new Map<string, boolean>();
    /** the panel was opened by an activation rule, not by the user */
    private autoOpened = false;
    private effectiveVisible = false;
    private suspendReason: SuspendReason | null = null;
    private anchor: LayoutAnchor = 'viewport';

    public constructor(navigate: Navigate = replaceAddress) {
        this.navigate = navigate;
    }

    public async start(): Promise<void> {
        if (this.started) {
            return;
        }

        this.started = true;
        this.installStyles();

        document.addEventListener('keydown', this.handleKeyDown);
        document.addEventListener('click', this.handleDocumentClick);
        document.addEventListener('yt-navigate-finish', this.handleNavigation);
        document.addEventListener('yt-page-data-updated', this.handleNavigation);
        // fires as soon as the address changes, about a second before the page has loaded
        document.addEventListener('yt-page-type-changed', this.handleAddressChange);
        document.addEventListener('fullscreenchange', this.handleModeChange);
        window.addEventListener('resize', this.scheduleApply);
        window.addEventListener('scroll', this.handleScroll, { passive: true });

        chrome.runtime.onMessage.addListener(this.handleMessage);
        this.unsubscribeOptions = subscribeOptions(this.handleOptionsChange);

        try {
            this.options = await loadOptions();
        } catch (error) {
            log('Could not load options.', error);
        }

        if (!this.started) {
            return;
        }

        this.studyPanel = new StudyPanel({ follow: this.options.studyFollow });
        this.markers = new BookmarkMarkers();
        this.notInterested = new NotInterestedButton();
        this.watchPage();
        this.syncVideo();
        this.evaluateAutoActivation();

        this.applyShorts();
        this.scheduleApply();
        this.watchForTargets();
    }

    public stop(): void {
        if (!this.started) {
            return;
        }

        this.started = false;
        document.removeEventListener('keydown', this.handleKeyDown);
        document.removeEventListener('click', this.handleDocumentClick);
        document.removeEventListener('yt-navigate-finish', this.handleNavigation);
        document.removeEventListener('yt-page-data-updated', this.handleNavigation);
        document.removeEventListener('yt-page-type-changed', this.handleAddressChange);
        document.removeEventListener('fullscreenchange', this.handleModeChange);
        window.removeEventListener('resize', this.scheduleApply);
        window.removeEventListener('scroll', this.handleScroll);

        chrome.runtime.onMessage.removeListener(this.handleMessage);
        this.unsubscribeOptions?.();
        this.unsubscribeOptions = undefined;
        this.stopObserver();
        this.stopPageWatch();

        if (typeof this.frame === 'number') {
            window.cancelAnimationFrame(this.frame);
            this.frame = undefined;
        }

        this.studyPanel?.destroy();
        this.studyPanel = null;
        this.markers?.destroy();
        this.markers = null;
        this.notInterested?.destroy();
        this.notInterested = null;

        this.active = false;
        this.applyLayout();
    }

    public getState(): SideStatus {
        return {
            active: this.active,
            available: getElement(BELOW_ID) !== null,
            effectiveVisible: this.active && this.effectiveVisible,
            suspendReason: this.active ? this.suspendReason : null,
            context: derivePlayerContext(),
            layout: this.layout,
            dodged: this.active && this.dodged,
        };
    }

    public setActive(active: boolean, isManual = false): SideStatus {
        this.active = active;
        if (isManual) {
            this.autoOpened = false;
            this.rememberManualOverride(active);
        }

        this.scheduleApply();
        this.watchForTargets();

        return this.getState();
    }

    private rememberManualOverride(active: boolean): void {
        const videoId = getWatchVideoId();
        if (!videoId) {
            return;
        }

        // re-inserting keeps the map ordered by recency, so eviction drops the stalest video
        this.manualOverrides.delete(videoId);
        this.manualOverrides.set(videoId, active);
        while (this.manualOverrides.size > MAX_MANUAL_OVERRIDES) {
            const oldest = this.manualOverrides.keys().next().value;
            if (oldest === undefined) {
                break;
            }
            this.manualOverrides.delete(oldest);
        }
    }

    private installStyles(): void {
        if (document.getElementById(STYLE_ID)) {
            return;
        }

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = STYLES;
        (document.head || document.documentElement).append(style);
    }

    private scheduleApply = (): void => {
        if (typeof this.frame === 'number') {
            return;
        }

        this.frame = window.requestAnimationFrame(() => {
            this.frame = undefined;
            this.applyLayout();
        });
    };

    private applyLayout(): void {
        if (this.started) {
            // binds the player, video, and page observers once YouTube renders them
            this.watchPage();
        }

        // these two hold on every page, whether or not the panel is on
        this.applyShorts();
        this.notInterested?.setEnabled(this.options.notInterestedButton);

        const below = getElement(BELOW_ID);
        const chat = getElement(CHAT_ID);
        const related = getElement(RELATED_ID);

        const context = derivePlayerContext();
        const effectiveOptions = resolveOptions(this.options, context);
        this.anchor = effectiveOptions.layoutAnchor;
        this.layout = detectWatchLayout();

        // while this extension reads YouTube's transcript panel it is open only briefly
        const side = resolveSide({
            left: effectiveOptions.left,
            width: Math.min(effectiveOptions.width, window.innerWidth),
            viewportWidth: window.innerWidth,
            youtubePanel: this.active && !isReadingYouTubePanel() ? measureYouTubePanel() : null,
        });
        this.dodged = side.dodged;

        const decision: LayoutDecision = resolveLayout({
            anchor: effectiveOptions.layoutAnchor,
            side: side.left ? 'left' : 'right',
            width: effectiveOptions.width,
            height: effectiveOptions.height,
            explicitSize: effectiveOptions.customSize,
            mode: context.mode,
            playerRect: context.playerRect,
            viewport: {
                width: window.innerWidth,
                height: window.innerHeight,
            },
        });

        this.effectiveVisible = decision.visible;
        this.suspendReason = decision.suspendReason;
        const shown = this.active && this.effectiveVisible;

        const chatTop =
            shown && chat
                ? Math.max(0, chat.getBoundingClientRect().top + window.scrollY - MASTHEAD_HEIGHT)
                : 0;

        if (below) {
            if (this.active) {
                below.setAttribute(ACTIVE_ATTRIBUTE, 'true');
                below.setAttribute(POSITION_ATTRIBUTE, side.left ? 'left' : 'right');
                below.setAttribute(LAYOUT_ATTRIBUTE, this.layout);
                below.setAttribute(BACKGROUND_ATTRIBUTE, effectiveOptions.background);
                below.setAttribute(INVERTED_ATTRIBUTE, String(this.inverted(effectiveOptions)));

                if (decision.visible) {
                    below.removeAttribute(SUSPENDED_ATTRIBUTE);
                } else {
                    below.setAttribute(SUSPENDED_ATTRIBUTE, 'true');
                }

                below.style.setProperty(WIDTH_PROPERTY, `${decision.width}px`);
                below.style.setProperty(HEIGHT_PROPERTY, `${decision.height}px`);
                below.style.setProperty(BLUR_PROPERTY, `${effectiveOptions.blur}px`);
                below.style.setProperty(OPACITY_PROPERTY, `${effectiveOptions.opacity}%`);

                const hiddenSections = [
                    effectiveOptions.showDescription ? '' : 'description',
                    effectiveOptions.showComments ? '' : 'comments',
                ].filter(Boolean);
                if (hiddenSections.length > 0) {
                    below.setAttribute(HIDDEN_SECTIONS_ATTRIBUTE, hiddenSections.join(' '));
                } else {
                    below.removeAttribute(HIDDEN_SECTIONS_ATTRIBUTE);
                }

                this.correctPanelOffset(below, decision, side.left);

                // mounting is idempotent; it only builds the study UI when it is missing
                if (effectiveOptions.studyEnabled) {
                    this.studyPanel?.setLayout(this.layout);
                    this.studyPanel?.mount(below, context.videoId);
                } else {
                    this.studyPanel?.unmount();
                }
            } else {
                below.removeAttribute(ACTIVE_ATTRIBUTE);
                below.removeAttribute(POSITION_ATTRIBUTE);
                below.removeAttribute(LAYOUT_ATTRIBUTE);
                below.removeAttribute(BACKGROUND_ATTRIBUTE);
                below.removeAttribute(INVERTED_ATTRIBUTE);
                below.removeAttribute(SUSPENDED_ATTRIBUTE);
                below.removeAttribute(HIDDEN_SECTIONS_ATTRIBUTE);
                below.style.removeProperty(WIDTH_PROPERTY);
                below.style.removeProperty(HEIGHT_PROPERTY);
                below.style.removeProperty(BLUR_PROPERTY);
                below.style.removeProperty(OPACITY_PROPERTY);
                below.style.removeProperty(OFFSET_X_PROPERTY);
                below.style.removeProperty(OFFSET_Y_PROPERTY);
                below.style.removeProperty('width');
                below.style.removeProperty('height');

                this.studyPanel?.unmount();
            }
        } else {
            this.studyPanel?.unmount();
        }

        this.watchResize(shown ? below : null);
        this.updateSampler(effectiveOptions);

        this.markers?.setEnabled(effectiveOptions.studyEnabled && effectiveOptions.bookmarkMarkers);
        this.markers?.render();

        if (chat) {
            if (shown) {
                chat.setAttribute(ACTIVE_ATTRIBUTE, 'true');
                chat.style.setProperty(CHAT_TOP_PROPERTY, `-${chatTop}px`);
            } else {
                chat.removeAttribute(ACTIVE_ATTRIBUTE);
                chat.style.removeProperty(CHAT_TOP_PROPERTY);
            }

            if (shown && !effectiveOptions.showChat) {
                chat.setAttribute(RELATED_HIDDEN_ATTRIBUTE, 'true');
            } else {
                chat.removeAttribute(RELATED_HIDDEN_ATTRIBUTE);
            }
        }

        if (related) {
            if (effectiveOptions.recommendations) {
                related.removeAttribute(RELATED_HIDDEN_ATTRIBUTE);
            } else {
                related.setAttribute(RELATED_HIDDEN_ATTRIBUTE, 'true');
            }
        }

        if (!this.needsTargets()) {
            this.stopObserver();
        }
    }

    /**
     * One attribute on the page root hides every place a Short is offered. A Shorts address is
     * replaced as well: by the same video on the watch page, or by the page it belongs to.
     *
     * Besides every layout pass, this runs at once when the script starts and when the switch
     * or the address changes: a layout pass waits for a frame, and a tab that is not shown
     * draws none, so a Short opened in the background would keep its page until it is looked at.
     */
    private applyShorts(): void {
        const root = document.documentElement;
        if (!this.started || this.options.shorts) {
            root.removeAttribute(SHORTS_ATTRIBUTE);
            this.leftShortsAt = null;
            return;
        }

        root.setAttribute(SHORTS_ATTRIBUTE, 'hidden');

        const { pathname } = window.location;
        const destination = shortsDestination(pathname);
        if (!destination) {
            this.leftShortsAt = null;
        } else if (pathname !== this.leftShortsAt) {
            this.leftShortsAt = pathname;
            this.navigate(destination);
        }
    }

    private correctPanelOffset(below: HTMLElement, decision: LayoutDecision, left: boolean): void {
        below.style.setProperty(OFFSET_X_PROPERTY, '0px');
        below.style.setProperty(OFFSET_Y_PROPERTY, '0px');

        const rect = below.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
            return;
        }

        const offsetX = left
            ? decision.sideOffset - rect.left
            : rect.right - (window.innerWidth - decision.sideOffset);
        const offsetY = decision.top - rect.top;

        below.style.setProperty(OFFSET_X_PROPERTY, `${offsetX}px`);
        below.style.setProperty(OFFSET_Y_PROPERTY, `${offsetY}px`);
    }

    private needsTargets(): boolean {
        const needsBelow = this.active && !getElement(BELOW_ID);
        const needsRelated = !this.options.recommendations && !getElement(RELATED_ID);

        return Boolean(needsBelow || needsRelated);
    }

    private watchForTargets(): void {
        this.stopObserver();

        if (!this.needsTargets()) {
            return;
        }

        const root = getApp() || document.documentElement;
        this.observer = new MutationObserver(this.scheduleApply);
        this.observer.observe(root, {
            childList: true,
            subtree: true,
        });

        this.observerTimer = window.setTimeout(() => {
            this.stopObserver();
        }, OBSERVER_LIFETIME);
    }

    private stopObserver(): void {
        this.observer?.disconnect();
        this.observer = undefined;

        if (typeof this.observerTimer === 'number') {
            window.clearTimeout(this.observerTimer);
            this.observerTimer = undefined;
        }
    }

    /**
     * Attribute-scoped observers on the watch page and app shell, a size
     * observer on the movie player, and listeners on the main video. Each is
     * re-bound only when YouTube replaces the element it watches.
     */
    private watchPage(): void {
        const flexy = getWatchFlexy();
        if (flexy !== this.flexy) {
            this.flexyObserver?.disconnect();
            this.flexyObserver = undefined;
            this.flexy = flexy;
            if (flexy) {
                this.flexyObserver = new MutationObserver(this.handleFlexyMutation);
                this.flexyObserver.observe(flexy, {
                    attributes: true,
                    attributeFilter: [...PAGE_MODE_ATTRIBUTES],
                });
            }
        }

        const app = getApp();
        if (app !== this.app) {
            this.appObserver?.disconnect();
            this.appObserver = undefined;
            this.app = app;
            if (app) {
                this.appObserver = new MutationObserver(this.handleModeChange);
                this.appObserver.observe(app, {
                    attributes: true,
                    attributeFilter: [...APP_MODE_ATTRIBUTES],
                });
            }
        }

        const player = getMoviePlayer();
        if (player !== this.player) {
            this.playerResizeObserver?.disconnect();
            this.playerResizeObserver = undefined;
            this.player = player;
            if (player && typeof ResizeObserver !== 'undefined') {
                this.playerResizeObserver = new ResizeObserver(this.scheduleApply);
                this.playerResizeObserver.observe(player);
            }
        }

        const panels = getEngagementPanels();
        if (panels !== this.panels) {
            this.panelsObserver?.disconnect();
            this.panelsObserver = undefined;
            this.panels = panels;
            if (panels) {
                // opening or closing one of YouTube's side panels may move this panel aside
                this.panelsObserver = new MutationObserver(this.scheduleApply);
                this.panelsObserver.observe(panels, {
                    attributes: true,
                    attributeFilter: ['visibility'],
                    subtree: true,
                });
            }
        }

        this.attachVideo(getMainVideo());
    }

    private stopPageWatch(): void {
        this.flexyObserver?.disconnect();
        this.flexyObserver = undefined;
        this.flexy = null;

        this.appObserver?.disconnect();
        this.appObserver = undefined;
        this.app = null;

        this.playerResizeObserver?.disconnect();
        this.playerResizeObserver = undefined;
        this.player = null;

        this.panelsObserver?.disconnect();
        this.panelsObserver = undefined;
        this.panels = null;

        this.attachVideo(null);
    }

    private attachVideo(video: HTMLVideoElement | null): void {
        if (video === this.video) {
            return;
        }

        if (this.video) {
            this.video.removeEventListener('timeupdate', this.handleTimeUpdate);
            this.video.removeEventListener('durationchange', this.handleDurationChange);
            this.video.removeEventListener('enterpictureinpicture', this.handleModeChange);
            this.video.removeEventListener('leavepictureinpicture', this.handleModeChange);
        }

        this.video = video;

        if (video) {
            video.addEventListener('timeupdate', this.handleTimeUpdate);
            video.addEventListener('durationchange', this.handleDurationChange);
            video.addEventListener('enterpictureinpicture', this.handleModeChange);
            video.addEventListener('leavepictureinpicture', this.handleModeChange);
        }
    }

    private handleFlexyMutation = (records: MutationRecord[]): void => {
        this.scheduleApply();

        if (records.some((record) => record.attributeName === 'video-id')) {
            this.handlePageData();
        }
    };

    /** YouTube swapped the watch metadata (channel, chapters, transcript) to the current video. */
    private handlePageData(): void {
        this.watchPage();
        this.syncVideo();
        if (isPageDataCurrent(this.videoId)) {
            this.studyPanel?.handlePageDataReady();
            this.evaluateAutoActivation();
        }
        this.scheduleApply();
        this.watchForTargets();
    }

    private syncVideo(): void {
        const videoId = getWatchVideoId();
        if (videoId !== this.videoId) {
            this.videoId = videoId;
            void this.studyPanel?.handleVideoChange(videoId);
            this.markers?.setVideo(videoId);
        }
    }

    private handleTimeUpdate = (): void => {
        if (this.active && this.video && !isAdShowing()) {
            this.studyPanel?.updateTime(this.video.currentTime * 1000);
        }
    };

    private handleDurationChange = (): void => {
        // the duration becomes known after navigation, and again once a pre-roll ad ends
        this.evaluateAutoActivation();
        this.scheduleApply();
    };

    private handleModeChange = (): void => {
        this.scheduleApply();
    };

    private handleScroll = (): void => {
        // only a player-anchored panel follows the page; the viewport anchor is fixed
        if (this.active && this.anchor === 'player') {
            this.scheduleApply();
        }
    };

    private handleOptionsChange = (options: Options): void => {
        this.options = options;
        this.studyPanel?.setFollowDefault(options.studyFollow);
        this.evaluateAutoActivation();
        this.applyShorts();
        this.scheduleApply();
        this.watchForTargets();
    };

    private inverted(effectiveOptions: Options): boolean {
        return (
            effectiveOptions.invertText === 'on' ||
            (effectiveOptions.invertText === 'auto' && this.autoInverted)
        );
    }

    private sampleContext(): CanvasRenderingContext2D | null {
        if (this.samplerContext === undefined) {
            this.samplerContext = document
                .createElement('canvas')
                .getContext('2d', { willReadFrequently: true });

            if (this.samplerContext) {
                this.samplerContext.canvas.width = SAMPLE_SIZE;
                this.samplerContext.canvas.height = SAMPLE_SIZE;
            }
        }

        return this.samplerContext;
    }

    private updateSampler(effectiveOptions = this.options): void {
        const shouldSample =
            this.active &&
            this.effectiveVisible &&
            effectiveOptions.invertText === 'auto' &&
            !this.samplerBroken;

        if (shouldSample) {
            if (typeof this.samplerTimer !== 'number') {
                this.samplerTimer = window.setInterval(() => {
                    this.samplePanelBrightness();
                }, SAMPLE_INTERVAL);
                this.samplePanelBrightness();
            }
            return;
        }

        if (typeof this.samplerTimer === 'number') {
            window.clearInterval(this.samplerTimer);
            this.samplerTimer = undefined;
        }

        this.autoInverted = false;
        this.sampleVotes = 0;
    }

    private samplePanelBrightness(): void {
        if (document.hidden) {
            return;
        }

        const below = getElement(BELOW_ID);
        const video = getMainVideo();

        if (!below || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
            this.voteAutoInverted(false);
            return;
        }

        const panel = below.getBoundingClientRect();
        const frame = video.getBoundingClientRect();
        const left = Math.max(panel.left, frame.left);
        const right = Math.min(panel.right, frame.right);
        const top = Math.max(panel.top, frame.top);
        const bottom = Math.min(panel.bottom, frame.bottom);

        if (
            frame.width === 0 ||
            frame.height === 0 ||
            right - left < SAMPLE_MIN_OVERLAP ||
            bottom - top < SAMPLE_MIN_OVERLAP
        ) {
            this.voteAutoInverted(false);
            return;
        }

        const context = this.sampleContext();
        if (!context) {
            this.samplerBroken = true;
            this.updateSampler();
            this.scheduleApply();
            return;
        }

        const scaleX = video.videoWidth / frame.width;
        const scaleY = video.videoHeight / frame.height;

        let luminance = 0;
        try {
            context.drawImage(
                video,
                (left - frame.left) * scaleX,
                (top - frame.top) * scaleY,
                (right - left) * scaleX,
                (bottom - top) * scaleY,
                0,
                0,
                SAMPLE_SIZE,
                SAMPLE_SIZE,
            );

            // Darkview's overlay draws only the pixels it inverts, so laying it
            // over the sample gives exactly what the viewer sees behind the panel
            const overlay = getDarkviewOverlay();
            if (overlay) {
                const area = overlay.getBoundingClientRect();
                const x0 = Math.max(left, area.left);
                const x1 = Math.min(right, area.right);
                const y0 = Math.max(top, area.top);
                const y1 = Math.min(bottom, area.bottom);
                if (x1 > x0 && y1 > y0 && area.width > 0 && area.height > 0) {
                    const toOverlayX = overlay.width / area.width;
                    const toOverlayY = overlay.height / area.height;
                    context.drawImage(
                        overlay,
                        (x0 - area.left) * toOverlayX,
                        (y0 - area.top) * toOverlayY,
                        (x1 - x0) * toOverlayX,
                        (y1 - y0) * toOverlayY,
                        ((x0 - left) / (right - left)) * SAMPLE_SIZE,
                        ((y0 - top) / (bottom - top)) * SAMPLE_SIZE,
                        ((x1 - x0) / (right - left)) * SAMPLE_SIZE,
                        ((y1 - y0) / (bottom - top)) * SAMPLE_SIZE,
                    );
                }
            }

            const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
            let total = 0;
            for (let index = 0; index < pixels.length; index += 4) {
                total +=
                    0.2126 * (pixels[index] ?? 0) +
                    0.7152 * (pixels[index + 1] ?? 0) +
                    0.0722 * (pixels[index + 2] ?? 0);
            }
            luminance = total / (pixels.length / 4) / 255;

            // Darkview's whole-video filter inverts the picture and dims it to its intensity
            const filterIntensity = darkviewFilterIntensity(video);
            if (filterIntensity !== null) {
                luminance = (1 - luminance) * filterIntensity;
            }
        } catch (error) {
            this.samplerBroken = true;
            log('Could not sample the video for automatic inversion.', error);
            this.updateSampler();
            this.scheduleApply();
            return;
        }

        this.voteAutoInverted(
            this.autoInverted ? luminance >= AUTO_REVERT_BELOW : luminance > AUTO_INVERT_ABOVE,
        );
    }

    private voteAutoInverted(next: boolean): void {
        if (next === this.autoInverted) {
            this.sampleVotes = 0;
            return;
        }

        this.sampleVotes += 1;
        if (this.sampleVotes < SAMPLE_AGREEMENT) {
            return;
        }

        this.sampleVotes = 0;
        this.autoInverted = next;
        this.scheduleApply();
    }

    private watchResize(below: HTMLElement | null): void {
        if (!below) {
            this.stopResizeWatch();
            return;
        }

        if (typeof ResizeObserver === 'undefined' || this.resizeTarget === below) {
            return;
        }

        this.stopResizeWatch();
        this.resizeTarget = below;
        this.resizeObserver = new ResizeObserver(() => {
            this.schedulePanelCommit();
        });
        this.resizeObserver.observe(below);
    }

    private stopResizeWatch(): void {
        this.resizeObserver?.disconnect();
        this.resizeObserver = undefined;
        this.resizeTarget = undefined;

        if (typeof this.resizeTimer === 'number') {
            window.clearTimeout(this.resizeTimer);
            this.resizeTimer = undefined;
        }
    }

    private schedulePanelCommit(): void {
        const below = this.resizeTarget;

        // only the native resize handle writes inline sizes; derived sizes live in CSS variables
        if (!below || (!below.style.width && !below.style.height)) {
            return;
        }

        if (typeof this.resizeTimer === 'number') {
            window.clearTimeout(this.resizeTimer);
        }

        this.resizeTimer = window.setTimeout(() => {
            this.resizeTimer = undefined;
            this.commitPanelSize();
        }, RESIZE_COMMIT_DELAY);
    }

    private commitPanelSize(): void {
        const below = this.resizeTarget;
        if (!below) {
            return;
        }

        const width = Math.round(below.offsetWidth);
        const height = Math.round(below.offsetHeight);

        below.style.setProperty(WIDTH_PROPERTY, `${width}px`);
        below.style.setProperty(HEIGHT_PROPERTY, `${height}px`);
        below.style.removeProperty('width');
        below.style.removeProperty('height');

        if (
            width !== this.options.width ||
            height !== this.options.height ||
            !this.options.customSize
        ) {
            this.patchOptions({ width, height, customSize: true });
        }
    }

    private patchOptions(update: OptionsUpdate): void {
        this.options = normalizeOptions({
            ...this.options,
            ...update,
        });
        this.scheduleApply();
        this.watchForTargets();

        void updateOptions(update)
            .then((options) => {
                this.options = options;
                this.scheduleApply();
            })
            .catch((error) => {
                log('Could not update options.', error);
            });
    }

    private evaluateAutoActivation(): void {
        const context = derivePlayerContext();
        // channel metadata still describes the previous video until YouTube swaps it in;
        // deciding earlier could open or close the panel for the wrong channel
        if (!context.videoId || !isPageDataCurrent(context.videoId)) {
            return;
        }

        const channelRule = context.channelKey
            ? (this.options.channelRules[context.channelKey] ?? null)
            : null;

        const decision = resolveActivation({
            manualOverride: this.manualOverrides.get(context.videoId) ?? null,
            channelRule,
            autoActivate: this.options.autoActivate,
            context,
        });

        if (decision === 'activate' && !this.active) {
            this.active = true;
            this.autoOpened = true;
            if (this.options.studyEnabled && this.options.studyAutoOpen !== 'off') {
                this.studyPanel?.setView(this.options.studyAutoOpen);
            }
            this.scheduleApply();
            this.watchForTargets();
        } else if (
            this.active &&
            (decision === 'deactivate' ||
                // a panel a rule opened closes on a video the rule does not match, once the
                // video's kind is known (never during an ad or before its duration loads)
                (decision === 'stay' && this.autoOpened && context.kind !== 'unknown'))
        ) {
            this.active = false;
            this.autoOpened = false;
            this.scheduleApply();
        }
    }

    private handleMessage = (
        message: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (response: SideResponse) => void,
    ): boolean => {
        if (!isSideRequest(message)) {
            return false;
        }

        if (message.type === 'APPLY_CHANNEL_RULE') {
            const channelKey = message.channelKey.trim().toLowerCase();
            const channelRules = { ...this.options.channelRules };
            // re-inserting refreshes the rule's recency for the capped rule list
            delete channelRules[channelKey];
            if (message.rule !== null) {
                channelRules[channelKey] = message.rule;
            }
            this.patchOptions({ channelRules });
            this.evaluateAutoActivation();
            sendResponse({ ok: true, status: this.getState() });
            return false;
        }

        const status =
            message.type === 'SET_ACTIVE' ? this.setActive(message.active, true) : this.getState();

        sendResponse({ ok: true, status });
        return false;
    };

    /** YouTube changed the address in place; the page for it arrives about a second later. */
    private handleAddressChange = (): void => {
        this.applyShorts();
        this.scheduleApply();
    };

    private handleNavigation = (): void => {
        this.watchPage();
        this.syncVideo();
        if (isPageDataCurrent(this.videoId)) {
            this.studyPanel?.handlePageDataReady();
        }
        this.evaluateAutoActivation();
        this.applyShorts();
        this.scheduleApply();
        this.watchForTargets();
    };

    private handleKeyDown = (event: KeyboardEvent): void => {
        if (
            event.defaultPrevented ||
            event.repeat ||
            event.isComposing ||
            !event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            isEditableTarget(event.target)
        ) {
            return;
        }

        switch (event.code) {
            case 'KeyS':
                event.preventDefault();
                this.setActive(!this.active, true);
                break;
            case 'KeyB':
                if (!this.active) {
                    return;
                }
                event.preventDefault();
                this.patchOptions({
                    background:
                        this.options.background === 'transparent' ? 'opaque' : 'transparent',
                });
                break;
            case 'KeyL':
                if (!this.active) {
                    return;
                }
                event.preventDefault();
                this.patchOptions({ left: !this.options.left });
                break;
            case 'KeyR':
                event.preventDefault();
                this.patchOptions({ recommendations: !this.options.recommendations });
                break;
            case 'KeyT':
                if (!this.active || !this.options.studyEnabled) {
                    return;
                }
                event.preventDefault();
                this.studyPanel?.cycleView();
                break;
            case 'KeyM':
                // bookmarks the moment whether or not the panel is open
                if (!isMarkShortcut(event) || !this.options.studyEnabled || !getWatchVideoId()) {
                    return;
                }
                event.preventDefault();
                void this.studyPanel?.captureBookmark().then(showToast);
                break;
            default:
                break;
        }
    };

    /**
     * While the panel is shown with study mode on, YouTube's own "Show
     * transcript" button also brings its transcript into the Transcript view.
     * It never opens the panel by itself.
     */
    private handleDocumentClick = (event: MouseEvent): void => {
        if (
            this.active &&
            this.effectiveVisible &&
            this.options.studyEnabled &&
            isTranscriptButton(event.target)
        ) {
            this.studyPanel?.showYouTubeTranscript();
        }
    };
}
