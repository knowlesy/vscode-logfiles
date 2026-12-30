// What is hidden, from the two sets of tick boxes and the screen sharing button, and how to say it.

export interface Ticks { secrets: boolean; emails: boolean; ipAddresses: boolean; patterns: boolean }
export interface HideSettings { alwaysHide: Ticks; hideWhenSharing: Ticks; hidePatterns: readonly unknown[] }

const NAMES: Record<keyof Ticks, string> = { secrets: 'secrets', emails: 'emails', ipAddresses: 'IP addresses', patterns: 'your patterns' };
const KEYS = Object.keys(NAMES) as (keyof Ticks)[];
const SHARE = '"When you share your screen"';

const ticked = (is: (kind: keyof Ticks) => boolean): Ticks => Object.fromEntries(KEYS.map(k => [k, is(k)])) as unknown as Ticks;
export const any = (ticks: Ticks): boolean => KEYS.some(k => ticks[k]);

/** The ticked boxes, without the patterns box when there are no patterns to hide. */
function usable(ticks: Ticks, { hidePatterns }: HideSettings): Ticks {
  return { ...ticks, patterns: ticks.patterns && hidePatterns.length > 0 };
}

export interface Hiding {
  /** What is hidden now. */
  now: Ticks;
  /** The button is on and has ticks of its own. */
  sharing: boolean;
  always: Ticks;
  share: Ticks;
}

export function hiding(settings: HideSettings, buttonOn: boolean): Hiding {
  const always = usable(settings.alwaysHide, settings), share = usable(settings.hideWhenSharing, settings);
  const sharing = buttonOn && any(share);
  return { now: ticked(k => always[k] || (sharing && share[k])), sharing, always, share };
}

/** "secrets, emails and IP addresses". */
export function list(ticks: Ticks): string {
  const names = KEYS.filter(k => ticks[k]).map(k => NAMES[k]);
  return names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The button's text and tooltip. `tooBig` is a file VS Code keeps from extensions while something should be hidden. */
export function buttonWords({ now, sharing, always, share }: Hiding, tooBig: boolean): { text: string; tooltip: string } {
  if (tooBig) {
    return {
      text: `${capital(list(now))} NOT hidden in a file on screen`,
      tooltip: 'VS Code does not let extensions see one of the files on screen, usually because it is over 50 MB. Nothing in it is hidden.',
    };
  }
  const text = any(now) ? `${capital(list(now))} hidden` : 'Secrets shown';
  const shown = any(now) ? `Hidden now: ${list(now)}. Click a hidden value to show it. ` : '';
  if (sharing) {
    return { text, tooltip: `${shown}Click here to stop hiding for screen sharing.${any(always) ? ` Still hidden after that: ${list(always)}.` : ''}` };
  }
  const extra = ticked(k => share[k] && !always[k]);
  const next = !any(share) ? `Nothing is ticked under ${SHARE} that could be hidden.`
    : !any(extra) ? `Everything ticked under ${SHARE} is always hidden already.`
      : `Click here to ${any(always) ? 'also ' : ''}hide ${list(extra)}, for example while you share your screen.`;
  return { text, tooltip: shown + next };
}

/**
 * Whether the button is in the status bar. The other items there have no say in it. The warning about a file that isn't
 * covered always shows. `offered` is false where the button stays away while nothing is hidden.
 */
export function buttonShows(wanted: boolean, { tooBig, hiding, offered }: { tooBig: boolean; hiding: boolean; offered: boolean }): boolean {
  return tooBig || (wanted && (hiding || offered));
}

/** What to say when the button is pressed and it has nothing to hide. */
export function nothingToShare(settings: HideSettings): string {
  const empty = settings.hideWhenSharing.patterns && !settings.hidePatterns.length ? ' Your list of patterns is empty.' : '';
  const kept = any(usable(settings.alwaysHide, settings)) ? ' What is always hidden stays hidden.' : '';
  return `there is nothing to hide for screen sharing. Tick something under ${SHARE} in Settings.${empty}${kept}`;
}
