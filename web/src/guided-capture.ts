import {createElement as h, useEffect, useRef, useState, type ChangeEvent} from 'react';
import {Camera} from 'lucide-react';
import {GuidedCapture as Screen} from './generated/GuidedCapture';
import type {Guide} from './avatar';

export type GuidedPhoto = {photo: File; cutout: File};
type Props = {guide: Guide; source: 'camera' | File; onDone: (photos: GuidedPhoto) => void; onClose: () => void};

function fileFromCanvas(canvas: HTMLCanvasElement, name: string, type: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(new File([blob], name, {type}));
      else reject(new Error('This device could not save the guided photo'));
    }, type, .9);
  });
}

export function GuideCapture({guide, source, onDone, onClose}: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [url, setURL] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [horizontal, setHorizontal] = useState(.5);
  const [vertical, setVertical] = useState(.5);

  useEffect(() => {
    if (source !== 'camera') {
      const src = URL.createObjectURL(source);
      setURL(src);
      return () => URL.revokeObjectURL(src);
    }
    let active = true;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    const onHide = () => {
      if (document.hidden) {
        active = false;
        stop();
        setReady(false);
        setError('Camera paused. Close the guide and reopen it to continue.');
      }
    };
    document.addEventListener('visibilitychange', onHide);
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable');
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1280}, height: {ideal: 960}},
        });
        if (!active || !video.current) {stop(); return;}
        for (const track of stream.getVideoTracks()) {
          track.addEventListener('ended', () => {
            setReady(false);
            setError('Camera disconnected. Reopen it or use the photo library.');
          }, {once: true});
        }
        video.current.srcObject = stream;
        await video.current.play();
        if (active) setReady(true);
      } catch {
        stop();
        if (active) setError('Camera unavailable. Close the guide and use the photo library or device camera.');
      }
    }
    void start();
    return () => {
      active = false;
      stop();
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [source]);

  const img = image.current;
  const frame = {
    width: guide.width, height: guide.height,
    x: horizontal, y: vertical,
  };
  const crop = (width: number, height: number, scale = zoom) => {
    const ratio = Math.max(frame.width / width, frame.height / height) * scale;
    const drawWidth = width * ratio;
    const drawHeight = height * ratio;
    return {
      x: (frame.width - drawWidth) * frame.x, y: (frame.height - drawHeight) * frame.y,
      width: drawWidth, height: drawHeight,
    };
  };
  const position = img?.naturalWidth ? crop(img.naturalWidth, img.naturalHeight) : undefined;

  async function capture() {
    const element = source === 'camera' ? video.current : image.current;
    if (!element || !ready || busy) return;
    const width = element instanceof HTMLVideoElement ? element.videoWidth : element.naturalWidth;
    const height = element instanceof HTMLVideoElement ? element.videoHeight : element.naturalHeight;
    if (!width || !height) return;
    setBusy(true);
    try {
      const target = crop(width, height);
      const original = document.createElement('canvas');
      const cutout = document.createElement('canvas');
      const pixelsPerUnit = 4;
      for (const canvas of [original, cutout]) {
        canvas.width = frame.width * pixelsPerUnit;
        canvas.height = frame.height * pixelsPerUnit;
      }
      const drawing = original.getContext('2d', {alpha: false});
      const clipping = cutout.getContext('2d');
      if (!drawing || !clipping) throw new Error('This device could not prepare the cutout');

      drawing.scale(pixelsPerUnit, pixelsPerUnit);
      drawing.drawImage(element, target.x, target.y, target.width, target.height);
      clipping.setTransform(pixelsPerUnit, 0, 0, pixelsPerUnit, 0, -guide.y * pixelsPerUnit);
      clipping.clip(new Path2D(guide.shape));
      clipping.resetTransform();
      clipping.drawImage(original, 0, 0);

      const [photo, layer] = await Promise.all([
        fileFromCanvas(original, 'garment.jpg', 'image/jpeg'),
        fileFromCanvas(cutout, 'garment-cutout.png', 'image/png'),
      ]);
      onDone({photo, cutout: layer});
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const preview = h('div', {className: 'guide-stage', style: {aspectRatio: frame.width + '/' + frame.height}},
    source === 'camera'
      ? h('video', {ref: video, muted: true, playsInline: true, autoPlay: true, 'aria-label': 'Live camera preview'})
      : h('img', {ref: image, src: url || undefined, alt: 'Photo to align with the garment guide',
        onLoad: () => setReady(true), onError: () => setError('This device could not open that photo.'),
        style: position ? {
          width: position.width / frame.width * 100 + '%', height: position.height / frame.height * 100 + '%',
          left: position.x / frame.width * 100 + '%', top: position.y / frame.height * 100 + '%',
        } : {visibility: 'hidden'}}),
    h('svg', {viewBox: '0 ' + guide.y + ' ' + frame.width + ' ' + frame.height, 'aria-hidden': true},
      h('path', {d: 'M0 ' + guide.y + 'h' + frame.width + 'v' + frame.height + 'H0z ' + guide.shape,
        fill: '#101f19', fillOpacity: .63, fillRule: 'evenodd'}),
      h('path', {d: guide.shape, stroke: '#fff', strokeWidth: 1.5, fill: 'none', strokeDasharray: '4 2'})));

  const slider = (label: string, value: number, min: number, max: number, set: (v: number) => void) =>
    h('label', {key: label}, label, h('input', {type: 'range', min, max, step: .01, value,
      onChange: (event: ChangeEvent<HTMLInputElement>) => set(event.currentTarget.valueAsNumber)}));

  return h(Screen, {onAction: () => {}, data: {
    preview, instruction: 'Lay the garment flat and fill the outline.',
    adjust: source !== 'camera' && ready ? h('div', {className: 'guide-adjustments'},
      slider('Zoom', zoom, 1, 3, setZoom), slider('Left or right', horizontal, 0, 1, setHorizontal),
      slider('Up or down', vertical, 0, 1, setVertical)) : null,
    feedback: error ? h('p', {role: 'alert', className: 'error'}, error)
      : !ready ? h('p', {role: 'status'}, source === 'camera' ? 'Opening camera…' : 'Opening photo…') : null,
    controls: h('div', {className: 'actions split'},
      h('button', {type: 'button', className: 'button secondary', onClick: onClose, disabled: busy}, 'Close guide'),
      h('button', {type: 'button', className: 'button primary', onClick: () => void capture(), disabled: !ready || busy},
        h(Camera, {size: 18, 'aria-hidden': true}), source === 'camera' ? 'Capture cutout' : 'Use cutout')),
  }});
}
