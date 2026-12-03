import { getMoviePlayer } from './page';
import { TOAST_CLASS } from './styles';

const TOAST_DURATION = 1_800;

let current: { element: HTMLElement; timer: number } | null = null;

export type ToastPlace = 'player' | 'page';

/**
 * A short status line, announced politely to screen readers. Over the player
 * it is for actions taken by shortcut while the panel may be closed (a
 * bookmark); it lives inside the player so it also shows in fullscreen. On
 * the page it sits under the masthead, for actions outside the player; the
 * player cannot hold those, because YouTube keeps a hidden one on every page
 * opened after a video.
 */
export const showToast = (text: string, place: ToastPlace = 'player'): void => {
    const host = place === 'page' ? document.body : getMoviePlayer();
    if (!host) {
        return;
    }

    if (current) {
        window.clearTimeout(current.timer);
        current.element.remove();
    }

    const element = document.createElement('div');
    element.className = place === 'page' ? `${TOAST_CLASS} ${TOAST_CLASS}-page` : TOAST_CLASS;
    element.setAttribute('role', 'status');
    element.textContent = text;
    host.append(element);

    current = {
        element,
        timer: window.setTimeout(() => {
            element.remove();
            current = null;
        }, TOAST_DURATION),
    };
};
