// Track the local color transition inward across a narrow strip. Fit a line
// through those observations, stopping at corners and unrelated colors.
function edgeSlopes({ data, edge, inward, stride, height, channels, cols }) {
  const depth = Math.min(12, Math.floor((cols - 1) / 4));
  const slopes = new Float32Array(height);
  function distance(a, b) {
    let delta = 0;
    for (let c = 0; c < channels; c++) delta += Math.abs(data[a + c] - data[b + c]);
    return delta;
  }
  function direction(y) {
    const start = edge + (y - 3) * stride;
    // A fractional shift can change both edges of a narrow, bright stripe.
    // Scale the match tolerance to the local contrast so a valid diagonal
    // isn't rejected as a corner before the line fit has enough samples.
    let variation = 0;
    for (let i = 1; i < 6; i++) variation += distance(start + i * stride, start + (i - 1) * stride);
    const tolerance = Math.max(450, 0.7 * variation);
    let sum = 0, weight = 0, count = 0, totalShift = 0;
    for (let d = 1; d <= depth * 2; d++) {
      const predicted = weight ? Math.round(d * sum / weight) : 0;
      const radius = d <= 2 ? 6 : 3;
      const min = Math.max(3 - y, predicted - radius);
      const max = Math.min(height - 3 - y, predicted + radius);
      let best = Infinity, shift = 0;
      for (let dy = min; dy <= max; dy++) {
        const other = start + d * inward + dy * stride;
        let error = Math.abs(dy - predicted) * 4;
        for (let i = 0; i < 6 && error < best; i++) {
          error += distance(start + i * stride, other + i * stride);
        }
        if (error < best) {
          best = error;
          shift = dy;
        }
      }
      if (best > tolerance) break;
      sum += shift * d;
      weight += d * d;
      count++;
      totalShift += shift;
    }
    // With enough matches, allow a subpixel intercept. Forcing the fit
    // through a rounded edge sample biases the angle across a wide margin.
    if (count >= 8) {
      const meanDepth = (count + 1) / 2;
      return -(sum - meanDepth * totalShift) / (weight - count * meanDepth ** 2);
    }
    return weight >= 14 ? -sum / weight : null;
  }
  const lines = [];
  // A soft transition covers more samples in high-resolution artwork.
  const minContrast = Math.max(9, Math.min(24, 30000 / height));
  for (let y = 3; y < height - 3; y++) {
    const p = edge + y * stride;
    const contrast = distance(p, p - stride);
    if (contrast < minContrast || contrast < distance(p, p + stride) || contrast < distance(p - stride, p - 2 * stride)) continue;
    lines.push({ y, slope: direction(y) });
  }
  let last = -1;
  for (const [i, line] of lines.entries()) {
    const { y } = line;
    // Lack of a reliable fit is different from a measured horizontal edge.
    // A narrow stroke can have one side aliased away on the analysis grid.
    const nearby = lines.slice(Math.max(0, i - 4), i + 5).filter(row => row.slope !== null);
    const partner = nearby.find(row => Math.abs(row.y - y) <= 3);
    let slope = line.slope ?? partner?.slope ?? 0;
    // Repeating motifs can match a neighboring stripe. Prefer the local
    // median when an isolated slope would cut across adjacent strokes.
    const neighbors = nearby
      .filter(row => Math.abs(row.y - y) < depth * 4)
      .map(row => row.slope).sort((a, b) => a - b);
    const median = neighbors[Math.floor(neighbors.length / 2)];
    if (neighbors.length >= 3 && Math.abs(median - slope) > 0.95) slope = median;
    if (last < 0) slopes.fill(slope, 0, y);
    else for (let row = last + 1; row < y; row++) {
      slopes[row] = slopes[last] + (slope - slopes[last]) * (row - last) / (y - last);
    }
    slopes[y] = slope;
    last = y;
  }
  if (last >= 0) slopes.fill(slopes[last], last + 1);
  for (const line of lines) line.slope ??= slopes[line.y];
  return { slopes, lines };
}

// A good fit over a few pixels can just be a speck on a dark background.
// Follow each candidate back into the crop and look for sustained contrast
// in the same direction, independent of how well its background matches.
function measureSupport({ data, height, cols, channels, edge, stride, inward }, lines) {
  const depth = Math.min(20, cols - 1);
  for (const line of lines) {
    const { y, slope } = line;
    const p = edge + y * stride;
    let channel = 0, contrast = 0;
    for (let c = 0; c < channels; c++) {
      const change = data[p + c] - data[p + c - stride];
      if (Math.abs(change) > Math.abs(contrast)) {
        channel = c;
        contrast = change;
      }
    }
    const sign = Math.sign(contrast);
    const threshold = Math.max(16, Math.abs(contrast) * 0.32);
    let support = 0;
    for (let x = 1; x <= depth; x++) {
      const row = y - Math.round(slope * x);
      if (row < 2 || row + 1 >= height) break;
      const q = edge + row * stride + x * inward + channel;
      for (let r = q - stride; r <= q + stride; r += stride) {
        if ((data[r] - data[r - stride]) * sign >= threshold) {
          support++;
          break;
        }
      }
    }
    line.strength = support >= 0.7 * depth && support >= 8 ? Math.abs(contrast) : 0;
  }
}

// Some trim contains a repeated motif (e.g. woven geometric bands).
// Only tile between two verified parallel edges when two displaced strips
// of the actual print agree. Use their measured slopes, not interpolated ones.
function repeatBands({ data, height, cols, channels, stride, edge, inward }, lines) {
  const limit = Math.min(128, Math.floor((cols - 6) / 2));
  const minPeriod = Math.max(8, Math.round(height / 140));
  const repeats = [];
  let budget = 2_000_000;
  for (let i = 0; i + 4 < lines.length && budget > 0; i++) {
    if (!lines[i].strength) continue;
    const top = lines[i].y;
    for (let j = Math.min(i + 14, lines.length - 1); j >= i + 4; j--) {
      if (!lines[j].strength) continue;
      const bottom = lines[j].y;
      const size = bottom - top;
      if (size < 16 || size > 512 || Math.abs(lines[i].slope - lines[j].slope) > 0.08) continue;
      const slope = (lines[i].slope + lines[j].slope) / 2;
      let best = 5, match;
      for (let dx = minPeriod; dx <= limit && budget > 0; dx++) {
        const dy = Math.round(dx * slope);
        if (top - 2 * dy < 0 || bottom - 2 * dy > height) break;
        let error = 0;
        const count = size * 6 * channels * 2;
        const offset = dx * inward - dy * stride;
        for (let y = top; y < bottom && error < best * count; y++) {
          const a = edge + y * stride;
          for (let col = 0; col < 6; col++) {
            for (let c = 0; c < channels; c++) {
              const p = a + col * inward + c;
              error += Math.abs(data[p] - data[p + offset]) + Math.abs(data[p] - data[p + 2 * offset]);
            }
          }
          budget -= 6;
        }
        if (error / count < best) {
          best = error / count;
          match = { dx, dy };
        }
      }
      if (!match) continue;
      // A flat swath can match every offset. Require a distinct half-
      // period as well, or isolated specks will repeat across the margin.
      let variation = 0;
      const half = Math.floor(match.dx / 2) * inward - Math.round(match.dy / 2) * stride;
      for (let y = top; y < bottom; y++) {
        const p = edge + y * stride;
        for (let c = 0; c < channels; c++) variation += Math.abs(data[p + c] - data[p + half + c]);
      }
      if (variation < size * channels * Math.max(6, best * 2)) continue;
      repeats.push({ ...match, top, bottom });
      i = j;
      break;
    }
  }
  return repeats;
}

// A two-column racing check may have no complete horizontal repeat. Verify
// alternating ink on both axes and measure the part of a cell left at the cut.
function checkBands({ data, height, cols, channels, stride, edge, inward }, lines) {
  const bands = new Array(height);
  const index = (x, y) => edge + x * inward + y * stride;
  function matches(p, q) {
    for (let c = 0; c < channels; c++) if (Math.abs(data[p + c] - data[q + c]) > 24) return false;
    return true;
  }
  for (let i = 0; i + 3 < lines.length; i++) {
    const { y, slope } = lines[i];
    if (Math.abs(slope) > 0.08) continue;
    // Allow a couple of extra edges inside a cell (e.g. print under the checks).
    for (let j = i + 1; j <= i + 3; j++) {
      const size = lines[j].y - y;
      if (size < 4 || size * 2 > cols || y + 3 * size > height || y < size / 2) continue;
      const cy = y + Math.floor(size / 2);
      const ink = index(0, cy);
      const color = index(0, cy - size);
      if (matches(ink, color)) continue;
      const phase = (x, mid) => matches(index(x, mid), ink) &&
        !matches(index(x, mid + size), ink) && matches(index(x, mid + 2 * size), ink);
      if (!phase(0, cy)) continue;
      let first = 1;
      while (first < size * 1.25 && phase(first, cy)) first++;
      const next = first + Math.floor(size / 2);
      if (first >= size * 1.25 || !phase(next, cy - size)) continue;
      let end = next;
      while (end < Math.min(cols, first + size * 1.3) && phase(end, cy - size)) end++;
      const step = end - first;
      if (Math.abs(step - size) > Math.max(1, size * 0.2)) continue;
      if (Math.abs(first - step) <= step * 0.14) first = step;
      const top = Math.max(0, y - size);
      let bottom = y;
      let hits = 0, samples = 0;
      // Center points alone also match overlapping feathers and narrow
      // hatching. Verify both colors across the interior of each cell.
      for (let k = -1; cy + k * size < height; k++) {
        const mid = cy + k * size;
        if (!matches(index(k % 2 ? next : 0, mid), ink) ||
            matches(index(k % 2 ? 0 : next, mid), ink)) break;
        for (const offset of [-0.25, 0, 0.25]) {
          const row = mid + Math.round(offset * size);
          if (row < 0 || row >= height) continue;
          for (const fraction of [0.25, 0.5, 0.75]) {
            const a = Math.floor(first * fraction);
            const b = first + Math.floor(step * fraction);
            if (matches(index(a, row), ink) === (k % 2 === 0)) hits++;
            if (matches(index(b, row), ink) === (k % 2 !== 0)) hits++;
            samples += 2;
          }
        }
        bottom = Math.min(height, mid + Math.ceil(size / 2));
      }
      if (bottom - top < 4 * size || hits < samples * 0.8) continue;
      bands.fill({ first, step, ink, color, next }, top, bottom);
      while (i + 1 < lines.length && lines[i + 1].y < bottom) i++;
      break;
    }
  }
  return bands;
}

// Only supported contours steer texture. Weight nearby edges by contrast,
// and use a shallower strip for dense line work to avoid duplicating motifs.
function textureDirections(lines, height, span) {
  const angles = new Float32Array(height);
  const detail = new Float32Array(height);
  const radius = Math.max(12, Math.min(36, span));
  const visible = lines.filter(line => line.strength && Math.abs(line.slope) <= 1.8);
  const guides = visible.filter((line, i) => [visible[i - 1], visible[i + 1]].some(other =>
    other && Math.abs(line.y - other.y) <= radius && Math.abs(line.slope - other.slope) <= 0.36
  ));
  let previous = -1;
  for (let y = 0, start = 0; y < height; y++) {
    while (start < guides.length && guides[start].y < y - radius) start++;
    let sum = 0, weight = 0;
    for (let i = start; i < guides.length && guides[i].y <= y + radius; i++) {
      const line = guides[i];
      const w = line.strength * (1 - Math.abs(line.y - y) / radius) ** 2;
      sum += w * line.slope;
      weight += w;
    }
    if (weight < 30) continue;
    angles[y] = sum / weight;
    detail[y] = Math.min(1, weight / 175);
    // Interpolate between measured directions, not between them and zero.
    if (previous < 0) angles.fill(angles[y], 0, y);
    else for (let j = previous + 1; j < y; j++) {
      angles[j] = angles[previous] + (angles[y] - angles[previous]) * (j - previous) / (y - previous);
    }
    previous = y;
  }
  if (previous >= 0) angles.fill(angles[previous], previous + 1);
  // Limit changes in sampling depth between adjacent rows.
  const rate = 0.6 / span;
  for (let y = 1; y < height; y++) detail[y] = Math.max(detail[y], detail[y - 1] - rate);
  for (let y = height - 2; y >= 0; y--) detail[y] = Math.max(detail[y], detail[y + 1] - rate);
  const first = guides[0]?.y ?? 0;
  const last = guides.at(-1)?.y ?? height - 1;
  return {
    angles, detail,
    // Allow a small buffer for antialiasing at the outermost contours.
    start: first > span && angles[first] < 0 ? first - 4 : -Infinity,
    end: height - last > span && angles[last] > 0 ? last + 4 : Infinity,
    limited: new Float32Array(height),
    rows: new Float32Array(height),
    depths: new Float32Array(height),
  };
}

// Resolve each output row back to the seam, then into the printed strip.
// Bound slope changes in both directions so neighboring contours don't
// cross. All coordinates here are in analysis-grid units.
function projectRows(field, x, scale) {
  const { angles, detail, limited, rows, depths, start, end } = field;
  const last = angles.length - 1;
  const fullDepth = x - 1 / scale;
  const down = 0.65 / x, up = 0.82 / x;
  limited[0] = angles[0];
  for (let y = 1; y <= last; y++) {
    limited[y] = Math.min(limited[y - 1] + up, Math.max(limited[y - 1] - down, angles[y]));
  }
  let reverse = angles[last];
  for (let y = last; y >= 0; y--) {
    reverse = Math.min(reverse + down, Math.max(reverse - up, angles[y]));
    limited[y] = (limited[y] + reverse) / 2;
  }
  let row = 0;
  for (let y = 0; y <= last; y++) {
    while (row < last && row + 1 + x * limited[row + 1] <= y) row++;
    const a = limited[row];
    const delta = row === last ? 0 : limited[row + 1] - a;
    const offset = (y - row - x * a) / (1 + x * delta);
    // Outside the projected contours, sample the original texture at its
    // native scale. A nearby stripe must not shear an entire field of dots.
    if (row + offset < start || row + offset > end) {
      rows[y] = y;
      depths[y] = fullDepth;
      continue;
    }
    const t = Math.max(0, Math.min(1, offset));
    const density = detail[row] + ((detail[row + 1] ?? detail[row]) - detail[row]) * t;
    const depth = fullDepth * (1 - density * Math.min(0.65, 0.5 + 0.65 * Math.abs(a)));
    const sy = y - (x + depth) * (a + t * delta);
    // Taper at the corners. Clamping to the last pixel creates long streaks.
    rows[y] = Math.max(0.45 * y, Math.min(last - 0.45 * (last - y), sy));
    depths[y] = depth;
  }
}

// Only protect broad flat fields. A short quiet section could be the space
// between stripes. A large one should stay clear of nearby badges and faces.
function quietRows({ data, edge, inward, stride, height, channels, cols }) {
  const radius = Math.max(1, Math.round(cols * 0.036));
  const step = Math.max(1, Math.floor(radius / 4));
  const quiet = new Uint8Array(height);
  let start = 0;
  for (let y = 0; y <= height; y++) {
    const p = edge + y * stride;
    let delta = 0;
    for (let dy = -radius; dy <= radius && delta < 13; dy += step) {
      if (y + dy < 0 || y + dy >= height || y === height) continue;
      for (let x = 0; x <= radius && x < cols; x += step) {
        const q = p + dy * stride + x * inward;
        for (let c = 0; c < channels; c++) delta = Math.max(delta, Math.abs(data[p + c] - data[q + c]));
      }
    }
    if (delta < 13 && y < height) continue;
    if (y - start >= 4 * radius) quiet.fill(1, start, y);
    start = y + 1;
  }
  return quiet;
}

// A quiet or lightly textured border can hide a badge just a few pixels
// inside the crop. Stop sampling before that first sustained color break.
// Require a clean starting patch and vertical support to ignore isolated
// stars, noise, diagonal trim and the edge of a repeating texture.
function backgroundReach({ data, edge, inward, stride, height, channels, cols }, span) {
  const reach = new Uint16Array(height);
  const depth = Math.min(cols - 1, span + 3, 256);
  if (depth < 8) return reach;
  const raw = new Uint16Array(height);
  for (let y = 0; y < height; y++) {
    const start = edge + y * stride;
    let run = 0, peak = 0;
    for (let x = 1; x <= depth; x++) {
      let diff = 0;
      for (let c = 0; c < channels; c++) {
        diff = Math.max(diff, Math.abs(data[start + c] - data[start + x * inward + c]));
      }
      if (x <= 4) peak = Math.max(peak, diff);
      if (peak > 24) {
        raw[y] = 1;
        break;
      }
      run = diff > 52 ? run + 1 : 0;
      if (run === 3) {
        raw[y] = x - 4;
        break;
      }
    }
  }
  // Protect only enclosed subjects. Cutting off a contour which actually
  // reaches the seam would leave an abrupt horizontal slice in the margin.
  for (let y = 0; y < height;) {
    if (!raw[y]) { y++; continue; }
    const top = y;
    let nearest = depth;
    while (y < height && raw[y]) nearest = Math.min(nearest, raw[y++]);
    if (nearest < 3 || y - top < 6 || y - top > height * .8) continue;
    const start = edge + top * stride;
    let clean = true;
    for (let row = top; row < y && clean; row++) {
      for (let c = 0; c < channels; c++) {
        if (Math.abs(data[edge + row * stride + c] - data[start + c]) > 28) clean = false;
      }
    }
    if (clean) reach.fill(nearest, top, y);
  }
  return reach;
}

// Two steep parallel boundaries indicate a stroke that should cross the
// join. Reject busy regions and limit work on noisy or unusually large prints.
function steepStrokes(lines, span, scale) {
  const bands = [];
  for (let i = 0; i < lines.length - 1 && bands.length < 4; i++) {
    const { y, slope } = lines[i];
    if (Math.abs(slope) < 2 || lines[i].strength < 25) continue;
    for (let j = i + 1; j < lines.length && j <= i + 4; j++) {
      const dy = lines[j].y - y;
      if (dy < Math.max(4, span * 0.2) || dy > span * 1.5) continue;
      if (lines[j].strength < 25 || Math.abs(slope - lines[j].slope) > 0.45) continue;
      bands.push({ top: y * scale, bottom: lines[j].y * scale, slope: (slope + lines[j].slope) / 2 });
      i = j;
      break;
    }
  }
  return bands;
}

// A sparse edge alone is not proof of a stripe. Check that moving inward
// along the measured directions actually sees the same colors across a patch.
function flatBands({ data, edge, inward, stride, height, cols, channels }, slopes, lines) {
  if (!lines.length || lines.length >= 10 || lines.some(line => !line.strength)) return false;
  let different = 0, count = 0;
  for (let x = 2; x <= Math.min(20, cols - 1); x += 3) {
    for (let y = 0; y < height; y++) {
      const row = y - Math.round(x * slopes[y]);
      if (row < 0 || row >= height) continue;
      const p = edge + y * stride;
      const q = edge + row * stride + x * inward;
      for (let c = 0; c < channels; c++) {
        if (Math.abs(data[p + c] - data[q + c]) > 12) different++;
        count++;
      }
    }
  }
  return different < count * 0.05;
}

// On a shaded or textured field the background changes vertically. Respect
// the first sustained inward break only where several neighboring rows have
// a clean lead-in. Never flatten fine texture or project a border pixel.
function pictureDepth({ data, edge, inward, stride, height, channels, cols }, span) {
  const depth = Math.min(span, cols - 1);
  if (depth < 16) return null;
  const limits = new Float32Array(height).fill(depth);
  const stops = new Uint16Array(height);
  const lead = Math.max(8, Math.round(depth * .14));
  for (let y = 0; y < height; y++) {
    const p = edge + y * stride;
    let run = 0;
    for (let x = 1; x <= depth; x++) {
      const q = p + x * inward;
      let delta = 0;
      for (let c = 0; c < 3; c++) delta = Math.max(delta, Math.abs(data[p + c] - data[q + c]));
      if (x <= lead && delta > 32) break;
      run = delta > 58 ? run + 1 : 0;
      if (run >= 5) { stops[y] = x - 6; break; }
    }
  }
  const radius = Math.max(5, Math.round(depth * .12));
  for (let y = radius; y < height - radius; y++) {
    const stop = stops[y];
    if (!stop) continue;
    let matches = 0;
    for (let i = y - radius; i <= y + radius; i++) {
      if (stops[i] && Math.abs(stops[i] - stop) <= radius * .65) matches++;
    }
    if (matches >= radius * 1.6) limits[y] = stop;
  }
  for (let y = 1; y < height; y++) limits[y] = Math.min(limits[y], limits[y - 1] + .8);
  for (let y = height - 2; y >= 0; y--) limits[y] = Math.min(limits[y], limits[y + 1] + .8);
  return limits;
}

// Analyze a bounded grid in the original buffer. The grid only guides the
// coordinates. All colors and texture samples come from full-resolution pixels.
function analyzeSide(data, info, padding, direction, sourceWidth) {
  const { width, height, channels } = info;
  const scale = Math.max(1, Math.round(sourceWidth / 440), Math.ceil(height / 1200));
  const probe = {
    data, channels,
    edge: (direction < 0 ? padding : width - padding - 1) * channels,
    stride: width * channels * scale,
    inward: -direction * channels * scale,
    height: Math.ceil(height / scale),
    cols: Math.ceil(sourceWidth / scale),
  };
  const { slopes, lines } = edgeSlopes(probe);
  measureSupport(probe, lines);
  const span = Math.max(1, Math.round(padding / scale));
  const repeats = repeatBands(probe, lines);
  const quiet = quietRows(probe);
  let simple = flatBands(probe, slopes, lines);
  // A single bright mark between probe rows would be repeated across the
  // entire margin by the flat-fill shortcut. Check the original seam too.
  if (scale > 1) {
    for (let y = 0; y < height; y++) {
      const u = Math.floor(y / scale);
      if (!quiet[u] || y % scale === 0) continue;
      const p = probe.edge + u * probe.stride;
      const q = probe.edge + y * width * channels;
      for (let c = 0; c < channels; c++) {
        if (Math.abs(data[p + c] - data[q + c]) > 12) {
          quiet[u] = 0;
          simple = false;
          break;
        }
      }
    }
  }
  const straight = new Uint8Array(probe.height);
  // Continue flat borders alongside verified trim without spreading the
  // projection over textured backgrounds.
  for (const { top, bottom, dy } of repeats) {
    const from = Math.max(0, top - span);
    const to = Math.min(probe.height, bottom + span);
    if (dy && quiet.subarray(from, to).includes(1)) straight.fill(1, from, to);
  }
  return {
    edge: probe.edge, scale, slopes, repeats, simple,
    reach: backgroundReach(probe, span),
    limits: pictureDepth(probe, span),
    checks: checkBands(probe, lines),
    field: textureDirections(lines, probe.height, span),
    strokes: simple ? [] : steepStrokes(lines, span, scale),
    quiet, straight,
  };
}

// For an exact digital repeat, keep every original pixel and the phase at
// the crop. Verify the entire edge strip, including rows outside the motif.
function exactRepeat(data, info, edge, direction, padding, sourceWidth) {
  const { width, height, channels } = info;
  const stride = width * channels;
  const span = Math.min(sourceWidth, Math.max(64, padding * 3), 4096) * channels;
  const start = direction < 0 ? edge : edge + channels - span;
  // KMP prefix lengths in whole pixels, compatible with both canvas bytes
  // and Sharp buffers. The smallest repeat must fit at least three times.
  const prefix = new Uint16Array(span / channels);
  let period = 0;
  for (let y = 0; y < height; y++) {
    const p = start + y * stride;
    if (!period) {
      const matches = (i, j) => {
        for (let c = 0; c < channels; c++) {
          if (data[p + i * channels + c] !== data[p + j * channels + c]) return false;
        }
        return true;
      };
      for (let i = 1; i < prefix.length; i++) {
        let j = prefix[i - 1];
        while (j && !matches(i, j)) j = prefix[j - 1];
        prefix[i] = j + Number(matches(i, j));
      }
      period = span - prefix[prefix.length - 1] * channels;
      if (period === channels) { period = 0; continue; }
      if (period * 3 > span) return 0;
    }
    for (let i = period; i < span; i++) {
      if (data[p + i] !== data[p + i - period]) return 0;
    }
  }
  return period;
}

function paintSide(data, info, padding, direction, locks, sourceWidth) {
  const { width, height, channels } = info;
  const stride = width * channels;
  const inward = -direction * channels;
  const boundary = (direction < 0 ? padding : width - padding - 1) * channels;
  const period = exactRepeat(data, info, boundary, direction, padding, sourceWidth);
  if (period) {
    const start = (direction < 0 ? 0 : width - padding) * channels;
    for (let y = 0; y < height; y++) {
      const p = start + y * stride;
      const tile = direction < 0 ? boundary + y * stride : p - period;
      const offset = direction < 0 ? (period - padding * channels % period) % period : 0;
      for (let i = 0; i < padding * channels; i++) data[p + i] = data[tile + (i + offset) % period];
    }
    return;
  }
  const { edge, scale, slopes, repeats, simple, checks, field, strokes, quiet, straight, reach, limits } =
    analyzeSide(data, info, padding, direction, sourceWidth);
  // Keep reflected texture samples outside protected logos and lettering.
  const protectedDepth = new Uint32Array(height).fill(width);
  for (const box of locks) {
    const gap = direction < 0 ? box.x : 1 - box.x - box.width;
    const limit = Math.max(0, Math.floor(gap * sourceWidth) - 2);
    const bottom = Math.min(height, Math.ceil((box.y + box.height) * height));
    for (let y = Math.max(0, Math.floor(box.y * height) - 1); y < bottom; y++) {
      protectedDepth[y] = Math.min(protectedDepth[y], limit);
    }
  }
  const tileRows = repeats.length ? new Array(height) : [];
  const { rows: projected, depths } = field;
  for (let x = 1; x <= padding; x++) {
    if (!simple) projectRows(field, x / scale, scale);
    // Position each tile by its own verified displacement, independent of
    // any noisy edges above it.
    if (repeats.length) {
      tileRows.fill(null);
      for (const tile of repeats) {
        const shift = Math.round(x * tile.dy / tile.dx);
        const start = Math.max(0, scale * tile.top + shift);
        const end = Math.min(height, scale * tile.bottom + shift);
        if (start < end) tileRows.fill(tile, start, end);
      }
    }
    let row = 0;
    for (let y = 0; y < height; y++) {
      const dst = edge + y * stride - x * inward;
      const u = Math.floor(y / scale);
      while ((simple || repeats.length) && row + 1 < height && row + 1 + x * slopes[Math.floor((row + 1) / scale)] <= y) row++;
      const v = Math.floor(row / scale);
      const check = protectedDepth[y] >= padding && checks[u];
      if (check) {
        const { first, step, ink, color, next } = check;
        const phase = Math.floor((first * scale + x - 1) / (step * scale)) % 2;
        const p = edge + y * stride + (phase ? next * scale : 0) * inward;
        let delta = 0;
        for (let c = 0; c < channels; c++) delta = Math.max(delta, Math.abs(data[p + c] - data[ink + c]));
        const sample = delta < 60 ? ink : color;
        for (let c = 0; c < channels; c++) data[dst + c] = data[sample + c];
        continue;
      }
      const tile = protectedDepth[y] >= padding && tileRows[y];
      if (tile) {
        const n = Math.ceil(x / (tile.dx * scale));
        const sample = dst + n * scale * (tile.dx * inward - tile.dy * stride);
        if (sample >= 0 && sample + channels <= data.length) {
          for (let c = 0; c < channels; c++) data[dst + c] = data[sample + c];
          continue;
        }
      }
      // Only interpolate the coordinates. Texture comes from the original.
      let d = depths[u] * scale + ((depths[u + 1] ?? depths[u]) - depths[u]) * (y % scale);
      let sy = projected[u] * scale + ((projected[u + 1] ?? u + 1) - projected[u]) * (y % scale);
      if (quiet[u]) {
        sy = y;
        d = 0;
      }
      for (const { top, bottom, slope } of strokes) {
        if (y >= top + x * slope && y < bottom + x * slope) {
          sy = y - x * slope;
          d = 0;
        } else if (sy + d * slope >= top - 8 * scale && sy + d * slope < bottom + 8 * scale) {
          // Keep the reflected copy of the stroke out of its own background.
          const stop = slope > 0 ? top - 6 * scale : bottom + 6 * scale;
          d = Math.min(d, Math.max(0, (stop - sy) / slope));
          sy = Math.max(0, Math.min(height - 1, slope > 0 ? Math.min(sy, stop) : Math.max(sy, stop)));
        }
      }
      if (simple || straight[v]) {
        sy = row;
        // Use the fractional position between projected scanlines rather
        // than snapping thin diagonal outlines to the preceding row.
        const top = row + x * slopes[v];
        if (y > top && row + 1 < height) {
          const bottom = row + 1 + x * slopes[Math.floor((row + 1) / scale)];
          sy += (y - top) / (bottom - top);
        }
        d = 0;
      }
      if (quiet[u] && limits && limits[u] * scale < padding && !straight[v]) {
        // This field has a protected break further inside. Keep subtle grain
        // from the clean strip rather than repeating the outermost pixel.
        sy = y;
        d = x - 1;
      }
      if (d > 0) {
        if (limits) {
          const i = Math.floor(sy / scale);
          const a = limits[i];
          const cap = a * scale + ((limits[i + 1] ?? a) - a) * (sy % scale);
          if (d > cap) d = cap - Math.abs(d % (2 * cap) - cap);
        }
        const safe = protectedDepth[Math.floor(sy)];
        if (d > safe) d = safe ? safe - Math.abs(d % (2 * safe) - safe) : 0;
        const limit = reach[Math.floor(sy / scale)] * scale;
        if (limit && d > limit) {
          // Fold the safe patch continuously instead of stretching a single column.
          d = limit - Math.abs(d % (2 * limit) - limit);
        }
      }
      // Bilinear subpixel sampling avoids jagged diagonals without a blur pass.
      const sample = edge + Math.floor(d) * inward + Math.floor(sy) * stride;
      const my = sy - Math.floor(sy);
      const mx = d - Math.floor(d);
      for (let c = 0; c < channels; c++) {
        const p = sample + c;
        const a = data[p] + mx * (data[p + inward] - data[p]);
        const b = my ? data[p + stride] + mx * (data[p + stride + inward] - data[p + stride]) : a;
        data[dst + c] = Math.round(a + (b - a) * my);
      }
    }
  }
}

// Each side has its own analysis depth, so changing the left width cannot
// change which texture or repeat is selected on the right.
export function paintGarmentMargins(data, info, padding, skip = [], locks = []) {
  const [left, right] = Array.isArray(padding) ? padding : [padding, padding];
  const center = info.width - left - right;
  if (left && !skip[0]) paintSide(data, info, left, -1, locks, center);
  if (right && !skip[1]) paintSide(data, info, right, 1, locks, center);
}
