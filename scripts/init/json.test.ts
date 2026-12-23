import { expect, test } from 'bun:test';

import { removeAt } from './json.js';

test('a key is removed, and a dependency object left empty goes with it', () => {
  const value = { a: 1, peerDependencies: { x: '1' }, devDependencies: { x: '1', y: '1' } };

  expect(removeAt(value, ['peerDependencies', 'x'])).toEqual({
    a: 1,
    devDependencies: { x: '1', y: '1' },
  });

  expect(removeAt(value, ['devDependencies', 'x'])?.['devDependencies']).toEqual({ y: '1' });
});

test('a list item is removed, and an empty list stays', () => {
  expect(removeAt({ a: { b: ['x', 'y'] } }, ['a', 'b', 'x'])).toEqual({ a: { b: ['y'] } });
  expect(removeAt({ a: { b: ['x'] } }, ['a', 'b', 'x'])).toEqual({ a: { b: [] } });
});

test('a star matches the rest of a key', () => {
  expect(removeAt({ s: { 'docs:a': 1, 'docs:b': 1, docs: 1 } }, ['s', 'docs:*'])).toEqual({
    s: { docs: 1 },
  });
});

test('nothing at the path gives undefined', () => {
  expect(removeAt({ a: { b: ['x'] } }, ['a', 'c'])).toBeUndefined();
  expect(removeAt({ a: { b: ['x'] } }, ['a', 'b', 'y'])).toBeUndefined();
  expect(removeAt({ a: 1 }, ['a', 'b'])).toBeUndefined();
});
