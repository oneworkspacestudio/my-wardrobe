import {createElement as h, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowLeft, Camera, Check, Cloud, LoaderCircle, Search, Sparkles, X} from 'lucide-react';
import {Wardrobe} from './generated/Wardrobe';
import {Avatar, garmentGuide} from './avatar';
import {GuideCapture} from './guided-capture';
import {CapturePreferences} from './generated/CapturePreferences';
import {CaptureSources} from './generated/CaptureSources';
import {ProviderSettings} from './generated/ProviderSettings';
import './style.css';

type Kind = {id: string; label: string; layer: string};
type Garment = {id: string; kind: string; name: string; note: string; color: string; created: string; scan: string; ai: string; hasCutout: boolean; describe: string; photoDescription: string};
type Outfit = {top: string; bottom: string; dress: string; tone: string};
type Slot = 'top' | 'bottom' | 'dress';
type State = {garments: Garment[]; kinds: Kind[]; outfit: Outfit; aiConfigured: boolean; deepseekConfigured: boolean; photoCutouts: boolean; drive: boolean; workspace: string};
type Session = {csrf: string; user: {id: string}};
type Nav = 'wardrobe' | 'fitting' | 'settings';

const apiRoot = new URL('.', location.href);
const url = (route: string) => new URL(route, apiRoot).href;
const statuses: Record<string, string> = {
  queued: 'Enhancement queued', working: 'Enhancing', failed: 'Enhancement failed',
  interrupted: 'Enhancement interrupted', disabled: 'Add an API key', ready: 'Enhanced',
};
const descriptionStatuses: Record<string, string> = {
  queued: 'Description queued', working: 'Describing photo', failed: 'Description unavailable. Try again.',
  interrupted: 'Description interrupted', disabled: 'Add a DeepSeek API key',
};

class APIError extends Error {
  constructor(message: string, readonly status: number) {super(message);}
}
async function request<T>(path: string, session?: Session, method = 'GET', body?: object): Promise<T> {
  const headers = new Headers();
  if (session) {
    headers.set('X-Workspace-Expected-Account', session.user.id);
    headers.set('X-CSRF-Token', session.csrf);
  }
  if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const res = await fetch(url(path), {method, headers, cache: 'no-store', body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined});
  const account = res.headers.get('X-Workspace-Account');
  if (session && account && account !== session.user.id) throw new APIError('The account changed. Reconnect to your wardrobe.', 401);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new APIError(data.error || 'The request did not complete. Try again.', res.status);
  return data as T;
}

function button(label: string, onClick: () => void, variant = 'secondary', icon?: ReactNode, disabled = false) {
  return h('button', {type: 'button', className: 'button ' + variant, onClick, disabled}, icon, label);
}
function field(label: string, control: ReactNode) {
  return h('label', {className: 'form-field'}, h('span', null, label), control);
}
function options(values: {id: string; label: string}[], prompt: string) {
  return [h('option', {key: '', value: ''}, prompt), ...values.map(v => h('option', {key: v.id, value: v.id}, v.label))];
}
function photoSrc(id: string, variant = 'original') {
  return url('api/garments/' + id + '/photo?variant=' + variant);
}
function textChange(set: (value: string) => void) {
  return (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(e.currentTarget.value);
}

function Dialog({title, onClose, busy, children}: {title: string; onClose: () => void; busy: boolean; children: ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {ref.current?.showModal();}, []);
  return h('dialog', {ref, 'aria-label': title, onCancel: (event: Event) => {
    // The native photo picker also emits a bubbling cancel event.
    if (event.target !== ref.current) return;
    event.preventDefault();
    if (!busy) onClose();
  }},
    h('div', {className: 'dialog-head'}, h('h2', null, title),
      h('button', {type: 'button', className: 'icon-button', onClick: onClose, disabled: busy, 'aria-label': 'Close'}, h(X, {size: 21}))),
    children);
}

async function preparePhoto(file: File): Promise<File> {
  if (file.size > 40 * 1024 * 1024) throw new Error('Choose a photo smaller than 40 MB');
  let image: ImageBitmap;
  try {image = await createImageBitmap(file, {imageOrientation: 'from-image'});}
  catch {throw new Error('This device could not open that image. Try JPEG or PNG.');}
  try {
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const drawing = canvas.getContext('2d', {alpha: false});
    if (!drawing) throw new Error('This browser could not prepare the image');
    drawing.fillStyle = '#ffffff';
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .9));
    if (!blob) throw new Error('This browser could not save the photo');
    return new File([blob], 'garment.jpg', {type: 'image/jpeg'});
  } finally {image.close();}
}

function Capture({kinds, aiConfigured, deepseekConfigured, photoCutouts, onSave, onClose}: {
  kinds: Kind[]; aiConfigured: boolean; deepseekConfigured: boolean; photoCutouts: boolean;
  onSave: (data: FormData) => Promise<void>; onClose: () => void;
}) {
  const [kind, setKind] = useState('');
  const [name, setName] = useState('');
  const [enhance, setEnhance] = useState(false);
  const [describe, setDescribe] = useState(false);
  const [file, setFile] = useState<File>();
  const [captured, setCaptured] = useState<{kind: string; file: File}>();
  const [guideSource, setGuideSource] = useState<'camera' | File>();
  const guide = photoCutouts ? garmentGuide(kind, kinds.find(entry => entry.id === kind)?.layer ?? '') : undefined;
  const cutout = captured?.kind === kind ? captured.file : undefined;
  useEffect(() => {if (!guide) setGuideSource(undefined);}, [guide?.shape]);
  const [preview, setPreview] = useState('');
  const [operation, setOperation] = useState<'prepare' | 'save'>();
  const busy = !!operation;
  const [error, setError] = useState('');
  const [pickerMessage, setPickerMessage] = useState('');
  const [added, setAdded] = useState(0);
  const [id, setID] = useState(() => crypto.randomUUID());
  const camera = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const image = cutout ?? file;
    if (!image) {setPreview(''); return;}
    const temporary = URL.createObjectURL(image);
    setPreview(temporary);
    return () => URL.revokeObjectURL(temporary);
  }, [file, cutout]);
  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!chosen) return;
    setError(''); setPickerMessage(''); setOperation('prepare');
    try {
      const photo = await preparePhoto(chosen);
      if (guide) setGuideSource(photo);
      else {setFile(photo); setCaptured(undefined);}
    }
    catch (err) {setError(String((err as Error).message));}
    finally {setOperation(undefined);}
  }
  async function save(keepOpen: boolean) {
    if (!file || !kind || busy || guideSource) return;
    const form = new FormData();
    form.set('photo', file); form.set('id', id); form.set('kind', kind);
    if (cutout) form.set('cutout', cutout);
    form.set('name', name); form.set('enhance', String(enhance && aiConfigured));
    form.set('describe', String(describe && deepseekConfigured));
    setError(''); setOperation('save');
    try {
      await onSave(form);
      if (keepOpen) {
        setAdded(added + 1); setFile(undefined); setCaptured(undefined); setName('');
        setEnhance(false); setDescribe(false); setPickerMessage(''); setID(crypto.randomUUID());
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.capture-source')?.focus());
      } else onClose();
    } catch (err) {setError((err as Error).message);}
    finally {setOperation(undefined);}
  }
  const typeField = field('Garment type', h('select', {
    value: kind, required: true, disabled: busy || !!guideSource,
    onChange: textChange(setKind),
  }, options(kinds, 'Choose a type')));
  const pickingDisabled = busy || (photoCutouts && !kind);
  const sources = h(CaptureSources, {onAction: () => {}, data: {
    camera: button(guide ? (preview ? 'Retake cutout' : 'Open camera guide') : (preview ? 'Retake' : 'Take photo'),
      () => guide ? setGuideSource('camera') : camera.current?.click(),
      'secondary capture-source', h(Camera, {size: 17}), pickingDisabled),
    // Let Android's system chooser offer its available sources.
    // An image-only accept filter can send Chrome directly to a different picker.
    library: field('Photo library', h('input', {
      type: 'file', disabled: pickingDisabled, onChange: choose,
      onClick: () => {setError(''); setPickerMessage('');},
      onCancel: () => setPickerMessage('No photo selected. Choose a file to try again.'),
    })),
    device: guide ? button('Use device camera', () => camera.current?.click(), 'guide-device', undefined, busy) : null,
  }});
  const closeGuide = () => setGuideSource(undefined);
  return h(Dialog, {title: 'Add garment', onClose, busy, children: h('form', {className: 'dialog-body', onSubmit: (e: FormEvent) => {e.preventDefault(); void save(false);}},
    added > 0 ? h('p', {className: 'notice', role: 'status'}, h(Check, {size: 17}), `${added} saved. Ready for the next photo.`) : null,
    h('input', {type: 'file', accept: 'image/*', capture: 'environment', ref: camera, hidden: true, onChange: choose}),
    photoCutouts ? typeField : null,
    guideSource && guide
      ? h(GuideCapture, {guide, source: guideSource, onClose: closeGuide, onDone: photos => {
          setFile(photos.photo); setCaptured({kind, file: photos.cutout}); closeGuide();
        }})
      : h('div', {className: 'capture-actions'},
          preview ? h('img', {className: 'capture-preview', src: preview, alt: cutout ? 'Photo cutout to be saved' : 'Garment to be saved'}) :
            h('div', {className: 'capture-placeholder'}, h(Camera, {size: 29}), h('span', null,
              photoCutouts && !kind ? 'Choose a type to open its camera guide' : 'Lay the garment flat in good light')),
          sources,
          cutout ? h('p', {className: 'notice'}, h(Check, {size: 17}), 'Photo cutout ready for the fitting room') : null),
    photoCutouts ? null : typeField,
    field('Name or description (optional)', h('input', {value: name, placeholder: 'e.g. Olive cotton T-shirt', maxLength: 80, onChange: textChange(setName)})),
    aiConfigured ? h('label', {className: 'checkrow'}, h('input', {type: 'checkbox', checked: enhance, onChange: (e: ChangeEvent<HTMLInputElement>) => setEnhance(e.currentTarget.checked)}),
      h('span', null, 'Enhance with AI', h('small', null, 'Sends this photo to OpenAI using your key.'))) : null,
    deepseekConfigured ? h('label', {className: 'checkrow'}, h('input', {type: 'checkbox', checked: describe, onChange: (e: ChangeEvent<HTMLInputElement>) => setDescribe(e.currentTarget.checked)}),
      h('span', null, 'Describe photo with DeepSeek', h('small', null, 'Sends this photo to DeepSeek using your key.'))) : null,
    operation === 'prepare' || pickerMessage ? h('p', {className: 'subtle', role: 'status'},
      operation === 'prepare' ? 'Preparing your photo…' : pickerMessage) : null,
    error ? h('p', {className: 'error', role: 'alert'}, error) : null,
    h('div', {className: 'actions split'},
      h('button', {type: 'submit', className: 'button primary', disabled: busy || !kind || !file || !!guideSource}, busy ? h(LoaderCircle, {className: 'spin', size: 17}) : null, 'Save garment'),
      button('Save & add another', () => void save(true), 'secondary', null, busy || !kind || !file || !!guideSource)))});
}

function Detail({garment, kinds, aiConfigured, deepseekConfigured, onClose, onEdit, onRemove, onEnhance, onDescribe}: {
  garment: Garment; kinds: Kind[]; aiConfigured: boolean; deepseekConfigured: boolean; onClose: () => void;
  onEdit: (fields: object) => Promise<void>; onRemove: () => Promise<void>;
  onEnhance: () => Promise<void>; onDescribe: () => Promise<void>;
}) {
  const [name, setName] = useState(garment.name);
  const [kind, setKind] = useState(garment.kind);
  const [note, setNote] = useState(garment.note);
  const [color, setColor] = useState(garment.color);
  const [variant, setVariant] = useState(garment.ai === 'ready' ? 'enhanced' : 'original');
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function action(run: () => Promise<void>, close: boolean) {
    setBusy(true); setError('');
    try {await run(); if (close) onClose();}
    catch (e) {setError((e as Error).message);}
    finally {setBusy(false);}
  }
  return h(Dialog, {title: garment.name, onClose, busy, children: h('form', {className: 'dialog-body', onSubmit: (e: FormEvent) => {e.preventDefault(); void action(() => onEdit({name, kind, note, color}), true);}},
    h('img', {className: 'capture-preview', src: photoSrc(garment.id, variant), alt: garment.name}),
    garment.ai === 'ready' ? button(variant === 'original' ? 'Show enhanced' : 'Show original', () => setVariant(variant === 'original' ? 'enhanced' : 'original')) : null,
    h('div', {className: 'field-pair'},
      field('Garment type', h('select', {value: kind, required: true, onChange: textChange(setKind)}, options(kinds, 'Choose a type'))),
      field('Avatar colour', h('input', {type: 'color', value: color, onChange: textChange(setColor)}))),
    field('Name', h('input', {value: name, maxLength: 80, onChange: textChange(setName)})),
    field('Notes', h('textarea', {value: note, maxLength: 400, rows: 2, onChange: textChange(setNote)})),
    garment.photoDescription ? h('div', {className: 'photo-description'},
      h('h3', null, 'DeepSeek description'), h('p', null, garment.photoDescription)) : null,
    descriptionStatuses[garment.describe] ? h('p', {className: 'subtle', role: 'status'}, descriptionStatuses[garment.describe]) : null,
    statuses[garment.ai] ? h('p', {className: 'subtle', role: 'status'}, statuses[garment.ai]) : null,
    error ? h('p', {className: 'error', role: 'alert'}, error) : null,
    remove ? h('div', {className: 'notice confirm'},
      h('p', null, 'Remove this garment and its photos from My Wardrobe?'),
      h('div', {className: 'actions'}, button('Cancel', () => setRemove(false), 'secondary', null, busy),
        button('Remove garment', () => void action(onRemove, true), 'danger', null, busy))) :
      h('div', {className: 'actions wrap'},
        h('button', {type: 'submit', className: 'button primary', disabled: busy || !kind}, 'Save changes'),
        aiConfigured && ['off', 'failed', 'interrupted', 'disabled'].includes(garment.ai)
          ? button('Enhance with OpenAI', () => void action(onEnhance, false), 'secondary', h(Sparkles, {size: 17}), busy) : null,
        deepseekConfigured && ['off', 'failed', 'interrupted', 'disabled'].includes(garment.describe)
          ? button('Describe photo with DeepSeek', () => void action(onDescribe, false), 'secondary', h(Sparkles, {size: 17}), busy) : null,
        button('Remove', () => setRemove(true), 'text-button', null, busy)))});
}

function ProviderKey({name, title, description, configured, onSave}: {
  name: string; title: string; description: string; configured: boolean; onSave: (key: string) => Promise<void>;
}) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function save(value: string) {
    setMessage(''); setBusy(true);
    try {await onSave(value); setKey(''); setMessage(value ? name + ' key saved.' : name + ' key removed.');}
    catch (err) {setMessage((err as Error).message);}
    finally {setBusy(false);}
  }
  const form = h('form', {className: 'provider-form', onSubmit: (e: FormEvent) => {e.preventDefault(); void save(key);}},
    field(configured ? 'Replace ' + name + ' API key' : name + ' API key',
      h('input', {type: 'password', value: key, autoComplete: 'new-password', maxLength: 512, onChange: textChange(setKey)})),
    h('div', {className: 'actions wrap'},
      h('button', {type: 'submit', className: 'button primary', disabled: busy || !key.trim()}, 'Save ' + name + ' key'),
      configured ? button('Remove ' + name + ' key', () => void save(''), 'secondary', null, busy) : null),
    h('p', {role: 'status', className: 'subtle'}, message || (configured ? 'Key saved' : 'No key saved')));
  return h(ProviderSettings, {onAction: () => {}, data: {title, description, form}});
}

function Settings({state, onKey, onPhotoCutouts}: {
  state: State; onKey: (provider: 'openai' | 'deepseek', key: string) => Promise<void>;
  onPhotoCutouts: (enabled: boolean) => Promise<void>;
}) {
  const [savingCutouts, setSavingCutouts] = useState(false);
  const [cutoutMessage, setCutoutMessage] = useState('');
  async function changeCutouts(enabled: boolean) {
    setSavingCutouts(true); setCutoutMessage('');
    try {await onPhotoCutouts(enabled);}
    catch (e) {setCutoutMessage((e as Error).message);}
    finally {setSavingCutouts(false);}
  }
  return h('div', {className: 'settings-cards'},
    h(CapturePreferences, {onAction: () => {}, data: {
      toggle: h('label', {className: 'checkrow'}, h('input', {
        type: 'checkbox', checked: state.photoCutouts, disabled: savingCutouts,
        onChange: (event: ChangeEvent<HTMLInputElement>) => void changeCutouts(event.currentTarget.checked),
      }), 'Use photo cutouts'),
      feedback: cutoutMessage ? h('p', {className: 'error', role: 'alert'}, cutoutMessage) : null,
    }}),
    h('article', {className: 'setting-card'},
      h('div', {className: 'setting-heading'}, h(Cloud, {size: 20}), h('h2', null, 'Photo storage')),
      h('p', null, state.drive ? 'Your garment photos are in the private My Wardrobe Photos source in My Drive.' : 'This local preview stores photos in its private data folder.'),
      state.drive ? h('a', {href: new URL('/drive/', state.workspace).href, className: 'button secondary'}, 'Open My Drive') : null),
    h(ProviderKey, {name: 'DeepSeek', title: 'DeepSeek photo descriptions', configured: state.deepseekConfigured,
      description: 'Use DeepSeek to describe a garment’s colour, pattern and details. DeepSeek receives the selected photo when you request a description and may charge your API account.',
      onSave: (key: string) => onKey('deepseek', key)}),
    h(ProviderKey, {name: 'OpenAI', title: 'OpenAI photo enhancement', configured: state.aiConfigured,
      description: 'When you request enhancement, OpenAI receives the selected garment photo and may charge your API account. Your original stays in your wardrobe.',
      onSave: (key: string) => onKey('openai', key)}));
}

function App() {
  const [session, setSession] = useState<Session>();
  const [state, setState] = useState<State>();
  const [nav, setNav] = useState<Nav>('wardrobe');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [bootstrap, setBootstrap] = useState<{oidc: boolean; workspace: string}>();
  const local = bootstrap?.oidc === false;
  const [outfitBusy, setOutfitBusy] = useState(false);
  const generation = useRef(0);

  function recover(e: unknown) {
    if (e instanceof APIError && [401, 403].includes(e.status)) {
      setSession(undefined); setState(undefined); setModal('');
    }
    setMessage((e as Error).message);
  }
  async function refresh(s: Session) {
    const current = ++generation.current;
    const next = await request<State>('api/wardrobe', s);
    if (current === generation.current) setState(next);
  }
  async function boot() {
    setLoading(true);
    try {
      setBootstrap(await request('api/bootstrap'));
      const s = await request<Session>('api/me');
      setSession(s);
      await refresh(s);
    } catch (e) {
      if (!(e instanceof APIError && e.status === 401)) recover(e);
    } finally {setLoading(false);}
  }
  useEffect(() => {void boot();}, []);
  useEffect(() => {
    if (!session) return;
    const resume = () => {if (!document.hidden) void refresh(session).catch(recover);};
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [session]);
  const processing = state?.garments.some(g => g.ai === 'queued' || g.ai === 'working' ||
    g.describe === 'queued' || g.describe === 'working' || g.scan === 'queued');
  useEffect(() => {
    if (!session || !processing) return;
    let active = true;
    const timer = window.setInterval(() => {
      if (active && !document.hidden) void refresh(session).catch(recover);
    }, 2400);
    return () => {active = false; clearInterval(timer);};
  }, [session, processing]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 5500);
    return () => clearTimeout(timer);
  }, [message]);

  const all = state?.garments ?? [];
  const kinds = state?.kinds ?? [];
  const kindMap = new Map(kinds.map(k => [k.id, k]));
  const shown = all.filter(g => (filter === 'all' || kindMap.get(g.kind)?.layer === filter) &&
    [g.name, g.note, g.photoDescription, kindMap.get(g.kind)?.label].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const controls = h('div', {className: 'filterbar'},
    h('div', {className: 'filters', 'aria-label': 'Garment filters'},
      ...[['all', 'All'], ['top', 'Tops'], ['bottom', 'Bottoms'], ['dress', 'Dresses & coats'], ['other', 'Other']].map(([v, label]) =>
        h('button', {type: 'button', key: v, 'aria-pressed': filter === v, className: 'filter', onClick: () => setFilter(v)}, label))),
    h('label', {className: 'search'}, h(Search, {size: 17, 'aria-hidden': true}),
      h('input', {type: 'search', value: search, onChange: textChange(setSearch), placeholder: 'Search garments', 'aria-label': 'Search garments'})));
  const cards = shown.map(g => h('button', {key: g.id, type: 'button', className: 'garment-card', onClick: () => setModal(g.id)},
    h('div', {className: 'garment-photo'}, h('img', {loading: 'lazy', src: photoSrc(g.id, g.ai === 'ready' ? 'enhanced' : 'original'), alt: ''})),
    h('div', {className: 'garment-copy'},
      h('strong', null, g.name), h('span', {className: 'garment-type'}, h('i', {style: {backgroundColor: g.color}}), kindMap.get(g.kind)?.label ?? g.kind),
      statuses[g.ai] && g.ai !== 'ready' ? h('small', null, statuses[g.ai]) : null)));
  const outfit = state?.outfit ?? {top: '', bottom: '', dress: '', tone: 'warm'};
  const selected = (slot: Slot) => {
    const garment = all.find(g => g.id === outfit[slot]);
    if (!garment) return;
    const frame = state?.photoCutouts && garment.hasCutout ? garmentGuide(garment.kind, slot) : undefined;
    return {...garment, cutout: frame ? {url: photoSrc(garment.id, 'cutout'), frame} : undefined};
  };
  async function updateOutfit(next: Outfit) {
    if (!session || outfitBusy) return;
    setOutfitBusy(true);
    try {
      const saved = await request<Outfit>('api/outfit', session, 'PUT', next);
      ++generation.current;
      setState(s => s ? {...s, outfit: saved} : s);
    } catch (e) {recover(e);}
    finally {setOutfitBusy(false);}
  }
  const top = selected('top'), bottom = selected('bottom');
  const avatar = h('article', {className: 'avatar-card'},
    h('div', {className: 'avatar-stage'}, h(Avatar, {tone: outfit.tone, top, bottom, dress: selected('dress')})),
    h('p', {className: 'avatar-caption'}, top?.cutout || bottom?.cutout ? 'Outfit with photo cutouts' : 'Illustrated outfit preview'));
  const slots = h('div', {className: 'slots'},
    h('h2', null, 'Build an outfit'),
    ...([['top','Top'], ['bottom','Bottom'], ['dress','Dress or coat']] as const).map(([slot,label]) => {
      const eligible = all.filter(g => kindMap.get(g.kind)?.layer === slot);
      return h('label', {className: 'slot form-field', key: slot}, h('span', null, label),
        h('select', {value: outfit[slot], 'aria-label': label, disabled: outfitBusy || eligible.length === 0, onChange: (e: ChangeEvent<HTMLSelectElement>) => {
          const value = e.currentTarget.value;
          const next = {...outfit, [slot]: value};
          if (slot === 'dress' && value) {next.top = ''; next.bottom = '';}
          if (slot !== 'dress' && value) next.dress = '';
          void updateOutfit(next);
        }}, options(eligible.map(g => ({id: g.id, label: g.name})), eligible.length ? 'Choose a garment' : 'Add a garment to this category')));
    }),
    field('Avatar skin tone', h('select', {value: outfit.tone, 'aria-label': 'Avatar skin tone', disabled: outfitBusy, onChange: (e: ChangeEvent<HTMLSelectElement>) => void updateOutfit({...outfit, tone: e.currentTarget.value})},
      ['light','warm','deep'].map(v => h('option', {key: v, value: v}, v[0].toUpperCase() + v.slice(1))))),
    button('Clear outfit', () => void updateOutfit({...outfit, top: '', bottom: '', dress: ''}), 'secondary', null, outfitBusy || !(outfit.top || outfit.bottom || outfit.dress)));
  const garment = all.find(g => g.id === modal);
  const handleWrite = async (route: string, method: string, body?: object) => {
    if (!session) return;
    try {await request(route, session, method, body);}
    catch (e) {if (e instanceof APIError && [401, 403].includes(e.status)) recover(e); throw e;}
    // A committed save remains a success even when its refresh needs a retry.
    try {await refresh(session);}
    catch (e) {recover(e);}
  };
  const close = () => setModal('');
  const dialog = modal === 'add' ? h(Capture, {kinds, aiConfigured: state?.aiConfigured ?? false,
    deepseekConfigured: state?.deepseekConfigured ?? false, photoCutouts: state?.photoCutouts ?? false, onClose: close,
    onSave: async (form: FormData) => {await handleWrite('api/garments', 'POST', form); setMessage('Garment saved');}}) :
    garment ? h(Detail, {key: garment.id, garment, kinds, aiConfigured: state?.aiConfigured ?? false,
      deepseekConfigured: state?.deepseekConfigured ?? false, onClose: close,
      onEdit: fields => handleWrite('api/garments/' + garment.id, 'PUT', fields),
      onRemove: () => handleWrite('api/garments/' + garment.id, 'DELETE'),
      onEnhance: () => handleWrite('api/garments/' + garment.id + '/enhance', 'POST'),
      onDescribe: () => handleWrite('api/garments/' + garment.id + '/describe', 'POST')}) : null;

  const signIn = loading ? h('p', {role: 'status'}, 'Opening your wardrobeâ€¦') :
    h('div', {className: 'actions wrap'},
      local ? button('Local preview sign-in', () => setModal('local'), 'primary', h(ArrowLeft, {size: 16})) :
        h('a', {className: 'button primary', href: url('auth/login')}, 'Continue with MyAccounts'));
  const toast = message ? h('div', {className: 'toast', role: 'status'}, message) : null;

  return h(Wardrobe, {data: {
    ready: !!state && !!session, wardrobe: nav === 'wardrobe', fitting: nav === 'fitting', settings: nav === 'settings',
    workspace: state?.workspace || bootstrap?.workspace || '/', nav: Object.fromEntries(['wardrobe', 'fitting', 'settings'].map(v => [v, 'nav ' + v + (nav === v ? ' selected' : '')])),
    count: `${shown.length} ${shown.length === 1 ? 'garment' : 'garments'}`,
    controls, cards, empty: shown.length === 0,
    emptyTitle: all.length ? 'No matching garments' : 'Start with one garment',
    emptyMessage: all.length ? 'Try a different filter or search.' : 'Take a photo and choose a garment type to start your collection.',
    avatar, slots, dialog, toast: h('div', null, toast, modal === 'local' && !session ? h(LocalLogin, {onClose: close, onSuccess: boot}) : null), signIn,
    settingsForm: state ? h(Settings, {
      state, onKey: (provider: 'openai' | 'deepseek', key: string) => handleWrite('api/provider', 'PUT', {provider, key}),
      onPhotoCutouts: (photoCutouts: boolean) => handleWrite('api/preferences', 'PUT', {photoCutouts}),
    }) : null,
  }, onAction: (action: string) => {
    if (action === 'add') setModal('add');
    if (['wardrobe', 'fitting', 'settings'].includes(action)) {setNav(action as Nav); window.scrollTo(0, 0);}
  }});
}

function LocalLogin({onClose, onSuccess}: {onClose: () => void; onSuccess: () => Promise<void>}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function signIn(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {await request('api/login', undefined, 'POST', {email, password}); onClose(); await onSuccess();}
    catch (e) {setError((e as Error).message);}
    finally {setBusy(false);}
  }
  return h(Dialog, {title: 'Local preview sign-in', onClose, busy, children: h('form', {className: 'dialog-body', onSubmit: signIn},
    field('Email', h('input', {type: 'email', value: email, required: true, onChange: textChange(setEmail), autoComplete: 'username'})),
    field('Password', h('input', {type: 'password', value: password, required: true, onChange: textChange(setPassword), autoComplete: 'current-password'})),
    error ? h('p', {role: 'alert', className: 'error'}, error) : null,
    h('button', {type: 'submit', className: 'button primary', disabled: busy}, 'Sign in'))});
}

createRoot(document.getElementById('root')!).render(h(App));
