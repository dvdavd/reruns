import {preferences} from './preferences.js';
import {t} from './i18n.js';
import {SPEED_GLYPH_MARKUP} from './player-speed-glyph.js';

const PLAYBACK_SPEED_KEY = 'archive-playback-speed';
// The menu's buttons take big strides, widening past 2×. Dragging the figure
// is the fine control: twentieths from 0.25× to 4× (the stretch the hold on
// the picture also covers), then halves on to 8×, each of those taking twice
// the travel, since tenths of a second-per-second matter less up there and
// the figures went past too quickly. Every stop the buttons make is on the
// dial, so a drag always counts from where it starts.
const PLAYBACK_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 8];
const DIAL_SPEEDS = [
  ...Array.from({length: 76}, (_, i) => (i + 5) / 20),
  ...Array.from({length: 8}, (_, i) => 4.5 + i / 2),
];
const DIAL_PX_PER_STEP = 8;
const DIAL_PX_PER_WIDE_STEP = 16;
// Where each stop sits along the drag, in pixels from the first.
const DIAL_POSITIONS = DIAL_SPEEDS.reduce((positions, rate, index) => {
  positions.push(index && positions[index - 1] + (rate > 4 ? DIAL_PX_PER_WIDE_STEP : DIAL_PX_PER_STEP));
  return positions;
}, []);

const isSpeed = rate => DIAL_SPEEDS.includes(rate);

// A dragged speed can fall between the buttons' stops, so a button goes to
// the next stop beyond it in its direction rather than counting from an index.
const strideFrom = (rate, offset) => offset > 0
  ? PLAYBACK_SPEEDS.find(stop => stop > rate)
  : PLAYBACK_SPEEDS.findLast(stop => stop < rate);

const dialFrom = (rate, offset) => DIAL_SPEEDS[
  Math.max(0, Math.min(DIAL_SPEEDS.length - 1, DIAL_SPEEDS.indexOf(rate) + offset))];

// The stop nearest to where a drag of this many pixels from a speed has got to.
function dialAfter(rate, travel) {
  const target = DIAL_POSITIONS[DIAL_SPEEDS.indexOf(rate)] + travel;
  let nearest = 0;
  DIAL_POSITIONS.forEach((position, index) => {
    if (Math.abs(position - target) < Math.abs(DIAL_POSITIONS[nearest] - target)) nearest = index;
  });
  return DIAL_SPEEDS[nearest];
}

export function createPlaybackSpeed({
  element, mediaPlayer, speedSummary, speedSteps,
}) {
  let playbackSpeed = 1;
  try {
    const savedSpeed = Number(preferences.getItem(PLAYBACK_SPEED_KEY));
    if (isSpeed(savedSpeed)) playbackSpeed = savedSpeed;
  } catch { /* A blocked store simply starts at normal speed. */ }
  // Always two places, so the figure keeps its width while it is dragged
  // rather than jumping between 1.1x and 1.15x.
  const speedLabel = rate => rate === 1 ? t('player.normal') : `${rate.toFixed(2)}x`;

  function drawSpeed() {
    speedSummary.textContent = speedLabel(playbackSpeed);
    // Lit while a drag is under way even as it passes normal, so the figure
    // does not blink out on the way through; letting go settles it.
    speedSummary.classList.toggle('is-changed', playbackSpeed !== 1 || dialMoved);
    for (const button of speedSteps) {
      button.disabled = strideFrom(playbackSpeed, Number(button.dataset.speedStep)) === undefined;
    }
  }

  function chooseSpeed(rate) {
    if (!isSpeed(rate)) return;
    playbackSpeed = rate;
    drawSpeed();
    mediaPlayer.video.playbackRate = playbackSpeed;
    resyncAudio();
    try { preferences.setItem(PLAYBACK_SPEED_KEY, String(playbackSpeed)); } catch {}
  }

  /**
   * The menu's speed row's buttons stride between the coarse stops. Its
   * figure is a dial as well: dragged sideways it moves a twentieth for each
   * stretch of travel, and a click that never became a drag goes back to
   * normal.
   */
  for (const button of speedSteps) {
    button.addEventListener('click', () => chooseSpeed(strideFrom(playbackSpeed, Number(button.dataset.speedStep))));
  }
  const turnDial = offset => chooseSpeed(dialFrom(playbackSpeed, offset));
  const DIAL_SLOP = 4;
  let dial = null;
  let dialMoved = false;
  speedSummary.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    dial = {x: event.clientX, pointerId: event.pointerId, rate: playbackSpeed};
    dialMoved = false;
    speedSummary.setPointerCapture?.(event.pointerId);
  });
  speedSummary.addEventListener('pointermove', event => {
    if (!dial || event.pointerId !== dial.pointerId) return;
    const travel = event.clientX - dial.x;
    if (!dialMoved && Math.abs(travel) < DIAL_SLOP) return;
    dialMoved = true;
    const rate = dialAfter(dial.rate, travel);
    if (rate !== playbackSpeed) chooseSpeed(rate);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    speedSummary.addEventListener(type, () => {
      dial = null;
      // A cancelled drag makes no click to clear the flag, so clear it here.
      if (type === 'pointercancel') dialMoved = false;
      speedSummary.classList.toggle('is-changed', playbackSpeed !== 1);
    });
  }
  // The click that ends a drag is the drag's, not a request for normal speed.
  speedSummary.addEventListener('click', () => {
    if (dialMoved) dialMoved = false;
    else chooseSpeed(1);
  });
  // Held on the figure, the arrow keys turn the dial as a drag would.
  speedSummary.addEventListener('keydown', event => {
    const offset = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1}[event.key];
    if (!offset) return;
    event.preventDefault();
    turnDial(offset);
  });
  drawSpeed();

  /**
   * Press and hold on the picture plays at double speed until let go, as
   * YouTube does. A press that moves is a drag (the projected view pans), and
   * a quick one is still the player's click to pause, so the speed-up only
   * starts once the pointer has stayed put for a moment; letting go of a hold
   * then swallows the click it would otherwise end in.
   *
   * While held, moving up speeds up and moving down slows down, smoothly and
   * on a doubling scale so each step feels the same, between 0.5× and 4×.
   * Every hold starts again from 2×.
   */
  const HOLD_DELAY_MS = 350;
  const HOLD_RATE = 2;
  const HOLD_MIN_RATE = 0.5;
  const HOLD_MAX_RATE = 4;
  const HOLD_PX_PER_DOUBLING = 90;
  const HOLD_SLOP = 10;
  const holdBadge = document.createElement('div');
  holdBadge.className = 'archive-hold-speed';
  holdBadge.setAttribute('aria-hidden', 'true');
  // The trailing triangle is dropped at 1× and below, where the hold is not
  // running the video on at all; both point forward either way, since it
  // never rewinds.
  holdBadge.innerHTML = `${SPEED_GLYPH_MARKUP}<span class="archive-hold-rate"></span>`;
  const holdRate = holdBadge.querySelector('.archive-hold-rate');
  const drawHoldRate = rate => {
    holdRate.textContent = `${rate.toFixed(1)}x`;
    holdBadge.classList.toggle('is-slow', rate <= 1);
  };
  element.append(holdBadge);
  let hold = null;
  // Set by letting go of a hold, for the click that release produces.
  let swallowClick = false;

  // Firefox on Linux lets the audio drift behind the picture after a rate
  // change; muting and unmuting again makes it pick the audio back up in sync.
  const resyncsAudioOnRateChange = /Firefox\//.test(navigator.userAgent)
    && /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);

  function resyncAudio() {
    const video = mediaPlayer.video;
    if (!resyncsAudioOnRateChange || video.muted) return;
    video.muted = true;
    requestAnimationFrame(() => { video.muted = false; });
  }

  // The badge leans a little the way the speed is being dragged, and springs
  // back to its place once the pointer stops or lets go.
  // The lean eases towards its limit rather than stopping hard at it: about
  // half of it after 30px of drag, and most of it only after 100px. Past 0.5×
  // or 4× the drag counts for a quarter, so pushing on at an end still moves
  // the badge, but stiffly, and says there is no more speed to be had there.
  const HOLD_LEAN_MAX_PX = 10;
  const HOLD_LEAN_EASE_PX = 55;
  const HOLD_LEAN_PAST_END = .25;
  const HOLD_SETTLE_MS = 90;
  let leanTimer = null;

  function settleHoldBadge() {
    clearTimeout(leanTimer);
    if (hold) hold.leanTravel = 0;
    holdBadge.classList.remove('is-leaning');
    holdBadge.style.setProperty('--hold-lean', '0px');
  }

  function leanHoldBadge(y, pastEnd) {
    hold.leanTravel = (hold.leanTravel || 0)
      + (y - (hold.leanY ?? y)) * (pastEnd ? HOLD_LEAN_PAST_END : 1);
    hold.leanY = y;
    const lean = HOLD_LEAN_MAX_PX * Math.tanh(hold.leanTravel / HOLD_LEAN_EASE_PX);
    holdBadge.classList.add('is-leaning');
    holdBadge.style.setProperty('--hold-lean', `${lean}px`);
    clearTimeout(leanTimer);
    leanTimer = setTimeout(settleHoldBadge, HOLD_SETTLE_MS);
  }

  function endHold() {
    if (!hold) return;
    clearTimeout(hold.timer);
    settleHoldBadge();
    if (hold.active) {
      mediaPlayer.video.playbackRate = hold.previousRate;
      resyncAudio();
      element.classList.remove('is-hold-speeding');
    }
    hold = null;
  }

  element.addEventListener('pointerdown', event => {
    endHold();
    // A release outside the player makes no click, so never carry one over.
    swallowClick = false;
    // A touch on a hidden bar is waking it, and the bar then covers the
    // finger, so a hold begun there would never see its release.
    if (event.pointerType !== 'mouse' && mediaPlayer.root.classList.contains('is-controls-hidden')) return;
    if (event.button !== 0 || !event.isPrimary || mediaPlayer.video.paused
        || event.target.closest('.media-player-controls, .playlist-popup, .archive-part-nav, .archive-watch-chat, button')) return;
    const started = {x: event.clientX, y: event.clientY, pointerId: event.pointerId};
    hold = {...started, lastY: event.clientY, active: false, timer: setTimeout(() => {
      if (!hold || mediaPlayer.video.paused) return;
      hold.active = true;
      // Speed is measured from where the pointer is once the hold starts.
      hold.anchorY = hold.lastY;
      hold.previousRate = mediaPlayer.video.playbackRate;
      mediaPlayer.video.playbackRate = HOLD_RATE;
      drawHoldRate(HOLD_RATE);
      element.classList.add('is-hold-speeding');
    }, HOLD_DELAY_MS)};
  }, {capture: true});
  // On the window, so the speed keeps following a pointer dragged off the player.
  window.addEventListener('pointermove', event => {
    if (!hold || event.pointerId !== hold.pointerId) return;
    hold.lastY = event.clientY;
    if (!hold.active) {
      if (Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_SLOP) endHold();
      return;
    }
    const doublings = (hold.anchorY - event.clientY) / HOLD_PX_PER_DOUBLING;
    const wanted = HOLD_RATE * 2 ** doublings;
    const exact = Math.min(HOLD_MAX_RATE, Math.max(HOLD_MIN_RATE, wanted));
    // A drag past 0.5× or 4× is not banked, so turning back changes the
    // speed straight away: the scale moves along to keep the pointer at the
    // end it is pressing on.
    const pastEnd = exact !== wanted;
    if (pastEnd) hold.anchorY = event.clientY + Math.log2(exact / HOLD_RATE) * HOLD_PX_PER_DOUBLING;
    // Snapped to the tenth the badge shows, so the figure is the speed rather
    // than a rounded view of it: 1.0x plays at 1, and reads as 1.
    const rate = Math.round(exact * 10) / 10;
    mediaPlayer.video.playbackRate = rate;
    drawHoldRate(rate);
    leanHoldBadge(event.clientY, pastEnd);
    // The move is setting the speed, so a projected view must not pan with it.
    event.stopPropagation();
  }, {capture: true});
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, event => {
      if (!hold || event.pointerId !== hold.pointerId) return;
      swallowClick = hold.active && type === 'pointerup';
      endHold();
    }, {capture: true});
  }
  element.addEventListener('click', event => {
    if (!swallowClick) return;
    swallowClick = false;
    event.stopPropagation();
  }, {capture: true});
  // A long press on a touch screen would otherwise open the context menu.
  element.addEventListener('contextmenu', event => {
    if (hold?.active) event.preventDefault();
  });
  mediaPlayer.video.addEventListener('pause', endHold);

  return {applySavedRate() { mediaPlayer.video.playbackRate = playbackSpeed; }};
}
