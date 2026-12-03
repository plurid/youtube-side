// YouTube's markup for recommended videos and their menu, as recorded on 2026-12-03, and a
// stand-in for the way YouTube opens, fills and closes that menu.

export const NOT_INTERESTED_ICON =
    'M12 1C5.925 1 1 5.925 1 12s4.925 11 11 11 11-4.925 11-11S18.075 1 12 1Zm0 2a9 9 0 018.246 12.605L4.755 6.661A8.99 8.99 0 0112 3ZM3.754 8.393l15.491 8.944A9 9 0 013.754 8.393Z';
export const WATCH_LATER_ICON =
    'M12 1C5.925 1 1 5.925 1 12s4.925 11 11 11 11-4.925 11-11S18.075 1 12 1Zm0 2a9 9 0 110 18 9 9 0 010-18Z';
export const SHARE_ICON = 'M10 3.158V7.51c-5.428.223-8.27 3.75-8.875 11.199Z';

export interface MenuEntry {
    text: string;
    icon?: string;
}

export const ENGLISH_MENU: readonly MenuEntry[] = [
    { text: 'Add to queue', icon: SHARE_ICON },
    { text: 'Save to Watch later', icon: WATCH_LATER_ICON },
    { text: 'Share', icon: SHARE_ICON },
    { text: 'Not interested', icon: NOT_INTERESTED_ICON },
    { text: "Don't recommend channel", icon: WATCH_LATER_ICON },
];

export const SIGNED_OUT_MENU: readonly MenuEntry[] = [
    { text: 'Add to queue', icon: SHARE_ICON },
    { text: 'Share', icon: SHARE_ICON },
];

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
    ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
    }) as DOMRect;

/** Gives an element the place on screen that jsdom, which lays nothing out, cannot. */
export const placeAt = (
    element: Element,
    left: number,
    top: number,
    width: number,
    height: number,
): void => {
    element.getBoundingClientRect = () => rect(left, top, width, height);
};

export interface Card {
    card: HTMLElement;
    thumbnail: HTMLElement;
    title: HTMLElement;
    menuButton: HTMLElement;
}

/** A video card with a 320 by 180 thumbnail at this place and its title row below. */
export const addCard = (parent: Element, video: string, left = 200, top = 100): Card => {
    parent.insertAdjacentHTML(
        'beforeend',
        `<yt-lockup-view-model data-video="${video}">
            <div class="ytLockupViewModelHost ytLockupViewModelVertical">
                <a class="ytLockupViewModelContentImage" href="/watch?v=${video}">
                    <yt-thumbnail-view-model></yt-thumbnail-view-model>
                </a>
                <yt-lockup-metadata-view-model>
                    <h3>${video}</h3>
                    <div class="ytLockupMetadataViewModelMenuButton">
                        <button-view-model>
                            <button aria-label="More actions"></button>
                        </button-view-model>
                    </div>
                </yt-lockup-metadata-view-model>
            </div>
        </yt-lockup-view-model>`,
    );

    const card = parent.lastElementChild as HTMLElement;
    const thumbnail = card.querySelector('yt-thumbnail-view-model') as HTMLElement;
    placeAt(card, left, top, 320, 250);
    placeAt(thumbnail, left, top, 320, 180);

    return {
        card,
        thumbnail,
        title: card.querySelector('h3') as HTMLElement,
        menuButton: card.querySelector('button') as HTMLElement,
    };
};

export const HOME_PAGE = `
    <ytd-app>
        <ytd-page-manager>
            <ytd-browse page-subtype="home">
                <ytd-rich-grid-renderer></ytd-rich-grid-renderer>
            </ytd-browse>
        </ytd-page-manager>
        <ytd-popup-container></ytd-popup-container>
    </ytd-app>
`;

export const getHomeFeed = (): HTMLElement =>
    document.querySelector('ytd-browse[page-subtype="home"] ytd-rich-grid-renderer') as HTMLElement;

const entryMarkup = (entry: MenuEntry, video: string): string => `
    <yt-list-item-view-model role="presentation" data-video="${video}">
        <span role="img"><svg viewBox="0 0 24 24"><path d="${entry.icon ?? ''}"></path></svg></span>
        <button role="menuitem"><span role="text">${entry.text}</span></button>
    </yt-list-item-view-model>`;

export interface FakeMenu {
    dropdown: HTMLElement;
    /** the entries that were chosen, as `video: text` */
    chosen: string[];
    /** how many times the Escape key reached the page */
    escapes: number;
    /** the video whose menu is open, without anyone having chosen from it */
    open: (video: string, entries?: readonly MenuEntry[]) => void;
    isOpen: () => boolean;
    /** stops answering clicks and keys; the document outlives a test */
    remove: () => void;
}

export interface FakeMenuSettings {
    entries?: readonly MenuEntry[];
    /** false: a click on "More actions" does nothing */
    opens?: boolean;
    /** false: the Escape key does not close the menu */
    closesOnEscape?: boolean;
    /** false: the menu stays open after an entry is chosen */
    closesOnChoice?: boolean;
}

/**
 * YouTube's one menu for every card: a click on a card's "More actions" fills it with that
 * card's entries and shows it; a choice or the Escape key hides it again.
 */
export const installFakeMenu = ({
    entries = ENGLISH_MENU,
    opens = true,
    closesOnEscape = true,
    closesOnChoice = true,
}: FakeMenuSettings = {}): FakeMenu => {
    const container = document.querySelector('ytd-popup-container') as HTMLElement;
    container.insertAdjacentHTML(
        'beforeend',
        `<tp-yt-iron-dropdown style="display: none;">
            <yt-sheet-view-model><yt-list-view-model role="menu"></yt-list-view-model></yt-sheet-view-model>
        </tp-yt-iron-dropdown>`,
    );
    const dropdown = container.lastElementChild as HTMLElement;
    const list = dropdown.querySelector('yt-list-view-model') as HTMLElement;

    const fake: FakeMenu = {
        dropdown,
        chosen: [],
        escapes: 0,
        open: (video, videoEntries = entries) => {
            list.innerHTML = videoEntries.map((entry) => entryMarkup(entry, video)).join('');
            dropdown.style.display = '';
        },
        isOpen: () => dropdown.style.display !== 'none',
        remove: () => {
            document.removeEventListener('click', handleClick);
            document.removeEventListener('keydown', handleKeyDown);
        },
    };

    const handleClick = (event: MouseEvent) => {
        const target = event.target as Element;
        const card = target.closest('yt-lockup-view-model');
        if (card && target.closest('.ytLockupMetadataViewModelMenuButton') && opens) {
            fake.open(card.getAttribute('data-video') ?? '');
            return;
        }

        const entry = target.closest('yt-list-item-view-model');
        if (entry && target.closest('button[role="menuitem"]')) {
            fake.chosen.push(`${entry.getAttribute('data-video')}: ${entry.textContent?.trim()}`);
            if (closesOnChoice) {
                dropdown.style.display = 'none';
            }
        }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
            fake.escapes += 1;
            if (closesOnEscape) {
                dropdown.style.display = 'none';
            }
        }
    };

    document.addEventListener('click', handleClick);
    document.addEventListener('keydown', handleKeyDown);

    return fake;
};

/** The pointer over this element, at this place on screen. */
export const movePointer = (target: Element, clientX: number, clientY: number): void => {
    target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX, clientY }));
};
