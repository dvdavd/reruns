import assert from 'node:assert/strict';
import test from 'node:test';
import {createPlaybackSpeed} from '../web/player-speed.js';
import {createTrackControls} from '../web/player-tracks.js';

class Element extends EventTarget {
  constructor() {
    super();
    this.children = [];
    this.dataset = {};
    this.attributes = new Map();
    this.style = {setProperty() {}};
    const classes = new Set();
    this.classList = {
      add: value => classes.add(value), remove: value => classes.delete(value),
      contains: value => classes.has(value),
      toggle(value, on) { if (on) classes.add(value); else classes.delete(value); },
    };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  toggleAttribute(name, on) { if (on) this.attributes.set(name, ''); else this.attributes.delete(name); }
  querySelector() { return new Element(); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  set innerHTML(value) { this.children = [new Element(), new Element(), new Element()]; }
}

function environment(t, initial = {}) {
  const values = new Map(Object.entries(initial));
  t.mock.method(globalThis, 'fetch', async () => ({ok: false, text: async () => ''}));
  const install = (key, value) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  };
  install('localStorage', {getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)});
  install('document', {createElement: () => new Element()});
  install('window', new EventTarget());
  install('navigator', {userAgent: 'Test', languages: ['en-GB']});
  return values;
}

function pointer(type, properties = {}) {
  return Object.assign(new Event(type), {pointerId: 1, pointerType: 'mouse', button: 0,
    isPrimary: true, clientX: 0, clientY: 0, ...properties});
}

test('a hold restores the selected speed without changing its saved preference', t => {
  const values = environment(t, {'archive-playback-speed': '1.5'});
  t.mock.timers.enable({apis: ['setTimeout']});
  const element = new Element();
  element.closest = () => null;
  const video = new Element();
  video.paused = false;
  video.playbackRate = 1;
  const controls = createPlaybackSpeed({element, mediaPlayer: {video, root: element},
    speedSummary: new Element(), speedSteps: []});
  controls.applySavedRate();
  assert.equal(video.playbackRate, 1.5);
  element.dispatchEvent(pointer('pointerdown'));
  t.mock.timers.tick(350);
  assert.equal(video.playbackRate, 2);
  window.dispatchEvent(pointer('pointerup'));
  assert.equal(video.playbackRate, 1.5);
  assert.equal(values.get('archive-playback-speed'), '1.5');
  video.playbackRate = 1;
  controls.applySavedRate();
  assert.equal(video.playbackRate, 1.5);
});

test('a touch that wakes hidden controls never arms a speed hold', t => {
  environment(t);
  t.mock.timers.enable({apis: ['setTimeout']});
  const element = new Element();
  element.classList.add('is-controls-hidden');
  const video = new Element();
  video.paused = false;
  video.playbackRate = 1;
  createPlaybackSpeed({element, mediaPlayer: {video, root: element},
    speedSummary: new Element(), speedSteps: []});
  element.dispatchEvent(pointer('pointerdown', {pointerType: 'touch'}));
  t.mock.timers.tick(400);
  assert.equal(video.playbackRate, 1);
});

test('caption language follows regional variants and disabling captions redraws the cue', t => {
  const values = environment(t, {'archive-subtitle-language': 'en-GB'});
  const video = new Element();
  video.textTracks = [{language: 'en-US'}, {language: 'fr'}];
  let redraws = 0;
  video.addEventListener('archive-subtitles-change', () => redraws++);
  const subtitleToggle = new Element();
  const subtitleSwitch = new Element();
  const subtitleSummary = new Element();
  const controls = createTrackControls({mediaPlayer: {video},
    getActiveItem: () => ({parts: [{subtitleTracks: [{language: 'en-US', label: 'English'}]}]}),
    subtitleList: new Element(), subtitleSummary, subtitleToggle, subtitleSwitch,
    subtitleEmpty: new Element(), subtitleDownloadOffers: new Element(), subtitleDownloads: new Element()});
  controls.applySubtitles();
  assert.deepEqual(video.textTracks.map(track => track.mode), ['hidden', 'disabled']);
  subtitleToggle.dispatchEvent(new Event('click'));
  assert.deepEqual(video.textTracks.map(track => track.mode), ['disabled', 'disabled']);
  assert.equal(values.has('archive-subtitle-language'), false);
  assert.equal(redraws, 2);
  // The menu's switch says the same as the bar's button, and turns the
  // language back on that was last chosen.
  assert.equal(subtitleSwitch.attributes.get('aria-checked'), 'false');
  assert.equal(subtitleSummary.textContent, '');
  subtitleSwitch.dispatchEvent(new Event('click'));
  assert.deepEqual(video.textTracks.map(track => track.mode), ['hidden', 'disabled']);
  assert.equal(subtitleSwitch.attributes.get('aria-checked'), 'true');
  assert.equal(subtitleSummary.textContent, 'English');
  assert.equal(values.get('archive-subtitle-language'), 'en-US');
});

test('with no subtitles downloaded the menu row leads to the languages instead of switching', t => {
  environment(t);
  const video = new Element();
  video.textTracks = [];
  const subtitleSwitch = new Element();
  let opened = 0;
  const chevron = new Element();
  chevron.click = () => opened++;
  subtitleSwitch.parentElement = {querySelector: selector =>
    selector === '[data-settings-go="subtitles"]' ? chevron : null};
  const controls = createTrackControls({mediaPlayer: {video},
    getActiveItem: () => ({parts: [{subtitleTracks: []}]}),
    subtitleList: new Element(), subtitleSummary: new Element(), subtitleToggle: new Element(), subtitleSwitch,
    subtitleEmpty: new Element(), subtitleDownloadOffers: new Element(), subtitleDownloads: new Element()});
  controls.applySubtitles();
  // Not disabled, so the row is not greyed out, and not a switch either.
  assert.equal(subtitleSwitch.disabled, undefined);
  assert.equal(subtitleSwitch.hasAttribute('data-empty'), true);
  assert.equal(subtitleSwitch.attributes.get('role'), 'button');
  assert.equal(subtitleSwitch.hasAttribute('aria-checked'), false);
  subtitleSwitch.dispatchEvent(new Event('click'));
  assert.equal(opened, 1);
});

test('the speed row\'s buttons stride between the coarse stops, stop at the ends, and its figure goes back to normal', t => {
  const values = environment(t, {'archive-playback-speed': '0.5'});
  const element = new Element();
  const video = new Element();
  const slower = Object.assign(new Element(), {dataset: {speedStep: '-1'}});
  const faster = Object.assign(new Element(), {dataset: {speedStep: '1'}});
  const speedSummary = new Element();
  createPlaybackSpeed({element, mediaPlayer: {video, root: element},
    speedSummary, speedSteps: [slower, faster]});
  assert.equal(slower.disabled, false);
  slower.dispatchEvent(new Event('click'));
  assert.equal(video.playbackRate, 0.25);
  assert.equal(slower.disabled, true);
  slower.dispatchEvent(new Event('click'));
  assert.equal(video.playbackRate, 0.25);
  faster.dispatchEvent(new Event('click'));
  faster.dispatchEvent(new Event('click'));
  assert.equal(video.playbackRate, 0.75);
  assert.equal(speedSummary.textContent, '0.75x');
  assert.equal(speedSummary.classList.contains('is-changed'), true);
  speedSummary.dispatchEvent(new Event('click'));
  assert.equal(video.playbackRate, 1);
  assert.equal(speedSummary.classList.contains('is-changed'), false);
  assert.equal(values.get('archive-playback-speed'), '1');
  for (const rate of [1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 8]) {
    faster.dispatchEvent(new Event('click'));
    assert.equal(video.playbackRate, rate);
  }
  assert.equal(faster.disabled, true);
  assert.equal(speedSummary.textContent, '8.00x');
});

test('a speed dragged between the stops strides on to the next one either way', t => {
  environment(t, {'archive-playback-speed': '2.3'});
  const element = new Element();
  const video = new Element();
  const slower = Object.assign(new Element(), {dataset: {speedStep: '-1'}});
  const faster = Object.assign(new Element(), {dataset: {speedStep: '1'}});
  const speedSummary = new Element();
  createPlaybackSpeed({element, mediaPlayer: {video, root: element},
    speedSummary, speedSteps: [slower, faster]});
  assert.equal(speedSummary.textContent, '2.30x');
  faster.dispatchEvent(new Event('click'));
  assert.equal(video.playbackRate, 2.5);
  speedSummary.dispatchEvent(pointer('pointerdown', {clientX: 100}));
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 76}));
  assert.equal(video.playbackRate, 2.35);
  speedSummary.dispatchEvent(pointer('pointerup', {clientX: 76}));
  slower.dispatchEvent(new Event('click'));
  assert.equal(video.playbackRate, 2);
});

test('dragging the speed figure turns it like a dial in twentieths, and the drag\'s click keeps the speed', t => {
  environment(t);
  const element = new Element();
  const video = new Element();
  const speedSummary = new Element();
  createPlaybackSpeed({element, mediaPlayer: {video, root: element}, speedSummary, speedSteps: []});
  speedSummary.dispatchEvent(pointer('pointerdown', {clientX: 100}));
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 102}));
  assert.equal(video.playbackRate, undefined, 'a press that has hardly moved is still a click');
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 108}));
  assert.equal(video.playbackRate, 1.05);
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 100}));
  assert.equal(video.playbackRate, 1);
  assert.equal(speedSummary.classList.contains('is-changed'), true, 'stays lit through normal until let go');
  speedSummary.dispatchEvent(pointer('pointerup', {clientX: 100}));
  assert.equal(speedSummary.classList.contains('is-changed'), false);
  speedSummary.dispatchEvent(new Event('click'));
  speedSummary.dispatchEvent(pointer('pointerdown', {clientX: 100}));
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 108}));
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 124}));
  assert.equal(video.playbackRate, 1.15);
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 1000}));
  assert.equal(video.playbackRate, 8);
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 84}));
  assert.equal(video.playbackRate, 0.9);
  speedSummary.dispatchEvent(pointer('pointerup', {clientX: 84}));
  speedSummary.dispatchEvent(new Event('click'));
  assert.equal(video.playbackRate, 0.9);
  speedSummary.dispatchEvent(new Event('click'));
  assert.equal(video.playbackRate, 1);
});

test('past 4x the dial turns in halves, each taking twice the travel', t => {
  environment(t, {'archive-playback-speed': '4'});
  const element = new Element();
  const video = new Element();
  const speedSummary = new Element();
  createPlaybackSpeed({element, mediaPlayer: {video, root: element}, speedSummary, speedSteps: []});
  assert.equal(speedSummary.textContent, '4.00x');
  speedSummary.dispatchEvent(pointer('pointerdown', {clientX: 100}));
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 106}));
  assert.equal(video.playbackRate, undefined, 'less than half a wide step stays at 4x');
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 116}));
  assert.equal(video.playbackRate, 4.5);
  assert.equal(speedSummary.textContent, '4.50x');
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 132}));
  assert.equal(video.playbackRate, 5);
  speedSummary.dispatchEvent(pointer('pointermove', {clientX: 92}));
  assert.equal(video.playbackRate, 3.95);
});
