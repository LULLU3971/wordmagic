const WIDTH = 1280;
const HEIGHT = 720;
const FLOOR_Y = 660;

function freezeRect(rect) {
  return Object.freeze({ ...rect });
}

const PLATFORMS = [
  { id: 'lower-left', x: 150, y: 520, width: 220, height: 20 },
  { id: 'lower-right', x: 910, y: 520, width: 220, height: 20 },
  { id: 'middle-left', x: 270, y: 400, width: 180, height: 20 },
  { id: 'middle-right', x: 830, y: 400, width: 180, height: 20 },
  { id: 'upper-left', x: 400, y: 280, width: 140, height: 20 },
  { id: 'upper-right', x: 740, y: 280, width: 140, height: 20 },
  { id: 'center', x: 500, y: 440, width: 280, height: 22 },
  { id: 'top-center', x: 580, y: 180, width: 120, height: 18 },
].map(freezeRect);

export const DUEL_ARENA = Object.freeze({
  id: 'mirror-court',
  width: WIDTH,
  height: HEIGHT,
  floorY: FLOOR_Y,
  floor: freezeRect({ id: 'floor', x: 0, y: FLOOR_Y, width: WIDTH, height: HEIGHT - FLOOR_Y }),
  platforms: Object.freeze(PLATFORMS),
  spawns: Object.freeze([
    Object.freeze({ x: 180, y: FLOOR_Y - 64, facing: 1 }),
    Object.freeze({ x: WIDTH - 180 - 44, y: FLOOR_Y - 64, facing: -1 }),
  ]),
});

export function cloneDuelArena() {
  return {
    ...DUEL_ARENA,
    floor: { ...DUEL_ARENA.floor },
    platforms: DUEL_ARENA.platforms.map((platform) => ({ ...platform })),
    spawns: DUEL_ARENA.spawns.map((spawn) => ({ ...spawn })),
  };
}
