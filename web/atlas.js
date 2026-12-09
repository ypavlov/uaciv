import { prepareMap, mapView } from './cartography.js';

const element = id => document.getElementById(id);
const collator = new Intl.Collator('uk');
const number = new Intl.NumberFormat('uk');
const panel = element('panel');
const panelContent = element('panel-content');
const query = element('query');
const results = element('results');
const status = element('status');
let citiesById;
let regionsById;
let citiesByRegion;
let cities;
let regions;
let population;
let view;
let activeResult = -1;

function make(tag, className = '', value = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== '') node.textContent = value;
  return node;
}

async function loadData(name) {
  if (window.UACIV_DATA?.[name]) return window.UACIV_DATA[name];
  const response = await fetch(`./data/${name}.json`);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response.json();
}

function fragment({ city, region }) {
  if (city) return '#city=' + encodeURIComponent(city);
  if (region) return '#region=' + encodeURIComponent(region);
  return '#';
}

function selected() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (citiesById.has(params.get('city'))) return { city: params.get('city') };
  if (regionsById.has(params.get('region'))) return { region: params.get('region') };
  return {};
}

function navigate(value, locate = false) {
  const href = fragment(value);
  if ((location.hash || '#') !== href) history.pushState(null, '', href);
  render(value, locate);
}

function item(label, value, count) {
  const link = make('a', 'item', label);
  link.href = fragment(value);
  const end = make('span', 'arrow');
  end.setAttribute('aria-hidden', 'true');
  if (count !== undefined) end.append(make('span', 'count', String(count)));
  end.append('›');
  link.append(end);
  link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(value, true);
    panel.focus({ preventScroll: true });
  });
  return link;
}

function back(label, value) {
  const button = make('button', 'back', '‹ ' + label);
  button.addEventListener('click', () => navigate(value, Boolean(value.region)));
  return button;
}

function populationCard(data) {
  const card = make('div', 'population');
  card.append(make('h3', '', 'Наявне населення'), make('strong', '', data ? number.format(data.value) : 'Немає даних'));
  if (data) {
    const dateLabel = /^\d{4}-\d{2}-\d{2}$/.test(data.date)
      ? new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(data.date))
      : data.date;
    card.append(make('p', '', dateLabel));
    if (data.source) {
      const line = make('p');
      const source = sourceLink(data.source, 'Держстат ↗');
      line.append(source);
      card.append(line);
    }
  }
  return card;
}

function sourceLink(data, label) {
  const url = typeof data === 'string' ? data : data.url;
  const caption = label ?? (typeof data === 'string' ? data : data.name);
  if (!url || !/^https?:\/\//.test(url)) return make('span', '', caption || url || 'Джерело');
  const link = make('a', '', caption || url);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function facts(entries) {
  const list = make('dl', 'facts');
  for (const [label, value] of entries) {
    if (!value) continue;
    list.append(make('div'));
    const data = make('dd');
    data.append(value);
    list.lastElementChild.append(make('dt', '', label), data);
  }
  return list;
}

function metrics(entries) {
  const group = make('div', 'metrics');
  for (const [value, label] of entries) {
    const metric = make('div', 'metric');
    metric.append(make('strong', '', number.format(value)), make('span', '', label));
    group.append(metric);
  }
  return group;
}

function shareButton() {
  const button = make('button', 'copy', 'Копіювати посилання');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      button.textContent = 'Посилання скопійовано';
    } catch {
      const field = document.createElement('input');
      field.value = location.href;
      field.readOnly = true;
      field.setAttribute('aria-label', 'Посилання на картку');
      button.replaceWith(field);
      field.focus();
      field.select();
    }
  });
  return button;
}

function render(value, locate = false) {
  const city = citiesById.get(value.city);
  const region = regionsById.get(value.region ?? city?.regionId);
  const cityRegion = city && region ? item(region.name, { region: region.id }) : null;
  const localCities = region ? citiesByRegion.get(region.id) ?? [] : [];
  const head = make('div', 'panel-head');
  const body = make('div', 'panel-section');
  if (city) {
    head.append(back(region?.name ?? 'Усі регіони', region ? { region: region.id } : {}));
    head.append(make('div', 'eyebrow', 'МІСТО'), make('h2', '', city.name));
    body.append(facts([['Регіон', cityRegion], ['Район', city.district], ['Громада', city.community]]), populationCard(city.population));
    if (city.id === 'UA01020210010017308') {
      body.append(make('p', 'card-note', 'КАТОТТГ відносить Інкерман до Бахчисарайського району АР Крим. На карті точка лежить у межах Севастополя за геометрією OCHA. Джерело населення за 2014 рік наводить Інкерман у складі Севастопольської міськради.'));
    }
    if (city.aliases?.length) {
      body.append(facts([['Інші назви', city.aliases.join(', ')]]));
    }
    body.append(shareButton());
  } else if (region) {
    head.append(back('Усі регіони', {}), make('div', 'eyebrow', 'РЕГІОН'), make('h2', '', region.name));
    const center = localCities.find(city => city.name === region.centerName)
      ?? cities.find(city => city.name === region.centerName);
    const centerLink = center ? item(region.centerName, { city: center.id }) : region.centerName;
    body.append(facts([['Адмінцентр', centerLink]]), populationCard(population[region.id]));
    body.append(make('h3', '', `Міста · ${number.format(localCities.length)}`));
    for (const place of localCities) body.append(item(place.name, { city: place.id }));
    body.append(shareButton());
  } else {
    head.append(make('div', 'eyebrow', '⬡ ОГЛЯД'), make('h2', '', 'Атлас України'));
    head.append(make('p', '', 'Оберіть регіон або місто на карті, у списку чи через пошук.'));
    head.append(metrics([[regions.length, 'регіонів'], [cities.length, 'міст']]));
    body.append(make('h3', '', 'Регіони'));
    for (const place of regions) body.append(item(place.name, { region: place.id }, citiesByRegion.get(place.id)?.length ?? 0));
  }
  panelContent.replaceChildren(head, body);
  panel.scrollTop = 0;
  view.select(value, locate);
}

const normalize = text => text.toLocaleLowerCase('uk').trim().replace(/['’ʼ`]/g, '').replace(/\s+/g, ' ');

function closeResults() {
  results.hidden = true;
  query.setAttribute('aria-expanded', 'false');
  query.removeAttribute('aria-activedescendant');
  activeResult = -1;
}

function search() {
  if (!cities) return;
  const keyword = normalize(query.value);
  if (!keyword) {
    closeResults();
    return;
  }
  const found = [];
  function assess(name, aliases, region, value) {
    const terms = [name, ...aliases];
    let best = Infinity;
    let match = '';
    terms.forEach(term => {
      const normalized = normalize(term);
      const score = normalized === keyword ? 0 : normalized.startsWith(keyword) ? 1 : normalized.includes(keyword) ? 2 : Infinity;
      if (score < best) {
        best = score;
        match = term;
      }
    });
    if (Number.isFinite(best)) found.push({ name, region, value, best, match });
  }
  for (const city of cities) assess(city.name, city.aliases ?? [], regionsById.get(city.regionId)?.name, { city: city.id });
  for (const region of regions) assess(region.name, [], 'Регіон', { region: region.id });
  found.sort((a, b) => a.best - b.best || collator.compare(a.name, b.name));
  results.replaceChildren();
  for (const match of found.slice(0, 25)) {
    const button = make('button', '', match.name);
    const context = [match.region, match.match === match.name ? '' : `інші назви · ${match.match}`].filter(Boolean).join(' · ');
    button.id = 'result-' + results.childElementCount;
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', 'false');
    button.append(make('small', '', context));
    button.addEventListener('click', () => {
      closeResults();
      query.value = '';
      query.blur();
      navigate(match.value, true);
      panel.focus({ preventScroll: true });
    });
    results.append(button);
  }
  if (!found.length) results.append(make('p', '', 'Нічого не знайдено'));
  activeResult = -1;
  query.removeAttribute('aria-activedescendant');
  results.hidden = false;
  query.setAttribute('aria-expanded', 'true');
}

query.addEventListener('input', search);
query.addEventListener('focus', search);
query.addEventListener('keydown', event => {
  const buttons = [...results.querySelectorAll('button')];
  if (results.hidden) return;
  if (event.key === 'Enter' && buttons.length) {
    event.preventDefault();
    buttons[Math.max(0, activeResult)].click();
  }
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && buttons.length) {
    event.preventDefault();
    activeResult = activeResult < 0 && event.key === 'ArrowUp'
      ? buttons.length - 1
      : (activeResult + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons.forEach((button, index) => {
      button.classList.toggle('current', index === activeResult);
      button.setAttribute('aria-selected', String(index === activeResult));
    });
    query.setAttribute('aria-activedescendant', buttons[activeResult].id);
    buttons[activeResult].scrollIntoView({ block: 'nearest' });
  }
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.search')) closeResults();
});
document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.target.matches('input, textarea, [contenteditable]') && !element('sources').open) {
    event.preventDefault();
    query.focus();
  }
  if (event.key === 'Escape') {
    closeResults();
    element('cluster').hidden = true;
  }
});

try {
  const [data, places, counts, cityCells] = await Promise.all([
    loadData('map'), loadData('cities'), loadData('population'), loadData('city-cells')
  ]);
  cities = places.map(city => ({ ...city, id: String(city.id), regionId: String(city.regionId) })).sort((a, b) => collator.compare(a.name, b.name));
  regions = data.regions.map(region => ({ ...region, id: String(region.id) })).sort((a, b) => collator.compare(a.name, b.name));
  population = counts;
  citiesById = new Map(cities.map(city => [city.id, city]));
  regionsById = new Map(regions.map(region => [region.id, region]));
  citiesByRegion = new Map(regions.map(region => [region.id, []]));
  cities.forEach(city => citiesByRegion.get(city.regionId)?.push(city));
  const world = prepareMap({ ...data, regions, cityCells }, cities);
  view = mapView(element('canvas'), world, value => navigate(value));
  for (const layer of ['terrain', 'regions']) {
    element(layer).addEventListener('click', () => {
      view.layer(layer);
      element('terrain').setAttribute('aria-pressed', String(layer === 'terrain'));
      element('regions').setAttribute('aria-pressed', String(layer === 'regions'));
      document.querySelector('.legend').hidden = layer === 'regions';
    });
  }
  element('canvas').addEventListener('keydown', event => {
    const move = { ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -40], ArrowDown: [0, 40] }[event.key];
    if (move) view.pan(...move);
    else if (event.key === '+' || event.key === '=') view.zoom(1.35);
    else if (event.key === '-') view.zoom(1 / 1.35);
    else if (event.key === 'Home') view.reset();
    else return;
    event.preventDefault();
  });
  element('zoom-in').addEventListener('click', () => view.zoom(1.35));
  element('zoom-out').addEventListener('click', () => view.zoom(1 / 1.35));
  element('reset').addEventListener('click', view.reset);
  document.querySelector('.brand').addEventListener('click', event => {
    event.preventDefault();
    navigate({});
    view.reset();
  });
  const sources = [
    { name: 'КАТОТТГ від 7 липня 2026 року · наказ № 1321', url: 'https://mindev.gov.ua/storage/app/sites/1/uploaded-files/kodifikator-07-07.xlsx' },
    ...(data.sources ?? []),
    { name: '© OpenStreetMap contributors · ODbL 1.0 · координати й межі міст ua-geo', url: 'https://www.openstreetmap.org/copyright' },
    { name: 'ChinaCiv · ліцензія MIT', url: 'https://github.com/threeaus/chinaciv/blob/386760928b3c6615fb44e4a8fb4fbebb5489f3d5/LICENSE' }
  ];
  for (const source of sources) {
    const entry = make('li');
    entry.append(sourceLink(source));
    element('source-list').append(entry);
  }
  const entry = make('li');
  const download = make('a', '', 'Завантажити реєстр міст (JSON)');
  download.href = window.UACIV_DATA
    ? URL.createObjectURL(new Blob([JSON.stringify(places)], { type: 'application/json' }))
    : './data/cities.json';
  download.download = 'cities.json';
  entry.append(download);
  element('source-list').append(entry);
  element('source-button').addEventListener('click', () => element('sources').showModal());
  window.addEventListener('hashchange', () => render(selected(), true));
  render(selected(), true);
  status.hidden = true;
} catch (error) {
  console.error(error);
  status.textContent = 'Не вдалося завантажити карту.';
}
