'use strict';

// Use device-independent pixels. Preserve the preview's 5:16 shape on shorter work areas.
function placement(area, point) {
  const unit = Math.max(1, Math.floor(Math.min(80, (area.width - 24) / 5, (area.height - 24) / 16)));
  const width = unit * 5;
  const height = unit * 16;
  const bounded = (n, min, max) => Math.min(max, Math.max(min, Math.round(n)));
  const x = Number.isFinite(point?.x) ? point.x : area.x + area.width - width - 16;
  const y = Number.isFinite(point?.y) ? point.y : area.y + (area.height - height) / 2;
  return {
    width, height,
    x: bounded(x, area.x, area.x + area.width - width),
    y: bounded(y, area.y, area.y + area.height - height),
  };
}

function displayFor(displays, primary, point) {
  // A previously saved position may now be occupied by an unrelated screen.
  if (Number.isSafeInteger(point?.fullscreenDisplayId)) {
    return displays.find(d => d.id === point.fullscreenDisplayId) || primary;
  }
  return displays.find(({ workArea: a }) => point?.x >= a.x && point.x < a.x + a.width &&
    point.y >= a.y && point.y < a.y + a.height) || primary;
}

function preferences(data = {}) {
  const theme = ['light', 'dark', 'system'].includes(data?.theme) ? data.theme : undefined;
  return {
    pinned: data?.pinned !== false,
    anonymous: data?.anonymous === true,
    ...(theme ? { theme } : {}),
    ...(Number.isSafeInteger(data?.fullscreenDisplayId) && data.fullscreenDisplayId !== -1
      ? { fullscreenDisplayId: data.fullscreenDisplayId } : {}),
    ...(Number.isInteger(data?.x) && Number.isInteger(data?.y) ? { x: data.x, y: data.y } : {})
  };
}

module.exports = { placement, displayFor, preferences };
