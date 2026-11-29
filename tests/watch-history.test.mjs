import assert from 'node:assert/strict';
import test from 'node:test';

import {playedSeconds, watchEvents, withoutHistory} from '../web/watch-history.js';

const ranges = pairs => ({length: pairs.length, start: index => pairs[index][0], end: index => pairs[index][1]});

test('time played is what the element played, not where it was sought to', () => {
  assert.equal(playedSeconds({played: ranges([[0, 5], [600, 610]])}), 15);
  assert.equal(playedSeconds(null), 0);
});

test('a watch is half a minute or a tenth of the video, counted once an opening', () => {
  const state = {};
  const report = values => watchEvents(state, {positionSeconds: 0, durationSeconds: 3600, ...values});
  assert.deepEqual(report({played: 29}), []);
  assert.deepEqual(report({played: 30}), ['watched']);
  assert.deepEqual(report({played: 90}), []);
  // A short video needs only a tenth of itself.
  assert.deepEqual(watchEvents({}, {played: 2, positionSeconds: 2, durationSeconds: 20}), ['watched']);
});

test('finishing is reaching the last ten seconds of the last part, once', () => {
  const state = {watched: true};
  assert.deepEqual(watchEvents(state, {played: 60, positionSeconds: 3585, durationSeconds: 3600}), []);
  assert.deepEqual(watchEvents(state, {played: 60, positionSeconds: 3591, durationSeconds: 3600}), ['completed']);
  assert.deepEqual(watchEvents(state, {played: 60, positionSeconds: 3600, durationSeconds: 3600, ended: true}), []);
  assert.deepEqual(watchEvents({watched: true},
    {played: 60, positionSeconds: 3600, durationSeconds: 3600, ended: true, lastPart: false}), []);
});

test('clearing the history leaves the resume position alone', () => {
  assert.deepEqual(withoutHistory({count: 2, lastPlayedAt: 1, lastCompletedAt: 1, completed: true,
    resumeSeconds: 40, progress: 10}), {resumeSeconds: 40, progress: 10});
});
