import {post} from './api.js';
import {watchOf} from './item-adapter.js';

/* When playing a video counts as watching it, and when as finishing it. The
   server only keeps the record (reruns/history.py); these rules are the
   page's. A watch is half a minute or a tenth of the video, whichever comes
   first, counted once each time the video is opened. Finishing is reaching
   the last ten seconds, where the resume position is dropped too. */
export const WATCH_SECONDS = 30;
export const WATCH_FRACTION = 0.1;
export const FINISH_SECONDS = 10;

/** How long the element has actually played, from its own record of played
 *  ranges, so a seek into the middle is not mistaken for watching up to it. */
export function playedSeconds(video) {
  const ranges = video?.played;
  let total = 0;
  for (let index = 0; index < (ranges?.length || 0); index += 1) {
    total += Math.max(0, ranges.end(index) - ranges.start(index));
  }
  return total;
}

/**
 * The events a report has earned, each only once per opening, which `state`
 * (kept on the source, so it starts afresh each time a video is opened)
 * remembers. A video in parts is finished at the end of its last part.
 */
export function watchEvents(state, {played, positionSeconds, durationSeconds, ended = false, lastPart = true}) {
  const events = [];
  const duration = Number(durationSeconds) || 0;
  const threshold = duration > 0 ? Math.min(WATCH_SECONDS, duration * WATCH_FRACTION) : WATCH_SECONDS;
  if (!state.watched && played >= threshold) {
    state.watched = true;
    events.push('watched');
  }
  const atEnd = ended || (duration > 0 && duration - positionSeconds <= FINISH_SECONDS);
  if (!state.completed && lastPart && atEnd) {
    state.completed = true;
    events.push('completed');
  }
  return events;
}

/** Tells the server and then the page, which updates the card it shows. A
 *  failure is quiet: history is never worth interrupting playback for. One
 *  at a time, since a short video can earn both events in one report, and the
 *  answer that arrives last must be the entry as it finally stands. */
let pending = Promise.resolve();
export function recordWatch(id, event) {
  pending = pending.then(() => send(id, event));
  return pending;
}

async function send(id, event) {
  try {
    const {watch} = await post('/api/watch', {id, event});
    globalThis.window?.dispatchEvent(new CustomEvent('archive-watch-change',
      {detail: {id, watch: watchOf(watch)}}));
  } catch { /* Lost, which costs the history one watch at most. */ }
}

/** Removes one video's entry, or with no id the whole history. */
export async function forgetWatch(id = null) {
  await post('/api/watch/forget', id ? {id} : {all: true});
}

/** A card's watch state with the account's history taken out, leaving its
 *  resume position, which is a preference rather than history. */
export function withoutHistory({count, lastPlayedAt, lastCompletedAt, completed, ...rest} = {}) {
  return rest;
}
