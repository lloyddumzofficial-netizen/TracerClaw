import { artworkContours } from "./artworkContours";
import { boardElementBounds, canvasFitHeight, frameArtwork } from "./editorGeometry";

const ease = t => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;

function outline(points, width, height) {
  const vertices = points.map(([x, y]) => [x * width, y * height]);
  // Smooth at midpoints so the curve stays within the sampled image.
  const midpoint = ([x, y], [u, v]) => `${(x + u) / 2} ${(y + v) / 2}`;
  return `M${midpoint(vertices.at(-1), vertices[0])}` + vertices.map((p, i) =>
    `Q${p} ${midpoint(p, vertices[(i + 1) % vertices.length])}`).join("") + "Z";
}

function penUnit(svg, width, height) {
  return Math.min(1 / svg.getScreenCTM().a, width / 112, height / 86);
}

function placePen(pen, width, height, { x, y }, opacity, room, unit, cursor) {
  let angle = room >= 38 * unit ? Math.PI / 4 : Math.atan2(.5 - y / height, .5 - x / width);
  if (cursor) {
    // Ease the badge around the tip without delaying the tip itself.
    const previous = cursor.angle ?? angle;
    const turn = angle - previous;
    angle = previous + Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-cursor.delta / 70));
    cursor.angle = angle;
    cursor.tip = { x, y };
  }
  const dx = Math.max(18 - x / unit, Math.min((width - x) / unit - 18, 35 * Math.cos(angle)));
  const dy = Math.max(10 - y / unit, Math.min((height - y) / unit - 10, 35 * Math.sin(angle)));
  pen.setAttribute("transform", `translate(${x} ${y}) scale(${unit})`);
  pen.firstElementChild.setAttribute("transform", `rotate(${angle * 180 / Math.PI - 45})`);
  pen.lastElementChild.setAttribute("transform", `translate(${dx} ${dy})`);
  pen.style.opacity = opacity;
}

function drawStroke(path, pen, width, height, length, progress, opacity, room, start, unit, weight = 1.8, cursor) {
  // Both the line and tip travel the same arc length in image coordinates.
  const point = path.getPointAtLength(length * (start + progress));
  placePen(pen, width, height, point, opacity, room, unit, cursor);
  path.parentElement.setAttribute("stroke-width", weight * unit);
  path.setAttribute("stroke-dasharray", `${progress} ${1 - progress}`);
}

// Give each cursor its own neighbourhood. Keep reading order inside each
// group so the tips don't criss-cross the whole image between strokes.
function sourceGroups(shapes, width, height) {
  if (shapes.length === 1) return [shapes, shapes];
  const groups = Array.from({ length: Math.min(3, shapes.length) }, () => []);
  const centres = shapes.map((points, index) => ({
    index,
    x: width * points.reduce((sum, p) => sum + p[0], 0) / points.length,
    y: height * points.reduce((sum, p) => sum + p[1], 0) / points.length,
  }));
  const spread = key => {
    const values = centres.map(p => p[key]);
    return Math.max(...values) - Math.min(...values);
  };
  const axis = spread("x") > spread("y") ? "x" : "y";
  centres.sort((a, b) => a[axis] - b[axis]);
  centres.forEach(({ index }, i) => groups[Math.floor(i * groups.length / shapes.length)].push(index));
  return groups.map(group => group.sort((a, b) => a - b).map(index => shapes[index]));
}

function cameraFor(board) {
  const matrix = new DOMMatrix(board.style.transform);
  return { x: matrix.e, y: matrix.f, zoom: matrix.a };
}

// Build just the active layer's inner rim. No pixel reads, including on
// display-only storage URLs. The original image is never filtered or edited.
export function layerLight(canvas, image, svg, ink, whiteMatte) {
  if (!canvas || !image.naturalWidth) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const scale = 768 / Math.max(image.naturalWidth, image.naturalHeight);
  const w = canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const outline = svg?.querySelector("[data-completed]")?.getAttribute("d");
  if (whiteMatte && outline) {
    ctx.scale(w / image.naturalWidth, h / image.naturalHeight);
    ctx.fill(new Path2D(outline), "evenodd");
    ctx.resetTransform();
  } else {
    ctx.drawImage(image, 0, 0, w, h);
  }

  const x = (ink?.x ?? 0) * w, y = (ink?.y ?? 0) * h;
  const width = (ink?.width ?? 1) * w, height = (ink?.height ?? 1) * h;
  // Subtract a softened copy of the silhouette. Only its shadow lands on
  // the canvas, so holes and the transparent area outside stay clear.
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.shadowColor = "#F4F4F1";
  ctx.shadowBlur = Math.max(2, Math.min(width, height) * .13);
  ctx.shadowOffsetX = -2 * w;
  ctx.drawImage(canvas, 2 * w, 0);
  ctx.restore();
  ctx.drawImage(canvas, 0, 0);

  const palette = getComputedStyle(canvas);
  const rainbow = ctx.createLinearGradient(x, y, x + width, y + height);
  ["blue", "mint", "gold", "pink", "blue"].forEach((colour, i) =>
    rainbow.addColorStop(i / 4, palette.getPropertyValue(`--wave-${colour}`).trim()));
  ctx.globalCompositeOperation = "source-atop";
  return t => {
    ctx.fillStyle = rainbow;
    ctx.fillRect(0, 0, w, h);
    const crest = y + height * (t * 1.5 - .25);
    const wave = ctx.createLinearGradient(x, crest - height * .2, x + width * .08, crest + height * .2);
    wave.addColorStop(0, "transparent");
    wave.addColorStop(.5, "#F4F4F1CE");
    wave.addColorStop(1, "transparent");
    ctx.fillStyle = wave;
    ctx.fillRect(0, 0, w, h);
    canvas.style.opacity = .92 * (t < .36 ? ease(t / .36) : 1 - ease((t - .36) / .64));
  };
}

// Keep the real editor camera (including resize/fit) underneath the tour.
// Return to that camera only after the last layer has been revealed.
function moveCamera(board, from, to, t, distance, size) {
  const p = ease(t);
  const scale = mix(from.zoom, to.zoom, p);
  const zoom = scale * (1 - distance * Math.sin(Math.PI * p) ** 2);
  const x = mix(size.width / 2, mix(from.x, to.x, p), zoom / scale);
  const y = mix(size.height / 2, mix(from.y, to.y, p), zoom / scale);
  board.style.setProperty("--trace-camera", `translate(${x}px, ${y}px) scale(${zoom})`);
}

// One timeline owns the camera, pen and opacity. It never starts a second
// piece on a timer or charges time spent waiting on a late image to a stroke.
export function createTraceSequence(board, viewport, onStep, finish = () => {}) {
  let frame, disposed = false, origin, begin, camera, focusedBounds;
  const results = new Promise(resolve => { begin = resolve; });
  const size = () => ({ width: viewport.clientWidth, height: canvasFitHeight(viewport) });
  const resize = new ResizeObserver(() => {
    if (!focusedBounds) return;
    const view = size();
    camera = frameArtwork(focusedBounds, view, 3.5) || camera;
    moveCamera(board, camera, camera, 1, 0, view);
  });
  const nextFrame = () => new Promise(resolve => { frame = requestAnimationFrame(resolve); });

  async function animate(duration, render, source = false) {
    let elapsed = 0, last = performance.now();
    while (!disposed && elapsed < duration) {
      const now = await nextFrame();
      // Finish the current source outline when the server responds. Never
      // jump to the end of a stroke after a hidden tab or a long frame.
      const delta = Math.min(50, Math.max(0, now - last));
      elapsed = Math.min(duration, elapsed + delta * (source && origin ? 2 : 1));
      last = now;
      render(elapsed / duration);
    }
  }

  async function trace(svg, shapes, duration, source = false) {
    const image = svg.previousElementSibling;
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height) return;
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const tracks = svg.querySelectorAll("[data-track]");
    if (!shapes.length) {
      // A scan indicates activity on flat or display-only images without
      // inventing an object boundary. Keep clear of the status at the bottom.
      const scan = svg.querySelector("[data-scan]");
      const pens = Array.from(tracks).slice(0, source && viewport ? 2 : tracks.length)
        .map(track => track.querySelector("[data-pen]"));
      let down = true;
      do {
        await animate(source ? 1900 : duration * .6, t => {
          const y = height * mix(.14, .81, ease(down ? t : 1 - t));
          const unit = penUnit(svg, width, height);
          pens.forEach((pen, index) => placePen(pen, width, height,
            { x: width * (index + .5) / pens.length, y }, 1, Infinity, unit));
          // The source already has a full-height CSS sweep.
          if (scan) {
            scan.setAttribute("transform", `translate(0 ${y})`);
            scan.setAttribute("stroke-width", unit);
            scan.style.opacity = .48;
          }
        }, source);
        down = !down;
      } while (source && !origin && !disposed);
      return;
    }
    if (source) {
      const groups = sourceGroups(shapes, width, height);
      // On simple garment panels share the largest real contour between
      // extra pens. Each pen draws a distinct arc, even on a single shape.
      if (!viewport && groups.length < tracks.length) groups.push(groups[0]);
      const cursors = groups.map((group, i) => ({
        line: tracks[i].querySelector("[data-line]"),
        pen: tracks[i].querySelector("[data-pen]"),
        trail: tracks[i].querySelector("[data-completed]"),
        paths: group.map(points => outline(points, width, height)),
        parts: groups.filter(other => other === group).length,
        index: groups.slice(0, i).filter(other => other === group).length,
        step: -1, progress: 1,
      }));
      // Advance every tip and its stroke in the same frame. At a handoff,
      // fade only the previous outline, never the current stroke.
      let now = performance.now(), last = now, finishing = 0;
      while (!disposed) {
        const delta = Math.min(32, Math.max(0, now - last));
        if (origin) finishing = Math.min(1, finishing + delta / 320);
        const unit = penUnit(svg, width, height);
        for (const cursor of cursors) {
          const { line, pen, trail, paths } = cursor;
          const span = 1 / cursor.parts;
          cursor.delta = delta;
          if (cursor.progress === 1) {
            if (origin) continue;
            if (cursor.step >= 0) {
              trail.setAttribute("d", line.getAttribute("d"));
              trail.setAttribute("stroke-dashoffset", -cursor.start);
              trail.setAttribute("stroke-dasharray", `${span} ${1 - span}`);
            }
            cursor.step++;
            cursor.start = ((cursor.step + cursor.index) % cursor.parts) * span;
            line.setAttribute("d", paths[cursor.step % paths.length]);
            line.setAttribute("stroke-dashoffset", -cursor.start);
            cursor.length = line.getTotalLength();
            const box = line.getBBox();
            cursor.room = Math.min(width - box.x - box.width, height - box.y - box.height);
            cursor.duration = Math.min(2100, 650 + 1500 * cursor.length * span / (width + height));
            // A repeated contour continues exactly where the previous stroke ended.
            cursor.lead = cursor.step && paths.length === 1 ? 0 : Math.min(span * .25, 6 * unit / cursor.length);
            cursor.progress = 0;
            if (cursor.step && paths.length > 1) {
              const from = cursor.tip;
              const to = line.getPointAtLength(cursor.lead * cursor.length);
              const distance = Math.hypot(to.x - from.x, to.y - from.y) / unit;
              cursor.travel = { from, to, elapsed: 0, duration: Math.min(540, 140 + distance * .9) };
              pen.setAttribute("data-lifted", "");
              trail.style.opacity = 1;
              line.setAttribute("stroke-dasharray", "0 1");
            }
          }
          // Lift between disconnected contours. Keep the finished outline visible
          // and move without drawing a connector through the artwork.
          if (cursor.travel) {
            const travel = cursor.travel;
            travel.elapsed += delta;
            if (travel.elapsed < travel.duration) {
              const p = ease(travel.elapsed / travel.duration);
              placePen(pen, width, height, {
                x: mix(travel.from.x, travel.to.x, p),
                y: mix(travel.from.y, travel.to.y, p),
              }, 1, cursor.room, unit, cursor);
              continue;
            }
            cursor.travel = null;
            pen.removeAttribute("data-lifted");
          }
          cursor.progress = Math.min(1, cursor.progress + delta * (1 + ease(finishing)) / cursor.duration);
          const t = cursor.progress;
          const progress = mix(cursor.lead, span, mix(t, ease(t), .8));
          trail.style.opacity = 1 - ease(Math.min(1, t * cursor.duration / 220));
          drawStroke(line, pen, width, height, cursor.length, progress, 1, cursor.room, cursor.start, unit, 2.2, cursor);
        }
        if (origin && cursors.every(cursor => cursor.progress === 1)) return;
        last = now;
        now = await nextFrame();
      }
      return;
    }

    // Revealed layers remain sequential. Keep their finished strokes until paint.
    const pen = tracks[0].querySelector("[data-pen]");
    const line = tracks[0].querySelector("[data-line]");
    const completed = tracks[0].querySelector("[data-completed]");
    const weight = shapes.reduce((sum, points) => sum + Math.sqrt(points.length), 0);
    for (const [index, points] of shapes.entries()) {
      if (disposed) return;
      const d = outline(points, width, height);
      line.setAttribute("d", d);
      const length = line.getTotalLength();
      const box = line.getBBox();
      const room = Math.min(width - box.x - box.width, height - box.y - box.height);
      const time = Math.max(Math.min(145, 1600 / shapes.length), duration * Math.sqrt(points.length) / weight);
      const draw = t => drawStroke(line, pen, width, height, length,
        mix(t, ease(t), .7), Math.min(1, t * 10), room, 0, penUnit(svg, width, height));
      draw(0);
      await animate(time, draw);
      await animate(index === shapes.length - 1 ? 155 : Math.min(85, 850 / shapes.length), t => {
        pen.style.opacity = 1 - ease(t);
      });
      completed.setAttribute("d", (completed.getAttribute("d") || "") + d);
      line.removeAttribute("d");
    }
  }

  async function play() {
    const source = board.querySelector('[data-trace="source"]');
    if (source) {
      const image = source.previousElementSibling;
      // A signed URL can fail its first CORS load and then succeed on the
      // display-only retry. "complete" is true on the failed attempt as well.
      while (!origin && !image.naturalWidth) await nextFrame();
      if (!origin && image.naturalWidth) await trace(source, artworkContours(image, true).paths, 0, true);
    }
    // Standalone garment previews only loop the source until unmount.
    if (!viewport) return;
    await results;
    if (disposed) return;
    // Finish the source contours first. Ease out from the current brightness
    // before moving the camera, even if the first cutout loads immediately.
    const glow = board.querySelector("[data-trace-glow]");
    if (glow) {
      const brightness = Number(getComputedStyle(glow).opacity);
      glow.dataset.finishing = "";
      glow.style.opacity = brightness;
      await animate(560, t => {
        glow.style.opacity = t < .36
          ? mix(brightness, 1, ease(t / .36))
          : 1 - ease((t - .36) / .64);
      });
      if (disposed) return;
    }
    const tiles = [...board.querySelectorAll('[data-trace="layer"]')]
      .filter(svg => svg.parentElement.offsetWidth > 0);
    const pace = Math.max(.62, 1 - Math.max(0, tiles.length - 5) * .04);
    camera = origin;
    for (const [index, svg] of tiles.entries()) {
      if (disposed) return;
      const tile = svg.parentElement;
      const image = svg.previousElementSibling;
      while (!image.complete) await nextFrame();
      const { paths, bounds: ink, whiteMatte } = image.naturalWidth ? artworkContours(image, false) : { paths: [] };
      const bounds = boardElementBounds(tile);
      if (ink) {
        bounds.x += ink.x * bounds.width;
        bounds.y += ink.y * bounds.height;
        bounds.width *= ink.width;
        bounds.height *= ink.height;
      }
      const from = camera;
      const focus = Number(svg.dataset.index);
      focusedBounds = null;
      onStep({ focus, shown: focus });
      tile.dataset.reveal = "focus";
      // Pull back farther when wrapping to a new row, so a wide wordmark
      // doesn't fling the camera several screens sideways at full zoom.
      const view = size();
      const travel = Math.hypot(
        (from.x + from.zoom * (bounds.x + bounds.width / 2) - view.width / 2) / view.width,
        (from.y + from.zoom * (bounds.y + bounds.height / 2) - view.height / 2) / view.height,
      );
      const distance = Math.min(1, Math.max(0, (travel - .65) / 1.6));
      const moveTime = (680 + 370 * distance) * (index === 0 ? 1 : pace);
      await animate(moveTime, t => {
        const view = size();
        camera = frameArtwork(bounds, view, 3.5) || from;
        moveCamera(board, from, camera, t, .29 + .4 * distance, view);
        if (source && !index) source.style.opacity = 1 - ease(t);
      });
      focusedBounds = bounds;
      tile.dataset.reveal = "trace";
      await trace(svg, paths, 1040 * pace);
      if (disposed) return;
      const canvas = tile.querySelector("[data-layer-glow]");
      const light = layerLight(canvas, image, svg, ink, whiteMatte);
      tile.dataset.reveal = "paint";
      onStep({ focus, shown: focus + 1 });
      // Reuse the fade and hold interval. The light clears before the next zoom.
      await animate(720 * pace, t => {
        const opacity = ease(Math.min(1, t * 2));
        image.style.opacity = opacity;
        svg.style.opacity = 1 - opacity;
        light?.(t);
      });
      if (canvas) canvas.width = canvas.height = 1;
      tile.dataset.reveal = "done";
      image.style.removeProperty("opacity");
    }
    focusedBounds = null;
    onStep({ focus: -1, shown: Infinity });
    await animate(680, t => moveCamera(board, camera, cameraFor(board), t, 0, size()));
    if (!disposed) finish();
  }

  play().catch(() => { if (!disposed) finish(); });
  return {
    reveal() {
      origin = cameraFor(board);
      resize.observe(viewport);
      moveCamera(board, origin, origin, 0, 0, size());
      begin();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      board.style.removeProperty("--trace-camera");
      for (const tile of board.querySelectorAll("[data-reveal]")) {
        delete tile.dataset.reveal;
        tile.querySelector("img")?.style.removeProperty("opacity");
      }
    },
  };
}
