import { describe, expect, it } from 'vitest';
import { compile } from '../index.js';

const withItems = (items: string): string => `- "ITEM"\n  items: ${items}`;

const CASES: [string, string, string, string, string][] = [
  ['adds to a nested value', '{ b: "1" }', 'a', withItems('["OWNI"]'), 'items: ITEM, OWNI'],
  ['creates a value', '{ b: "1" }', 'z', withItems('"OWNI"'), 'items: ITEM, OWNI'],
  ['creates a nested value', '{ b: "1" }', 'a.q', withItems('"OWNI"'), 'items: ITEM, OWNI'],
  [
    'adds to a map',
    '{ items: { base: "BASE" } }',
    'a',
    withItems('{ added: "ADDED" }'),
    'items: ITEM, base: BASE, added: ADDED',
  ],
  [
    'adds only a dash entry to a map',
    '{ items: { b: "1" } }',
    'a',
    '- "ITEM"',
    'items: ITEM, b: 1',
  ],
  [
    'adds a text and a dash entry to a map',
    '{ items: { b: "1" } }',
    'a',
    '"""TXT"""\n  - "ITEM"',
    'items: ITEM, b: 1',
  ],
  [
    'adds a dash entry to a text with fields',
    '"""TXT"""\n}\n@extend standards.a {\n  items: { b: "1" }',
    'a',
    '- "ITEM"',
    'items: ITEM, b: 1',
  ],
  ['writes a list over a map', '{ items: { b: "1" } }', 'a', 'items: ["OWNI"]', 'items: OWNI'],
];

describe('dash entries next to a field called items', () => {
  it.each(CASES)('merge when @extend %s', async (_name, base, path, body, expected) => {
    const source = `@meta { id: "p" syntax: "1.6.0" }
@identity { """Dev.""" }
@standards {
  a: ${base}
}
@extend standards.${path} {
  ${body}
}`;

    const result = await compile({ 'project.prs': source }, 'project.prs', {
      formatters: [{ name: 'claude', config: { version: 'full' } }],
    });

    expect(result.errors).toEqual([]);
    const output = [...result.outputs.values()].map((file) => file.content).join('\n');
    expect(output).toContain(expected);
  });
});
