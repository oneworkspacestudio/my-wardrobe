import {parse, compileReact} from '@codedia/parser';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
const source = await readFile('web/src/screens/Wardrobe.aui', 'utf8');
await mkdir('web/src/generated', {recursive: true});
await writeFile('web/src/generated/Wardrobe.tsx', '// @ts-nocheck -- generated AUI data bindings\n' + compileReact(parse(source)));
