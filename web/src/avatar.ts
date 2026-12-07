import {createElement as h, useState} from 'react';

const artwork: Record<string, {shape: string; detail?: string}> = {
  tshirt: {shape: 'M81 80 98 75Q110 97 122 75l17 5 25 41-21 12-9-16 2 57H84l2-57-9 16-21-12z', detail: 'M99 77q11 24 22 0M86 164h48'},
  shirt: {shape: 'M82 80 99 74 110 86 121 74l17 6 21 42-18 9-8-13 2 61H85l2-61-8 13-18-9z', detail: 'm99 74 1 21 10-9 10 9 1-21m-11 12v91m9-68h10v14h-10z'},
  jumper: {shape: 'M84 80 98 75Q110 96 122 75l14 5 17 28 19 73-20 6-19-62 3 60H84l3-60-19 62-20-6 19-73z', detail: 'M99 76q11 25 22 0m-36 99h50m18 2 17-5m-117 0 17 5'},
  hoodie: {shape: 'M81 81 96 76l1-16q13-12 26 0l1 16 15 5 14 26 19 74-20 6-19-62 3 59H84l3-59-19 62-20-6 19-74z', detail: 'm96 76 14 17 14-17m-18 13-3 28m12-27 2 28m-19 34h24l8 21H90z'},
  blouse: {shape: 'M80 80 98 75q12 26 24 0l18 5 23 35-19 12-10-13-1 35 5 31H82l5-31-1-35-10 13-19-12z', detail: 'M99 78q11 24 22 0m-34 71q23 8 46 0'},
  jacket: {shape: 'M83 80 99 74 110 90 121 74l16 6 15 28 19 73-18 6-20-62 5 53H82l5-53-20 62-18-6 19-73z', detail: 'm99 74-4 19 15 23 15-23-4-19m-11 42v60m9-21 13 4m-44 0 13-4'},
  jeans: {shape: 'M86 169h48l7 33-7 103h-20l-4-79-4 79H86l-7-103z', detail: 'M84 182h52m-28-12v22l5 6m-27-10q12 0 12-6m36 6q-12 0-12-6m-35 117h18m10 0h18'},
  trousers: {shape: 'M86 166h48l8 35-5 105h-22l-5-84-5 84H83l-5-105z', detail: 'M84 178h52m-43 12 1 105m33-105-1 105'},
  shorts: {shape: 'M85 169h50l9 34 1 39h-30l-5-33-5 33H75l1-39z', detail: 'M84 180h52m-51 7 10 12m40-12-10 12m-47 36h25m14 0h25'},
  skirt: {shape: 'M85 167h50l14 62 5 34q-44 12-88 0l5-34z', detail: 'M83 178h54m-43 5-10 79m26-79v81m16-81 10 79'},
  dress: {shape: 'M91 78 99 75q11 25 22 0l9 3 5 37-7 39 17 70 8 45q-43 11-86 0l8-45 17-70-7-39z', detail: 'M99 77q11 23 22 0m-29 77q18 6 36 0m-30 6-16 102m40-102 16 102'},
  coat: {shape: 'M81 80 98 74 110 90 122 74l17 6 15 30 17 71-19 6-19-62 3 32 15 106H69l15-106 3-32-19 62-19-6 17-71z', detail: 'm98 74-5 22 17 27 17-27-5-22m-12 49v135m-28-85h56m-57 21 14 7m44-7-14 7'},
};
export type Guide = {shape: string; y: number; width: number; height: number};

export function garmentGuide(kind: string, layer: string): Guide | undefined {
  const shape = artwork[kind]?.shape;
  if (!shape) return;
  if (layer === 'top') return {shape, y: 56, width: 220, height: 138};
  if (layer === 'bottom') return {shape, y: 154, width: 220, height: 160};
}

const tones: Record<string, string> = {light: '#edc5a7', warm: '#bd8968', deep: '#84584b'};

export function Avatar({tone, top, bottom, dress}: {tone: string; top?: Layer; bottom?: Layer; dress?: Layer}) {
  const skin = tones[tone] ?? tones.warm;
  const layers = dress ? [dress] : [bottom, top];
  return h('svg', {viewBox: '0 0 220 346', role: 'img', 'aria-label': 'Outfit on your avatar'},
    h('ellipse', {cx: 110, cy: 327, rx: 70, ry: 9, fill: '#243a2e10'}),
    h('path', {d: 'M87 165h46l4 36-8 115 8 5q3 7-8 7h-15l-4-109-4 109H91q-11 0-8-7l8-5-8-115z', fill: skin}),
    h('path', {d: 'M98 67h24l2 10 16 6 22 61 13 55q1 9-6 9-7 0-10-9l-21-54-9-23 4 43H87l4-43-9 23-21 54q-3 9-10 9-7 0-6-9l13-55 22-61 16-6z', fill: skin}),
    h('path', {d: 'M86 151q24 6 48 0l3 60h-22l-5-16-5 16H83z', fill: '#e5e1d8'}),
    h('path', {d: 'M91 37q0-23 19-23t19 23v13q0 22-19 22T91 50z', fill: skin}),
    h('path', {d: 'M91 46q-8-16 1-29 13-16 33-6 10 5 6 28-6-8-8-19-9 13-29 13z', fill: '#403633'}),
    ...layers.map((item, i) => item ? h(AvatarGarment, {key: i, item}) : null));
}

type Layer = {kind: string; color: string; cutout?: {url: string; frame: Guide}};

function AvatarGarment({item}: {item: Layer}) {
  const [failed, setFailed] = useState('');
  const cutout = item.cutout;
  const art = artwork[item.kind];
  if (!art) return null;
  if (cutout && cutout.url !== failed) {
    const {url, frame} = cutout;
    return h('g', null, h('image', {
      href: url, x: 0, y: frame.y, width: frame.width, height: frame.height,
      onError: () => setFailed(url),
    }));
  }
  return h('g', null,
    h('path', {d: art.shape, fill: item.color, stroke: '#242820', strokeOpacity: .33, strokeWidth: 1.1, strokeLinejoin: 'round'}),
    h('path', {d: art.detail, fill: 'none', stroke: '#fff', strokeOpacity: .36, strokeWidth: 1, strokeLinecap: 'round', strokeLinejoin: 'round'}));
}
