// 画像の読み込み
import { PIECES } from './pieces-data.js';

export const IMG = {};
export const BG_IDS = ['bg01', 'bg02', 'bg03', 'bg04', 'bg05', 'bg06', 'bg07', 'bg08'];
export const DECO_IDS = ['hana1', 'hana2', 'kusa', 'ki1', 'ki2', 'ki3', 'isi'];

function load(key, src) {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => { IMG[key] = im; resolve(); };
    im.onerror = () => { console.warn('画像を読み込めません', src); resolve(); };
    im.src = src;
  });
}

export async function loadAll(onProgress) {
  const jobs = [
    ...PIECES.map(p => [p.id, p.img]),
    ...DECO_IDS.map(d => ['deco:' + d, `assets/deco/${d}.webp`]),
    ...BG_IDS.map(b => ['bg:' + b, `assets/bg/${b}.webp`]),
  ];
  let done = 0;
  await Promise.all(jobs.map(([k, s]) => load(k, s).then(() => onProgress?.(++done / jobs.length))));
  for (const b of BG_IDS) if (IMG['bg:' + b]) IMG['bg:' + b].sky = sampleSky(IMG['bg:' + b]);
}

// 背景画像の上端・下端の色 (縦長画面で画像の外側を塗るのに使う)
function sampleSky(img) {
  const c = document.createElement('canvas');
  c.width = 16; c.height = 16;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, 16, 16);
  const avg = (row) => {
    const d = x.getImageData(0, row, 16, 1).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < 64; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    return [r / 16, g / 16, b / 16].map(Math.round);
  };
  const top = avg(0), bottom = avg(15);
  const css = (c, k = 1) => `rgb(${c.map(v => Math.round(v * k)).join(',')})`;
  return { top: css(top), high: css(top, 0.7), bottom: css(bottom, 0.8) };
}
