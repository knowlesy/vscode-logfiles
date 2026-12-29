// Turning the status bar off turns the Activity Bar icon on, once. If the user turns the icon off again, it stays off.

/** What one settings file says. */
export interface Choices { statusBar: unknown; activityBar: unknown }

/**
 * Whether to turn the icon on. `handled` is the status bar setting that was dealt with last. `iconChanged` is true when
 * the user set the icon in the same change. It is undefined when VS Code has just started and nobody can tell.
 */
export function shouldTick({ statusBar, activityBar }: Choices, handled: unknown, iconChanged: boolean | undefined): boolean {
  if (statusBar !== 'off' || handled === 'off' || activityBar === true) { return false; }
  // A clear no wins, unless it is an old one.
  return activityBar === undefined || iconChanged === false;
}
