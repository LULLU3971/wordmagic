import { buildVisibilityPolygons } from '../shared/visibility-polygon.js';

const TAU = Math.PI * 2;

function worldToScreen(point, camera) {
  return {
    x: point.x - camera.x + camera.width / 2,
    y: point.y - camera.y + camera.height / 2,
  };
}

function roundedRect(context, x, y, width, height, radius = 6) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
}

function drawFloor(context, camera, map) {
  context.fillStyle = '#101b1c';
  context.fillRect(0, 0, camera.width, camera.height);

  const tile = 48;
  const offsetX = ((-camera.x + camera.width / 2) % tile + tile) % tile;
  const offsetY = ((-camera.y + camera.height / 2) % tile + tile) % tile;
  context.strokeStyle = 'rgba(197, 212, 199, 0.045)';
  context.lineWidth = 1;
  for (let x = offsetX; x < camera.width; x += tile) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, camera.height);
    context.stroke();
  }
  for (let y = offsetY; y < camera.height; y += tile) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(camera.width, y);
    context.stroke();
  }

  for (const zone of map?.zones ?? []) {
    const topLeft = worldToScreen(zone, camera);
    context.fillStyle = zone.color ?? 'rgba(46, 69, 68, 0.26)';
    context.fillRect(topLeft.x, topLeft.y, zone.width, zone.height);
    context.fillStyle = 'rgba(220, 226, 209, 0.28)';
    context.font = '700 12px system-ui';
    context.fillText(zone.label ?? '', topLeft.x + 14, topLeft.y + 22);
  }
}

function drawWalls(context, camera, walls = []) {
  for (const wall of walls) {
    const position = worldToScreen(wall, camera);
    const isFurniture = wall.kind === 'furniture';
    context.fillStyle = isFurniture ? '#43504d' : '#253334';
    context.fillRect(position.x, position.y, wall.width, wall.height);
    context.fillStyle = isFurniture
      ? 'rgba(205, 218, 190, 0.1)'
      : 'rgba(236, 224, 190, 0.09)';
    context.fillRect(position.x, position.y, wall.width, Math.min(5, wall.height));
  }
}

function drawMission(context, camera, mission) {
  const position = worldToScreen(mission, camera);
  const color = mission.completed ? '#6e9b83' : '#e6b85c';
  context.save();
  context.translate(position.x, position.y);
  context.fillStyle = `${color}22`;
  context.beginPath();
  context.arc(0, 0, 30, 0, TAU);
  context.fill();
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.setLineDash(mission.completed ? [] : [4, 5]);
  context.beginPath();
  context.arc(0, 0, 22, 0, TAU);
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = color;
  context.font = '900 14px system-ui';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(mission.completed ? '✓' : '!', 0, 0);
  context.fillStyle = 'rgba(232,236,220,.75)';
  context.font = '700 10px system-ui';
  context.fillText(mission.label ?? '야간 활동', 0, 42);
  context.restore();
}

function drawExit(context, camera, exit) {
  const position = worldToScreen(exit, camera);
  context.save();
  context.translate(position.x, position.y);
  context.fillStyle = exit.open ? 'rgba(104, 210, 148, .22)' : 'rgba(196, 81, 70, .16)';
  context.strokeStyle = exit.open ? '#73d49a' : '#9a5550';
  context.lineWidth = 3;
  roundedRect(context, -25, -34, 50, 68, 4);
  context.fill();
  context.stroke();
  context.fillStyle = exit.open ? '#b9f0ce' : '#b58c88';
  context.font = '800 10px system-ui';
  context.textAlign = 'center';
  context.fillText(exit.open ? '탈출 가능' : '잠김', 0, 50);
  context.restore();
}

function drawChair(context, camera, chair) {
  const position = worldToScreen(chair, camera);
  context.save();
  context.translate(position.x, position.y);
  context.fillStyle = chair.occupantId ? '#a86f3f' : '#5b4b3c';
  context.fillRect(-12, -8, 24, 20);
  context.fillRect(-11, -22, 22, 12);
  context.fillRect(-10, 12, 4, 12);
  context.fillRect(6, 12, 4, 12);
  if (chair.occupantId) {
    context.strokeStyle = 'rgba(233,185,90,.7)';
    context.lineWidth = 2;
    context.beginPath();
    context.arc(0, 0, 25, 0, TAU);
    context.stroke();
  }
  context.restore();
}

function drawPlayer(context, camera, player, selfId) {
  if (player.status === 'eliminated' || player.status === 'escaped') return;
  const position = worldToScreen(player, camera);
  const isTeacher = player.role === 'teacher';
  const isSelf = player.id === selfId;
  const radius = player.radius ?? (isTeacher ? 20 : 17);

  context.save();
  context.translate(position.x, position.y);
  if (isSelf) {
    context.fillStyle = 'rgba(255, 214, 125, .16)';
    context.beginPath();
    context.arc(0, 0, radius + 10, 0, TAU);
    context.fill();
  }
  context.rotate(player.facing ?? 0);
  context.fillStyle = isTeacher ? '#c75249' : (player.color ?? '#78aaa1');
  context.strokeStyle = isSelf ? '#ffe0a0' : 'rgba(235,239,222,.68)';
  context.lineWidth = isSelf ? 3 : 1.5;
  context.beginPath();
  context.arc(0, 0, radius, 0, TAU);
  context.fill();
  context.stroke();
  context.fillStyle = isTeacher ? '#ffe2a6' : '#d9f0e9';
  context.beginPath();
  context.moveTo(radius + 7, 0);
  context.lineTo(radius - 3, -5);
  context.lineTo(radius - 3, 5);
  context.closePath();
  context.fill();
  context.rotate(-(player.facing ?? 0));
  context.fillStyle = 'rgba(235,239,222,.8)';
  context.font = '700 10px system-ui';
  context.textAlign = 'center';
  context.fillText(player.name ?? '', 0, radius + 18);
  context.restore();
}

function drawNoise(context, camera, noise) {
  const position = worldToScreen(noise, camera);
  context.save();
  context.strokeStyle = `rgba(232, 185, 90, ${Math.max(0, noise.life ?? 0) * 0.3})`;
  context.lineWidth = 1.5;
  context.beginPath();
  context.arc(position.x, position.y, (1 - (noise.life ?? 0)) * 80, 0, TAU);
  context.stroke();
  context.restore();
}

function fillWorldPolygon(context, points, camera) {
  if (!Array.isArray(points) || points.length < 3) return;
  const first = worldToScreen(points[0], camera);
  context.beginPath();
  context.moveTo(first.x, first.y);
  for (let index = 1; index < points.length; index += 1) {
    const point = worldToScreen(points[index], camera);
    context.lineTo(point.x, point.y);
  }
  context.closePath();
  context.fill();
}

function cutVision(overlay, self, camera, walls = []) {
  const position = worldToScreen(self, camera);
  const polygons = buildVisibilityPolygons(self, walls);
  const nearRadius = polygons.profile.nearRadius;

  overlay.save();
  overlay.globalCompositeOperation = 'destination-out';
  const gradient = overlay.createRadialGradient(
    position.x,
    position.y,
    nearRadius * 0.28,
    position.x,
    position.y,
    nearRadius,
  );
  gradient.addColorStop(0, 'rgba(0,0,0,1)');
  gradient.addColorStop(0.72, 'rgba(0,0,0,.92)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  overlay.fillStyle = gradient;
  fillWorldPolygon(overlay, polygons.near, camera);

  overlay.fillStyle = 'rgba(0,0,0,.92)';
  fillWorldPolygon(overlay, polygons.forward, camera);
  overlay.restore();
}

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.overlay = document.createElement('canvas');
    this.overlayContext = this.overlay.getContext('2d');
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.resize();
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const canvas of [this.canvas, this.overlay]) {
      canvas.width = Math.round(this.width * this.dpr);
      canvas.height = Math.round(this.height * this.dpr);
      if (canvas === this.canvas) {
        canvas.style.width = `${this.width}px`;
        canvas.style.height = `${this.height}px`;
      }
      canvas.getContext('2d').setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
  }

  render(snapshot) {
    const self = snapshot?.self;
    if (!self) {
      this.context.fillStyle = '#061012';
      this.context.fillRect(0, 0, this.width, this.height);
      return;
    }

    const camera = {
      x: self.x,
      y: self.y,
      width: this.width,
      height: this.height,
    };
    const context = this.context;
    context.clearRect(0, 0, this.width, this.height);
    drawFloor(context, camera, snapshot.map);
    drawWalls(context, camera, snapshot.map?.walls);
    for (const exit of snapshot.exits ?? []) drawExit(context, camera, exit);
    for (const mission of snapshot.missions ?? []) drawMission(context, camera, mission);
    for (const chair of snapshot.chairs ?? []) drawChair(context, camera, chair);
    for (const noise of snapshot.noises ?? []) drawNoise(context, camera, noise);
    for (const player of snapshot.players ?? []) drawPlayer(context, camera, player, self.id);

    const overlay = this.overlayContext;
    overlay.clearRect(0, 0, this.width, this.height);
    overlay.fillStyle = self.role === 'teacher' ? 'rgba(1,7,8,.69)' : 'rgba(1,7,8,.78)';
    overlay.fillRect(0, 0, this.width, this.height);
    cutVision(overlay, self, camera, snapshot.map?.walls);
    context.drawImage(this.overlay, 0, 0, this.overlay.width, this.overlay.height, 0, 0, this.width, this.height);

    context.fillStyle = 'rgba(226,232,215,.52)';
    context.font = '600 10px system-ui';
    context.textAlign = 'left';
    context.fillText(snapshot.map?.name ?? '학교 본관', 18, this.height - 18);
  }
}
