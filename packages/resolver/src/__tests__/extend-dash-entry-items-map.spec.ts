import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ObjectContent, Value, ValueNode } from '@promptscript/core';
import { Resolver } from '../resolver.js';

const META = '@meta { id: "t" syntax: "1.6.0" }\n';
const MAP = '{\n    items: {\n      base: "keep"\n    }\n  }';
const directories: string[] = [];

afterAll(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const block = (value: string): string => `@standards {\n  a: ${value}\n}\n`;
const extend = (body: string): string => `@extend standards.a {\n  ${body}\n}\n`;

/** The value of `standards.a`, and the file and line of each string in it. */
async function resolve(
  files: Record<string, string>
): Promise<{ value: Value | undefined; places: Record<string, string> }> {
  const root = mkdtempSync(join(tmpdir(), 'promptscript-items-map-'));
  directories.push(root);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(root, name), content.startsWith('@meta') ? content : META + content);
  }
  const resolver = new Resolver({ registryPath: root, projectRoot: root, localPath: root });
  const { canonicalAst, errors } = await resolver.resolve(join(root, 'project.prs'));
  expect(errors).toEqual([]);

  const places: Record<string, string> = {};
  const collect = (node: ValueNode): void => {
    if (node.type === 'ObjectValueNode') node.fields.forEach((field) => collect(field.value));
    else if (node.type === 'ArrayValueNode') node.elements.forEach((item) => collect(item.value));
    else if (node.type === 'ScalarValueNode') {
      places[String(node.value)] = `${basename(node.loc.file)}:${node.loc.line}`;
    }
  };
  const standards = canonicalAst!.blocks.find(({ name }) => name === 'standards')!;
  for (const entry of standards.body.entries) {
    if (entry.type === 'FieldEntry' && entry.name === 'a') collect(entry.value);
  }
  return { value: (standards.content as ObjectContent).properties['a'], places };
}

describe('a dash entry of @extend over a field `items`', () => {
  it.each([
    ['a written list next to it replaces the map', MAP, '- "e"\n  items: ["own"]', ['e', 'own']],
    ['a string next to it replaces the map', MAP, '- "e"\n  items: "own"', ['e', 'own']],
    ['two equal entries are one', MAP, '- "e"\n  - "e"', ['e', { base: 'keep' }]],
    ['an empty map leaves no entry', '{ items: {} }', '- "e"', ['e']],
    ['a list gets the entry at its end', '{ items: ["l"] }', '- "e"', ['l', 'e']],
    [
      'two maps in a list stay in place',
      '{ items: [{ q: 1 }, { r: 2 }] }',
      '- "e"',
      [{ q: 1 }, { r: 2 }, 'e'],
    ],
  ])('%s', async (_name, base, body, items) => {
    const { value } = await resolve({ 'project.prs': block(base) + extend(body) });

    expect(value).toEqual({ items });
  });

  it.each([
    ['a list', '{ items: ["l"] }', { items: ['l', 'e'] }],
    ['a string', '{ items: "s" }', { items: ['e'] }],
    ['a map without the name', '{ k: "v" }', { k: 'v', items: ['e'] }],
  ])('next to a text keeps its order and its line over %s', async (_name, base, properties) => {
    const { value, places } = await resolve({
      'project.prs': block(base) + extend('"""note"""\n  - "e"'),
    });

    expect(value).toMatchObject({ type: 'MixedContent', properties });
    expect(value).not.toHaveProperty('listItems');
    expect(places).toMatchObject({ e: 'project.prs:5' });
  });

  describe('goes in front of the map', () => {
    const first = extend('- "first"');
    const second = extend('- "second"');
    const other = '@extend standards {\n  z: "x"\n}\n';

    it.each<[string, Record<string, string>]>([
      ['in one file', { 'project.prs': block(MAP) + first + second }],
      ['with another @extend between', { 'project.prs': block(MAP) + first + other + second }],
      ['over @inherit', { 'project.prs': `@inherit ./b\n${second}`, 'b.prs': block(MAP) + first }],
      ['over @use', { 'project.prs': `@use ./b\n${second}`, 'b.prs': block(MAP) + first }],
      [
        'over two files',
        {
          'project.prs': `@inherit ./b\n${second}`,
          'b.prs': `@inherit ./c\n${first}`,
          'c.prs': block(MAP),
        },
      ],
    ])('%s', async (_name, files) => {
      const { value, places } = await resolve(files);

      expect(value).toEqual({ items: ['first', 'second', { base: 'keep' }] });
      const owner = (text: string): string =>
        Object.keys(files).find((name) => files[name]!.includes(text))!;
      const line = (text: string): number =>
        (META + files[owner(text)]!).split('\n').findIndex((row) => row.includes(text)) + 1;
      expect(places['keep']).toBe(`${owner('"keep"')}:${line('"keep"')}`);
      // A single dash entry has the line of its @extend
      expect(places['first']).toBe(`${owner('"first"')}:${line('"first"') - 1}`);
      expect(places['second']).toBe(`${owner('"second"')}:${line('"second"') - 1}`);
    });

    it('after an @extend with an entry and a map', async () => {
      const { value } = await resolve({
        'project.prs': block(MAP) + extend('- "first"\n  items: { more: "m" }') + second,
      });

      expect(value).toEqual({ items: ['first', 'second', { base: 'keep', more: 'm' }] });
    });

    it('over @inherit with parameters', async () => {
      const parent = `@meta { id: "b" syntax: "1.6.0" params: { name: string } }\n${block(
        '{ items: { base: "{{name}}" } }'
      )}${first}`;
      const { value } = await resolve({
        'project.prs': `@inherit ./b(name: "keep")\n${second}`,
        'b.prs': parent,
      });

      expect(value).toEqual({ items: ['first', 'second', { base: 'keep' }] });
    });

    it.each([
      ['a list', 'items: ["own"]', ['first', 'own', { base: 'keep' }]],
      ['an entry and a list', '- "e"\n  items: ["own"]', ['first', 'e', 'own', { base: 'keep' }]],
      ['a list with a map', 'items: [{ k: 1 }]', ['first', { base: 'keep' }, { k: 1 }]],
      ['a list with `!`', 'items!: ["own"]', ['own']],
    ])('or not, for %s after an entry', async (_name, body, items) => {
      const { value, places } = await resolve({
        'project.prs': block(MAP) + first + extend(body),
      });

      expect(value).toEqual({ items });
      if (JSON.stringify(items).includes('keep')) expect(places['keep']).toBe('project.prs:5');
      if (items.includes('own'))
        expect(places['own']).toBe(`project.prs:${body.includes('- ') ? 14 : 13}`);
    });

    it('of a written list', async () => {
      const { value } = await resolve({
        'project.prs': block('{ items: ["l", { base: "keep" }] }') + first,
      });

      expect(value).toEqual({ items: ['l', 'first', { base: 'keep' }] });
    });
  });
});
