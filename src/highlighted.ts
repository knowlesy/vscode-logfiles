// Only one thing is highlighted at a time: the lines of the level that was clicked, or the line an arrow landed on.
// A landed line of the clicked level is part of the same thing.

import { Level } from './levels';

/** A level, or one log of a combined tab. */
export type Pick = Level | `log:${string}`;
export interface Clicked<D> { document: D; level: Pick }

/** After a click on a level. It takes over from any other, also in another file. A second click on the same one ends it. */
export function afterClick<D>(now: Clicked<D> | undefined, document: D, level: Pick): Clicked<D> | undefined {
  return now?.document === document && now.level === level ? undefined : { document, level };
}

/** After an arrow landed on a line with this level, or with none. */
export function afterArrow<D>(now: Clicked<D> | undefined, document: D, level: Level | undefined): Clicked<D> | undefined {
  return now?.document === document && now.level === level ? now : undefined;
}
