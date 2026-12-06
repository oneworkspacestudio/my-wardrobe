import {createElement as h, type ReactNode} from 'react';
import {Camera, ChevronDown, Grid2X2, Shirt, SlidersHorizontal} from 'lucide-react';

type Props = { children?: ReactNode; variant?: string; className?: string };
const box = (tag: string, name: string) => ({children, variant}: Props) =>
  h(tag, {className: [name, variant].filter(Boolean).join(' ')}, children);

export const Page = box('div', 'page');
export const Row = box('div', 'row');
export const Stack = box('div', 'stack');
export const Section = box('section', 'section');
export const Card = box('div', 'card');
export const Grid = box('div', 'grid');
export const Text = box('p', 'text');
export const Heading = ({level = 2, children}: Props & {level?: number}) => h('h' + level, null, children);
export const Field = ({value}: {value?: ReactNode}) => value ?? null;

export function Hanger() {
  return h('svg', {width: 22, height: 22, viewBox: '0 0 48 48', fill: 'none', 'aria-hidden': true},
    h('path', {d: 'M20 16a4 4 0 1 1 7 3l-3 3L5 33c-1 1-1 3 1 3h36c2 0 2-2 1-3L24 22', stroke: 'currentColor', strokeWidth: 2.8, strokeLinecap: 'round', strokeLinejoin: 'round'}));
}
export const Icon = () => h(Hanger);
export function Link({children, href, variant}: Props & {href: string}) {
  const icon = variant === 'brand' ? h('span', {className: 'brand-icon'}, h(Hanger)) :
    variant === 'apps' ? h(Grid2X2, {size: 16, 'aria-hidden': true}) : null;
  return h('a', {className: 'link ' + variant, href, ...(variant === 'apps' ? {'data-workspace-apps-trigger': ''} : {})}, icon, children,
    variant === 'apps' ? h(ChevronDown, {size: 13, 'aria-hidden': true}) : null);
}
export function Button({children, variant = '', onClick}: Props & {onClick?: () => void}) {
  const tabs = variant.startsWith('nav') ? variant.split(' ')[1] : '';
  const TabIcon = {wardrobe: Hanger, fitting: Shirt, settings: SlidersHorizontal}[tabs];
  const leading = variant.includes('primary') ? h(Camera, {size: 18, 'aria-hidden': true}) : TabIcon ? h(TabIcon, {size: 18, 'aria-hidden': true}) : null;
  return h('button', {className: 'button ' + variant, type: 'button', onClick,
    'aria-current': variant.includes('selected') ? 'page' : undefined}, leading, children);
}
