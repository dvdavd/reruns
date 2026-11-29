// The SponsorBlock drawer's channel overrides: a row per channel with its own
// On/Off and a way to clear it, and a box that finds any channel in the
// library to add one for. The player menu sets the playing video's channel;
// this is where the rest are reached without opening one of their videos.
import {iconMarkup} from './icon.js';
import {plural, t} from './i18n.js';

const RESULT_LIMIT = 8;

/** The key an override is stored under: the owner's stable id, or its name
 *  for older sidecars that have none. Matches the player's own lookup. */
export function overrideKeyOf(item) {
  const owner = item?.facets?.owner;
  return String(owner?.id || owner?.name || '');
}

/** Every channel the library holds a video from, with how many, so the
 *  picker can name the ones a viewer is likely to mean first. */
export function libraryChannels(items) {
  const channels = new Map();
  for (const item of items || []) {
    const key = overrideKeyOf(item);
    if (!key) continue;
    const known = channels.get(key);
    if (known) known.count += 1;
    else channels.set(key, {key, id: String(item.facets.owner.id || ''), name: String(item.facets.owner.name || key), count: 1});
  }
  return channels;
}

/** Entries whose name holds the query, those that start with it first, then
 *  the most held and then by name. */
function rankByName(entries, query, nameOf, countOf = () => 0) {
  const needle = query.trim().toLocaleLowerCase();
  return entries
    .map(entry => ({entry, at: nameOf(entry).toLocaleLowerCase().indexOf(needle)}))
    .filter(({at}) => at >= 0)
    .sort((a, b) => (b.at === 0) - (a.at === 0)
      || countOf(b.entry) - countOf(a.entry) || nameOf(a.entry).localeCompare(nameOf(b.entry)))
    .map(({entry}) => entry);
}

/** Library channels to add an override for: those matching the query that
 *  have none yet, since the ones that do are shown as their own rows. An
 *  empty query finds nothing. */
export function matchChannels(channels, query, overrides = new Map(), limit = RESULT_LIMIT) {
  if (!query.trim()) return [];
  return rankByName([...channels.values()].filter(channel => !overrides.has(channel.key)),
    query, channel => channel.name, channel => channel.count).slice(0, limit);
}

/** The override rows to show: all of them by name, or while searching the
 *  matching ones, best match first. */
export function matchOverrides(overrides, query) {
  const entries = [...overrides.entries()];
  return query.trim() ? rankByName(entries, query, ([, override]) => override.name)
    : entries.sort((a, b) => a[1].name.localeCompare(b[1].name));
}

export function createChannelOverrides({
  root, overrides, getItems, getGlobalEnabled, onChange, loadImage = async () => '',
}) {
  const search = root.querySelector('[data-sponsorblock-channel-search]');
  const results = root.querySelector('[data-sponsorblock-channel-results]');
  const list = root.querySelector('[data-sponsorblock-overrides]');

  function changed(key) {
    onChange(key);
    draw();
  }

  function avatar(key, name, channels) {
    const picture = document.createElement('span');
    picture.className = 'sponsorblock-override-avatar';
    picture.textContent = [...name.trim()][0]?.toLocaleUpperCase() || '';
    const id = channels.get(key)?.id;
    if (id) loadImage(id).then(url => {
      if (!url) return;
      const image = new Image();
      image.alt = '';
      image.src = url;
      picture.replaceChildren(image);
    });
    return picture;
  }

  function row(key, override, channels) {
    const element = document.createElement('div');
    element.className = 'sponsorblock-override-row';
    element.dataset.key = key;
    const name = document.createElement('span');
    name.className = 'sponsorblock-override-name';
    name.textContent = override.name;
    name.title = override.name;

    const choice = document.createElement('div');
    choice.className = 'statistics-ranking';
    choice.setAttribute('role', 'group');
    choice.setAttribute('aria-label', t('sponsor.overrideFor', {name: override.name}));
    for (const enabled of [true, false]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t(enabled ? 'sponsor.on' : 'sponsor.off');
      button.setAttribute('aria-pressed', String(override.enabled === enabled));
      button.addEventListener('click', () => {
        if (override.enabled === enabled) return;
        overrides.set(key, {...override, enabled});
        changed(key);
        list.querySelector(`[data-key="${CSS.escape(key)}"] [aria-pressed="true"]`)?.focus();
      });
      choice.append(button);
    }

    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'library-row-action';
    const clearLabel = t('sponsor.clearOverride', {name: override.name});
    clear.setAttribute('aria-label', clearLabel);
    clear.title = clearLabel;
    clear.innerHTML = iconMarkup('x');
    clear.addEventListener('click', () => {
      overrides.delete(key);
      changed(key);
      search.focus();
    });

    element.append(avatar(key, override.name, channels), name, choice, clear);
    return element;
  }

  /** While searching, the override rows narrow to the matches and sit first,
   *  so a channel already set is changed where it is rather than listed twice;
   *  the channels that could be added follow. */
  function drawMatches(channels = libraryChannels(getItems())) {
    const shown = matchOverrides(overrides, search.value);
    list.replaceChildren(...shown.map(([key, override]) => row(key, override, channels)));
    const found = matchChannels(channels, search.value, overrides);
    results.replaceChildren(...found.map(channel => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sponsorblock-channel-result';
      const name = document.createElement('span');
      name.textContent = channel.name;
      const note = document.createElement('small');
      note.textContent = plural('count.videos', channel.count);
      button.append(avatar(channel.key, channel.name, channels), name, note);
      button.addEventListener('click', () => pick(channel));
      return button;
    }));
    const query = search.value.trim();
    if (query && !found.length && !shown.length) {
      const none = document.createElement('p');
      none.textContent = t('sponsor.noMatch');
      results.append(none);
    }
    results.hidden = !query;
  }

  /** A new override takes the opposite of the default, since one that agrees
   *  with it would change nothing. */
  function pick(channel) {
    overrides.set(channel.key, {enabled: !getGlobalEnabled(), name: channel.name});
    onChange(channel.key);
    search.value = '';
    draw();
    const added = list.querySelector(`[data-key="${CSS.escape(channel.key)}"]`);
    added?.scrollIntoView({block: 'nearest'});
    added?.querySelector('[aria-pressed="true"]')?.focus();
  }

  const draw = () => drawMatches();
  // The matched rows' chosen setting, or failing that the first channel to add.
  const firstMatch = () => list.querySelector('[aria-pressed="true"]') || results.querySelector('button');

  search.addEventListener('input', draw);
  search.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      firstMatch()?.focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const match = firstMatch();
      if (match?.closest('[data-sponsorblock-overrides]')) match.focus();
      else match?.click();
    } else if (event.key === 'Escape' && search.value) {
      // Clear the search before the drawer itself closes.
      event.preventDefault();
      search.value = '';
      draw();
    }
  });
  // Up and down step through the rows and the channels to add as one list
  // while searching, so the box's matches are reached from the keyboard.
  root.addEventListener('keydown', event => {
    if (!search.value.trim() || event.target === search) return;
    if (!['ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    const stops = [...list.querySelectorAll('[aria-pressed="true"]'), ...results.querySelectorAll('button')];
    const entry = element => element.closest('.sponsorblock-override-row, .sponsorblock-channel-result');
    const at = stops.findIndex(stop => entry(stop) === entry(event.target));
    if (event.key === 'Escape' || (event.key === 'ArrowUp' && at <= 0)) search.focus();
    else stops[Math.min(at + (event.key === 'ArrowDown' ? 1 : -1), stops.length - 1)]?.focus();
  });

  draw();
  return {draw};
}
