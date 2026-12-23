import { expect, it } from 'vitest';

import { hello } from '../src/index.js';

it('greets by name', () => {
  expect(hello('Ada')).toBe('Hello, Ada');
});
