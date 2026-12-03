import {
    closeMenu,
    findNotInterested,
    findRecommendationCard,
    getCardMenuButton,
    getOpenMenu,
    measureCardThumbnail,
} from './feed';
import {
    MASTHEAD_HEIGHT,
    NOT_INTERESTED_ID,
    NOT_INTERESTED_SIZE,
    QUIET_MENU_ATTRIBUTE,
} from './styles';
import { showToast } from './toast';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const LABEL = 'Not interested';

// the distance from the corner of the thumbnail
const INSET = 8;

const MENU_POLL = 50;
const MENU_OPEN_LIMIT = 1_500;
const MENU_CLOSE_LIMIT = 600;
// an open menu that still lacks the entry after this many looks does not offer it
const MENU_SETTLED_LOOKS = 3;

export const NOT_OFFERED = 'YouTube offers no "Not interested" for this video';
export const MENU_UNREACHABLE = "Could not open YouTube's menu for this video";

type Choice = 'chosen' | 'not-offered' | 'unreachable' | 'stopped';

const createIcon = (): SVGSVGElement => {
    const icon = document.createElementNS(SVG_NAMESPACE, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');

    const circle = document.createElementNS(SVG_NAMESPACE, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '9.5');

    const cross = document.createElementNS(SVG_NAMESPACE, 'path');
    cross.setAttribute('d', 'M3.8 7.3 20.2 16.7');

    icon.append(circle, cross);
    return icon;
};

/**
 * One button on the thumbnail of the recommended video under the pointer. A click does what
 * "Not interested" in that video's menu does: it opens YouTube's own menu unseen and chooses
 * the entry, so YouTube answers as usual, with its "Undo".
 *
 * The button is a single element owned by the extension. Nothing is added to YouTube's cards
 * and no feed is observed; it follows the pointer, so it costs nothing until the pointer is
 * over a recommendation. YouTube plays its hover preview in an element of its own, laid over
 * the card, so the button sits above the page, and the pointer's position, not only the
 * element under it, keeps it in place.
 */
export class NotInterestedButton {
    private readonly button: HTMLButtonElement;
    private enabled = false;
    private busy = false;

    /** the card the button is on */
    private card: HTMLElement | null = null;
    /** the last element under the pointer, and the card found from it */
    private target: EventTarget | null = null;
    private found: HTMLElement | null = null;

    private timer: number | undefined;
    private resume: (() => void) | undefined;

    public constructor() {
        this.button = document.createElement('button');
        this.button.id = NOT_INTERESTED_ID;
        this.button.type = 'button';
        this.button.title = LABEL;
        this.button.setAttribute('aria-label', LABEL);
        this.button.hidden = true;
        this.button.append(createIcon());
        this.button.addEventListener('click', this.handleClick);
    }

    public setEnabled(enabled: boolean): void {
        if (enabled === this.enabled) {
            return;
        }

        this.enabled = enabled;
        if (enabled) {
            document.addEventListener('pointermove', this.handlePointerMove, { passive: true });
            // scroll events do not bubble; capturing also hears the lists that scroll by themselves
            document.addEventListener('scroll', this.handleScroll, {
                capture: true,
                passive: true,
            });
            document.addEventListener('yt-navigate-start', this.reset);
            window.addEventListener('resize', this.reset);
            return;
        }

        document.removeEventListener('pointermove', this.handlePointerMove);
        document.removeEventListener('scroll', this.handleScroll, { capture: true });
        document.removeEventListener('yt-navigate-start', this.reset);
        window.removeEventListener('resize', this.reset);
        this.reset();
        this.button.remove();

        // a choice under way ends at its next look
        if (typeof this.timer === 'number') {
            window.clearTimeout(this.timer);
            this.timer = undefined;
        }
        this.resume?.();
    }

    public destroy(): void {
        this.setEnabled(false);
    }

    /** Hides the button until the pointer moves again; the page under it is about to change. */
    private reset = (): void => {
        this.card = null;
        this.target = null;
        this.found = null;
        this.button.hidden = true;
    };

    /** Only a scroll that moves the card: the page's, or that of a list the card is in. */
    private handleScroll = (event: Event): void => {
        if (this.card && event.target instanceof Node && event.target.contains(this.card)) {
            this.reset();
        }
    };

    private handlePointerMove = (event: PointerEvent): void => {
        if (this.busy) {
            return;
        }

        if (event.target !== this.target) {
            this.target = event.target;
            this.found = findRecommendationCard(event.target);
        }

        // the button itself and YouTube's hover preview lie over the card, outside its element
        const card = this.found ?? (this.card && this.holds(this.card, event) ? this.card : null);
        if (card) {
            this.place(card);
        } else {
            this.card = null;
            this.button.hidden = true;
        }
    };

    private holds(card: HTMLElement, event: PointerEvent): boolean {
        if (!card.isConnected) {
            return false;
        }

        const rect = card.getBoundingClientRect();
        return (
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom
        );
    }

    private place(card: HTMLElement): void {
        const thumbnail = measureCardThumbnail(card);
        // a thumbnail partly under the masthead keeps the button on the part that shows
        const top = Math.round(Math.max(thumbnail.top, MASTHEAD_HEIGHT) + INSET);
        const left = Math.round(thumbnail.left + INSET);

        if (thumbnail.width <= 0 || top + NOT_INTERESTED_SIZE > thumbnail.bottom) {
            this.card = null;
            this.button.hidden = true;
            return;
        }

        this.card = card;
        this.button.style.top = `${top}px`;
        this.button.style.left = `${left}px`;
        this.button.hidden = false;
        if (!this.button.isConnected) {
            document.body.append(this.button);
        }
    }

    private handleClick = (event: MouseEvent): void => {
        event.preventDefault();
        event.stopPropagation();

        const card = this.card;
        if (card && !this.busy) {
            void this.dismiss(card);
        }
    };

    private async dismiss(card: HTMLElement): Promise<void> {
        const menuButton = getCardMenuButton(card);
        if (!menuButton) {
            return;
        }

        this.busy = true;
        this.reset();
        // YouTube's menu opens and closes unseen while the entry is chosen
        document.documentElement.setAttribute(QUIET_MENU_ATTRIBUTE, 'true');

        try {
            const choice = await this.choose(menuButton);
            if (choice === 'not-offered') {
                showToast(NOT_OFFERED, 'page');
            } else if (choice === 'unreachable') {
                showToast(MENU_UNREACHABLE, 'page');
            }
        } finally {
            document.documentElement.removeAttribute(QUIET_MENU_ATTRIBUTE);
            this.busy = false;
        }
    }

    private async choose(menuButton: HTMLElement): Promise<Choice> {
        // a menu left open belongs to another video; its entry must not be taken for this one's
        if (getOpenMenu() && !(await this.closeOpenMenu())) {
            return this.enabled ? 'unreachable' : 'stopped';
        }

        menuButton.click();

        let looks = 0;
        const entry = await this.poll<HTMLElement | null>(() => {
            const menu = getOpenMenu();
            if (!menu) {
                return undefined;
            }

            looks += 1;
            return findNotInterested(menu) ?? (looks >= MENU_SETTLED_LOOKS ? null : undefined);
        }, MENU_OPEN_LIMIT);

        if (entry) {
            entry.click();
            // YouTube closes its menu after a choice
            await this.poll(() => (getOpenMenu() ? undefined : true), MENU_CLOSE_LIMIT);
        }

        // never leave a menu open that the reader cannot see
        if (getOpenMenu()) {
            await this.closeOpenMenu();
        }

        if (entry) {
            return 'chosen';
        }
        if (!this.enabled) {
            return 'stopped';
        }

        return entry === null ? 'not-offered' : 'unreachable';
    }

    private async closeOpenMenu(): Promise<boolean> {
        closeMenu();
        if (!getOpenMenu()) {
            return true;
        }

        return (
            (await this.poll(() => (getOpenMenu() ? undefined : true), MENU_CLOSE_LIMIT)) === true
        );
    }

    /**
     * Looks every 50 ms until the reading has a value, and never at once: YouTube fills a menu
     * after it asks for it to open, and an earlier look could meet the last video's entries.
     */
    private async poll<Value>(
        read: () => Value | undefined,
        limit: number,
    ): Promise<Value | undefined> {
        for (let waited = MENU_POLL; this.enabled && waited <= limit; waited += MENU_POLL) {
            await this.pause();
            if (!this.enabled) {
                break;
            }

            const value = read();
            if (value !== undefined) {
                return value;
            }
        }

        return undefined;
    }

    private pause(): Promise<void> {
        return new Promise((resolve) => {
            this.resume = resolve;
            this.timer = window.setTimeout(() => {
                this.timer = undefined;
                resolve();
            }, MENU_POLL);
        });
    }
}
