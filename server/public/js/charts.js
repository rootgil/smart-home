// =====================================================================
//  Graphes de l'historique (Chart.js servi localement)
//  Style « Circuit » : traits fins, couleurs unies, pas de points,
//  ligne verticale qui suit le pointeur, info-bulle en monospace.
// =====================================================================
/* global Chart */

export const METRICS = {
  climate: { label: 'Climat', series: [
    { key: 'temp', label: 'Température', unit: '°C', axis: 'y', color: '--accent', decimals: 1 },
    { key: 'hum', label: 'Humidité', unit: '%', axis: 'y1', color: '--accent-2', decimals: 0 },
  ] },
  light: { label: 'Lumière', series: [{ key: 'light', label: 'Luminosité', unit: '%', axis: 'y', color: '--accent', decimals: 0 }],
           threshold: { setting: 'lightDark', label: 'Seuil nuit', color: '--warn' }, range: [0, 100] },
  gas: { label: 'Gaz', series: [{ key: 'gas', label: 'Gaz (MQ-2)', unit: '', axis: 'y', color: '--accent', decimals: 0 }],
         threshold: { setting: 'gasLimit', label: 'Seuil d\'alarme', color: '--bad' } },
  soil: { label: 'Sol', series: [{ key: 'soil', label: 'Humidité du sol', unit: '%', axis: 'y', color: '--accent', decimals: 0 }],
          threshold: { setting: 'soilDry', label: 'Sol sec', color: '--warn' }, range: [0, 100] },
  bin: { label: 'Poubelle', series: [{ key: 'bin', label: 'Remplissage', unit: '%', axis: 'y', color: '--accent', decimals: 0 }],
         threshold: { setting: 'binFull', label: 'Pleine', color: '--bad' }, range: [0, 100] },
};

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Ligne verticale sous le pointeur
const crosshair = {
  id: 'crosshair',
  afterDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.();
    if (!active?.length) return;
    const x = active[0].element.x;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = css('--mute');
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
    ctx.restore();
  },
};

const parseTs = ts => new Date(ts.replace(' ', 'T'));
const pad = n => String(n).padStart(2, '0');

function labelFor(d, multiDay) {
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return multiDay ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${hm}` : hm;
}

/** Min / moyenne / max / dernière valeur d'une série. */
export function stats(rows, key) {
  const vals = rows.map(r => r[key]).filter(v => typeof v === 'number');
  if (!vals.length) return null;
  const sum = vals.reduce((a, b) => a + b, 0);
  return { min: Math.min(...vals), max: Math.max(...vals), avg: sum / vals.length, last: vals[vals.length - 1] };
}

let chart = null;

/** Dessine (ou redessine) le graphe de la mesure choisie. */
export function renderChart(canvas, rows, metric, settings = {}) {
  const m = METRICS[metric];
  const dates = rows.map(r => parseTs(r.ts));
  const multiDay = dates.length > 1 && dates[0].toDateString() !== dates[dates.length - 1].toDateString();
  const labels = dates.map(d => labelFor(d, multiDay));
  const mute = css('--mute'), line = css('--line'), ink = css('--ink'), panel = css('--panel-2'), font = css('--mono');

  const datasets = m.series.map(s => ({
    label: s.label, data: rows.map(r => r[s.key]), yAxisID: s.axis, unit: s.unit, decimals: s.decimals,
    borderColor: css(s.color), backgroundColor: css(s.color), borderWidth: 2, tension: .35, pointRadius: 0,
    pointHoverRadius: 4, pointHoverBorderWidth: 2, pointHoverBackgroundColor: css('--bg'), spanGaps: true,
  }));
  if (m.threshold && settings[m.threshold.setting] !== undefined) {
    const v = settings[m.threshold.setting];
    datasets.push({
      label: m.threshold.label, data: rows.map(() => v), yAxisID: 'y', unit: m.series[0].unit, decimals: 0,
      borderColor: css(m.threshold.color), borderWidth: 1.5, borderDash: [6, 5], pointRadius: 0, pointHoverRadius: 0,
      isThreshold: true,
    });
  }

  const axis = (position, extra = {}) => ({
    position, border: { display: false }, grid: { color: line, drawTicks: false },
    ticks: { color: mute, font: { family: font, size: 10 }, padding: 8, maxTicksLimit: 6 }, ...extra,
  });
  const scales = {
    x: { grid: { display: false }, border: { color: line },
         ticks: { color: mute, font: { family: font, size: 10 }, maxTicksLimit: 8, maxRotation: 0, autoSkipPadding: 20 } },
    y: axis('left', m.range ? { min: m.range[0], max: m.range[1] } : {}),
  };
  if (m.series.some(s => s.axis === 'y1')) scales.y1 = axis('right', { min: 0, max: 100, grid: { display: false } });

  const config = {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 500 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: panel, borderColor: line, borderWidth: 1, titleColor: mute, bodyColor: ink,
          titleFont: { family: font, size: 11, weight: 'normal' }, bodyFont: { family: font, size: 12 },
          padding: 10, cornerRadius: 6, boxWidth: 8, boxHeight: 8, boxPadding: 4, usePointStyle: true,
          filter: item => !item.dataset.isThreshold,
          callbacks: {
            title: items => { const d = dates[items[0].dataIndex]; return d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${labelFor(d, false)}` : ''; },
            label: item => {
              const v = item.parsed.y;
              return ` ${item.dataset.label} : ${v === null ? '–' : v.toFixed(item.dataset.decimals)} ${item.dataset.unit}`;
            },
          },
        },
      },
      scales,
    },
    plugins: [crosshair],
  };

  if (chart) chart.destroy();
  chart = new Chart(canvas, config);
  return chart;
}
