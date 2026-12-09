import { makeGrid, hash01 } from './vendor/hex.js';
import { bakeCivArt } from './civ-art.js';

const palette = {
  water: [48, 96, 112], wetland: [78, 120, 100], built: [143, 127, 99],
  forest: [66, 104, 67], cropland: [162, 143, 88], grass: [124, 136, 86],
  hill: [107, 115, 80], mountain: [113, 114, 94]
};
const regionalColors = ['#a5b979','#d9b069','#80a4b4','#d29a79','#9586ac','#70a9a3','#b8b175'];

function albers({ lat1, lat2, lat0, lon0, minX, maxY }) {
  const radians = Math.PI / 180;
  const n = (Math.sin(lat1 * radians) + Math.sin(lat2 * radians)) / 2;
  const c = Math.cos(lat1 * radians) ** 2 + 2 * n * Math.sin(lat1 * radians);
  const rho = lat => 6371.0088 * Math.sqrt(c - 2 * n * Math.sin(lat * radians)) / n;
  const origin = rho(lat0);
  return ([lon, lat]) => {
    const distance = rho(lat);
    const theta = n * (lon - lon0) * radians;
    return [distance * Math.sin(theta) - minX, maxY - origin + distance * Math.cos(theta)];
  };
}

function geometryPath(geometry, project) {
  const path = new Path2D();
  const { type, coordinates } = geometry;
  const closed = type === 'Polygon' || type === 'MultiPolygon';
  const lines = { Polygon: coordinates, MultiPolygon: coordinates.flat(), LineString: [coordinates], MultiLineString: coordinates }[type];
  for (const line of lines) {
    line.forEach((coordinate, index) => {
      const [x, y] = project(coordinate);
      if (index === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    });
    if (closed) path.closePath();
  }
  return path;
}

function hexPath(grid, id) {
  const path = new Path2D();
  const x = grid.cx(id);
  const y = grid.cy(id);
  grid.corners.forEach(([dx, dy], index) => {
    if (index === 0) path.moveTo(x + dx, y + dy);
    else path.lineTo(x + dx, y + dy);
  });
  path.closePath();
  return path;
}

function addEdge(path, x, y, [dx, dy], [endX, endY]) {
  path.moveTo(x + dx, y + dy);
  path.lineTo(x + endX, y + endY);
}

function cityHighlight(grid, markerCell, coordinates = []) {
  const ids = new Set(coordinates.map(([row, col]) => row * grid.cols + col));
  if (markerCell !== -1) ids.add(markerCell);
  if (!ids.size) return;
  const fill = new Path2D();
  const border = new Path2D();
  for (const id of ids) {
    fill.addPath(hexPath(grid, id));
    const x = grid.cx(id);
    const y = grid.cy(id);
    grid.corners.forEach((start, edge) => {
      if (ids.has(grid.neighbour(id, edge))) return;
      addEdge(border, x, y, start, grid.corners[(edge + 1) % grid.corners.length]);
    });
  }
  return { fill, border };
}

export function prepareMap(data, cities) {
  const { cells, regions, rivers, cityCells = {} } = data;
  const project = albers(data.grid);
  const grid = makeGrid({
    radius: data.grid.radius,
    rows: Math.max(...cells.map(cell => cell.row)) + 1,
    cols: Math.max(...cells.map(cell => cell.col)) + 1
  });
  const regionsById = new Map(regions.map(({ id, name }, index) => [id, {
    id, name, color: regionalColors[index % regionalColors.length],
    fill: new Path2D(), border: new Path2D(),
    bounds: { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  }]));
  const cellRegions = new Map(cells.map(({ row, col, regionId }) => [row * grid.cols + col, regionsById.get(regionId)]));
  const regionBorders = new Path2D();
  const landPath = data.land ? geometryPath(data.land, project) : null;
  const outlinePath = data.outline ? geometryPath(data.outline, project) : null;
  const riverPaths = rivers.map(river => ({
    path: geometryPath(river.geometry, project),
    major: river.name === 'Дніпро' || (river.rank ?? 9) <= 5,
    main: river.name === 'Дніпро'
  }));
  const markerGroups = new Map();
  const capitals = new Map(regions.map(region => [region.id, region.centerName]));
  for (const city of cities) {
    const [x, y] = project([city.lon, city.lat]);
    const cell = grid.cellAt(x, y);
    const key = cellRegions.has(cell) ? cell : city.id;
    if (!markerGroups.has(key)) markerGroups.set(key, []);
    markerGroups.get(key).push({
      ...city, x, y, cell, capital: capitals.get(city.regionId) === city.name,
      priority: city.name === 'Київ' ? 1e7 : city.population?.value || 0
    });
  }
  const markers = Array.from(markerGroups.values(), group => {
    group.sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name, 'uk'));
    return { ...group[0], group };
  }).sort((a,b) => b.priority - a.priority);
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const id of cellRegions.keys()) {
    bounds.left = Math.min(bounds.left, grid.cx(id) - grid.R);
    bounds.right = Math.max(bounds.right, grid.cx(id) + grid.R);
    bounds.top = Math.min(bounds.top, grid.cy(id) - grid.R);
    bounds.bottom = Math.max(bounds.bottom, grid.cy(id) + grid.R);
  }
  const landscape = document.createElement('canvas');
  const pixelRatio = 3;
  landscape.width = Math.ceil((bounds.right - bounds.left) * pixelRatio);
  landscape.height = Math.ceil((bounds.bottom - bounds.top) * pixelRatio);
  const painting = landscape.getContext('2d');
  painting.setTransform(pixelRatio, 0, 0, pixelRatio, -bounds.left * pixelRatio, -bounds.top * pixelRatio);
  const gridLines = new Path2D();
  for (const { row, col, terrain } of cells) {
    const id = row * grid.cols + col;
    const x = grid.cx(id);
    const y = grid.cy(id);
    const color = palette[terrain] ?? palette.grass;
    const tone = .85 + hash01(id, 6) * .27;
    painting.fillStyle = `rgb(${color.map(channel => Math.round(channel * tone)).join(' ')})`;
    const tile = hexPath(grid, id);
    painting.fill(tile);
    gridLines.addPath(tile);

    const region = cellRegions.get(id);
    region.fill.addPath(tile);
    region.bounds.left = Math.min(region.bounds.left, x - grid.W / 2);
    region.bounds.right = Math.max(region.bounds.right, x + grid.W / 2);
    region.bounds.top = Math.min(region.bounds.top, y - grid.R);
    region.bounds.bottom = Math.max(region.bounds.bottom, y + grid.R);
    grid.corners.forEach((start, edge) => {
      const neighbour = grid.neighbour(id, edge);
      const adjacent = cellRegions.get(neighbour);
      if (adjacent === region) return;
      const end = grid.corners[(edge + 1) % grid.corners.length];
      addEdge(region.border, x, y, start, end);
      if (!adjacent || id < neighbour) {
        addEdge(regionBorders, x, y, start, end);
      }
    });
  }
  bakeCivArt(painting, grid, cells, cities, project, pixelRatio);
  painting.strokeStyle = '#1526256b';
  painting.lineWidth = .46;
  painting.stroke(gridLines);
  return { project, grid, cellRegions, cityCells, regionsById, regionBorders, riverPaths, landPath, outlinePath, markers, bounds, landscape };
}

const narrowViewport = window.matchMedia('(max-width: 620px)');

export function mapView(canvas, world, onSelect) {
  const context = canvas.getContext('2d');
  const tooltip = document.getElementById('tooltip');
  const cluster = document.getElementById('cluster');
  const scaleLabel = document.getElementById('scale-label');
  const scaleBar = document.getElementById('scale-bar');
  const camera = { x: 0, y: 0, scale: 1, fit: 1, width: 0, height: 0, ratio: 1 };
  const pointers = new Map();
  let layer = 'terrain';
  let selection;
  let selectedCity;
  let hit = [];
  const cityPositions = new Map(world.markers.flatMap(marker => marker.group.map(city => [city.id, city])));
  let moved = false;
  let request = 0;
  let initialized = false;
  const { bounds } = world;
  const [left, top, right, bottom] = [bounds.left, bounds.top, bounds.right, bounds.bottom];
  const toScreen = (x, y) => [(x - camera.x) * camera.scale + camera.width / 2, (y - camera.y) * camera.scale + camera.height / 2];
  const toWorld = (x, y) => [(x - camera.width / 2) / camera.scale + camera.x, (y - camera.height / 2) / camera.scale + camera.y];

  function waterText(text, coordinate, rotation) {
    const [x, y] = toScreen(...world.project(coordinate));
    if (camera.scale > camera.fit * 2.3) return;
    context.save();
    context.translate(x, y);
    context.rotate(rotation);
    context.font = narrowViewport.matches ? 'italic 10px Georgia' : 'italic 15px Georgia';
    context.textAlign = 'center';
    context.fillStyle = '#8caab1a0';
    context.fillText(text, 0, 0);
    context.restore();
  }

  function paint() {
    request = 0;
    const { width, height, ratio, scale } = camera;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.save();
    context.translate(width / 2 - camera.x * scale, height / 2 - camera.y * scale);
    context.scale(scale, scale);
    if (world.landPath) {
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      const radius = (right - left) * .69;
      const shade = context.createRadialGradient(x, y, 0, x, y, radius);
      shade.addColorStop(0, '#35413a');
      shade.addColorStop(.6, '#35413a');
      shade.addColorStop(1, '#35413a00');
      context.fillStyle = shade;
      context.fill(world.landPath, 'evenodd');
    }
    context.drawImage(world.landscape, left, top, right - left, bottom - top);
    const selectedRegion = world.regionsById.get(selection?.region);
    if (layer === 'regions') {
      for (const region of world.regionsById.values()) {
        if (region === selectedRegion) continue;
        context.fillStyle = region.color + '64';
        context.fill(region.fill);
      }
    }
    if (selectedRegion) {
      context.fillStyle = selectedRegion.color + '80';
      context.fill(selectedRegion.fill);
    }
    if (selectedCity) {
      context.fillStyle = '#ffe3a08c';
      context.fill(selectedCity.fill);
    }
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.save();
    if (world.outlinePath) context.clip(world.outlinePath, 'evenodd');
    for (const { path, major, main } of world.riverPaths) {
      context.strokeStyle = main ? '#80bbcadc' : major ? '#6bafbed4' : '#4c8d9ca6';
      context.lineWidth = (main ? 1.45 : major ? 1.1 : .65) / scale;
      context.stroke(path);
    }
    context.restore();
    context.strokeStyle = layer === 'regions' ? '#e9deb1b0' : '#e1d7a475';
    context.lineWidth = .7 / scale;
    context.stroke(world.regionBorders);
    if (world.outlinePath) {
      context.strokeStyle = '#ead7a8ad';
      context.lineWidth = 1.05 / scale;
      context.stroke(world.outlinePath);
    }
    const selectedBorder = selectedCity?.border ?? selectedRegion?.border;
    if (selectedBorder) {
      context.strokeStyle = '#ffe3a0';
      context.lineWidth = 1.8 / scale;
      context.stroke(selectedBorder);
    }
    context.restore();

    waterText('Ч О Р Н Е   М О Р Е', [31.0, 44.2], -.05);
    waterText('Азовське море', [36.64, 46.11], -.25);
    if (layer === 'terrain') waterText('КАРПАТИ', [23.35, 48.55], .47);

    const markerLabelBounds = [];
    const markerLabels = [];
    hit = [];
    const relativeZoom = scale / camera.fit;
    const narrow = narrowViewport.matches;
    const selectedMarker = world.markers.find(marker => marker.group.some(city => city.id === selection?.city));
    const visibleMarkers = selectedMarker ? [selectedMarker, ...world.markers.filter(marker => marker !== selectedMarker)] : world.markers;
    for (const marker of visibleMarkers) {
      const active = marker.group.find(city => city.id === selection?.city);
      const [x, y] = toScreen(marker.x, marker.y);
      if (x < 0 || x > width || y < 0 || y > height) continue;
      const diamond = marker.name === 'Київ';
      const baseRadius = active ? 5 : marker.capital ? (narrow ? 2.7 : 3.9) : relativeZoom > 1.75 ? 2.6 : 1.35;
      const markerRadius = baseRadius + (diamond ? 2 : 0);
      const radius = active && selectedCity ? Math.min(markerRadius, world.grid.R * scale / 2) : markerRadius;
      context.fillStyle = active || marker.capital ? '#f6ce75' : '#eee1a8';
      context.strokeStyle = '#182526';
      context.lineWidth = active ? Math.min(2, radius) : 1;
      context.beginPath();
      if (diamond) {
        context.moveTo(x, y - radius);
        context.lineTo(x + radius, y);
        context.lineTo(x, y + radius);
        context.lineTo(x - radius, y);
        context.closePath();
      } else {
        context.arc(x, y, radius, 0, Math.PI * 2);
      }
      context.fill();
      context.stroke();
      const point = { x, y, marker, radius, diamond };
      hit.push(point);
      if (active || relativeZoom > 2.5 || (marker.capital && (!narrow || marker.priority > 240000)) || marker.name === 'Севастополь') {
        const label = (active ?? marker).name;
        const font = `${marker.capital || active ? '700' : '500'} ${narrow ? 10 : marker.capital || active ? 12 : 11}px system-ui`;
        context.font = font;
        const labelWidth = context.measureText(label).width;
        const labelX = x + radius + 4 + labelWidth < width - 4 ? x + radius + 4 : x - radius - labelWidth - 4;
        const labelY = y + 4;
        const box = [labelX - 2, labelY - 11, labelX + labelWidth + 2, labelY + 3];
        const overlapped = markerLabelBounds.some(other => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]);
        if (active || !overlapped) {
          markerLabelBounds.push(box);
          point.box = box;
          markerLabels.push({ label, labelX, labelY, font, prominent: Boolean(active || marker.capital) });
        }
      }
    }
    context.strokeStyle = '#162526';
    context.lineWidth = 2.8;
    for (const { label, labelX, labelY, font, prominent } of markerLabels) {
      context.font = font;
      context.strokeText(label, labelX, labelY);
      context.fillStyle = prominent ? '#fff0c5' : '#ece9ce';
      context.fillText(label, labelX, labelY);
    }
    const km = [10, 20, 50, 100, 200, 500].find(distance => distance * scale >= 46) ?? 500;
    scaleLabel.textContent = `${km} км`;
    scaleBar.style.width = `${km * scale}px`;
  }

  function queuePaint() {
    if (!request) request = requestAnimationFrame(paint);
  }

  function reset() {
    camera.x = (left + right) / 2;
    camera.y = (top + bottom) / 2;
    camera.scale = camera.fit;
    cluster.hidden = true;
    queuePaint();
  }

  function size() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const relativeZoom = camera.scale / camera.fit;
    Object.assign(camera, { width, height, ratio: Math.min(window.devicePixelRatio, 2) });
    canvas.width = Math.round(width * camera.ratio);
    canvas.height = Math.round(height * camera.ratio);
    camera.fit = Math.min(width * .91 / (right - left), height * (narrowViewport.matches ? .81 : .79) / (bottom - top));
    if (!initialized || Math.abs(relativeZoom - 1) < .001) reset();
    else camera.scale = relativeZoom * camera.fit;
    initialized = true;
    queuePaint();
  }

  function zoom(factor, x = camera.width / 2, y = camera.height / 2) {
    const [anchorX, anchorY] = toWorld(x, y);
    camera.scale = Math.max(camera.fit * .75, Math.min(camera.fit * 12, camera.scale * factor));
    const [newX, newY] = toWorld(x, y);
    camera.x += anchorX - newX;
    camera.y += anchorY - newY;
    cluster.hidden = true;
    tooltip.hidden = true;
    queuePaint();
  }

  function target(x, y) {
    const labeled = hit.find(item => item.box && x >= item.box[0] && x <= item.box[2] && y >= item.box[1] && y <= item.box[3]);
    if (labeled) return { marker: labeled.marker };
    let closest;
    let onMarker;
    let markerDistance = Infinity;
    let distance = 9;
    for (const item of hit) {
      const dx = item.x - x;
      const dy = item.y - y;
      const current = Math.hypot(dx, dy);
      if (current < distance) {
        distance = current;
        closest = item;
      }
      const inside = item.diamond
        ? Math.abs(dx) + Math.abs(dy) <= item.radius
        : current <= item.radius;
      if (inside && current < markerDistance) {
        markerDistance = current;
        onMarker = item;
      }
    }
    if (closest && layer === 'terrain') return { marker: closest.marker };
    if (onMarker) return { marker: onMarker.marker };
    const region = world.cellRegions.get(world.grid.cellAt(...toWorld(x, y)));
    if (region) return { region };
    return { marker: closest?.marker };
  }

  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (!pointers.size) moved = false;
    pointers.set(event.pointerId, point(event));
    canvas.setPointerCapture(event.pointerId);
    tooltip.hidden = true;
    cluster.hidden = true;
  });
  canvas.addEventListener('pointermove', event => {
    const position = point(event);
    const before = pointers.get(event.pointerId);
    if (!before) {
      if (event.pointerType !== 'mouse') return;
      const { marker, region } = target(position.x, position.y);
      tooltip.hidden = !marker && !region;
      if (!tooltip.hidden) {
        tooltip.textContent = marker ? marker.name + (marker.group.length > 1 ? ` +${marker.group.length - 1}` : '') : region.name;
        tooltip.style.left = `${Math.min(position.x + 12, camera.width - tooltip.offsetWidth - 5)}px`;
        tooltip.style.top = `${Math.max(1, position.y - 26)}px`;
      }
      return;
    }
    const dx = position.x - before.x;
    const dy = position.y - before.y;
    if (!moved && pointers.size === 1 && Math.hypot(dx, dy) < 4) return;
    pointers.set(event.pointerId, position);
    moved = true;
    canvas.classList.add('dragging');
    if (pointers.size === 1) {
      camera.x -= dx / camera.scale;
      camera.y -= dy / camera.scale;
    } else {
      const other = Array.from(pointers).find(([id]) => id !== event.pointerId)[1];
      const oldDistance = Math.hypot(before.x - other.x, before.y - other.y);
      const newDistance = Math.hypot(position.x - other.x, position.y - other.y);
      camera.x -= dx / (2 * camera.scale);
      camera.y -= dy / (2 * camera.scale);
      if (oldDistance > 1) zoom(newDistance / oldDistance, (position.x + other.x) / 2, (position.y + other.y) / 2);
    }
    queuePaint();
  });
  canvas.addEventListener('pointerup', event => {
    pointers.delete(event.pointerId);
    if (pointers.size) return;
    canvas.classList.remove('dragging');
    if (moved) return;
    const { x, y } = point(event);
    const { marker, region } = target(x, y);
    if (marker?.group.length > 1) {
      cluster.replaceChildren(...marker.group.map(city => {
        const button = document.createElement('button');
        button.textContent = city.name;
        button.addEventListener('click', () => onSelect({ city: city.id }));
        return button;
      }));
      cluster.hidden = false;
      cluster.style.left = `${Math.max(4, Math.min(x, camera.width - cluster.offsetWidth - 8))}px`;
      cluster.style.top = `${Math.max(4, Math.min(y, camera.height - cluster.offsetHeight - 8))}px`;
      cluster.firstElementChild.focus({ preventScroll: true });
    } else if (marker) onSelect({ city: marker.id });
    else if (region) onSelect({ region: region.id });
  });
  canvas.addEventListener('pointercancel', event => {
    pointers.delete(event.pointerId);
    canvas.classList.remove('dragging');
  });
  canvas.addEventListener('pointerleave', () => { tooltip.hidden = true; });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const { x, y } = point(event);
    zoom(Math.exp(-Math.max(-160, Math.min(event.deltaY, 160)) * .004), x, y);
  }, { passive: false });

  new ResizeObserver(size).observe(canvas);
  size();
  return {
    zoom, reset,
    pan(dx, dy) {
      camera.x += dx / camera.scale;
      camera.y += dy / camera.scale;
      queuePaint();
    },
    layer(value) { layer = value; queuePaint(); },
    select(value, locate) {
      selection = value;
      const position = cityPositions.get(value.city);
      selectedCity = position && cityHighlight(world.grid, position.cell, world.cityCells[position.id]);
      tooltip.hidden = true;
      cluster.hidden = true;
      if (locate) {
        if (position) {
          camera.x = position.x;
          camera.y = position.y;
          camera.scale = Math.max(camera.scale, camera.fit * 1.8);
        }
        const region = world.regionsById.get(value.region);
        if (region) {
          const { left, top, right, bottom } = region.bounds;
          camera.x = (left + right) / 2;
          camera.y = (top + bottom) / 2;
          camera.scale = Math.max(camera.fit, Math.min(camera.fit * 2.6,
            camera.width * .75 / (right - left), camera.height * .72 / (bottom - top)));
        }
      }
      queuePaint();
    }
  };
}
