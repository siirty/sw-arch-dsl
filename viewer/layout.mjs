// Deterministic compound graph layout. Each visible container owns the space
// occupied by its descendants, so unrelated groups cannot cover its children.
const CARD_WIDTH = 230;
const CARD_HEIGHT = 82;
const GAP = 32;
const INSET = 24;

function layoutItems(items, links) {
  if (!items.length) return new Map();
  const ordered = [...items].sort((a, b) => a.id.localeCompare(b.id));
  const centers = new Map();
  const radius = Math.max(150, ordered.length * 95);
  ordered.forEach((item, index) => {
    const angle = 2 * Math.PI * index / ordered.length - Math.PI / 2;
    centers.set(item.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
  });
  const springLinks = [...links.entries()].map(([key, weight]) => {
    const [a, b] = JSON.parse(key);
    return { a, b, weight };
  });
  const sizes = new Map(ordered.map(item => [item.id, item]));
  const iterations = ordered.length > 300 ? 35 : ordered.length > 80 ? 70 : 180;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const forces = new Map(ordered.map(item => [item.id, { x: 0, y: 0 }]));
    for (let i = 0; i < ordered.length; i++) for (let j = i + 1; j < ordered.length; j++) {
      const a = ordered[i], b = ordered[j], pa = centers.get(a.id), pb = centers.get(b.id);
      let dx = pb.x - pa.x, dy = pb.y - pa.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      dx /= distance; dy /= distance;
      const repulsion = Math.min(35, 45000 / (distance * distance));
      const overlap = Math.max(0, (a.width + b.width) / 2 + GAP - Math.abs(pb.x - pa.x));
      const overlapY = Math.max(0, (a.height + b.height) / 2 + GAP - Math.abs(pb.y - pa.y));
      const push = repulsion + (overlap && overlapY ? Math.min(36, Math.min(overlap, overlapY) * .3) : 0);
      forces.get(a.id).x -= dx * push; forces.get(a.id).y -= dy * push;
      forces.get(b.id).x += dx * push; forces.get(b.id).y += dy * push;
    }
    for (const { a, b, weight } of springLinks) {
      const pa = centers.get(a), pb = centers.get(b);
      if (!pa || !pb) continue;
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const target = Math.max(220, (sizes.get(a).width + sizes.get(b).width) / 2 + 85);
      const pull = Math.max(-18, Math.min(18, (distance - target) * .014 * Math.min(2, weight)));
      forces.get(a).x += dx / distance * pull; forces.get(a).y += dy / distance * pull;
      forces.get(b).x -= dx / distance * pull; forces.get(b).y -= dy / distance * pull;
    }
    for (const item of ordered) {
      const position = centers.get(item.id), force = forces.get(item.id);
      position.x += Math.max(-28, Math.min(28, force.x - position.x * .002));
      position.y += Math.max(-28, Math.min(28, force.y - position.y * .002));
    }
  }
  // Place each rectangle below earlier collisions. A previously cleared rectangle
  // cannot become a collision again, so this does not need quadratic passes.
  const placed = [];
  for (const item of ordered) {
    const at = centers.get(item.id);
    for (;;) {
      let bottom = -Infinity;
      for (const other of placed) {
        const position = centers.get(other.id);
        // Compare against the same boundary we assign. Subtracting the
        // centers can round a just-cleared rectangle back into collision.
        const clearance = (item.height + other.height) / 2 + GAP;
        const below = position.y + clearance;
        if (Math.abs(at.x - position.x) >= (item.width + other.width) / 2 + GAP ||
            at.y <= position.y - clearance || at.y >= below) continue;
        bottom = Math.max(bottom, below);
      }
      if (bottom === -Infinity) break;
      at.y = bottom;
    }
    placed.push(item);
  }
  const left = Math.min(...ordered.map(item => centers.get(item.id).x - item.width / 2));
  const top = Math.min(...ordered.map(item => centers.get(item.id).y - item.height / 2));
  return new Map(ordered.map(item => [item.id, {
    x: centers.get(item.id).x - item.width / 2 - left,
    y: centers.get(item.id).y - item.height / 2 - top,
  }]));
}

export function layoutGraph(projection, actors = [], interactions = [], offsets = new Map()) {
  const nodes = new Map(projection.nodes.map(node => [node.entity.id, node]));
  const children = new Map();
  for (const node of projection.nodes) {
    if (!node.parent) continue;
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node.entity.id);
  }
  const descendants = new Map();
  function group(id) {
    const ids = new Set([id]);
    for (const child of children.get(id) ?? []) for (const descendant of group(child)) ids.add(descendant);
    descendants.set(id, ids);
    return ids;
  }
  const roots = projection.nodes.filter(node => !node.parent).map(node => node.entity.id);
  roots.forEach(group);
  const allLinks = [
    ...projection.edges.map(edge => [edge.from, edge.to, edge.relationships.length]),
    ...interactions.map(edge => [edge.from, edge.to, 2]),
  ];
  function linksAmong(ids) {
    const membership = new Map();
    for (const id of ids) for (const descendant of descendants.get(id) ?? [id]) membership.set(descendant, id);
    const links = new Map();
    for (const [from, to, weight] of allLinks) {
      const a = membership.get(from), b = membership.get(to);
      if (!a || !b || a === b) continue;
      const key = JSON.stringify([a, b].sort());
      links.set(key, (links.get(key) ?? 0) + weight);
    }
    return links;
  }
  const boxes = new Map();
  function measure(id) {
    const kids = children.get(id) ?? [];
    if (!kids.length) { const box = { width: CARD_WIDTH, height: CARD_HEIGHT, children: new Map() }; boxes.set(id, box); return box; }
    const items = kids.map(child => ({ id: child, ...measure(child) }));
    const placed = layoutItems(items, linksAmong(kids));
    const minWidth = Math.max(CARD_WIDTH + INSET * 2, ...items.map(item => placed.get(item.id).x + item.width + INSET * 2));
    const height = CARD_HEIGHT + INSET * 3 + Math.max(...items.map(item => placed.get(item.id).y + item.height));
    const box = { width: minWidth, height, children: placed };
    boxes.set(id, box);
    return box;
  }
  roots.forEach(measure);
  const actorIds = actors.map(actor => actor.id);
  const items = [...roots.map(id => ({ id, ...boxes.get(id) })), ...actorIds.map(id => ({ id, width: CARD_WIDTH, height: CARD_HEIGHT }))];
  const placed = layoutItems(items, linksAmong([...roots, ...actorIds]));
  const positions = new Map();
  const boundaries = new Map();
  function assign(id, x, y) {
    const box = boxes.get(id);
    positions.set(id, { x, y });
    if (box.children.size) boundaries.set(id, { x: x - INSET, y: y - INSET, width: box.width, height: box.height });
    for (const [child, local] of box.children) assign(child, x + local.x, y + CARD_HEIGHT + INSET + local.y);
  }
  for (const id of roots) { const point = placed.get(id); assign(id, point.x + 60 + INSET, point.y + 60 + INSET); }
  for (const id of actorIds) { const point = placed.get(id); positions.set(id, { x: point.x + 60, y: point.y + 60 }); }
  // Offsets belong to the dragged node. A container's offset is inherited by
  // its descendants, while a child can also be moved independently.
  for (const node of projection.nodes) {
    let dx = 0, dy = 0, current = node;
    while (current) {
      dx += offsets.get(current.entity.id)?.x ?? 0;
      dy += offsets.get(current.entity.id)?.y ?? 0;
      current = current.parent ? nodes.get(current.parent) : undefined;
    }
    const point = positions.get(node.entity.id);
    positions.set(node.entity.id, { x: point.x + dx, y: point.y + dy });
  }
  for (const id of actorIds) {
    const point = positions.get(id), offset = offsets.get(id);
    if (offset) positions.set(id, { x: point.x + offset.x, y: point.y + offset.y });
  }
  // Offsets can move a group into a sibling after the initial packing. Resolve
  // those collisions from the leaves upward, carrying each moved subtree along.
  function move(id, dx, dy) {
    const point = positions.get(id);
    positions.set(id, { x: point.x + dx, y: point.y + dy });
    for (const child of children.get(id) ?? []) move(child, dx, dy);
  }
  function rectangle(id) {
    const point = positions.get(id);
    let left = point.x, top = point.y, right = left + CARD_WIDTH, bottom = top + CARD_HEIGHT;
    for (const child of children.get(id) ?? []) {
      const box = rectangle(child);
      left = Math.min(left, box.x); top = Math.min(top, box.y);
      right = Math.max(right, box.x + box.width); bottom = Math.max(bottom, box.y + box.height);
    }
    return { x: left - INSET, y: top - INSET, width: right - left + INSET * 2, height: bottom - top + INSET * 2 };
  }
  function separate(ids) {
    const settled = [];
    for (const id of ids) {
      const box = rectangle(id);
      for (;;) {
        let push = 0;
        for (const prior of settled) {
          const other = prior.box;
          if (box.x < other.x + other.width + GAP && box.x + box.width + GAP > other.x &&
              box.y < other.y + other.height + GAP && box.y + box.height + GAP > other.y)
            push = Math.max(push, other.y + other.height + GAP - box.y);
        }
        if (!push) break;
        move(id, 0, push);
        box.y += push;
      }
      settled.push({ id, box });
    }
  }
  function resolveChildren(id) {
    for (const child of children.get(id) ?? []) resolveChildren(child);
    separate(children.get(id) ?? []);
  }
  if (offsets.size) {
    roots.forEach(resolveChildren);
    separate([...roots, ...actorIds]);
  }
  function bounds(id) {
    const point = positions.get(id);
    let left = point.x, top = point.y, right = point.x + CARD_WIDTH, bottom = point.y + CARD_HEIGHT;
    for (const child of children.get(id) ?? []) {
      const box = bounds(child);
      left = Math.min(left, box.x); top = Math.min(top, box.y);
      right = Math.max(right, box.x + box.width); bottom = Math.max(bottom, box.y + box.height);
    }
    const box = { x: left - INSET, y: top - INSET, width: right - left + INSET * 2, height: bottom - top + INSET * 2 };
    if (children.has(id)) boundaries.set(id, box);
    return children.has(id) ? box : { x: left, y: top, width: CARD_WIDTH, height: CARD_HEIGHT };
  }
  roots.forEach(bounds);
  return {
    positions, boundaries,
    width: Math.max(760, ...[...positions.values()].map(point => point.x + CARD_WIDTH + 80),
      ...[...boundaries.values()].map(box => box.x + box.width + 60)),
    height: Math.max(400, ...[...positions.values()].map(point => point.y + CARD_HEIGHT + 80),
      ...[...boundaries.values()].map(box => box.y + box.height + 60)),
  };
}
