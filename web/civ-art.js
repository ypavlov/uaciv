// Adapt the atlas grid to ChinaCiv's terrain and settlement painters.
import { COVER } from './vendor/civ/terrain.js';
import { drawTerrainGlyphs } from './vendor/civ/render/art/terrain.js';
import { drawCityTile } from './vendor/civ/render/art/city.js';

const covers = {
  forest: COVER.MIXED, wetland: COVER.WETLAND, built: COVER.URBAN,
  cropland: COVER.CROP, grass: COVER.GRASS, water: COVER.NONE,
};

export function bakeCivArt(context, grid, cells, cities, project, pixelsPerKm) {
  const cover = new Uint8Array(grid.size);
  const relief = new Uint8Array(grid.size);
  const water = new Uint8Array(grid.size).fill(1);
  const elev = new Float32Array(grid.size);
  const cellIds = cells.map(cell => {
    const i = cell.row * grid.cols + cell.col;
    cover[i] = covers[cell.cover ?? cell.terrain] ?? COVER.GRASS;
    relief[i] = cell.terrain === 'mountain' ? 2 : Number(cell.terrain === 'hill');
    water[i] = Number(cell.terrain === 'water');
    elev[i] = cell.elevation ?? 0;
    return i;
  });
  const cityByCell = new Map();
  for (const city of cities) {
    const [x, y] = project([city.lon, city.lat]);
    const cell = grid.cellAt(x, y);
    if (cell < 0 || water[cell]) continue;
    const population = city.population?.value ?? 0;
    if (cityByCell.has(cell) && cityByCell.get(cell).population >= population) continue;
    cityByCell.set(cell, { id: city.id, population, x, y, cell });
  }
  const world = { grid, cover, relief, water, cityByCell, raw: { elev, owner: new Int8Array(grid.size) } };
  const options = { Rpx: grid.R * pixelsPerKm, s: pixelsPerKm };
  drawTerrainGlyphs(context, cellIds, world, options);
  // Each settlement uses a generic townscape. The viewer marks Kyiv with its own capital symbol.
  for (const city of cityByCell.values()) {
    drawCityTile(context, city, city.x, city.y, grid.R, {
      ...options, Rpx: Math.max(options.Rpx, 28), stateColor: [180, 146, 92], seed: city.cell,
    });
  }
}
