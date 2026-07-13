const EPSILON = 1e-9;
const DEFAULT_CELL_SIZE = 20;

function isFinitePoint(point) {
  return point
    && Number.isFinite(point.x)
    && Number.isFinite(point.y);
}

function validBounds(bounds) {
  return bounds
    && Number.isFinite(bounds.x)
    && Number.isFinite(bounds.y)
    && Number.isFinite(bounds.width)
    && Number.isFinite(bounds.height)
    && bounds.width > 0
    && bounds.height > 0;
}

function inBounds(point, bounds) {
  return point.x >= bounds.x - EPSILON
    && point.x <= bounds.x + bounds.width + EPSILON
    && point.y >= bounds.y - EPSILON
    && point.y <= bounds.y + bounds.height + EPSILON;
}

function expandObstacle(obstacle, padding) {
  if (
    !obstacle
    || !Number.isFinite(obstacle.x)
    || !Number.isFinite(obstacle.y)
    || !Number.isFinite(obstacle.width)
    || !Number.isFinite(obstacle.height)
  ) {
    return null;
  }

  const oppositeX = obstacle.x + obstacle.width;
  const oppositeY = obstacle.y + obstacle.height;

  return {
    left: Math.min(obstacle.x, oppositeX) - padding,
    right: Math.max(obstacle.x, oppositeX) + padding,
    top: Math.min(obstacle.y, oppositeY) - padding,
    bottom: Math.max(obstacle.y, oppositeY) + padding,
  };
}

function pointBlocked(point, obstacles) {
  return obstacles.some((obstacle) => (
    point.x >= obstacle.left - EPSILON
    && point.x <= obstacle.right + EPSILON
    && point.y >= obstacle.top - EPSILON
    && point.y <= obstacle.bottom + EPSILON
  ));
}

function segmentIntersectsRectangle(start, end, rectangle) {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  let minimumTime = 0;
  let maximumTime = 1;

  for (const [origin, delta, minimum, maximum] of [
    [start.x, deltaX, rectangle.left, rectangle.right],
    [start.y, deltaY, rectangle.top, rectangle.bottom],
  ]) {
    if (Math.abs(delta) <= EPSILON) {
      if (origin < minimum - EPSILON || origin > maximum + EPSILON) {
        return false;
      }
      continue;
    }

    let entryTime = (minimum - origin) / delta;
    let exitTime = (maximum - origin) / delta;
    if (entryTime > exitTime) [entryTime, exitTime] = [exitTime, entryTime];

    minimumTime = Math.max(minimumTime, entryTime);
    maximumTime = Math.min(maximumTime, exitTime);
    if (minimumTime > maximumTime + EPSILON) return false;
  }

  return maximumTime >= -EPSILON && minimumTime <= 1 + EPSILON;
}

function segmentClear(start, end, obstacles) {
  return !obstacles.some((obstacle) => (
    segmentIntersectsRectangle(start, end, obstacle)
  ));
}

function axisPositions(origin, length, cellSize) {
  const end = origin + length;
  const positions = [origin];

  for (let position = origin + cellSize; position < end - EPSILON; position += cellSize) {
    positions.push(position);
  }

  if (Math.abs(positions.at(-1) - end) > EPSILON) positions.push(end);
  return positions;
}

function distance(first, second) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function nodeKey(column, row) {
  return `${column},${row}`;
}

function connectionCandidates(point, nodes, obstacles, cellSize) {
  const nearbyRadius = cellSize * 1.6;
  const visible = nodes
    .map((node) => ({ node, distance: distance(point, node) }))
    .filter(({ node, distance: nodeDistance }) => (
      nodeDistance <= nearbyRadius + EPSILON
      && segmentClear(point, node, obstacles)
    ))
    .sort((first, second) => first.distance - second.distance);

  if (visible.length > 0) return visible;

  return nodes
    .map((node) => ({ node, distance: distance(point, node) }))
    .sort((first, second) => first.distance - second.distance)
    .filter(({ node }) => segmentClear(point, node, obstacles))
    .slice(0, 8);
}

function reconstructPath(cameFrom, nodesByKey, finalKey) {
  const path = [];
  let currentKey = finalKey;

  while (currentKey !== null) {
    path.push(nodesByKey.get(currentKey));
    currentKey = cameFrom.get(currentKey) ?? null;
  }

  return path.reverse();
}

function withoutConsecutiveDuplicates(points) {
  return points.filter((point, index) => {
    if (index === 0) return true;
    const previous = points[index - 1];
    return Math.abs(point.x - previous.x) > EPSILON
      || Math.abs(point.y - previous.y) > EPSILON;
  });
}

export function findPath(start, goal, obstacles = [], options = {}) {
  const bounds = options.bounds;
  if (
    !isFinitePoint(start)
    || !isFinitePoint(goal)
    || !validBounds(bounds)
    || !inBounds(start, bounds)
    || !inBounds(goal, bounds)
  ) {
    return [];
  }

  const cellSize = Number.isFinite(options.cellSize) && options.cellSize > 0
    ? options.cellSize
    : DEFAULT_CELL_SIZE;
  const padding = Number.isFinite(options.padding)
    ? Math.max(0, options.padding)
    : 0;
  const expandedObstacles = (Array.isArray(obstacles) ? obstacles : [])
    .map((obstacle) => expandObstacle(obstacle, padding))
    .filter(Boolean);

  if (
    pointBlocked(start, expandedObstacles)
    || pointBlocked(goal, expandedObstacles)
  ) {
    return [];
  }

  if (segmentClear(start, goal, expandedObstacles)) {
    return withoutConsecutiveDuplicates([
      { x: start.x, y: start.y },
      { x: goal.x, y: goal.y },
    ]);
  }

  const xPositions = axisPositions(bounds.x, bounds.width, cellSize);
  const yPositions = axisPositions(bounds.y, bounds.height, cellSize);
  const nodes = [];
  const nodesByKey = new Map();

  for (let row = 0; row < yPositions.length; row += 1) {
    for (let column = 0; column < xPositions.length; column += 1) {
      const node = {
        x: xPositions[column],
        y: yPositions[row],
        column,
        row,
      };
      if (pointBlocked(node, expandedObstacles)) continue;

      const key = nodeKey(column, row);
      nodes.push(node);
      nodesByKey.set(key, node);
    }
  }

  const startConnections = connectionCandidates(
    start,
    nodes,
    expandedObstacles,
    cellSize,
  );
  const goalConnections = connectionCandidates(
    goal,
    nodes,
    expandedObstacles,
    cellSize,
  );
  if (startConnections.length === 0 || goalConnections.length === 0) return [];

  const goalKeys = new Set(
    goalConnections.map(({ node }) => nodeKey(node.column, node.row)),
  );
  const openKeys = new Set();
  const closedKeys = new Set();
  const cameFrom = new Map();
  const costs = new Map();

  for (const connection of startConnections) {
    const key = nodeKey(connection.node.column, connection.node.row);
    const previousCost = costs.get(key) ?? Number.POSITIVE_INFINITY;
    if (connection.distance >= previousCost) continue;

    costs.set(key, connection.distance);
    cameFrom.set(key, null);
    openKeys.add(key);
  }

  while (openKeys.size > 0) {
    let currentKey = null;
    let currentScore = Number.POSITIVE_INFINITY;

    for (const key of openKeys) {
      const node = nodesByKey.get(key);
      const score = costs.get(key) + distance(node, goal);
      if (score < currentScore) {
        currentKey = key;
        currentScore = score;
      }
    }

    if (goalKeys.has(currentKey)) {
      const gridPath = reconstructPath(cameFrom, nodesByKey, currentKey)
        .map(({ x, y }) => ({ x, y }));
      return withoutConsecutiveDuplicates([
        { x: start.x, y: start.y },
        ...gridPath,
        { x: goal.x, y: goal.y },
      ]);
    }

    openKeys.delete(currentKey);
    closedKeys.add(currentKey);
    const current = nodesByKey.get(currentKey);

    for (const [columnOffset, rowOffset] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const neighborKey = nodeKey(
        current.column + columnOffset,
        current.row + rowOffset,
      );
      const neighbor = nodesByKey.get(neighborKey);
      if (
        !neighbor
        || closedKeys.has(neighborKey)
        || !segmentClear(current, neighbor, expandedObstacles)
      ) {
        continue;
      }

      const tentativeCost = costs.get(currentKey) + distance(current, neighbor);
      if (tentativeCost >= (costs.get(neighborKey) ?? Number.POSITIVE_INFINITY)) {
        continue;
      }

      costs.set(neighborKey, tentativeCost);
      cameFrom.set(neighborKey, currentKey);
      openKeys.add(neighborKey);
    }
  }

  return [];
}
