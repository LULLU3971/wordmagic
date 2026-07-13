const freezeRecords = (records) => Object.freeze(
  records.map((record) => Object.freeze({ ...record })),
);

const TOP_ROOM_Y = 112;
const TOP_ROOM_BOTTOM = 900;
const BOTTOM_ROOM_Y = 1350;
const BOTTOM_ROOM_BOTTOM = 2138;
const WALL_THICKNESS = 32;
const DOOR_WIDTH = 120;

const roomColumns = [
  { x: 112, right: 688 },
  { x: 720, right: 1348 },
  { x: 1852, right: 2248 },
  { x: 2280, right: 2668 },
  { x: 2700, right: 3088 },
];

const topRooms = [
  ['computer-room', '컴퓨터실'],
  ['library', '도서관'],
  ['music-room', '음악실'],
  ['broadcast-room', '방송실'],
  ['duty-room', '당직실'],
].map(([id, label], index) => ({
  id,
  label,
  kind: 'room',
  x: roomColumns[index].x,
  y: TOP_ROOM_Y,
  width: roomColumns[index].right - roomColumns[index].x,
  height: TOP_ROOM_BOTTOM - TOP_ROOM_Y,
  color: index % 2
    ? 'rgba(70, 78, 91, .23)'
    : 'rgba(49, 82, 79, .24)',
}));

const bottomRooms = [
  ['classroom-1', '1학년 교실'],
  ['classroom-2', '2학년 교실'],
  ['science-room', '과학실'],
  ['infirmary', '보건실'],
  ['storage', '급식 창고'],
].map(([id, label], index) => ({
  id,
  label,
  kind: 'room',
  x: roomColumns[index].x,
  y: BOTTOM_ROOM_Y,
  width: roomColumns[index].right - roomColumns[index].x,
  height: BOTTOM_ROOM_BOTTOM - BOTTOM_ROOM_Y,
  color: index % 2
    ? 'rgba(75, 66, 84, .22)'
    : 'rgba(57, 78, 68, .23)',
}));

const corridorZones = [
  {
    id: 'west-corridor',
    label: '서관 복도',
    kind: 'corridor',
    x: 112,
    y: 932,
    width: 1236,
    height: 386,
    color: 'rgba(64, 91, 87, .18)',
  },
  {
    id: 'central-corridor',
    label: '중앙 세로 복도',
    kind: 'corridor',
    x: 1380,
    y: 112,
    width: 440,
    height: 2026,
    color: 'rgba(73, 93, 88, .2)',
  },
  {
    id: 'east-corridor',
    label: '동관 복도',
    kind: 'corridor',
    x: 1852,
    y: 932,
    width: 1236,
    height: 386,
    color: 'rgba(64, 91, 87, .18)',
  },
];

function doorFor(room, y, side) {
  return {
    id: `${room.id}-door`,
    roomId: room.id,
    side,
    x: room.x + (room.width - DOOR_WIDTH) / 2,
    y,
    width: DOOR_WIDTH,
    height: WALL_THICKNESS,
  };
}

const doors = [
  ...topRooms.map((room) => doorFor(room, TOP_ROOM_BOTTOM, 'south')),
  ...bottomRooms.map((room) => doorFor(room, 1318, 'north')),
];

const structure = (x, y, width, height) => ({
  x,
  y,
  width,
  height,
  kind: 'structure',
  blocksVision: true,
});

const structuralWalls = [
  structure(80, 80, 3040, WALL_THICKNESS),
  structure(80, 2138, 3040, WALL_THICKNESS),
  ...[80, 688, 1348, 1820, 2248, 2668, 3088].flatMap((x) => [
    structure(x, 80, WALL_THICKNESS, 852),
    structure(x, 1318, WALL_THICKNESS, 852),
  ]),
  ...doors.flatMap((door) => {
    const room = [...topRooms, ...bottomRooms]
      .find(({ id }) => id === door.roomId);
    const leftWidth = door.x - room.x;
    const rightX = door.x + door.width;
    return [
      structure(room.x, door.y, leftWidth, WALL_THICKNESS),
      structure(rightX, door.y, room.x + room.width - rightX, WALL_THICKNESS),
    ];
  }),
];

const furniture = (x, y, width, height, furnitureType) => ({
  x,
  y,
  width,
  height,
  kind: 'furniture',
  furnitureType,
  blocksVision: false,
});

const furnitureObstacles = [
  furniture(220, 620, 300, 52, 'computer-desks'),
  furniture(820, 610, 390, 64, 'bookshelf'),
  furniture(1940, 590, 220, 72, 'music-stands'),
  furniture(2340, 610, 250, 72, 'console'),
  furniture(2770, 610, 220, 72, 'duty-desk'),
  furniture(220, 1880, 300, 60, 'student-desks'),
  furniture(820, 1880, 390, 60, 'student-desks'),
  furniture(1930, 1870, 230, 80, 'lab-table'),
  furniture(2340, 1870, 250, 72, 'beds'),
  furniture(2770, 1870, 220, 100, 'storage-racks'),
  furniture(1480, 450, 240, 52, 'notice-board'),
  furniture(1480, 1740, 240, 52, 'cleaning-cart'),
];

export const SCHOOL_MAP = Object.freeze({
  id: 'main-building-expanded',
  name: '야간자율학습 본관 2층',
  bounds: Object.freeze({ x: 0, y: 0, width: 3200, height: 2250 }),
  zones: freezeRecords([...topRooms, ...bottomRooms, ...corridorZones]),
  doors: freezeRecords(doors),
  walls: freezeRecords([...structuralWalls, ...furnitureObstacles]),
  studentSpawns: freezeRecords([
    { x: 340, y: 410, facing: 0, roomId: 'computer-room' },
    { x: 1030, y: 410, facing: Math.PI, roomId: 'library' },
    { x: 340, y: 1740, facing: 0, roomId: 'classroom-1' },
    { x: 1030, y: 1740, facing: Math.PI, roomId: 'classroom-2' },
  ]),
  teacherSpawn: Object.freeze({
    x: 2890,
    y: 410,
    facing: Math.PI,
    role: 'teacher',
    roomId: 'duty-room',
  }),
  patrolPoints: freezeRecords([
    { x: 2890, y: 1125 },
    { x: 2300, y: 1125 },
    { x: 1600, y: 1125 },
    { x: 900, y: 1125 },
    { x: 260, y: 1125 },
    { x: 1600, y: 600 },
    { x: 1600, y: 1840 },
    { x: 2450, y: 1125 },
  ]),
  missionLayout: freezeRecords([
    { id: 'computer-room', x: 560, y: 520 },
    { id: 'library', x: 1180, y: 520 },
    { id: 'broadcast-room', x: 2500, y: 520 },
    { id: 'science-room', x: 2100, y: 1740 },
    { id: 'infirmary', x: 2500, y: 1740 },
    { id: 'snack-storage', x: 2920, y: 1740 },
  ]),
  exitLayout: freezeRecords([
    { id: 'front-gate', x: 132, y: 1125 },
    { id: 'rear-gate', x: 3068, y: 1125 },
  ]),
  chairLayout: freezeRecords([
    { id: 'chair-west', x: 1450, y: 1125 },
    { id: 'chair-east', x: 1750, y: 1125 },
    { id: 'chair-duty', x: 2870, y: 760 },
  ]),
});

export const MISSION_DETAILS = Object.freeze({
  'computer-room': Object.freeze({ label: '컴퓨터실 몰래 게임', duration: 5.5 }),
  library: Object.freeze({ label: '금서 대출 기록 찾기', duration: 5 }),
  'broadcast-room': Object.freeze({ label: '방송실 음악 재생', duration: 6 }),
  'science-room': Object.freeze({ label: '과학실 표본 정리', duration: 5.5 }),
  infirmary: Object.freeze({ label: '보건실 비품 챙기기', duration: 5 }),
  'snack-storage': Object.freeze({ label: '급식 창고 간식 챙기기', duration: 4.5 }),
});
