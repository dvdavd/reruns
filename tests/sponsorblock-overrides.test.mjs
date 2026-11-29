import assert from 'node:assert/strict';
import test from 'node:test';

import {libraryChannels, matchChannels, matchOverrides, overrideKeyOf} from '../web/sponsorblock-overrides.js';

const video = (id, name) => ({facets: {owner: id || name ? {id, name} : null}});

test('an override is keyed by the owner id, or its name without one', () => {
  assert.equal(overrideKeyOf(video('UC1', 'Blender')), 'UC1');
  assert.equal(overrideKeyOf(video('', 'Old Sidecar')), 'Old Sidecar');
  assert.equal(overrideKeyOf(video()), '');
});

test('the library\'s channels are counted once each, and ownerless videos skipped', () => {
  const channels = libraryChannels([video('UC1', 'Blender'), video('UC1', 'Blender'), video('', 'Old'), video()]);
  assert.deepEqual([...channels.values()], [
    {key: 'UC1', id: 'UC1', name: 'Blender', count: 2},
    {key: 'Old', id: '', name: 'Old', count: 1},
  ]);
});

test('matches put names starting with the query first, then the most held', () => {
  const channels = libraryChannels([
    video('a', 'Open Blender'), video('a', 'Open Blender'), video('a', 'Open Blender'),
    video('b', 'Blender Guru'), video('c', 'Blender'), video('c', 'Blender'), video('d', 'Cooking'),
  ]);
  assert.deepEqual(matchChannels(channels, ' blend ').map(channel => channel.name),
    ['Blender', 'Blender Guru', 'Open Blender']);
  assert.deepEqual(matchChannels(channels, ''), []);
  assert.equal(matchChannels(channels, 'blender', new Map(), 2).length, 2);
});

test('channels with an override are left to their rows, which lead while searching', () => {
  const channels = libraryChannels([video('a', 'Blender'), video('b', 'Open Blender')]);
  const overrides = new Map([['b', {enabled: false, name: 'Open Blender'}], ['z', {enabled: true, name: 'Blender Guru'}],
    ['c', {enabled: true, name: 'Cooking'}]]);
  assert.deepEqual(matchChannels(channels, 'blender', overrides).map(channel => channel.key), ['a']);
  assert.deepEqual(matchOverrides(overrides, 'blender').map(([key]) => key), ['z', 'b']);
  assert.deepEqual(matchOverrides(overrides, '').map(([key]) => key), ['z', 'c', 'b']);
});
