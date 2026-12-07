import {parse, compileReact} from '@codedia/parser';
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
const screens = 'web/src/screens';
const generated = 'web/src/generated';
await mkdir(generated, {recursive: true});
for (const name of (await readdir(screens)).filter(file => file.endsWith('.aui')).sort()) {
  const source = await readFile(screens + '/' + name, 'utf8');
  await writeFile(generated + '/' + name.replace(/\.aui$/, '.tsx'),
    '// @ts-nocheck -- generated AUI data bindings\n' + compileReact(parse(source)));
}
