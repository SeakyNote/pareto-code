const width = 560;
const height = 288;
const left = 46;
const right = 536;
const top = 31;
const bottom = 232;

/**
 * @template {keyof SVGElementTagNameMap} Tag
 * @param {Tag} tag
 * @param {Record<string, string | number>} attributes
 * @param {string} [content]
 */
function svgElement(tag, attributes, content) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (content !== undefined) node.textContent = content;
  return node;
}

function groupPoints(rows) {
  const groups = new Map();
  for (const row of rows) {
    const { costCny, effect } = row.metrics;
    const key = `${costCny}/${effect}`;
    if (!groups.has(key)) groups.set(key, { costCny, effect, entries: [] });
    groups.get(key).entries.push(row);
  }
  return [...groups.values()];
}

function chartAxes(costs, x, y, formatMetric) {
  const axes = svgElement("g", { "aria-hidden": "true", class: "chart-axes" });
  for (const score of [0, 25, 50, 75, 100]) {
    axes.append(
      svgElement("line", { x1: left, x2: right, y1: y(score), y2: y(score), class: "chart-grid" }),
      svgElement("text", { x: left - 9, y: y(score), "text-anchor": "end", "dominant-baseline": "middle" }, String(score)),
    );
  }
  axes.append(svgElement("path", { d: `M ${left} ${top} V ${bottom} H ${right}`, class: "chart-axis-line" }));
  for (const cost of costs) {
    axes.append(
      svgElement("line", { x1: x(cost), x2: x(cost), y1: bottom, y2: bottom + 5, class: "chart-axis-line" }),
      svgElement("text", { x: x(cost), y: bottom + 21, "text-anchor": "middle" }, formatMetric("costCny", cost, false)),
    );
  }
  axes.append(
    svgElement("text", { x: left, y: 17, class: "chart-axis-title" }, "任务效果（分）"),
    svgElement("text", { x: (left + right) / 2, y: height - 8, "text-anchor": "middle", class: "chart-axis-title" },
      "本次评测单次最高估算费用（元）"),
  );
  return axes;
}

function chartPoint(group, x, y, { formatMetric, statuses, openPoint }) {
  const { costCny, effect, entries } = group;
  const times = [...new Set(entries.map(entry => entry.metrics.elapsedSeconds))];
  const seconds = value => formatMetric("elapsedSeconds", value);
  const elapsed = times.map(seconds).join(" / ");
  const description = entries.map(entry =>
    `${entry.configuration.name}，${statuses[entry.status]}，耗时 ${seconds(entry.metrics.elapsedSeconds)}`).join("；");
  const label = `${description}。估算费用 ${formatMetric("costCny", costCny)}，任务效果 ${formatMetric("effect", effect)}。`;
  const point = svgElement("g", {
    class: "chart-point", transform: `translate(${x} ${y})`, role: "button", tabindex: 0,
    "aria-label": label, "aria-haspopup": "dialog",
  });
  const hasFrontier = entries.some(entry => entry.status === "frontier");
  const hasDominated = entries.some(entry => entry.status === "dominated");
  const mixed = hasFrontier && hasDominated;
  const text = svgElement("text", { "dominant-baseline": "middle" },
    entries.length > 1 ? `${elapsed} · ${entries.length} 个` : elapsed);
  point.append(svgElement("title", {}, label), text);
  if (hasDominated) point.append(svgElement("circle", { r: mixed ? 9 : 6, class: "chart-marker dominated" }));
  if (hasFrontier) point.append(svgElement("circle", { r: mixed ? 4 : 6, class: "chart-marker" }));
  function activate() {
    point.focus();
    openPoint(entries);
  }
  point.addEventListener("click", activate);
  point.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    activate();
  });
  return { point, text, x, y };
}

function overlaps(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function placePointLabels(points) {
  const markerBoxes = points.map(({ x, y }) => ({ left: x - 10, right: x + 10, top: y - 10, bottom: y + 10 }));
  const occupied = [...markerBoxes];
  for (const [index, { point, text, x, y }] of points.entries()) {
    const crowded = markerBoxes.some((box, other) => index !== other && overlaps(box, markerBoxes[index]));
    const bounds = text.getBBox();
    const distance = crowded ? 30 : 14;
    const sides = x <= (left + right) / 2 ? [1, -1] : [-1, 1];
    const positions = [0, -24, 24, -48, 48, -72, 72].flatMap(offset => sides.map(side => {
      const labelX = side === 1 ? x + distance : x - distance - bounds.width;
      const markerX = x + side * 15;
      const labelY = y + offset;
      return {
        labelX, labelY, markerX,
        left: crowded ? Math.min(labelX - 4, markerX - 10) : labelX - 4,
        right: crowded ? Math.max(labelX + bounds.width + 4, markerX + 10) : labelX + bounds.width + 4,
        top: labelY + Math.min(bounds.y - 2, -10),
        bottom: labelY + Math.max(bounds.y + bounds.height + 2, 10),
      };
    }));
    const visible = positions.filter(position =>
      position.left >= left && position.right <= width - 8 && position.top >= 20 && position.bottom <= bottom + 12);
    const position = visible.find(candidate => !occupied.some(box => overlaps(box, candidate))) ?? visible[0] ?? positions[0];
    occupied.push(position);

    const dx = position.labelX - x;
    const dy = position.labelY - y;
    text.setAttribute("x", String(dx));
    text.setAttribute("y", String(dy));
    if (crowded || dy !== 0) {
      const textEdge = dx > 0 ? dx - 3 : dx + bounds.width + 3;
      const endX = crowded ? position.markerX - x : textEdge;
      point.insertBefore(svgElement("line", {
        x1: 0, y1: 0, x2: endX, y2: dy, class: "chart-connector",
      }), text);
      if (crowded) {
        // Keep the data coordinate anchored while separating overlapping status markers.
        for (const marker of point.querySelectorAll(".chart-marker")) {
          marker.setAttribute("transform", `translate(${endX} ${dy})`);
        }
        point.insertBefore(svgElement("circle", { r: 2, class: "chart-anchor" }), text);
      }
    }
    point.insertBefore(svgElement("rect", {
      x: dx - 4, y: position.top - y, width: bounds.width + 8,
      height: position.bottom - position.top, fill: "transparent",
    }), text);
  }
}

export function renderParetoChart(panel, rows, options) {
  const plot = panel.querySelector("svg");
  const groups = groupPoints(rows);
  panel.hidden = groups.length === 0;
  plot.replaceChildren();
  if (panel.hidden) return;

  const costs = groups.map(group => group.costCny);
  const min = Math.min(...costs);
  const max = Math.max(...costs);
  const ticks = min === max ? [min] : [min, min + (max - min) / 2, max];
  const x = cost => min === max ? (left + right) / 2 : left + 18 + (cost - min) / (max - min) * (right - left - 36);
  const y = score => bottom - score / 100 * (bottom - top);

  plot.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const points = groups.map(group => chartPoint(group, x(group.costCny), y(group.effect), options));
  plot.append(chartAxes(ticks, x, y, options.formatMetric), ...points.map(({ point }) => point));
  placePointLabels(points);
}
